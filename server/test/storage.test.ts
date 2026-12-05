// Espaço do servidor: a cota (os anexos mais antigos saem para caber os novos), o prazo (o ciclo tira o que venceu,
// e a mensagem fica com o aviso), a carência dos arquivos de antes da regra, a aba do dono e a cota da equipe.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import { Client, signUp, startServer, type TestServer } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'concord-storage-'));
const DB_PATH = join(dir, 'concord.db');
let server: TestServer;
let equipe: Client;
const env = { DB_PATH, STORAGE_QUOTA_MB: '1', STORAGE_SWEEP_MS: '300' };

before(async () => {
  const first = await startServer(env);
  assert.equal((await new Client(first.url).post('/auth/register', { username: 'equipe_espaco', password: 'senha-forte-123', birthDate: '1990-01-01' })).status, 200);
  await first.stop();
  server = await startServer({ ...env, ADMIN_USERS: 'equipe_espaco' });
  equipe = new Client(server.url);
  equipe.token = (await equipe.post('/auth/login', { username: 'equipe_espaco', password: 'senha-forte-123' })).body.token;
});
after(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function scene() {
  const owner = await signUp(server, 'dono');
  const id = (await owner.post('/servers', { name: 'Arquivos' })).body.id as string;
  const geral = (await owner.get(`/servers/${id}`)).body.channels.find((c: { name: string }) => c.name === 'geral').id as string;
  return { owner, serverId: id, geral };
}

/** Manda uma mensagem com um arquivo de `kb` KB; devolve a mensagem (ou o erro). */
async function sendFile(c: Client, channelId: string, kb: number) {
  const up = await fetch(`${c.base}/api/attachments?name=dado.zip`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${c.token}` },
    body: randomBytes(kb * 1024),
  });
  assert.equal(up.status, 200);
  const file = (await up.json()) as { id: string };
  return c.post(`/channels/${channelId}/messages`, { content: `arquivo de ${kb} KB`, attachments: [file.id] });
}

const attachmentsOf = async (c: Client, channelId: string) =>
  ((await c.get(`/channels/${channelId}/messages`)).body as { id: string; attachments: { expired?: boolean; url: string }[] }[]).flatMap((m) =>
    m.attachments.map((a) => ({ message: m.id, ...a })),
  );

describe('cota do servidor', () => {
  it('os anexos mais antigos saem para caber os novos; a mensagem fica', async () => {
    const { owner, serverId, geral } = await scene();
    const first = (await sendFile(owner, geral, 400)).body.id as string;
    assert.equal((await sendFile(owner, geral, 400)).status, 200);
    // o terceiro não cabe em 1 MB: o primeiro sai
    assert.equal((await sendFile(owner, geral, 400)).status, 200);
    const files = await attachmentsOf(owner, geral);
    assert.equal(files.find((f) => f.message === first)?.expired, true);
    assert.equal(files.filter((f) => !f.expired).length, 2);
    const storage = (await owner.get(`/servers/${serverId}/storage`)).body;
    assert.ok(storage.used <= storage.quota);
    assert.equal(storage.leaving[0].kind, 'attachment');
  });

  it('arquivo maior que a cota inteira é recusado', async () => {
    const { owner, geral } = await scene();
    const res = await sendFile(owner, geral, 1100);
    assert.equal(res.status, 413);
    assert.match(res.body.error, /Armazenamento/);
  });

  it('a equipe dá mais espaço a um servidor', async () => {
    const { owner, serverId, geral } = await scene();
    assert.equal((await equipe.put(`/admin/servers/${serverId}/storage`, { quotaMb: 10 })).status, 400);
    assert.equal((await equipe.put(`/admin/servers/${serverId}/storage`, { quotaMb: 50 })).status, 200);
    assert.equal((await sendFile(owner, geral, 1100)).status, 200);
    assert.equal((await equipe.get(`/admin/servers/${serverId}`)).body.storage.custom, true);
    assert.equal((await owner.put(`/admin/servers/${serverId}/storage`, { quotaMb: 100 })).status, 404);
  });
});

describe('aba Armazenamento', () => {
  it('só quem gerencia vê e muda o prazo; só valem 30, 60 ou 90 dias', async () => {
    const { owner, serverId } = await scene();
    const member = await signUp(server, 'membro');
    const code = (await owner.post(`/servers/${serverId}/invites`, {})).body.code;
    await member.post(`/invites/${code}`);
    assert.equal((await member.get(`/servers/${serverId}/storage`)).status, 403);
    assert.equal((await owner.patch(`/servers/${serverId}/storage`, { retentionDays: 45 })).status, 400);
    const res = await owner.patch(`/servers/${serverId}/storage`, { retentionDays: 30 });
    assert.equal(res.status, 200);
    assert.equal(res.body.retentionDays, 30);
    assert.equal((await member.patch(`/servers/${serverId}/storage`, { retentionDays: 60 })).status, 403);
  });

  it('quem gerencia apaga um anexo na hora para liberar espaço', async () => {
    const { owner, serverId, geral } = await scene();
    await sendFile(owner, geral, 100);
    const file = (await owner.get(`/servers/${serverId}/storage`)).body.largest[0];
    const res = await owner.del(`/servers/${serverId}/storage/attachment/${file.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.used, 0);
    assert.equal((await attachmentsOf(owner, geral))[0].expired, true);
  });
});

describe('prazo', () => {
  it('o ciclo tira o que venceu, mas respeita a carência de quem já tinha arquivo antes da regra', async () => {
    const { owner, geral } = await scene();
    const msg = (await sendFile(owner, geral, 50)).body.id as string;
    const db = new DatabaseSync(DB_PATH);
    const old = Date.now() - 100 * 24 * 60 * 60_000;
    db.prepare('UPDATE attachments SET created_at = ? WHERE message_id = ?').run(old, msg);
    // a regra acabou de entrar: o arquivo de 100 dias ainda está na carência
    await sleep(900);
    assert.notEqual((await attachmentsOf(owner, geral))[0].expired, true);
    // passada a carência, ele sai na próxima passada do ciclo
    db.prepare("UPDATE meta SET value = ? WHERE key = 'storage_rule_start'").run(String(Date.now() - 30 * 24 * 60 * 60_000));
    db.close();
    await sleep(900);
    assert.equal((await attachmentsOf(owner, geral))[0].expired, true);
  });
});
