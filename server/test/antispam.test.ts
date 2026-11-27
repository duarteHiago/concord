// Antispam do servidor: vem ligado (o dono pode desligar); quem dispara mensagens vai para a quarentena (lê, mas não
// escreve), o disparo some, a moderação é avisada e pode liberar. Dono, moderação e cargos isentos ficam de fora.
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

async function setup(antispam: Record<string, unknown> | null = { enabled: true, sensitivity: 'normal', quarantineMinutes: 0, exemptRoleIds: [] }) {
  const owner = await signUp(server, 'dono');
  const created = await owner.post('/servers', { name: 'Antispam' });
  const serverId = created.body.id as string;
  const invite = await owner.post(`/servers/${serverId}/invites`, {});
  const member = await signUp(server, 'membro');
  assert.equal((await member.post(`/invites/${invite.body.code}`)).status, 200);
  const detail = (await owner.get(`/servers/${serverId}`)).body;
  const text = detail.channels.filter((c: { type: string }) => c.type === 'text').map((c: { id: string }) => c.id) as string[];
  if (antispam) assert.equal((await owner.put(`/servers/${serverId}/antispam`, antispam)).status, 200);
  return { owner, member, serverId, text };
}

describe('antispam', () => {
  it('vem ligado em servidor novo, e desligado não põe ninguém na quarentena', async () => {
    const { owner, member, serverId, text } = await setup(null);
    assert.equal((await owner.get(`/servers/${serverId}/antispam`)).body.enabled, true);
    assert.equal((await owner.put(`/servers/${serverId}/antispam`, { enabled: false, sensitivity: 'normal', quarantineMinutes: 0, exemptRoleIds: [] })).status, 200);
    for (let i = 0; i < 8; i++) assert.equal((await member.post(`/channels/${text[0]}/messages`, { content: `oi ${i}` })).status, 200);
    assert.deepEqual((await owner.get(`/servers/${serverId}/quarantine`)).body, []);
  });

  it('a mesma mensagem em vários canais vai para a quarentena, some e avisa a moderação', async () => {
    const { owner, member, serverId, text } = await setup();
    assert.ok(text.length >= 2);
    const os = await connect(owner);
    const ms = await connect(member);
    const caught = next<{ userId: string; reason: string; deleted: number }>(os, 'antispam:caught');
    const quarantined = next<{ serverId: string; reason: string }>(ms, 'antispam:quarantined');
    const golpe = 'Ganhe nitro grátis aqui: https://exemplo.com/premio';
    // na sensibilidade normal, a 4ª vez do mesmo texto em 1 minuto pega; depois disso a pessoa nem consegue mandar
    const sent: string[] = [];
    for (const ch of [text[0], text[1], text[0], text[1], text[0]]) {
      const r = await member.post(`/channels/${ch}/messages`, { content: golpe });
      if (r.status === 200) sent.push(r.body.id);
    }
    const c = await caught;
    assert.equal(c.userId, member.id);
    assert.match(c.reason, /mesma mensagem/);
    assert.equal((await quarantined).serverId, serverId);

    // as mensagens do disparo sumiram
    const feed = (await owner.get(`/channels/${text[0]}/messages`)).body as { id: string }[];
    for (const id of sent) assert.ok(!feed.some((m) => m.id === id));

    // na quarentena: continua vendo o canal, mas não escreve
    assert.equal((await member.get(`/channels/${text[0]}/messages`)).status, 200);
    assert.equal((await member.post(`/channels/${text[0]}/messages`, { content: 'oi' })).status, 403);

    // a moderação vê a lista e libera; a pessoa volta a escrever
    const list = (await owner.get(`/servers/${serverId}/quarantine`)).body as { userId: string; reason: string }[];
    assert.equal(list[0].userId, member.id);
    assert.equal((await member.get(`/servers/${serverId}/quarantine`)).status, 403);
    const released = next(ms, 'antispam:released');
    assert.equal((await owner.del(`/servers/${serverId}/quarantine/${member.id}`)).status, 200);
    await released;
    assert.equal((await member.post(`/channels/${text[0]}/messages`, { content: 'voltei' })).status, 200);
    os.disconnect();
    ms.disconnect();
  });

  it('o dono e os cargos isentos ficam de fora', async () => {
    const { owner, member, serverId, text } = await setup();
    const role = await owner.post(`/servers/${serverId}/roles`, { name: 'Divulgação' });
    assert.equal(role.status, 200);
    const roleId = role.body.id as string;
    assert.equal((await owner.put(`/servers/${serverId}/members/${member.id}/roles`, { roleIds: [roleId] })).status, 200);
    assert.equal(
      (await owner.put(`/servers/${serverId}/antispam`, { enabled: true, sensitivity: 'high', quarantineMinutes: 10, exemptRoleIds: [roleId] })).status,
      200,
    );
    for (const c of [owner, member]) {
      for (let i = 0; i < 6; i++) assert.equal((await c.post(`/channels/${text[0]}/messages`, { content: 'mesma coisa de novo' })).status, 200);
    }
    assert.deepEqual((await owner.get(`/servers/${serverId}/quarantine`)).body, []);
  });

  it('só quem gerencia o servidor mexe no antispam, com valores válidos', async () => {
    const { owner, member, serverId } = await setup(null);
    assert.equal((await member.put(`/servers/${serverId}/antispam`, { enabled: true, sensitivity: 'normal', quarantineMinutes: 0 })).status, 403);
    assert.equal((await owner.put(`/servers/${serverId}/antispam`, { enabled: true, sensitivity: 'turbo', quarantineMinutes: 0 })).status, 400);
    assert.equal((await owner.put(`/servers/${serverId}/antispam`, { enabled: true, sensitivity: 'low', quarantineMinutes: 7 })).status, 400);
  });
});
