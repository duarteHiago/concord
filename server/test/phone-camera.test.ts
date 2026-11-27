// Câmera do celular na call do PC: o celular da conta só entra se a conta está numa sala e pode transmitir; ligar
// aparece para a sala; sair da sala desliga o celular junto.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { io, type Socket } from 'socket.io-client';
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

const next = <T>(s: Socket, event: string) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`não chegou: ${event}`)), 5000);
    s.once(event, (d: T) => {
      clearTimeout(timer);
      resolve(d);
    });
  });
const join = (s: Socket, channelId: string) => new Promise<{ ok: boolean }>((resolve) => s.emit('voice:join', { channelId }, resolve));

function stateOf(s: Socket, userId: string, want: { phoneCamera: boolean }) {
  return new Promise<void>((resolve) => {
    const on = (d: { states: { userId: string; phoneCamera: boolean }[] }) => {
      if (d.states.find((x) => x.userId === userId)?.phoneCamera === want.phoneCamera) {
        s.off('voice:states', on);
        resolve();
      }
    };
    s.on('voice:states', on);
  });
}

async function setup() {
  const owner = await signUp(server, 'camdono');
  const created = await owner.post('/servers', { name: 'Câmera' });
  const invite = await owner.post(`/servers/${created.body.id}/invites`, {});
  const member = await signUp(server, 'cammembro');
  assert.equal((await member.post(`/invites/${invite.body.code}`)).status, 200);
  const detail = (await owner.get(`/servers/${created.body.id}`)).body;
  const room = detail.channels.find((c: { type: string }) => c.type === 'voice').id as string;
  return { owner, member, room };
}

describe('câmera do celular', () => {
  it('sem estar numa sala, o celular não entra', async () => {
    const { member } = await setup();
    assert.equal((await member.post('/me/voice/phone-camera')).status, 409);
  });

  it('entra na sala da conta, aparece ligada e desliga quando a conta sai', async () => {
    const { member, room } = await setup();
    const pc = await connect(member);
    const phone = await connect(member);
    assert.equal((await join(pc, room)).ok, true);

    const r = await member.post('/me/voice/phone-camera');
    assert.equal(r.status, 200);
    assert.equal(r.body.channelId, room);
    assert.ok(r.body.token);

    const on = stateOf(pc, member.id, { phoneCamera: true });
    phone.emit('voice:phone-camera', { on: true });
    await on;

    // saiu da sala no PC: o celular recebe o aviso para desligar
    const stop = next<{ reason: string }>(phone, 'voice:phone-camera-stop');
    pc.emit('voice:leave');
    assert.match((await stop).reason, /call/);
    pc.disconnect();
    phone.disconnect();
  });

  it('na plateia do palco não dá para ligar a câmera do celular', async () => {
    const { owner, member, room } = await setup();
    assert.equal((await owner.patch(`/channels/${room}`, { stage: true })).status, 200);
    const pc = await connect(member);
    assert.equal((await join(pc, room)).ok, true);
    assert.equal((await member.post('/me/voice/phone-camera')).status, 403);
    pc.disconnect();
  });
});
