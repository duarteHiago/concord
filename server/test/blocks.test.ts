// Registro de bloqueios (blocks.ts): quando um limite barra alguém, o comando concord da VPS vê qual limite, o IP e a
// conta, e pode liberar. Lido pela porta das métricas, só com a chave de data/.console-token.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { socketIp } from '../src/requestContext.ts';
import { Client, startServer, type TestServer } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'concord-blocks-'));
const metricsPort = 40000 + Math.floor(Math.random() * 20000);
let server: TestServer;
let consoleKey = '';

before(async () => {
  server = await startServer({ DB_PATH: join(dir, 'concord.db'), METRICS_PORT: String(metricsPort) });
  consoleKey = readFileSync(join(dir, '.console-token'), 'utf8').trim();
});
after(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

const consoleReq = (path: string, init: RequestInit = {}, key = consoleKey) =>
  fetch(`http://127.0.0.1:${metricsPort}${path}`, { ...init, headers: { 'x-concord-token': key } });

describe('registro de bloqueios', () => {
  it('senha errada demais: o bloqueio aparece com o IP e a conta, e liberar deixa entrar na hora', async () => {
    const owner = new Client(server.url);
    assert.equal((await owner.post('/auth/register', { username: 'alvo_bloqueio', password: 'senha-forte-123' })).status, 200);

    const attacker = new Client(server.url);
    attacker.headers['x-forwarded-for'] = '203.0.113.7';
    for (let i = 0; i < 5; i++) {
      assert.equal((await attacker.post('/auth/login', { username: 'alvo_bloqueio', password: 'errada' })).status, 401, `tentativa ${i + 1}`);
    }
    assert.equal((await attacker.post('/auth/login', { username: 'alvo_bloqueio', password: 'senha-forte-123' })).status, 429);

    const res = await consoleReq('/concord/blocks?ativos=1');
    assert.equal(res.status, 200);
    const blocks = (await res.json()) as { id: number; name: string; ip: string; active: boolean; label: string }[];
    const block = blocks.find((b) => b.name === 'login-user-ip');
    assert.ok(block, JSON.stringify(blocks));
    assert.equal(block.ip, '203.0.113.7');
    assert.equal(block.label, 'Senha errada (conta + IP)');
    assert.ok(block.active);

    assert.equal((await consoleReq(`/concord/blocks/${block.id}/liberar`, { method: 'POST' })).status, 200);
    assert.equal((await attacker.post('/auth/login', { username: 'alvo_bloqueio', password: 'senha-forte-123' })).status, 200, 'liberado');
    const after = (await (await consoleReq('/concord/blocks?ativos=1')).json()) as { id: number }[];
    assert.ok(!after.some((b) => b.id === block.id), 'sai da lista de ativos');
  });

  it('sem a chave do console, nada (os bloqueios trazem IPs)', async () => {
    assert.equal((await consoleReq('/concord/blocks', {}, '')).status, 401);
    assert.equal((await consoleReq('/concord/blocks', {}, 'x'.repeat(64))).status, 401);
    assert.equal((await consoleReq('/concord/resumo')).status, 200);
  });

  it('o IP do socket atrás do proxy da máquina vem do X-Forwarded-For, pulando os proxies locais', () => {
    assert.equal(socketIp('::ffff:127.0.0.1', '198.51.100.4, 127.0.0.1'), '198.51.100.4');
    assert.equal(socketIp('203.0.113.9', '1.2.3.4'), '203.0.113.9', 'de fora, o cabeçalho não vale');
    assert.equal(socketIp('127.0.0.1', undefined), '127.0.0.1');
  });
});
