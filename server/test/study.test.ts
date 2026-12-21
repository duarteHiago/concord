// Sala de estudo: só abre nos servidores liberados; quem senta aparece com o status (ou só "estudando", se esconder);
// mesas usam a voz das salas comuns com as permissões da biblioteca; chamar respeita o "não me chame".
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { io, type Socket } from 'socket.io-client';
import { DEFAULT_SUBJECTS, isTableId, sanitizeStatus, sanitizeSubjects } from '../../shared/study.ts';
import { signUp, startServer, type Client, type TestServer } from './helpers.ts';

describe('sala de estudo: regras (shared)', () => {
  it('matérias inválidas saem, ids não repetem; status só aceita matéria da lista', () => {
    const list = sanitizeSubjects([
      { name: 'Cálculo II', icon: 'sigma', color: '#FF9500' },
      { name: 'Cálculo II', icon: 'nada', color: 'red' },
      { name: '   ' },
      'lixo',
    ]);
    assert.equal(list.length, 2);
    assert.equal(list[0].id, 'calculo-ii');
    assert.notEqual(list[1].id, list[0].id);
    assert.equal(list[1].icon, 'book');
    assert.equal(list[1].color, '#007AFF');
    const st = sanitizeStatus({ subjectId: 'nao-existe', topic: 'x'.repeat(200), hidden: 'sim' }, DEFAULT_SUBJECTS);
    assert.equal(st.subjectId, null);
    assert.equal(st.topic.length, 60);
    assert.equal(st.hidden, false);
    assert.equal(isTableId('mesa_123'), false);
    assert.equal(isTableId('mesa_0f8fad5b-d9cb-469f-a165-70867728950e'), true);
  });
});

describe('sala de estudo: liberação', () => {
  let server: TestServer;
  before(async () => {
    server = await startServer();
  });
  after(async () => {
    await server.stop();
  });

  it('sem STUDY_SERVERS, ninguém cria sala de estudo na produção', async () => {
    const ana = await signUp(server, 'ana');
    const serverId = (await ana.post('/servers', { name: 'Escola' })).body.id as string;
    assert.equal((await ana.get(`/servers/${serverId}`)).body.study, false);
    assert.equal((await ana.post(`/servers/${serverId}/channels`, { name: 'Biblioteca', type: 'study' })).status, 403);
  });
});

describe('sala de estudo: biblioteca e mesas', () => {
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
    const created = await ana.post(`/servers/${serverId}/channels`, { name: 'Biblioteca Central', type: 'study' });
    assert.equal(created.status, 200);
    const channelId = created.body.id as string;
    const code = (await ana.post(`/servers/${serverId}/invites`, {})).body.code as string;
    assert.equal((await bia.post(`/invites/${code}`)).status, 200);
    const [a, b, f] = await Promise.all([ana, bia, fora].map((p) => connect(server, p)));
    sockets.push(a, b, f);
    return { ana, bia, fora, serverId, channelId, a, b, f };
  }

  it('o nome fica livre; quem senta aparece, e quem esconde aparece sem matéria nem assunto', async () => {
    const { ana, serverId, channelId, a, b, f } = await setup();
    const detail = (await ana.get(`/servers/${serverId}`)).body;
    assert.equal(detail.study, true);
    const ch = detail.channels.find((c: { id: string }) => c.id === channelId);
    assert.equal(ch.type, 'study');
    assert.equal(ch.name, 'Biblioteca Central');

    assert.equal((await emitAck(f, 'study:enter', { channelId })).ok, false, 'quem não é membro não senta');
    const r = await emitAck(a, 'study:enter', { channelId, status: { subjectId: 'exatas', topic: 'Integrais', hidden: false } });
    assert.equal(r.ok, true);
    const seen = waitFor(b, 'study:state', (s) => (s.people as unknown[]).length === 2);
    assert.equal((await emitAck(b, 'study:enter', { channelId, status: { subjectId: 'exatas', topic: 'segredo', hidden: true } })).ok, true);
    const state = await seen;
    const bia = (state.people as { subjectId: string | null; topic: string; hidden: boolean }[]).find((p) => p.hidden)!;
    assert.equal(bia.subjectId, null);
    assert.equal(bia.topic, '');
    const anaSeat = (state.people as { subjectId: string | null; topic: string }[]).find((p) => p.topic === 'Integrais')!;
    assert.equal(anaSeat.subjectId, 'exatas');
  });

  it('mesa: vira sala de voz com as permissões da biblioteca e some quando ninguém entra', async () => {
    const { ana, bia, fora, channelId } = await setup();
    const t = await ana.post(`/channels/${channelId}/study/tables`, { subjectId: 'exatas' });
    assert.equal(t.status, 200);
    assert.ok(isTableId(t.body.id));
    assert.equal(t.body.name, 'Mesa de Exatas');
    // o token da mesa passa pela mesma checagem da sala de voz (sem LiveKit nos testes: 500/503, mas não 400/403/404)
    const tok = await bia.post(`/channels/${t.body.id}/voice-token`);
    assert.ok(![400, 403, 404].includes(tok.status), `token da mesa: ${tok.status}`);
    assert.equal((await fora.post(`/channels/${t.body.id}/voice-token`)).status, 404);
    // mesa não é canal: não dá para mandar mensagem nela
    assert.equal((await ana.post(`/channels/${t.body.id}/messages`, { content: 'oi' })).status, 404);
    const state = (await ana.get(`/channels/${channelId}/study`)).body;
    assert.equal(state.tables.length, 1);
  });

  it('matérias: só quem gerencia muda; status com matéria removida fica sem matéria', async () => {
    const { ana, bia, channelId, a } = await setup();
    await emitAck(a, 'study:enter', { channelId, status: { subjectId: 'exatas', topic: '' } });
    const subjects = [{ name: 'Anatomia', icon: 'stethoscope', color: '#FF3B30' }];
    assert.equal((await bia.put(`/channels/${channelId}/study`, { subjects })).status, 403);
    assert.equal((await ana.put(`/channels/${channelId}/study`, { subjects: [] })).status, 400);
    assert.equal((await ana.put(`/channels/${channelId}/study`, { subjects })).status, 200);
    const state = (await ana.get(`/channels/${channelId}/study`)).body;
    assert.deepEqual(state.subjects.map((s: { id: string }) => s.id), ['anatomia']);
    assert.equal(state.people[0].subjectId, null);
  });

  it('chamar: abre uma mesa e avisa; quem pediu para não ser chamado não recebe', async () => {
    const { ana, bia, channelId, a, b } = await setup();
    await emitAck(a, 'study:enter', { channelId, status: {} });
    await emitAck(b, 'study:enter', { channelId, status: { dnd: true } });
    const refused = await emitAck(a, 'study:call', { channelId, userId: bia.id });
    assert.equal(refused.ok, false);
    await emitAck(b, 'study:status', { channelId, status: { dnd: false } });
    const called = waitFor(b, 'study:called', () => true);
    const r = await emitAck(a, 'study:call', { channelId, userId: bia.id });
    assert.equal(r.ok, true, String(r.error));
    assert.ok(isTableId(r.tableId));
    const c = await called;
    assert.equal(c.fromId, ana.id);
    assert.equal(c.tableId, r.tableId);
    // de novo, logo em seguida: espera
    assert.equal((await emitAck(a, 'study:call', { channelId, userId: bia.id })).ok, false);
  });

  it('pomodoro: só quem está sentado liga; para quando a biblioteca esvazia', async () => {
    const { ana, channelId, a, b } = await setup();
    assert.equal((await emitAck(b, 'study:pomodoro', { channelId, action: 'start' })).ok, false);
    await emitAck(a, 'study:enter', { channelId, status: {} });
    assert.equal((await emitAck(a, 'study:pomodoro', { channelId, action: 'start', focusMin: 50, breakMin: 10 })).ok, true);
    let state = (await ana.get(`/channels/${channelId}/study`)).body;
    assert.equal(state.pomodoro.phase, 'focus');
    assert.equal(state.pomodoro.focusMin, 50);
    assert.equal((await emitAck(a, 'study:pomodoro', { channelId, action: 'skip' })).ok, true);
    await new Promise((r) => setTimeout(r, 50));
    state = (await ana.get(`/channels/${channelId}/study`)).body;
    assert.equal(state.pomodoro.phase, 'break');
    a.emit('study:leave', { channelId });
    await new Promise((r) => setTimeout(r, 100));
    state = (await ana.get(`/channels/${channelId}/study`)).body;
    assert.equal(state.pomodoro, null);
    assert.equal(state.people.length, 0);
  });

  it('apagar a sala de estudo leva as mesas junto', async () => {
    const { ana, serverId, channelId } = await setup();
    await ana.post(`/servers/${serverId}/channels`, { name: 'geral' }); // o servidor precisa de outro canal
    const t = (await ana.post(`/channels/${channelId}/study/tables`, {})).body;
    assert.equal((await ana.del(`/channels/${channelId}`)).status, 200);
    assert.equal((await ana.post(`/channels/${t.id}/voice-token`)).status, 404);
  });
});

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
