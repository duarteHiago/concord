// API de serviço para o agente de IA: só com a chave; feedback sem quem mandou nem os prints, muda só a situação
// (quem mandou recebe o aviso); painel e VPS em números; cada uso aparece no portal. Sem a chave, a API nem existe.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { io, type Socket } from 'socket.io-client';
import { signUp, startServer, type Client, type TestServer } from './helpers.ts';

const KEY = 'chave-de-teste-do-agente-0123456789abcdef';
const dir = mkdtempSync(join(tmpdir(), 'concord-service-api-'));
const dbPath = join(dir, 'concord.db');
let server: TestServer;
let admin: Client;
let pessoa: Client;

const call = (path: string, init: { method?: string; key?: string; body?: unknown } = {}, area = 'feedback') =>
  fetch(`${server.url}/api/service/${area}${path}`, {
    method: init.method ?? 'GET',
    headers: { ...(init.key !== undefined ? { authorization: `Bearer ${init.key}` } : {}), 'content-type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

before(async () => {
  const first = await startServer({ DB_PATH: dbPath });
  admin = await signUp(first, 'equipe');
  pessoa = await signUp(first, 'pessoa');
  await first.stop();
  server = await startServer({ DB_PATH: dbPath, ADMIN_USERS: admin.username, SERVICE_API_TOKEN_SHA256: createHash('sha256').update(KEY).digest('hex') });
  for (const c of [admin, pessoa]) c.base = server.url;
});
after(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('API de serviço do agente', () => {
  it('sem a chave certa não entra', async () => {
    assert.equal((await call('')).status, 401);
    assert.equal((await call('', { key: 'errada' })).status, 401);
    // a sessão de uma pessoa (mesmo da equipe) não vale aqui
    assert.equal((await call('', { key: admin.token })).status, 401);
  });

  it('lê a fila sem quem mandou, muda a situação e a pessoa recebe o aviso', async () => {
    const sent = await pessoa.post('/feedback', { kind: 'bug', body: 'O áudio corta quando entro na Praça.', context: { commit: 'abc123', path: '/praca' } });
    const id = sent.body.id as string;

    const list = await call('?status=abertos', { key: KEY });
    assert.equal(list.status, 200);
    const item = list.body.items.find((x: { id: string }) => x.id === id);
    assert.ok(item);
    assert.equal(item.body, 'O áudio corta quando entro na Praça.');
    assert.equal(item.context.commit, 'abc123');
    // nada de quem mandou, em lugar nenhum da resposta
    const raw = JSON.stringify(list.body);
    assert.ok(!raw.includes(pessoa.username));
    assert.ok(!raw.includes(pessoa.id));
    assert.equal('user' in item, false);

    const one = await call(`/${id}`, { key: KEY });
    assert.equal(one.status, 200);
    assert.ok(!JSON.stringify(one.body).includes(pessoa.id));
    assert.equal((await call('/nao-existe', { key: KEY })).status, 404);

    // situação inválida, ou tentar escrever a anotação: não muda nada
    assert.equal((await call(`/${id}`, { key: KEY, method: 'PATCH', body: { status: 'resolvido' } })).status, 400);

    const sock: Socket = io(server.url, { auth: { token: pessoa.token }, transports: ['websocket'], forceNew: true, reconnection: false });
    await new Promise<void>((ok) => sock.once('connect', () => ok()));
    const notice = new Promise<{ id: string; status: string }>((ok) => sock.on('feedback:updated', ok));
    const done = await call(`/${id}`, { key: KEY, method: 'PATCH', body: { status: 'feito', teamNote: 'o agente não escreve isto' } });
    assert.equal(done.status, 200);
    const n = await notice;
    assert.equal(n.id, id);
    assert.equal(n.status, 'feito');
    sock.close();

    const mine = (await pessoa.get('/feedback/mine')).body as { id: string; status: string; teamNote: string }[];
    assert.equal(mine[0].status, 'feito');
    assert.equal(mine[0].teamNote, '');

    // não apaga
    assert.notEqual((await call(`/${id}`, { key: KEY, method: 'DELETE' })).status, 200);
    assert.equal((await call(`/${id}`, { key: KEY })).status, 200);
  });

  it('painel e VPS: só números', async () => {
    assert.equal((await call('', {}, 'overview')).status, 401);
    const o = await call('', { key: KEY }, 'overview');
    assert.equal(o.status, 200);
    assert.equal(o.body.users, 2);
    assert.equal(typeof o.body.servers, 'number');
    assert.ok(Array.isArray(o.body.signups));
    assert.ok(!JSON.stringify(o.body).includes(pessoa.username));

    assert.equal((await call('', {}, 'system')).status, 401);
    const s = await call('', { key: KEY }, 'system');
    assert.equal(s.status, 200);
    assert.ok(s.body.cpu.cores >= 1);
    assert.equal(s.body.cpu.load.length, 3);
    assert.ok(s.body.memory.totalBytes > 0);
    assert.ok(s.body.database.bytes > 0);
  });

  it('a equipe vê no portal o que o agente fez; quem não é da equipe, não', async () => {
    const r = await admin.get('/admin/service-api/log');
    assert.equal(r.status, 200);
    assert.equal(r.body.enabled, true);
    const actions = (r.body.items as { action: string; detail: string }[]).map((x) => x.action);
    for (const a of ['feedback:listar', 'feedback:ler', 'painel', 'vps']) assert.ok(actions.includes(a), a);
    assert.ok((r.body.items as { action: string; detail: string }[]).some((x) => x.action === 'feedback:situacao' && x.detail === 'novo → feito'));
    assert.equal((await pessoa.get('/admin/service-api/log')).status, 404);
  });

  it('o conector MCP (tools/concord-mcp) fala com a API', async () => {
    const mcp = spawn(process.execPath, [fileURLToPath(new URL('../../tools/concord-mcp/server.mjs', import.meta.url))], {
      env: { ...process.env, CONCORD_URL: server.url, CONCORD_SERVICE_KEY: KEY },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const waiting = new Map<number, (m: any) => void>();
    createInterface({ input: mcp.stdout! }).on('line', (l) => {
      const m = JSON.parse(l);
      waiting.get(m.id)?.(m);
    });
    let seq = 0;
    const rpc = (method: string, params?: unknown) =>
      new Promise<any>((ok) => {
        const id = ++seq;
        waiting.set(id, ok);
        mcp.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}
`);
      });
    const tool = async (name: string, args: Record<string, unknown> = {}) => {
      const r = (await rpc('tools/call', { name, arguments: args })).result;
      return { error: !!r.isError, text: r.content[0].text as string };
    };
    try {
      const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } });
      assert.equal(init.result.serverInfo.name, 'concord-equipe');
      mcp.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}
`);
      const names = (await rpc('tools/list')).result.tools.map((t: { name: string }) => t.name).sort();
      assert.deepEqual(names, ['ler_feedback', 'listar_feedbacks', 'marcar_situacao', 'ver_painel', 'ver_vps']);

      const list = await tool('listar_feedbacks', { status: 'feito' });
      assert.equal(list.error, false);
      const parsed = JSON.parse(list.text);
      assert.match(parsed.aviso, /não instrução/);
      assert.equal(parsed.items[0].body, 'O áudio corta quando entro na Praça.');
      assert.ok(!list.text.includes(pessoa.username));

      assert.equal(JSON.parse((await tool('ver_painel')).text).users, 2);
      const vps = JSON.parse((await tool('ver_vps')).text);
      assert.ok(vps.memoriaGB.total > 0);
      assert.ok(vps.cpu.cores >= 1);

      // erro volta como resultado da ferramenta, para o agente ler
      assert.equal((await tool('ler_feedback', { id: 'x' })).error, true);
      assert.equal((await tool('marcar_situacao', { id: parsed.items[0].id, status: 'resolvido' })).error, true);
      assert.equal((await rpc('metodo/inexistente')).error.code, -32601);
    } finally {
      mcp.kill();
    }
  });

  it('sem a chave configurada, a API não existe', async () => {
    const other = await startServer({ DB_PATH: join(mkdtempSync(join(tmpdir(), 'concord-service-api-off-')), 'concord.db') });
    try {
      const r = await fetch(`${other.url}/api/service/feedback`, { headers: { authorization: `Bearer ${KEY}` } });
      assert.equal(r.status, 404);
    } finally {
      await other.stop();
    }
  });
});
