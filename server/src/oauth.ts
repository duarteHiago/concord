// Login OAuth 2.1 do conector remoto da equipe (o MCP em /mcp, ver mcp.ts), para o claude.ai, o Claude Code e o
// Claude Desktop entrarem sem chave colada: o app se registra sozinho (RFC 7591), manda a pessoa para a página
// "Conectar o Claude" do Concord (client/src/components/OAuthConsent.tsx, em /oauth/authorize), ela entra com a
// conta de sempre e aprova, e o app troca o código por tokens (com PKCE S256).
//
// - Só quem está em ADMIN_USERS aprova, e o acesso morre se a pessoa sair da lista ou for suspensa.
// - Só volta para endereços conhecidos: o callback do claude.ai (e do claude.com) e localhost (Claude Code/Desktop).
// - Tokens e códigos ficam só com hash. Access token vale 1 h; o refresh token vale 30 dias, troca a cada uso, e
//   usar um já trocado (vazou) derruba o acesso inteiro.
// - Os acessos aparecem no portal (Feedback → Uso pelo agente), com o botão de revogar.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import { isAdmin } from './admin.ts';
import { config } from './config.ts';
import { all, get, run } from './db.ts';
import { fail, uid } from './http.ts';
import { clientIp, limiter } from './recovery.ts';

const ACCESS_MS = 3_600_000;
const REFRESH_MS = 30 * 86_400_000;
const CODE_MS = 5 * 60_000;
export const OAUTH_SCOPE = 'equipe';

const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const token = (prefix: string) => `${prefix}_${randomBytes(32).toString('base64url')}`;

/** Endereço público do Concord (PUBLIC_URL na VPS; nos testes, o do próprio pedido). */
export const baseUrl = (req: Request) => config.publicUrl || `${req.protocol}://${req.get('host')}`;
/** O recurso protegido: o endereço do MCP, que o cliente manda em `resource` (RFC 8707). */
export const resourceUrl = (req: Request) => `${baseUrl(req)}/mcp`;

/** Para onde o login pode voltar: o callback do claude.ai/claude.com, ou localhost (apps no computador). */
export function allowedRedirect(uri: string) {
  if (uri === 'https://claude.ai/api/mcp/auth_callback' || uri === 'https://claude.com/api/mcp/auth_callback') return true;
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]') && !u.username && !u.password && !u.hash;
  } catch {
    return false;
  }
}

interface ClientRow {
  id: string;
  name: string;
  redirect_uris: string;
  created_at: number;
}

const clientOf = (id: unknown) => (typeof id === 'string' && id.length <= 64 ? get<ClientRow>('SELECT * FROM oauth_clients WHERE id = ?', id) : undefined);
const redirectsOf = (c: ClientRow) => JSON.parse(c.redirect_uris) as string[];

function cleanup() {
  const now = Date.now();
  run('DELETE FROM oauth_codes WHERE expires_at < ?', now);
  run('DELETE FROM oauth_tokens WHERE expires_at < ?', now);
  // grant revogado, ou sem token nenhum há mais de 30 dias (o refresh venceu): sai
  run('DELETE FROM oauth_grants WHERE revoked_at IS NOT NULL OR (NOT EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.grant_id = oauth_grants.id) AND created_at < ?)', now - REFRESH_MS);
  // cliente registrado que nunca virou acesso em 1 dia: sai (o registro é aberto, então não deixa lixo)
  run('DELETE FROM oauth_clients WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = oauth_clients.id)', now - 86_400_000);
}
cleanup();
setInterval(cleanup, 3_600_000).unref();

/** Confere um pedido de autorização (a mesma conferência na prévia e na aprovação). Erro = não volta para o app. */
function checkAuthorize(req: Request, q: Record<string, unknown>) {
  const client = clientOf(q.client_id) ?? fail(400, 'Este app não está registrado no Concord. Tente conectar de novo pelo app.');
  const redirect = typeof q.redirect_uri === 'string' ? q.redirect_uri : '';
  if (!redirectsOf(client).includes(redirect)) fail(400, 'Endereço de retorno desconhecido para este app.');
  if (q.response_type !== 'code') fail(400, 'Pedido inválido (response_type).');
  if (typeof q.code_challenge !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge) || q.code_challenge_method !== 'S256') {
    fail(400, 'Pedido inválido: o app precisa usar PKCE (S256).');
  }
  if (q.resource !== undefined && q.resource !== resourceUrl(req) && q.resource !== baseUrl(req)) fail(400, 'Pedido para outro recurso.');
  return { client, redirect, challenge: q.code_challenge as string, state: typeof q.state === 'string' ? q.state.slice(0, 500) : null };
}

const withParams = (uri: string, params: Record<string, string | null>) => {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== null) u.searchParams.set(k, v);
  return u.toString();
};

/** O acesso ainda vale? (aprovado, não revogado, e quem aprovou continua na equipe e sem suspensão) */
function grantAlive(grantId: string) {
  const g = get<{ user_id: string; revoked_at: number | null; banned_at: number | null }>(
    'SELECT g.user_id, g.revoked_at, u.banned_at FROM oauth_grants g JOIN users u ON u.id = g.user_id WHERE g.id = ?',
    grantId,
  );
  return !!g && !g.revoked_at && !g.banned_at && isAdmin(g.user_id);
}

export function revokeGrant(grantId: string) {
  run('UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', Date.now(), grantId);
  run('DELETE FROM oauth_tokens WHERE grant_id = ?', grantId);
}

function issueTokens(grantId: string) {
  const access = token('cat');
  const refresh = token('crt');
  const now = Date.now();
  run('INSERT INTO oauth_tokens (hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)', sha(access), grantId, 'access', now + ACCESS_MS);
  run('INSERT INTO oauth_tokens (hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)', sha(refresh), grantId, 'refresh', now + REFRESH_MS);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: OAUTH_SCOPE };
}

export interface McpCaller {
  grantId: string;
  userId: string;
  username: string;
  clientName: string;
}

/** Quem está chamando o MCP, pelo access token. null = token inválido, vencido ou acesso que não vale mais. */
export function verifyAccessToken(header: string | undefined): McpCaller | null {
  const t = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!t.startsWith('cat_')) return null;
  const row = get<{ grant_id: string; user_id: string; username: string; name: string }>(
    `SELECT t.grant_id, g.user_id, u.username, c.name FROM oauth_tokens t
     JOIN oauth_grants g ON g.id = t.grant_id JOIN users u ON u.id = g.user_id JOIN oauth_clients c ON c.id = g.client_id
     WHERE t.hash = ? AND t.kind = 'access' AND t.expires_at > ?`,
    sha(t),
    Date.now(),
  );
  if (!row || !grantAlive(row.grant_id)) return null;
  run('UPDATE oauth_grants SET last_used_at = ? WHERE id = ?', Date.now(), row.grant_id);
  return { grantId: row.grant_id, userId: row.user_id, username: row.username, clientName: row.name };
}

const allowRegister = limiter(20, 3_600_000, 'oauth-register');
const allowToken = limiter(60, 60_000, { name: 'oauth-token' });

/** Erro no formato do OAuth (RFC 6749, 5.2). */
const oauthError = (res: Response, status: number, error: string, description: string) =>
  res.status(status).setHeader('Cache-Control', 'no-store').json({ error, error_description: description });

/** Rotas públicas, fora de /api (o OAuth e o MCP pedem endereços na raiz do domínio). */
export function oauthPublicRoutes() {
  const r = Router();

  // RFC 9728: onde fica o servidor de autorização deste recurso (a raiz e o caminho do MCP)
  const protectedResource = (req: Request, res: Response) => {
    res.json({ resource: resourceUrl(req), authorization_servers: [baseUrl(req)], scopes_supported: [OAUTH_SCOPE], bearer_methods_supported: ['header'], resource_name: 'Concord (equipe)' });
  };
  r.get('/.well-known/oauth-protected-resource', protectedResource);
  r.get('/.well-known/oauth-protected-resource/mcp', protectedResource);

  // RFC 8414: os endereços do OAuth
  const authServer = (req: Request, res: Response) => {
    const b = baseUrl(req);
    res.json({
      issuer: b,
      authorization_endpoint: `${b}/oauth/authorize`,
      token_endpoint: `${b}/oauth/token`,
      registration_endpoint: `${b}/oauth/register`,
      revocation_endpoint: `${b}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [OAUTH_SCOPE],
    });
  };
  r.get('/.well-known/oauth-authorization-server', authServer);
  r.get('/.well-known/oauth-authorization-server/mcp', authServer);

  // RFC 7591: o app se registra sozinho. Aberto (é assim que o claude.ai conecta), mas só com endereços de retorno
  // conhecidos; registrar não dá acesso a nada: quem aprova é alguém da equipe, logado.
  r.post('/oauth/register', (req, res) => {
    if (!allowRegister(clientIp(req) || 'local')) return oauthError(res, 429, 'slow_down', 'Muitos registros. Tente daqui a pouco.');
    const uris = req.body?.redirect_uris;
    if (!Array.isArray(uris) || uris.length < 1 || uris.length > 5 || !uris.every((u) => typeof u === 'string' && u.length <= 300 && allowedRedirect(u))) {
      return oauthError(res, 400, 'invalid_redirect_uri', 'Só o claude.ai, o claude.com e localhost podem conectar.');
    }
    const auth = req.body?.token_endpoint_auth_method;
    if (auth !== undefined && auth !== 'none') return oauthError(res, 400, 'invalid_client_metadata', 'Só clientes públicos (token_endpoint_auth_method: none).');
    const name = typeof req.body?.client_name === 'string' ? req.body.client_name.replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 60) : '';
    const id = randomUUID();
    const now = Date.now();
    run('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)', id, name || 'App sem nome', JSON.stringify(uris), now);
    res.status(201).json({
      client_id: id,
      client_id_issued_at: Math.floor(now / 1000),
      client_name: name || 'App sem nome',
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: OAUTH_SCOPE,
    });
  });

  r.post('/oauth/token', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
    if (!allowToken(clientIp(req) || 'local')) return oauthError(res, 429, 'slow_down', 'Muitos pedidos. Tente daqui a pouco.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const client = clientOf(b.client_id);
    if (!client) return oauthError(res, 401, 'invalid_client', 'App desconhecido.');
    if (b.resource !== undefined && b.resource !== resourceUrl(req) && b.resource !== baseUrl(req)) return oauthError(res, 400, 'invalid_target', 'Recurso desconhecido.');

    if (b.grant_type === 'authorization_code') {
      const code = typeof b.code === 'string' ? b.code : '';
      const row = get<{ hash: string; client_id: string; user_id: string; redirect_uri: string; challenge: string; expires_at: number }>(
        'SELECT * FROM oauth_codes WHERE hash = ?',
        sha(code),
      );
      // o código vale uma vez só, venha o pedido certo ou não
      if (row) run('DELETE FROM oauth_codes WHERE hash = ?', row.hash);
      if (!row || row.client_id !== client.id || row.expires_at < Date.now()) return oauthError(res, 400, 'invalid_grant', 'Código inválido ou vencido.');
      if (b.redirect_uri !== row.redirect_uri) return oauthError(res, 400, 'invalid_grant', 'Endereço de retorno diferente do pedido.');
      const verifier = typeof b.code_verifier === 'string' ? b.code_verifier : '';
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || createHash('sha256').update(verifier).digest('base64url') !== row.challenge) {
        return oauthError(res, 400, 'invalid_grant', 'PKCE não confere.');
      }
      if (!isAdmin(row.user_id)) return oauthError(res, 400, 'invalid_grant', 'Quem aprovou não está mais na equipe.');
      const grantId = randomUUID();
      run('INSERT INTO oauth_grants (id, client_id, user_id, created_at) VALUES (?, ?, ?, ?)', grantId, client.id, row.user_id, Date.now());
      return res.setHeader('Cache-Control', 'no-store').json(issueTokens(grantId));
    }

    if (b.grant_type === 'refresh_token') {
      const t = typeof b.refresh_token === 'string' ? b.refresh_token : '';
      const row = get<{ hash: string; grant_id: string; expires_at: number; used_at: number | null; client_id: string }>(
        "SELECT t.*, g.client_id FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE t.hash = ? AND t.kind = 'refresh'",
        sha(t),
      );
      if (!row || row.client_id !== client.id || row.expires_at < Date.now()) return oauthError(res, 400, 'invalid_grant', 'Refresh token inválido ou vencido.');
      // refresh token já trocado aparecendo de novo: alguém tem uma cópia. Derruba o acesso inteiro.
      if (row.used_at) {
        revokeGrant(row.grant_id);
        return oauthError(res, 400, 'invalid_grant', 'Refresh token já usado: o acesso foi revogado por segurança. Conecte de novo.');
      }
      if (!grantAlive(row.grant_id)) return oauthError(res, 400, 'invalid_grant', 'Este acesso não vale mais. Conecte de novo.');
      // o usado fica guardado (marcado) até vencer, para pegar a reutilização
      run('UPDATE oauth_tokens SET used_at = ? WHERE hash = ?', Date.now(), row.hash);
      run("DELETE FROM oauth_tokens WHERE grant_id = ? AND kind = 'access'", row.grant_id);
      return res.setHeader('Cache-Control', 'no-store').json(issueTokens(row.grant_id));
    }

    return oauthError(res, 400, 'unsupported_grant_type', 'Use authorization_code ou refresh_token.');
  });

  // RFC 7009: o app desconecta. Sempre 200, mesmo com token desconhecido.
  r.post('/oauth/revoke', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
    const t = typeof req.body?.token === 'string' ? req.body.token : '';
    const row = t ? get<{ grant_id: string }>('SELECT grant_id FROM oauth_tokens WHERE hash = ?', sha(t)) : undefined;
    if (row) revokeGrant(row.grant_id);
    res.status(200).end();
  });

  return r;
}

/** Rotas do app (depois do requireAuth): a página "Conectar o Claude" confere o pedido e aprova ou recusa. */
export function registerOAuthAppRoutes(api: Router) {
  /** Prévia: qual app está pedindo e para onde volta. */
  api.get('/oauth/authorize', (req, res) => {
    const { client, redirect } = checkAuthorize(req, req.query as Record<string, unknown>);
    res.json({ clientName: client.name, redirectHost: new URL(redirect).host, canApprove: isAdmin(uid(res)) });
  });

  api.post('/oauth/authorize', (req, res) => {
    const me = uid(res);
    const q = (req.body?.params ?? {}) as Record<string, unknown>;
    const { client, redirect, challenge, state } = checkAuthorize(req, q);
    const iss = baseUrl(req);
    if (req.body?.approve !== true) return res.json({ redirect: withParams(redirect, { error: 'access_denied', state, iss }) });
    if (!isAdmin(me)) fail(403, 'Só a equipe do Concord pode conectar o Claude.');
    const code = token('cac');
    run(
      'INSERT INTO oauth_codes (hash, client_id, user_id, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      sha(code),
      client.id,
      me,
      redirect,
      challenge,
      Date.now() + CODE_MS,
    );
    res.json({ redirect: withParams(redirect, { code, state, iss }) });
  });
}

/** Para o portal (depois do requireAdmin): os acessos aprovados, e revogar. */
const allowAdmin = limiter(60, 60_000, { name: 'oauth-admin' });

export function registerOAuthAdminRoutes(api: Router) {
  api.get('/admin/oauth/grants', (_req, res) => {
    if (!allowAdmin(uid(res))) fail(429, 'Muitos pedidos. Espere um minuto.');
    const rows = all<{ id: string; created_at: number; last_used_at: number | null; name: string; username: string }>(
      `SELECT g.id, g.created_at, g.last_used_at, c.name, u.username FROM oauth_grants g
       JOIN oauth_clients c ON c.id = g.client_id JOIN users u ON u.id = g.user_id
       WHERE g.revoked_at IS NULL ORDER BY g.created_at DESC`,
    );
    res.json(rows.map((r) => ({ id: r.id, clientName: r.name, username: r.username, createdAt: r.created_at, lastUsedAt: r.last_used_at })));
  });

  api.delete('/admin/oauth/grants/:id', (req, res) => {
    if (!allowAdmin(uid(res))) fail(429, 'Muitos pedidos. Espere um minuto.');
    revokeGrant(req.params.id);
    res.json({ ok: true });
  });
}
