// Servidores baixinho: só adolescentes de 13 a 17 entram (adulto nem por convite), quem tem menos de 16 precisa de
// um responsável que autorizou pelo e-mail, sem câmera nem gravação, e quem deixa de poder sai sozinho.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { io, type Socket } from 'socket.io-client';
import { Client, signUp, startServer, type TestServer } from './helpers.ts';

// "Brevo" de mentira: guarda os e-mails
const mails: { to: string; subject: string; text: string }[] = [];
let brevo: Server;

const dir = mkdtempSync(join(tmpdir(), 'concord-kids-'));
const DB_PATH = join(dir, 'concord.db');
let server: TestServer;
let equipe: Client;

before(async () => {
  brevo = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const m = JSON.parse(body) as { to: { email: string }[]; subject: string; textContent: string };
      mails.push({ to: m.to[0].email, subject: m.subject, text: m.textContent });
      res.writeHead(201, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((r) => brevo.listen(0, '127.0.0.1', r));
  const env = {
    DB_PATH,
    REQUIRE_EMAIL: 'false',
    BREVO_API_KEY: 'xkeysib-teste',
    MAIL_FROM: 'nao-responda@concord.test',
    PUBLIC_URL: 'http://concord.test',
    BREVO_API_URL: `http://127.0.0.1:${(brevo.address() as AddressInfo).port}`,
  };
  // a conta da equipe precisa existir antes de entrar em ADMIN_USERS
  const first = await startServer(env);
  assert.equal((await new Client(first.url).post('/auth/register', { username: 'equipe_kids', password: 'senha-forte-123', birthDate: '1990-01-01' })).status, 200);
  await first.stop();
  server = await startServer({ ...env, ADMIN_USERS: 'equipe_kids' });
  equipe = new Client(server.url);
  equipe.token = (await equipe.post('/auth/login', { username: 'equipe_kids', password: 'senha-forte-123' })).body.token;
});
after(async () => {
  await server.stop();
  brevo.close();
  rmSync(dir, { recursive: true, force: true });
});

function bornYearsAgo(years: number) {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const adult = () => signUp(server, 'adulto', bornYearsAgo(30));
const teen = () => signUp(server, 'teen', bornYearsAgo(16));
const young = () => signUp(server, 'novinho', bornYearsAgo(14));

let mailSeq = 0;
/** O link do último e-mail para `to`, apontando para o servidor de teste. */
function linkFor(to: string, kind: 'confirm' | 'revoke') {
  const m = [...mails].reverse().find((x) => x.to === to) ?? assert.fail(`nenhum e-mail para ${to}`);
  const links = [...m.text.matchAll(/http:\/\/concord\.test(\/api\/guardian\/[A-Za-z0-9-]+\/[A-Za-z0-9_-]+(?:\/revoke)?)/g)].map((x) => x[1]);
  const link = kind === 'revoke' ? links.find((l) => l.endsWith('/revoke')) : links.find((l) => !l.endsWith('/revoke'));
  return `${server.url}${link ?? assert.fail(`sem link de ${kind} no e-mail`)}`;
}

/** Responsável autoriza pelo e-mail: abre a página e clica no botão. */
async function authorize(kid: Client) {
  const email = `responsavel${process.pid}_${++mailSeq}@gmail.com`;
  assert.equal((await kid.post('/me/guardian', { email })).status, 200);
  const url = linkFor(email, 'confirm');
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Autorizar/);
  // só abrir o link não autoriza (antivírus de e-mail abrem links sozinhos)
  assert.equal((await kid.get('/me')).body.guardian.confirmed, false);
  const done = await fetch(`${url}/confirm`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.equal(done.status, 200);
  assert.equal((await kid.get('/me')).body.guardian.confirmed, true);
  return email;
}

async function kidsServer(owner: Client) {
  const res = await owner.post('/servers', { name: 'Galera', kids: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.kids, true);
  const code = (await owner.post(`/servers/${res.body.id}/invites`, {})).body.code as string;
  return { id: res.body.id as string, code };
}

const members = async (c: Client, serverId: string) =>
  ((await c.get(`/servers/${serverId}`)).body.members as { id: string }[]).map((m) => m.id);

describe('criar servidor baixinho', () => {
  it('adulto e conta sem idade não criam; adolescente de 16 cria; de 14 só com responsável', async () => {
    assert.equal((await (await adult()).post('/servers', { name: 'XX', kids: true })).status, 403);
    assert.equal((await (await signUp(server, 'semidade', null)).post('/servers', { name: 'XX', kids: true })).status, 403);
    await kidsServer(await teen());
    const y = await young();
    const blocked = await y.post('/servers', { name: 'XX', kids: true });
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /responsável/);
    await authorize(y);
    await kidsServer(y);
  });

  it('sem gravação nem clipes', async () => {
    const owner = await teen();
    const { id } = await kidsServer(owner);
    const detail = (await owner.get(`/servers/${id}`)).body;
    assert.equal(detail.recording, false);
    assert.equal(detail.highlights, false);
  });
});

describe('entrar num servidor baixinho', () => {
  it('adulto não entra nem com convite; conta sem idade também não', async () => {
    const { code } = await kidsServer(await teen());
    const a = await adult();
    const res = await a.post(`/invites/${code}`);
    assert.equal(res.status, 403);
    assert.match(res.body.error, /13 a 17/);
    assert.equal((await (await signUp(server, 'semidade', null)).post(`/invites/${code}`)).status, 403);
  });

  it('menos de 16 entra só com responsável, que recebe um aviso', async () => {
    const { id, code } = await kidsServer(await teen());
    const y = await young();
    assert.equal((await y.post(`/invites/${code}`)).status, 403);
    const email = await authorize(y);
    const before = mails.filter((m) => m.to === email).length;
    assert.equal((await y.post(`/invites/${code}`)).status, 200);
    assert.ok((await members(y, id)).includes(y.id));
    const notice = mails.filter((m) => m.to === email);
    assert.equal(notice.length, before + 1);
    assert.match(notice.at(-1)!.subject, /entrou no servidor "Galera"/);
  });

  it('o responsável retira a autorização pelo e-mail e o adolescente sai na hora', async () => {
    const owner = await teen();
    const { id, code } = await kidsServer(owner);
    const y = await young();
    const email = await authorize(y);
    // o link do primeiro e-mail (o do pedido) continua valendo depois dos avisos de entrada
    const revoke = linkFor(email, 'revoke');
    assert.equal((await y.post(`/invites/${code}`)).status, 200);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(linkFor(email, 'revoke'), revoke);
    assert.match(await (await fetch(revoke)).text(), /Retirar a autorização/);
    assert.ok((await members(owner, id)).includes(y.id), 'só abrir o link não tira ninguém');
    const done = await fetch(revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '' });
    assert.equal(done.status, 200);
    assert.ok(!(await members(owner, id)).includes(y.id));
    assert.equal((await y.get('/me')).body.guardian, null);
  });

  it('o próprio e-mail não vale como responsável; adulto não cadastra responsável', async () => {
    assert.equal((await (await adult()).post('/me/guardian', { email: 'pai@gmail.com' })).status, 400);
    assert.equal((await (await young()).post('/me/guardian', { email: 'nao-e-email' })).status, 400);
  });

  it('em "Descobrir", servidor baixinho público só aparece para quem pode entrar', async () => {
    const owner = await teen();
    const { id } = await kidsServer(owner);
    assert.equal((await owner.patch(`/servers/${id}`, { public: true })).status, 200);
    const seen = async (c: Client) => ((await c.get('/discover')).body as { id: string }[]).some((s) => s.id === id);
    assert.equal(await seen(await teen()), true);
    assert.equal(await seen(await adult()), false);
    assert.equal((await (await adult()).post(`/servers/${id}/join`)).status, 403);
  });
});

describe('quem deixa de poder sai sozinho', () => {
  it('membro que vira adulto sai; dono que vira adulto passa o servidor para o membro mais antigo', async () => {
    const owner = await teen();
    const { id, code } = await kidsServer(owner);
    const [first, second] = [await teen(), await teen()];
    assert.equal((await first.post(`/invites/${code}`)).status, 200);
    assert.equal((await second.post(`/invites/${code}`)).status, 200);

    const fix = (c: Client) => equipe.post(`/admin/users/${c.id}/birth-date`, { birthDate: bornYearsAgo(19), reason: 'data corrigida pelo suporte' });
    assert.equal((await fix(second)).status, 200);
    assert.ok(!(await members(owner, id)).includes(second.id));

    assert.equal((await fix(owner)).status, 200);
    const detail = (await first.get(`/servers/${id}`)).body;
    assert.equal(detail.server?.ownerId ?? detail.ownerId, first.id);
    assert.ok(!detail.members.some((m: { id: string }) => m.id === owner.id));
  });

  it('servidor sem nenhum adolescente sobrando deixa de ser baixinho', async () => {
    const owner = await teen();
    const { id } = await kidsServer(owner);
    assert.equal((await equipe.post(`/admin/users/${owner.id}/birth-date`, { birthDate: bornYearsAgo(19), reason: 'x' })).status, 200);
    const detail = (await owner.get(`/servers/${id}`)).body;
    assert.equal(detail.server?.kids ?? detail.kids, undefined);
  });
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
async function upload(c: Client, path: string, type = 'image/png') {
  const res = await fetch(`${c.base}/api${path}`, { method: 'POST', headers: { 'content-type': type, authorization: `Bearer ${c.token}` }, body: PNG });
  return { status: res.status, body: (await res.json().catch(() => null)) as { id?: string; error?: string } | null };
}

describe('dentro do servidor baixinho', () => {
  async function scene() {
    const owner = await teen();
    const res = await owner.post('/servers', { name: 'Turma', kids: true, template: 'community' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const detail = (await owner.get(`/servers/${res.body.id}`)).body;
    const geral = detail.channels.find((c: { name: string }) => c.name === 'geral').id as string;
    const forum = detail.channels.find((c: { type: string }) => c.type === 'forum').id as string;
    return { owner, serverId: res.body.id as string, geral, forum };
  }

  it('texto livre, mas sem link, telefone, contato de fora e palavrão (também na edição)', async () => {
    const { owner, geral } = await scene();
    assert.equal((await owner.post(`/channels/${geral}/messages`, { content: 'bora jogar mais tarde?' })).status, 200);
    for (const bad of ['olha esse site.com', 'me chama no zap', '11 98765 4321', 'que porra']) {
      const res = await owner.post(`/channels/${geral}/messages`, { content: bad });
      assert.equal(res.status, 400, bad);
    }
    const msg = (await owner.post(`/channels/${geral}/messages`, { content: 'oi' })).body;
    assert.equal((await owner.patch(`/messages/${msg.id}`, { content: 'passa teu insta' })).status, 400);
  });

  it('o fórum passa pelo mesmo filtro', async () => {
    const { owner, forum } = await scene();
    assert.equal((await owner.post(`/channels/${forum}/posts`, { title: 'Ideia legal', content: 'vamos fazer um torneio' })).status, 200);
    assert.equal((await owner.post(`/channels/${forum}/posts`, { title: 'Meu canal', content: 'entra em youtube.com/x' })).status, 400);
  });

  it('sem imagens, sons, stickers e figurinhas próprias; as figurinhas do Concord passam', async () => {
    const { owner, serverId, geral } = await scene();
    const file = await upload(owner, '/attachments?name=a.png');
    assert.equal(file.status, 200);
    assert.equal((await owner.post(`/channels/${geral}/messages`, { content: '', attachments: [file.body!.id] })).status, 403);
    assert.equal((await upload(owner, `/servers/${serverId}/stickers?name=meu`)).status, 403);
    assert.equal((await upload(owner, `/servers/${serverId}/sounds?name=som`, 'audio/mpeg')).status, 403);
    assert.equal((await owner.post(`/channels/${geral}/sticker-messages`, { stickerId: 'qualquer-pack' })).status, 403);
    const gg = await owner.post(`/channels/${geral}/sticker-messages`, { stickerId: 'preset:gg' });
    assert.equal(gg.status, 200, JSON.stringify(gg.body));
    assert.equal(gg.body.data.preset, 'gg');
    // as de arma ficam de fora aqui
    assert.equal((await owner.post(`/channels/${geral}/sticker-messages`, { stickerId: 'preset:sniper' })).status, 403);
  });

  it('fora do servidor baixinho nada disso muda', async () => {
    const a = await adult();
    const s = (await a.post('/servers', { name: 'Normal' })).body.id as string;
    const geral = (await a.get(`/servers/${s}`)).body.channels.find((c: { name: string }) => c.name === 'geral').id as string;
    assert.equal((await a.post(`/channels/${geral}/messages`, { content: 'olha esse site.com' })).status, 200);
  });
});

describe('foto e capa de quem é menor', () => {
  it('não envia imagem, escolhe da galeria; adulto continua enviando', async () => {
    const t = await teen();
    assert.equal((await upload(t, '/me/avatar')).status, 403);
    assert.equal((await upload(t, '/me/banner')).status, 403);
    assert.equal((await upload(t, '/me/profile-bg')).status, 403);
    // fundo do mini perfil e logo de patch também são imagem que os outros veem
    assert.equal((await upload(t, '/me/card-bg')).status, 403);
    assert.equal((await upload(t, '/me/patch-image')).status, 403);
    assert.equal((await t.put('/me/avatar-preset', { id: 'sniper' })).status, 400);
    const ok = await t.put('/me/avatar-preset', { id: 'dragon' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.avatarUrl, '/avatar-presets/dragon.svg');
    assert.equal((await upload(await adult(), '/me/avatar')).status, 200);
  });
});

describe('o resto do servidor baixinho segue as mesmas regras', () => {
  async function scene() {
    const owner = await teen();
    const { id, code } = await kidsServer(owner);
    const detail = (await owner.get(`/servers/${id}`)).body;
    const text = detail.channels.find((c: { type: string }) => c.type === 'text').id as string;
    const voice = detail.channels.find((c: { type: string }) => c.type === 'voice').id as string;
    return { owner, id, code, text, voice };
  }
  const PHONE = 'me chama 11 98765 4321';

  it('nome, descrição, canais, categorias, cargos e apelidos passam pelo filtro', async () => {
    const { owner, id, text } = await scene();
    assert.equal((await owner.post('/servers', { name: 'site.com', kids: true })).status, 400, 'nome na criação');
    assert.equal((await owner.patch(`/servers/${id}`, { description: PHONE })).status, 400);
    assert.equal((await owner.patch(`/servers/${id}`, { name: 'que porra' })).status, 400);
    assert.equal((await owner.patch(`/servers/${id}`, { description: 'turma do 9º ano' })).status, 200);
    assert.equal((await owner.post(`/servers/${id}/channels`, { name: 'geral2', topic: 'entra em site.com' })).status, 400);
    assert.equal((await owner.patch(`/channels/${text}`, { topic: PHONE })).status, 400);
    assert.equal((await owner.patch(`/channels/${text}`, { topic: 'só conversa boa' })).status, 200);
    assert.equal((await owner.post(`/servers/${id}/categories`, { name: 'passa teu insta' })).status, 400);
    assert.equal((await owner.post(`/servers/${id}/roles`, { name: 'porra' })).status, 400);
    assert.equal((await owner.put(`/servers/${id}/members/@me/nickname`, { nickname: '11987654321' })).status, 400);
    assert.equal((await owner.put(`/servers/${id}/members/@me/nickname`, { nickname: 'Capitã' })).status, 200);
    const patch = (text: string) => ({ patch: { shape: 'circle', bg: '#000000', border: '#ffffff', fg: '#ffffff', text } });
    assert.equal((await owner.post(`/servers/${id}/patches`, patch('porra'))).status, 400);
    assert.equal((await owner.post(`/servers/${id}/patches`, patch('Time A'))).status, 200);
  });

  it('o código compartilhado na sala de voz também', async () => {
    const { owner, voice } = await scene();
    const socket: Socket = io(server.url, { auth: { token: owner.token }, transports: ['websocket'], forceNew: true, reconnection: false, timeout: 5000 });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      const joined = await new Promise<{ ok: boolean }>((r) => socket.emit('voice:join', { channelId: voice }, r));
      assert.ok(joined.ok);
      assert.equal((await owner.post('/voice/clip', { text: 'entra em site.com' })).status, 400);
      assert.equal((await owner.post('/voice/clip', { text: 'ABC123' })).status, 200);
    } finally {
      socket.close();
    }
  });

  it('sem webhook: ninguém de fora fala com os adolescentes por um link', async () => {
    const { owner, text } = await scene();
    assert.equal((await owner.post(`/channels/${text}/webhooks`, { name: 'Bot' })).status, 403);
  });

  it('sem feed de clipes, mesmo onde os clipes estão liberados', async () => {
    const { owner, id } = await scene();
    assert.equal((await owner.get(`/servers/${id}`)).body.highlights, false);
    const res = await fetch(`${server.url}/api/servers/${id}/highlights`, { method: 'POST', headers: { 'content-type': 'video/mp4', authorization: `Bearer ${owner.token}` }, body: PNG });
    assert.equal(res.status, 403);
  });
});

describe('Mecenato é só para maiores de 18', () => {
  const terms = { durationDays: 7, cooldownHours: 1, tieClause: false, acceptTerms: true };
  it('adulto não convida menor, menor não convida ninguém', async () => {
    const a = await adult();
    const t = await teen();
    for (const c of [a, t]) assert.equal((await equipe.post(`/admin/users/${c.id}/mecenato`, { on: true })).status, 200);
    const sid = (await a.post('/servers', { name: 'Do adulto' })).body.id;
    const invite = await a.post('/contracts', { ...terms, username: t.username, serverIds: [sid] });
    assert.equal(invite.status, 409);
    // a resposta não conta a idade de ninguém
    assert.doesNotMatch(invite.body.error, /idade|18|menor/i);
    const own = (await t.post('/servers', { name: 'Do menor' })).body.id;
    assert.equal((await t.post('/contracts', { ...terms, username: a.username, serverIds: [own] })).status, 403);
  });
});

describe('conversa privada com menor', () => {
  it('passa pelo filtro do baixinho, também na edição; entre adultos nada muda', async () => {
    const t1 = await teen();
    const t2 = await teen();
    const sid = (await t1.post('/servers', { name: 'Escola' })).body.id as string;
    await t2.post(`/invites/${(await t1.post(`/servers/${sid}/invites`, {})).body.code}`);
    const dm = (await t1.post('/dms', { userId: t2.id })).body.id as string;
    assert.equal((await t1.post(`/dms/${dm}/messages`, { content: 'me chama no zap 11 98765 4321' })).status, 400);
    const ok = await t1.post(`/dms/${dm}/messages`, { content: 'bora jogar?' });
    assert.equal(ok.status, 200);
    assert.equal((await t1.patch(`/dm-messages/${ok.body.id}`, { content: 'entra em site.com' })).status, 400);
    const [a1, a2] = [await adult(), await adult()];
    const s2 = (await a1.post('/servers', { name: 'Trampo' })).body.id as string;
    await a2.post(`/invites/${(await a1.post(`/servers/${s2}/invites`, {})).body.code}`);
    const dm2 = (await a1.post('/dms', { userId: a2.id })).body.id as string;
    assert.equal((await a1.post(`/dms/${dm2}/messages`, { content: 'olha site.com' })).status, 200);
  });
});

describe('patch com imagem e menor', () => {
  it('menor não resgata presente com imagem nem põe imagem de servidor no perfil', async () => {
    const a = await adult();
    const t = await teen();
    const sid = (await a.post('/servers', { name: 'Guilda' })).body.id as string;
    await t.post(`/invites/${(await a.post(`/servers/${sid}/invites`, {})).body.code}`);
    const img = (await upload(a, '/me/patch-image')) as { status: number; body: { url?: string } | null };
    assert.equal(img.status, 200);
    const patch = { id: 'logo', shape: 'circle', bg: '#000000', border: '#ffffff', fg: '#ffffff', text: 'Guilda', image: img.body!.url };
    // patch do servidor com a imagem do adulto
    assert.equal((await a.post(`/servers/${sid}/patches`, { patch })).status, 200);
    const saved = await t.patch('/me/style', { patches: [patch] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.patches[0].image, undefined);
    // presente com imagem
    assert.equal((await a.patch('/me/style', { patches: [patch] })).status, 200);
    const drop = await a.post('/me/drops', { serverId: sid, patchId: 'logo' });
    assert.equal(drop.status, 200, JSON.stringify(drop.body));
    assert.equal((await t.post(`/drops/${drop.body.code}/claim`)).status, 403);
    assert.equal((await (await adult()).post(`/drops/${drop.body.code}/claim`)).status, 200);
  });
});

describe('a equipe corrige a data de um adulto para menor', () => {
  it('as imagens enviadas saem do perfil e o contrato de Mecenato acaba', async () => {
    const [a, b] = [await adult(), await adult()];
    for (const c of [a, b]) await equipe.post(`/admin/users/${c.id}/mecenato`, { on: true });
    assert.equal((await upload(b, '/me/card-bg')).status, 200);
    const img = (await upload(b, '/me/patch-image')) as { body: { url?: string } | null };
    const patch = { id: 'p1', shape: 'circle', bg: '#000000', border: '#ffffff', fg: '#ffffff', text: 'Eu', image: img.body!.url };
    assert.equal((await b.patch('/me/style', { patches: [patch] })).body.patches[0].image, img.body!.url);
    const sid = (await a.post('/servers', { name: 'Contrato' })).body.id as string;
    const terms = { durationDays: 7, cooldownHours: 1, tieClause: false, acceptTerms: true };
    const c = await a.post('/contracts', { ...terms, username: b.username, serverIds: [sid] });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal((await b.post(`/contracts/${c.body.id}/accept`, { acceptTerms: true })).status, 200);
    assert.equal((await equipe.post(`/admin/users/${b.id}/birth-date`, { birthDate: bornYearsAgo(15), reason: 'documento' })).status, 200);
    const me = (await b.get('/me')).body;
    assert.equal(me.ageBand, 'minor');
    assert.equal(me.cardBgUrl, null);
    assert.equal(me.patches[0].image, undefined);
    assert.equal(me.patches[0].text, 'Eu');
    assert.equal((await a.get('/contracts/me')).body.current, null);
  });
});
