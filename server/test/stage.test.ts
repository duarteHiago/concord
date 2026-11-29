// Palco (sala de voz em modo apresentação): quem chega fica na plateia, sem poder falar; levanta a mão; a
// moderação chama ao palco, tira e silencia todos; desligar o modo devolve a sala ao normal.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { io, type Socket } from 'socket.io-client';
import { P, has } from '../../shared/permissions.ts';
import { signUp, startServer, type Client, type TestServer } from './helpers.ts';

let server: TestServer;
before(async () => {
  server = await startServer();
});
after(() => server.stop());

async function connect(c: Client) {
  const socket: Socket = io(server.url, { auth: { token: c.token }, transports: ['websocket'], forceNew: true, reconnection: false, timeout: 5000 });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return socket;
}

type Ack = { ok: boolean; error?: string; stage?: string | null };
const emit = (s: Socket, event: string, data: unknown = {}) => new Promise<Ack>((resolve) => s.emit(event, data, resolve));
const next = <T>(s: Socket, event: string) => new Promise<T>((resolve) => s.once(event, resolve));

type State = { userId: string; muted: boolean; stage: string | null; hand: boolean };
/** Espera um estado da sala em que a pessoa esteja como pedido (os anteriores podem chegar atrasados). */
function stateOf(s: Socket, userId: string, want: Partial<State>) {
  return new Promise<void>((resolve) => {
    const on = (d: { states: State[] }) => {
      const v = d.states.find((x) => x.userId === userId);
      if (v && Object.entries(want).every(([k, val]) => v[k as keyof State] === val)) {
        s.off('voice:states', on);
        resolve();
      }
    };
    s.on('voice:states', on);
  });
}

async function setup() {
  const owner = await signUp(server, 'palco');
  const created = await owner.post('/servers', { name: 'Apresentação' });
  const invite = await owner.post(`/servers/${created.body.id}/invites`, {});
  const member = await signUp(server, 'plateia');
  assert.equal((await member.post(`/invites/${invite.body.code}`)).status, 200);
  const detail = (await owner.get(`/servers/${created.body.id}`)).body;
  const room = detail.channels.find((c: { type: string }) => c.type === 'voice').id as string;
  assert.equal((await owner.patch(`/channels/${room}`, { stage: true })).status, 200);
  return { owner, member, serverId: created.body.id as string, room };
}

describe('palco (modo apresentação)', () => {
  it('a sala mostra que está em modo apresentação, e só quem gerencia canais liga', async () => {
    const { owner, member, serverId, room } = await setup();
    const channel = (await member.get(`/servers/${serverId}`)).body.channels.find((c: { id: string }) => c.id === room);
    assert.equal(channel.stage, true);
    assert.equal((await member.patch(`/channels/${room}`, { stage: false })).status, 403);
    assert.equal((await owner.patch(`/channels/${room}`, { stage: false })).status, 200);
  });

  it('quem chega fica na plateia, levanta a mão, sobe ao palco e desce', async () => {
    const { owner, member, room } = await setup();
    const os = await connect(owner);
    const ms = await connect(member);
    assert.equal((await emit(os, 'voice:join', { channelId: room })).stage, 'host');
    // na entrada o servidor já manda o papel (e acerta o LiveKit); espera esse aviso para não confundir com os próximos
    const entered = next(ms, 'voice:stage');
    assert.equal((await emit(ms, 'voice:join', { channelId: room })).stage, 'audience');
    await entered;

    // na plateia, o app não consegue se marcar como falando
    const stillMuted = stateOf(ms, member.id, { muted: true, stage: 'audience' });
    ms.emit('voice:update', { muted: false });
    await stillMuted;

    // levantar a mão avisa quem modera
    const raised = next<{ userId: string }>(os, 'stage:hand-raised');
    const handUp = stateOf(os, member.id, { hand: true });
    assert.equal((await emit(ms, 'stage:hand', { raised: true })).ok, true);
    assert.equal((await raised).userId, member.id);
    await handUp;

    // a plateia não chama ninguém ao palco
    assert.equal((await emit(ms, 'stage:set', { userId: member.id, onStage: true })).ok, false);

    // a moderação chama: o app da pessoa recebe a permissão de falar e a mão baixa
    const promoted = next<{ stage: string; permissions: number; promoted: boolean }>(ms, 'voice:stage');
    const onStage = stateOf(os, member.id, { stage: 'speaker', hand: false });
    assert.equal((await emit(os, 'stage:set', { userId: member.id, onStage: true })).ok, true);
    const p = await promoted;
    assert.equal(p.stage, 'speaker');
    assert.equal(p.promoted, true);
    assert.ok(has(p.permissions, P.SPEAK));
    await onStage;

    // falar no palco aparece para a sala; silenciar todos desliga
    const talking = stateOf(os, member.id, { muted: false });
    ms.emit('voice:update', { muted: false });
    await talking;
    const mutedAll = next(ms, 'stage:muted');
    assert.equal((await emit(ms, 'stage:mute-all')).ok, false);
    assert.equal((await emit(os, 'stage:mute-all')).ok, true);
    await mutedAll;

    // a própria pessoa desce do palco
    const down = next<{ stage: string; permissions: number }>(ms, 'voice:stage');
    assert.equal((await emit(ms, 'stage:set', { userId: member.id, onStage: false })).ok, true);
    const d = await down;
    assert.equal(d.stage, 'audience');
    assert.ok(!has(d.permissions, P.SPEAK));
    os.disconnect();
    ms.disconnect();
  });

  it('desligar o modo apresentação devolve a voz para quem está na sala', async () => {
    const { owner, member, room } = await setup();
    const ms = await connect(member);
    const entered = next(ms, 'voice:stage');
    assert.equal((await emit(ms, 'voice:join', { channelId: room })).stage, 'audience');
    await entered;
    const back = next<{ stage: string | null; permissions: number }>(ms, 'voice:stage');
    assert.equal((await owner.patch(`/channels/${room}`, { stage: false })).status, 200);
    const b = await back;
    assert.equal(b.stage, null);
    assert.ok(has(b.permissions, P.SPEAK));
    ms.disconnect();
  });
});
