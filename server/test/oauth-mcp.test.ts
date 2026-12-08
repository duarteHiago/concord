// Conector remoto da equipe: o MCP em /mcp com o login OAuth (registro automático, aprovação por alguém da equipe,
// PKCE, refresh token que troca a cada uso e derruba o acesso se for reusado, revogação pelo portal).
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { signUp, startServer, type Client, type TestServer } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'concord-oauth-mcp-'));
const dbPath = join(dir, 'concord.db');
let server: TestServer;
let admin: Client;
let pessoa: Client;

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');

const raw = (path: string, init: RequestInit = {}) => fetch(`${server.url}${path}`, init);
const json = async (r: Response) => ({ status: r.status, headers: r.headers, body: r.status === 202 || r.status === 405 ? null : await r.json().catch(() => null) });
const form = (path: string, data: Record<string, string>) =>
  raw(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data) }).then(json);
const mcp = (tokenValue: string | null, body: unknown, headers: Record<string, string> = {}) =>
  raw('/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(tokenValue ? { authorization: `Bearer ${tokenValue}` } : {}), ...headers },
    body: JSON.stringify(body),
  }).then(json);

async function register() {
  const r = await raw('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) }).then(json);
  assert.equal(r.status, 201);
  return r.body.client_id as string;
}

function authParams(clientId: string, extra: Record<string, string> = {}) {
  return { response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'abc', resource: `${server.url}/mcp`, ...extra };
}

async function approve(clientId: string) {
  const r = await admin.post('/oauth/authorize', { params: authParams(clientId), approve: true });
  assert.equal(r.status, 200);
  const u = new URL(r.body.redirect);
  assert.equal(`${u.origin}${u.pathname}`, CALLBACK);
  assert.equal(u.searchParams.get('state'), 'abc');
  return u.searchParams.get('code')!;
}

async function exchange(clientId: string, code: string, v = verifier) {
  return form('/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: v, resource: `${server.url}/mcp` });
}

before(async () => {
  const first = await startServer({ DB_PATH: dbPath });
  admin = await signUp(first, 'equipe');
  pessoa = await signUp(first, 'pessoa');
  await first.stop();
  server = await startServer({ DB_PATH: dbPath, ADMIN_USERS: admin.username });
  for (const c of [admin, pessoa]) c.base = server.url;
});
after(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('conector remoto (MCP + OAuth)', () => {
  it('sem token: 401 apontando para os metadados, que apontam para o OAuth', async () => {
    const r = await mcp(null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(r.status, 401);
    const www = r.headers.get('www-authenticate') ?? '';
    const meta = /resource_metadata="([^"]+)"/.exec(www)?.[1];
    assert.ok(meta);
    const pr = await raw(new URL(meta!).pathname).then(json);
    assert.equal(pr.body.resource, `${server.url}/mcp`);
    const as = await raw('/.well-known/oauth-authorization-server').then(json);
    assert.equal(as.body.issuer, pr.body.authorization_servers[0]);
    assert.deepEqual(as.body.code_challenge_methods_supported, ['S256']);
    assert.ok(as.body.registration_endpoint.endsWith('/oauth/register'));
    assert.equal((await raw('/mcp')).status, 405);
  });

  it('registro só com endereços de retorno conhecidos', async () => {
    const bad = await raw('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://malicioso.example/cb'] }) });
    assert.equal(bad.status, 400);
    const local = await raw('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://localhost:33418/callback'] }) });
    assert.equal(local.status, 201);
  });

  it('só a equipe aprova; pedido sem PKCE ou com retorno trocado é recusado', async () => {
    const clientId = await register();
    const preview = await admin.get(`/oauth/authorize?${new URLSearchParams(authParams(clientId))}`);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.clientName, 'Claude');
    assert.equal(preview.body.canApprove, true);
    assert.equal((await pessoa.get(`/oauth/authorize?${new URLSearchParams(authParams(clientId))}`)).body.canApprove, false);
    assert.equal((await pessoa.post('/oauth/authorize', { params: authParams(clientId), approve: true })).status, 403);
    // recusar volta para o app com access_denied
    const deny = await pessoa.post('/oauth/authorize', { params: authParams(clientId), approve: false });
    assert.equal(new URL(deny.body.redirect).searchParams.get('error'), 'access_denied');
    assert.equal((await admin.post('/oauth/authorize', { params: authParams(clientId, { code_challenge_method: 'plain' }), approve: true })).status, 400);
    assert.equal((await admin.post('/oauth/authorize', { params: authParams(clientId, { redirect_uri: 'https://claude.com/api/mcp/auth_callback' }), approve: true })).status, 400);
    // sem login, nem a prévia
    assert.equal((await fetch(`${server.url}/api/oauth/authorize?${new URLSearchParams(authParams(clientId))}`)).status, 401);
  });

  it('troca o código (PKCE, uma vez só), usa o MCP, troca o refresh e derruba quem reusa', async () => {
    const clientId = await register();
    // verifier errado: o código morre junto
    const wrong = await exchange(clientId, await approve(clientId), randomBytes(32).toString('base64url'));
    assert.equal(wrong.body.error, 'invalid_grant');

    const code = await approve(clientId);
    const tok = await exchange(clientId, code);
    assert.equal(tok.status, 200);
    assert.ok(tok.body.access_token.startsWith('cat_'));
    assert.equal((await exchange(clientId, code)).body.error, 'invalid_grant');

    const init = await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } } });
    assert.equal(init.status, 200);
    assert.equal(init.body.result.serverInfo.name, 'concord-equipe');
    assert.equal(init.body.result.protocolVersion, '2025-06-18');
    assert.equal((await mcp(tok.body.access_token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    const tools = await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.deepEqual(tools.body.result.tools.map((t: { name: string }) => t.name).sort(), ['ler_feedback', 'listar_feedbacks', 'marcar_situacao', 'ver_painel', 'ver_vps']);

    await pessoa.post('/feedback', { kind: 'sugestao', body: 'Queria um modo escuro mais escuro.' });
    const list = await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'listar_feedbacks', arguments: { status: 'abertos' } } });
    const text = list.body.result.content[0].text as string;
    assert.ok(text.includes('modo escuro'));
    assert.ok(!text.includes(pessoa.username) && !text.includes(pessoa.id));
    const fid = JSON.parse(text).items[0].id as string;
    const mark = await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'marcar_situacao', arguments: { id: fid, status: 'planejado' } } });
    assert.equal(mark.body.result.isError, undefined);
    const bad = await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'marcar_situacao', arguments: { id: fid, status: 'x' } } });
    assert.equal(bad.body.result.isError, true);
    const vps = await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'ver_vps', arguments: {} } });
    assert.ok(JSON.parse(vps.body.result.content[0].text).memoriaGB.total > 0);

    // origem de navegador estranha: recusada
    assert.equal((await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 7, method: 'ping' }, { origin: 'https://malicioso.example' })).status, 403);

    // o registro do portal diz quem fez
    const log = (await admin.get('/admin/service-api/log')).body.items as { action: string; actor: string; detail: string }[];
    assert.ok(log.some((x) => x.action === 'feedback:situacao' && x.actor === `Claude · @${admin.username}` && x.detail === 'novo → planejado'));

    // refresh: troca, o access antigo para de valer, e reusar o refresh antigo derruba tudo
    const r1 = await form('/oauth/token', { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token, client_id: clientId });
    assert.equal(r1.status, 200);
    assert.equal((await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 8, method: 'ping' })).status, 401);
    assert.equal((await mcp(r1.body.access_token, { jsonrpc: '2.0', id: 9, method: 'ping' })).status, 200);
    const reuse = await form('/oauth/token', { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token, client_id: clientId });
    assert.equal(reuse.body.error, 'invalid_grant');
    assert.equal((await mcp(r1.body.access_token, { jsonrpc: '2.0', id: 10, method: 'ping' })).status, 401);
    assert.equal((await form('/oauth/token', { grant_type: 'refresh_token', refresh_token: r1.body.refresh_token, client_id: clientId })).body.error, 'invalid_grant');
  });

  it('a equipe vê os acessos no portal e revoga', async () => {
    const clientId = await register();
    const tok = await exchange(clientId, await approve(clientId));
    const grants = (await admin.get('/admin/oauth/grants')).body as { id: string; clientName: string; username: string }[];
    const g = grants.find((x) => x.username === admin.username && x.clientName === 'Claude');
    assert.ok(g);
    assert.equal((await pessoa.get('/admin/oauth/grants')).status, 404);
    assert.equal((await admin.del(`/admin/oauth/grants/${g!.id}`)).status, 200);
    assert.equal((await mcp(tok.body.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
    assert.equal((await form('/oauth/token', { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token, client_id: clientId })).body.error, 'invalid_grant');
  });
});
