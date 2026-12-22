// Estante e lousa da sala de estudo: a lousa sincroniza só o que mudou (versão maior vence), fica salva depois que
// todo mundo sai, as imagens coladas contam no espaço do servidor e só quem criou (ou a moderação) apaga.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { io, type Socket } from 'socket.io-client';
import { P } from '../../shared/permissions.ts';
import { cleanBoardElement, newerElement } from '../../shared/study.ts';
import { signUp, startServer, type Client, type TestServer } from './helpers.ts';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000b49444154789c63f80f040009fb03fdfb5e6b2b0000000049454e44ae426082', 'hex');

describe('lousa: regras (shared)', () => {
  it('tira iframe e link estranho; versão maior vence, empate decide pelo nonce', () => {
    assert.equal(cleanBoardElement({ id: 'a', type: 'embeddable', version: 1 }), null);
    assert.equal(cleanBoardElement({ id: 'a', type: 'rectangle' }), null);
    assert.equal(cleanBoardElement({ id: 'a', type: 'rectangle', version: 1, link: 'javascript:alert(1)' })!.link, null);
    assert.equal(cleanBoardElement({ id: 'a', type: 'rectangle', version: 1, link: 'https://x.org' })!.link, 'https://x.org');
    assert.equal(newerElement(undefined, { version: 1 }), true);
    assert.equal(newerElement({ version: 3 }, { version: 2 }), false);
    assert.equal(newerElement({ version: 3, versionNonce: 50 }, { version: 3, versionNonce: 10 }), true);
    assert.equal(newerElement({ version: 3, versionNonce: 10 }, { version: 3, versionNonce: 50 }), false);
  });
});

describe('lousa: estante e sincronização', () => {
  let server: TestServer;
  const sockets: Socket[] = [];
  before(async () => {
    server = await startServer({ STUDY_SERVERS: '*' });
  });
  after(async () => {
    for (const s of sockets) s.disconnect();
    await server.stop();
  });

  async function setup() {
    const [ana, bia, fora] = [await signUp(server, 'ana'), await signUp(server, 'bia'), await signUp(server, 'fora')];
    const serverId = (await ana.post('/servers', { name: 'Escola' })).body.id as string;
    const channelId = (await ana.post(`/servers/${serverId}/channels`, { name: 'Biblioteca', type: 'study' })).body.id as string;
    const code = (await ana.post(`/servers/${serverId}/invites`, {})).body.code as string;
    assert.equal((await bia.post(`/invites/${code}`)).status, 200);
    const [a, b, f] = await Promise.all([ana, bia, fora].map((p) => connect(server, p)));
    sockets.push(a, b, f);
    return { ana, bia, fora, serverId, channelId, a, b, f };
  }

  it('cria na estante; quem é de fora não vê; só quem criou (ou a moderação) renomeia e apaga', async () => {
    const { ana, bia, fora, channelId } = await setup();
    const item = await bia.post(`/channels/${channelId}/study/items`, { subjectId: 'exatas' });
    assert.equal(item.status, 200);
    assert.match(item.body.title, /^Exatas · \d{1,2} \p{L}+$/u);
    assert.equal(item.body.subjectId, 'exatas');
    assert.equal((await fora.get(`/channels/${channelId}/study/items`)).status, 404);
    const list = (await ana.get(`/channels/${channelId}/study/items`)).body;
    assert.equal(list.length, 1);

    const anaItem = (await ana.post(`/channels/${channelId}/study/items`, { title: 'Resumo' })).body;
    assert.equal((await bia.patch(`/study/items/${anaItem.id}`, { title: 'meu' })).status, 403);
    assert.equal((await bia.del(`/study/items/${anaItem.id}`)).status, 403);
    // ana é dona do servidor: modera
    assert.equal((await ana.patch(`/study/items/${item.body.id}`, { title: 'Integrais' })).status, 200);
    assert.equal((await ana.del(`/study/items/${anaItem.id}`)).status, 200);
    const after = (await bia.get(`/channels/${channelId}/study/items`)).body;
    assert.deepEqual(after.map((i: { title: string }) => i.title), ['Integrais']);
  });

  it('o que um desenha chega ao outro; versão velha não volta; fica salvo quando todos saem', async () => {
    const { ana, channelId, a, b, f } = await setup();
    const itemId = (await ana.post(`/channels/${channelId}/study/items`, {})).body.id as string;
    assert.equal((await emitAck(f, 'board:open', { itemId })).ok, false, 'quem é de fora não abre');
    const opened = await emitAck(a, 'board:open', { itemId });
    assert.equal(opened.ok, true);
    assert.equal(opened.canEdit, true);
    const seesAna = waitFor(b, 'board:viewers', (d) => (d.userIds as string[]).length === 2);
    assert.equal((await emitAck(b, 'board:open', { itemId })).ok, true);
    await seesAna;

    const got = waitFor(b, 'board:update', (d) => d.itemId === itemId);
    const rect = { id: 'r1', type: 'rectangle', version: 2, versionNonce: 5, x: 10, y: 20 };
    assert.equal((await emitAck(a, 'board:update', { itemId, elements: [rect, { id: 'x', type: 'iframe', version: 1 }] })).ok, true);
    const upd = await got;
    assert.deepEqual((upd.elements as { id: string }[]).map((e) => e.id), ['r1'], 'iframe não passa');

    // versão mais velha é ignorada; a mais nova substitui
    await emitAck(b, 'board:update', { itemId, elements: [{ ...rect, version: 1, x: 999 }] });
    await emitAck(b, 'board:update', { itemId, elements: [{ ...rect, version: 3, x: 30 }] });
    a.emit('board:close', { itemId });
    b.emit('board:close', { itemId });
    await new Promise((r) => setTimeout(r, 1900));
    const again = await emitAck(a, 'board:open', { itemId });
    const els = again.elements as { id: string; x: number; version: number }[];
    assert.equal(els.length, 1);
    assert.equal(els[0].x, 30);
    assert.equal(els[0].version, 3);
    a.emit('board:close', { itemId });
  });

  it('imagem colada: conta no espaço do servidor (como "study") e sai quando a lousa é apagada', async () => {
    const { ana, bia, serverId, channelId, a } = await setup();
    const itemId = (await ana.post(`/channels/${channelId}/study/items`, {})).body.id as string;
    await emitAck(a, 'board:open', { itemId });
    const file = waitFor(a, 'board:file', (d) => d.itemId === itemId);
    const up = await upload(bia, itemId, 'imagem-colada-1', PNG);
    assert.equal(up.status, 200);
    assert.match(up.body.url, /^\/uploads\/files\/.+\?/);
    assert.equal(((await file).file as { key: string }).key, 'imagem-colada-1');
    // mesma chave de novo: não guarda duas vezes
    assert.equal((await upload(bia, itemId, 'imagem-colada-1', PNG)).status, 200);
    assert.equal((await upload(bia, itemId, '../../etc', PNG)).status, 400);
    assert.equal((await upload(bia, itemId, 'nao-e-imagem', Buffer.from('<script>'))).status, 400);
    let st = (await ana.get(`/servers/${serverId}/storage`)).body;
    assert.equal(st.byKind.study, PNG.length);
    const opened = await emitAck(a, 'board:open', { itemId });
    assert.equal((opened.files as unknown[]).length, 1);

    const gone = waitFor(a, 'board:gone', (d) => d.itemId === itemId);
    assert.equal((await ana.del(`/study/items/${itemId}`)).status, 200);
    await gone;
    st = (await ana.get(`/servers/${serverId}/storage`)).body;
    assert.equal(st.byKind.study, 0);
  });

  it('lousa pessoal: começa só dela; mostrando, a galera vê sem mexer; escondendo, quem olhava sai', async () => {
    const { ana, bia, fora, channelId, a, b } = await setup();
    const mine = (await bia.post(`/channels/${channelId}/study/my-board`, {})).body;
    assert.equal(mine.personal, true);
    assert.equal(mine.shared, false);
    assert.equal((await bia.post(`/channels/${channelId}/study/my-board`, {})).body.id, mine.id, 'sempre a mesma');
    assert.equal((await fora.post(`/channels/${channelId}/study/my-board`, {})).status, 404);
    assert.equal((await ana.get(`/channels/${channelId}/study/items`)).body.length, 0, 'não vai para a estante');
    // escondida: nem a dona do servidor abre
    assert.equal((await emitAck(a, 'board:open', { itemId: mine.id })).ok, false);
    assert.equal((await ana.patch(`/study/items/${mine.id}`, { shared: true })).status, 404);

    await emitAck(b, 'study:enter', { channelId, status: {} });
    const listed = waitFor(a, 'study:state', (s) => (s.people as { board: string | null }[]).some((p) => p.board === mine.id));
    await emitAck(a, 'study:enter', { channelId, status: {} });
    assert.equal((await bia.patch(`/study/items/${mine.id}`, { shared: true })).status, 200);
    await listed;

    const opened = await emitAck(a, 'board:open', { itemId: mine.id });
    assert.equal(opened.ok, true);
    assert.equal(opened.canEdit, false);
    assert.equal((await emitAck(a, 'board:update', { itemId: mine.id, elements: [{ id: 'z', type: 'rectangle', version: 1 }] })).ok, false);
    assert.equal((await upload(ana, mine.id, 'imagem-da-ana-1', PNG)).status, 403);
    assert.equal((await ana.del(`/study/items/${mine.id}`)).status, 403);

    await emitAck(b, 'board:open', { itemId: mine.id });
    const got = waitFor(a, 'board:update', (d) => d.itemId === mine.id);
    assert.equal((await emitAck(b, 'board:update', { itemId: mine.id, elements: [{ id: 'r', type: 'rectangle', version: 1 }] })).ok, true);
    await got;

    const kicked = waitFor(a, 'board:gone', (d) => d.itemId === mine.id);
    assert.equal((await bia.patch(`/study/items/${mine.id}`, { shared: false })).status, 200);
    await kicked;
    assert.equal((await emitAck(a, 'board:open', { itemId: mine.id })).ok, false);

    // pôr na estante: vira lousa da sala, e a próxima "minha lousa" é outra
    assert.equal((await bia.patch(`/study/items/${mine.id}`, { toShelf: true })).status, 200);
    assert.deepEqual((await ana.get(`/channels/${channelId}/study/items`)).body.map((i: { id: string }) => i.id), [mine.id]);
    assert.notEqual((await bia.post(`/channels/${channelId}/study/my-board`, {})).body.id, mine.id);
  });

  it('mesa: abas com lousa e PDF para todo mundo de lá; fechar uma aba não apaga o item', async () => {
    const { ana, bia, channelId, a, b } = await setup();
    const t = (await ana.post(`/channels/${channelId}/study/tables`, {})).body;
    assert.equal((await bia.post(`/study/tables/${t.id}/board`, {})).status, 403, 'quem não está na mesa não abre');
    assert.equal((await emitAck(a, 'voice:join', { channelId: t.id })).ok, true);
    assert.equal((await emitAck(b, 'voice:join', { channelId: t.id })).ok, true);
    const tableNow = async () => (await ana.get(`/channels/${channelId}/study`)).body.tables.find((x: { id: string }) => x.id === t.id);

    const board = (await ana.post(`/study/tables/${t.id}/board`, {})).body.itemId as string;
    assert.equal((await bia.post(`/study/tables/${t.id}/board`, {})).body.itemId, board, 'sem dizer o quê: a lousa da mesa');
    const pdf = (await sendPdf(bia, channelId, 'apostila.pdf', 3, Buffer.from('%PDF-1.4\n%%EOF\n'))).body.id as string;
    assert.equal((await bia.post(`/study/tables/${t.id}/board`, { itemId: pdf })).status, 200);
    let table = await tableNow();
    assert.equal(table.itemId, pdf);
    assert.deepEqual(table.tabs.map((x: { kind: string }) => x.kind), ['board', 'pdf']);
    assert.equal(table.tabs[1].title, 'apostila');
    // voltar para a lousa não muda a ordem das abas
    await ana.post(`/study/tables/${t.id}/board`, { itemId: board });
    table = await tableNow();
    assert.equal(table.itemId, board);
    assert.deepEqual(table.tabs.map((x: { id: string }) => x.id), [board, pdf]);
    // lousa nova
    const second = (await ana.post(`/study/tables/${t.id}/board`, { fresh: true })).body.itemId as string;
    assert.notEqual(second, board);
    // a lousa pessoal escondida não abre na mesa
    const mine = (await bia.post(`/channels/${channelId}/study/my-board`, {})).body;
    assert.equal((await bia.post(`/study/tables/${t.id}/board`, { itemId: mine.id })).status, 400);
    // fechar a aba do PDF: some da mesa e continua na estante
    assert.equal((await bia.del(`/study/tables/${t.id}/board?itemId=${pdf}`)).status, 200);
    table = await tableNow();
    assert.deepEqual(table.tabs.map((x: { id: string }) => x.id), [board, second]);
    assert.ok((await ana.get(`/channels/${channelId}/study/items`)).body.some((i: { id: string }) => i.id === pdf));
    // apagar da estante tira da mesa
    assert.equal((await ana.del(`/study/items/${board}`)).status, 200);
    table = await tableNow();
    assert.deepEqual(table.tabs.map((x: { id: string }) => x.id), [second]);
    assert.equal(table.itemId, second);
  });

  it('caderno: da biblioteca; a foto acompanha a lousa e fica quando a lousa é apagada', async () => {
    const { ana, bia, fora, channelId, a } = await setup();
    assert.equal((await fora.post(`/channels/${channelId}/study/notebooks`, { title: 'X' })).status, 404);
    const nb = await bia.post(`/channels/${channelId}/study/notebooks`, { title: '  CCNA  ', cover: { color: '#1f4fd1', pattern: 'grid', label: '200-301', extra: 1 } });
    assert.equal(nb.status, 200);
    assert.equal(nb.body.title, 'CCNA');
    assert.deepEqual(nb.body.cover, { color: '#1f4fd1', pattern: 'grid', label: '200-301' });
    // cor fora da paleta volta para a padrão
    const other = (await ana.post(`/channels/${channelId}/study/notebooks`, { cover: { color: 'red' } })).body;
    assert.equal(other.cover.color, '#1b1b1f');
    assert.equal(other.title, 'Caderno');

    const board = (await ana.post(`/channels/${channelId}/study/items`, { title: 'Sub-redes' })).body.id as string;
    const thumb = `data:image/png;base64,${PNG.toString('base64')}`;
    await emitAck(a, 'board:open', { itemId: board });
    a.emit('board:thumb', { itemId: board, dataUrl: thumb });
    await new Promise((r) => setTimeout(r, 150));
    const pasted = await bia.post(`/study/notebooks/${nb.body.id}/slots`, { itemId: board });
    assert.equal(pasted.status, 200);
    assert.equal(pasted.body.slots[0].caption, 'Sub-redes', 'a legenda começa com o nome da lousa');
    assert.equal(pasted.body.slots[0].thumb, thumb);
    assert.equal((await bia.post(`/study/notebooks/${nb.body.id}/slots`, { itemId: board })).status, 400, 'não cola duas vezes');
    // lousa pessoal escondida não cola
    const mine = (await bia.post(`/channels/${channelId}/study/my-board`, {})).body;
    assert.equal((await bia.post(`/study/notebooks/${nb.body.id}/slots`, { itemId: mine.id })).status, 400);
    // legenda
    assert.equal((await ana.patch(`/study/notebooks/${nb.body.id}/slots/${board}`, { caption: 'Dia 1: VLSM' })).status, 200);
    // a lousa muda de nome: o caderno mostra o nome novo (e a mesma foto)
    await ana.patch(`/study/items/${board}`, { title: 'Sub-redes e VLSM' });
    let list = (await bia.get(`/channels/${channelId}/study/notebooks`)).body;
    let slot = list.find((n: { id: string }) => n.id === nb.body.id).slots[0];
    assert.equal(slot.title, 'Sub-redes e VLSM');
    assert.equal(slot.caption, 'Dia 1: VLSM');
    // apagar a lousa: a foto fica no caderno
    a.emit('board:close', { itemId: board });
    assert.equal((await ana.del(`/study/items/${board}`)).status, 200);
    list = (await bia.get(`/channels/${channelId}/study/notebooks`)).body;
    slot = list.find((n: { id: string }) => n.id === nb.body.id).slots[0];
    assert.equal(slot.gone, true);
    assert.equal(slot.thumb, thumb);
    assert.equal(slot.title, 'Sub-redes e VLSM');
    // apagar o caderno: só quem criou ou a moderação
    const fresh = (await ana.post(`/channels/${channelId}/study/items`, {})).body.id as string;
    await bia.post(`/study/notebooks/${nb.body.id}/slots`, { itemId: fresh });
    assert.equal((await bia.del(`/study/notebooks/${other.id}`)).status, 403);
    assert.equal((await ana.del(`/study/notebooks/${nb.body.id}/slots/${fresh}`)).status, 200, 'a dona do servidor modera');
    assert.equal((await ana.del(`/study/notebooks/${nb.body.id}`)).status, 200);
    assert.ok((await ana.get(`/channels/${channelId}/study/items`)).body.some((i: { id: string }) => i.id === fresh), 'a lousa continua na estante');
  });

  it('PDF: só PDF de verdade, conta no espaço, cada um aparece na página em que está', async () => {
    const { ana, bia, fora, serverId, channelId, a, b } = await setup();
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    assert.equal((await sendPdf(bia, channelId, 'nada.pdf', 3, Buffer.from('<html>'))).status, 400);
    assert.equal((await sendPdf(fora, channelId, 'x.pdf', 3, pdf)).status, 404);
    const up = await sendPdf(bia, channelId, 'Apostila de Física.pdf', 12, pdf);
    assert.equal(up.status, 200);
    assert.equal(up.body.kind, 'pdf');
    assert.equal(up.body.title, 'Apostila de Física');
    assert.equal(up.body.pages, 12);
    assert.match(up.body.fileUrl, /^\/uploads\/files\/.+\.pdf\?/);
    const itemId = up.body.id as string;
    assert.equal((await ana.get(`/servers/${serverId}/storage`)).body.byKind.study, pdf.length);
    assert.equal((await ana.get(`/channels/${channelId}/study/items`)).body[0].fileUrl !== null, true);

    // capa: só quem enviou
    const png = `data:image/png;base64,${PNG.toString('base64')}`;
    assert.equal((await ana.post(`/study/items/${itemId}/thumb`, { dataUrl: png })).status, 403);
    assert.equal((await bia.post(`/study/items/${itemId}/thumb`, { dataUrl: png })).status, 200);
    assert.equal((await bia.post(`/study/items/${itemId}/thumb`, { dataUrl: 'javascript:1' })).status, 400);

    // não é lousa: desenho não entra; anotação entra, com o autor posto pelo servidor
    await emitAck(a, 'board:open', { itemId });
    const opened = await emitAck(b, 'board:open', { itemId });
    assert.deepEqual(opened.files, [], 'o arquivo do PDF não vai como imagem da lousa');
    const got = waitFor(a, 'board:update', (d) => d.itemId === itemId);
    const grifo = { id: 'g1', type: 'highlight', version: 1, page: 2, color: '#FFD60A', rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.03 }], excerpt: 'lei de Newton', by: ana.id };
    const r = await emitAck(b, 'board:update', {
      itemId,
      elements: [{ id: 'q', type: 'rectangle', version: 1 }, grifo, { id: 'n1', type: 'note', version: 1, page: 1, x: 2, y: 0.5 }],
    });
    assert.equal(r.ok, true);
    const els = (await got).elements as { id: string; by: string; text: string }[];
    assert.deepEqual(els.map((e) => e.id), ['g1'], 'retângulo e post-it fora da página não entram');
    assert.equal(els[0].by, bia.id, 'o autor é quem mandou');
    // ana (dona do servidor, modera) não edita o grifo da bia, mas pode apagar
    await emitAck(a, 'board:update', { itemId, elements: [{ ...grifo, version: 2, text: 'meu agora' }] });
    let again = await emitAck(b, 'board:open', { itemId });
    assert.equal((again.elements as { text: string }[])[0].text, '');
    await emitAck(a, 'board:update', { itemId, elements: [{ ...grifo, version: 3, isDeleted: true }] });
    again = await emitAck(b, 'board:open', { itemId });
    const g = (again.elements as { isDeleted: boolean; by: string }[])[0];
    assert.equal(g.isDeleted, true);
    assert.equal(g.by, bia.id);
    const seen = waitFor(b, 'pdf:pages', (d) => (d.pages as Record<string, number>)[ana.id] === 5);
    a.emit('pdf:page', { itemId, page: 5 });
    a.emit('pdf:page', { itemId, page: 99999 });
    await seen;
    const gone = waitFor(b, 'pdf:pages', (d) => !(ana.id in (d.pages as Record<string, number>)));
    a.emit('board:close', { itemId });
    await gone;

    assert.equal((await bia.del(`/study/items/${itemId}`)).status, 200);
    assert.equal((await ana.get(`/servers/${serverId}/storage`)).body.byKind.study, 0);
  });

  it('lousa da mesa: só quem está na mesa abre', async () => {
    const { ana, channelId } = await setup();
    const t = (await ana.post(`/channels/${channelId}/study/tables`, { subjectId: 'exatas' })).body;
    assert.equal((await ana.post(`/study/tables/${t.id}/board`, {})).status, 403);
    assert.equal((await ana.post(`/study/tables/mesa_nao-existe/board`, {})).status, 404);
  });

  async function third(serverId: string, ana: Client) {
    const caio = await signUp(server, 'caio');
    const code = (await ana.post(`/servers/${serverId}/invites`, {})).body.code as string;
    assert.equal((await caio.post(`/invites/${code}`)).status, 200);
    const c = await connect(server, caio);
    sockets.push(c);
    return { caio, c };
  }

  it('quem desenha: quem criou tranca a lousa (todos, só na mesa, só eu); a moderação desenha sempre', async () => {
    const { ana, bia, serverId, channelId, a, b } = await setup();
    const { caio, c } = await third(serverId, ana);
    const itemId = (await bia.post(`/channels/${channelId}/study/items`, { title: 'Sub-redes' })).body.id as string;
    const rect = (v: number) => ({ id: 'r', type: 'rectangle', version: v, versionNonce: v, x: 0, y: 0 });
    assert.equal((await caio.patch(`/study/items/${itemId}`, { editMode: 'owner' })).status, 403, 'só quem criou ou a moderação');
    assert.equal((await bia.patch(`/study/items/${itemId}`, { editMode: 'qualquer' })).status, 400);

    // caio está olhando quando a bia tranca: fica sabendo que não desenha mais
    assert.equal((await emitAck(c, 'board:open', { itemId })).canEdit, true);
    const locked = waitFor(c, 'board:access', (d) => d.itemId === itemId && d.canEdit === false);
    assert.equal((await bia.patch(`/study/items/${itemId}`, { editMode: 'owner' })).status, 200);
    assert.equal(((await locked).editMode as string), 'owner');
    assert.equal((await emitAck(c, 'board:update', { itemId, elements: [rect(1)] })).ok, false);
    assert.equal((await upload(caio, itemId, 'imagem-trancada', PNG)).status, 403);
    assert.equal((await emitAck(a, 'board:open', { itemId })).canEdit, true, 'a moderação desenha');
    assert.equal((await emitAck(b, 'board:open', { itemId })).canEdit, true, 'quem criou desenha');
    assert.equal((await emitAck(b, 'board:update', { itemId, elements: [rect(2)] })).ok, true);
    const item = (await bia.get(`/channels/${channelId}/study/items`)).body.find((i: { id: string }) => i.id === itemId);
    assert.equal(item.editMode, 'owner');

    // só na mesa: quem está numa mesa com a lousa aberta desenha
    assert.equal((await bia.patch(`/study/items/${itemId}`, { editMode: 'table' })).status, 200);
    assert.equal((await emitAck(c, 'board:update', { itemId, elements: [rect(3)] })).ok, false);
    const t = (await ana.post(`/channels/${channelId}/study/tables`, {})).body;
    assert.equal((await emitAck(a, 'voice:join', { channelId: t.id })).ok, true);
    assert.equal((await emitAck(c, 'voice:join', { channelId: t.id })).ok, true);
    assert.equal((await emitAck(c, 'board:update', { itemId, elements: [rect(3)] })).ok, false, 'na mesa, mas a lousa não está aberta lá');
    assert.equal((await ana.post(`/study/tables/${t.id}/board`, { itemId })).status, 200);
    assert.equal((await emitAck(c, 'board:update', { itemId, elements: [rect(3)] })).ok, true);

    // o PDF não tranca (cada um grifa o seu)
    const pdf = (await sendPdf(bia, channelId, 'apostila.pdf', 1, Buffer.from('%PDF-1.4\n%%EOF\n'))).body.id as string;
    assert.equal((await bia.patch(`/study/items/${pdf}`, { editMode: 'owner' })).status, 400);
  });

  it('lixeira: o que foi apagado volta inteiro (desenho, imagem e foto no caderno) e sai de vez quando pedem', async () => {
    const { ana, bia, serverId, channelId, b } = await setup();
    const { caio } = await third(serverId, ana);
    const itemId = (await bia.post(`/channels/${channelId}/study/items`, { title: 'OSPF' })).body.id as string;
    await emitAck(b, 'board:open', { itemId });
    assert.equal((await emitAck(b, 'board:update', { itemId, elements: [{ id: 'r', type: 'rectangle', version: 1, versionNonce: 1, x: 0, y: 0 }] })).ok, true);
    assert.equal((await upload(bia, itemId, 'imagem-ospf', PNG)).status, 200);
    const nb = (await bia.post(`/channels/${channelId}/study/notebooks`, { title: 'CCNA' })).body.id as string;
    assert.equal((await bia.post(`/study/notebooks/${nb}/slots`, { itemId })).status, 200);

    // apagada com a lousa aberta e o desenho ainda na memória
    assert.equal((await bia.del(`/study/items/${itemId}`)).status, 200);
    assert.equal((await ana.get(`/channels/${channelId}/study/items`)).body.length, 0);
    const trash = (await caio.get(`/channels/${channelId}/study/trash`)).body;
    assert.equal(trash.length, 1);
    assert.equal(trash[0].title, 'OSPF');
    assert.equal(trash[0].deletedBy, bia.id);
    assert.ok(trash[0].purgeAt > Date.now() + 6 * 24 * 60 * 60_000);
    let notebook = (await bia.get(`/channels/${channelId}/study/notebooks`)).body[0];
    assert.equal(notebook.slots[0].gone, true);

    assert.equal((await caio.post(`/study/trash/${itemId}/restore`)).status, 403, 'nem criou, nem apagou, nem modera');
    assert.equal((await bia.post(`/study/trash/${itemId}/restore`)).status, 200);
    assert.equal((await bia.post(`/study/trash/${itemId}/restore`)).status, 404, 'já voltou');
    assert.equal((await ana.get(`/channels/${channelId}/study/items`)).body[0].title, 'OSPF');
    const opened = await emitAck(b, 'board:open', { itemId });
    assert.equal((opened.elements as unknown[]).length, 1);
    assert.equal((opened.files as unknown[]).length, 1);
    notebook = (await bia.get(`/channels/${channelId}/study/notebooks`)).body[0];
    assert.equal(notebook.slots[0].gone, false);
    assert.equal(notebook.slots.length, 1);

    // apagar de vez: quem criou ou a moderação
    assert.equal((await ana.del(`/study/items/${itemId}`)).status, 200);
    assert.equal((await caio.del(`/study/trash/${itemId}`)).status, 403);
    assert.equal((await ana.del(`/study/trash/${itemId}`)).status, 200);
    assert.equal((await ana.get(`/channels/${channelId}/study/trash`)).body.length, 0);
    assert.equal((await ana.get(`/servers/${serverId}/storage`)).body.byKind.study, 0);
  });

  it('caderno fechado: só quem criou (e a moderação) cola; abrir ou fechar é com quem criou', async () => {
    const { ana, bia, serverId, channelId } = await setup();
    const { caio } = await third(serverId, ana);
    const board = (await caio.post(`/channels/${channelId}/study/items`, {})).body.id as string;
    const other = (await caio.post(`/channels/${channelId}/study/items`, {})).body.id as string;
    const nb = (await bia.post(`/channels/${channelId}/study/notebooks`, { title: 'Meu', locked: true })).body;
    assert.equal(nb.locked, true);
    assert.equal((await caio.post(`/study/notebooks/${nb.id}/slots`, { itemId: board })).status, 403);
    assert.equal((await caio.patch(`/study/notebooks/${nb.id}`, { title: 'Nosso' })).status, 403);
    assert.equal((await caio.patch(`/study/notebooks/${nb.id}`, { locked: false })).status, 403);
    assert.equal((await bia.post(`/study/notebooks/${nb.id}/slots`, { itemId: board })).status, 200);
    assert.equal((await ana.post(`/study/notebooks/${nb.id}/slots`, { itemId: other })).status, 200, 'a moderação cola');
    assert.equal((await bia.patch(`/study/notebooks/${nb.id}`, { locked: false })).status, 200);
    assert.equal((await caio.patch(`/study/notebooks/${nb.id}/slots/${board}`, { caption: 'minha legenda' })).status, 200);
  });

  it('permissão própria: sem "Usar a biblioteca" só dá para ver', async () => {
    const { ana, serverId, channelId } = await setup();
    const { caio } = await third(serverId, ana);
    const detail = (await ana.get(`/servers/${serverId}`)).body;
    const everyone = detail.roles.find((r: { isDefault: boolean }) => r.isDefault);
    assert.ok(everyone.permissions & P.USE_STUDY, 'o @everyone já vem com ela');
    assert.equal((await ana.patch(`/roles/${everyone.id}`, { permissions: everyone.permissions & ~P.USE_STUDY })).status, 200);
    assert.equal((await caio.post(`/channels/${channelId}/study/items`, {})).status, 403);
    assert.equal((await caio.get(`/channels/${channelId}/study/items`)).status, 200, 'ver continua');
    // mandar recado no chat não depende dela
    assert.equal((await caio.post(`/channels/${channelId}/messages`, { content: 'oi' })).status, 200);
  });
});

async function upload(c: Client, itemId: string, key: string, body: Buffer) {
  const res = await fetch(`${c.base}/api/study/items/${itemId}/files?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${c.token}` },
    body: new Uint8Array(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function sendPdf(c: Client, channelId: string, name: string, pages: number, body: Buffer) {
  const res = await fetch(`${c.base}/api/channels/${channelId}/study/pdfs?name=${encodeURIComponent(name)}&pages=${pages}`, {
    method: 'POST',
    headers: { 'content-type': 'application/pdf', authorization: `Bearer ${c.token}` },
    body: new Uint8Array(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function connect(server: TestServer, c: Client): Promise<Socket> {
  const socket: Socket = io(server.url, { auth: { token: c.token }, transports: ['websocket'], forceNew: true, reconnection: false, timeout: 5000 });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function emitAck(socket: Socket, event: string, data: unknown): Promise<Record<string, unknown>> {
  return new Promise((resolve) => socket.emit(event, data, (r: Record<string, unknown>) => resolve(r)));
}

function waitFor(socket: Socket, event: string, ok: (d: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`não chegou ${event}`)), 4000);
    const fn = (d: Record<string, unknown>) => {
      if (!ok(d)) return;
      clearTimeout(timer);
      socket.off(event, fn);
      resolve(d);
    };
    socket.on(event, fn);
  });
}
