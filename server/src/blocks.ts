// Registro de bloqueios: cada vez que um limite (recovery.ts) barra alguém, fica anotado qual limite, o IP, a conta
// (quando há) e até quando. Guardado por 7 dias, só para quem cuida da VPS (o comando `concord`, por
// metrics.ts): ver ataques (cadastro em massa, senha errada, flood) e liberar quem foi barrado por engano.
import { createHash } from 'node:crypto';
import { config } from './config.ts';
import { all, get, run } from './db.ts';
import { currentCaller } from './requestContext.ts';

const KEEP_MS = 7 * 86_400_000;
/** um bloqueio que continua sendo batido só regrava o contador a cada 5 s (um flood não vira flood no banco) */
const WRITE_EVERY_MS = 5_000;

/** Nome de cada limite no painel; os que não estão aqui aparecem pelo identificador. */
export const LIMIT_LABELS: Record<string, string> = {
  'signup-try-v4': 'Cadastro em massa (IPv4)',
  'signup-try-v6': 'Cadastro em massa (IPv6)',
  'signup-mail-key': 'Códigos de cadastro por e-mail',
  'signup-mail-total': 'Códigos de cadastro (total do site)',
  'login-user-ip': 'Senha errada (conta + IP)',
  'login-ip': 'Senha errada (IP)',
  'login-user': 'Senha errada (conta)',
  'recovery-user-ip': 'Código de recuperação errado (conta + IP)',
  'recovery-ip': 'Código de recuperação errado (IP)',
  'recovery-user': 'Código de recuperação errado (conta)',
  '2fa-failures': 'Código do 2FA errado',
  'forgot-account': 'Esqueci a senha (por conta)',
  'forgot-total': 'Esqueci a senha (total do site)',
  'reset-email-ip': 'Link de trocar senha (IP)',
  'verify-email': 'Confirmar e-mail',
  'oauth-ip': 'Login com Google/Discord (IP)',
  'oauth-register': 'Conector do Claude: registro',
  'service-api-wrong-key': 'API de serviço: chave errada',
  'messages-burst': 'Flood de mensagens (10 em 10 s)',
  'messages-minute': 'Flood de mensagens (30 por minuto)',
  'webhook-bad-token': 'Webhook com token inválido',
  'public-lookups': 'Consultas públicas (convites, drops)',
  'public-join': 'Entrar em servidores públicos',
  'server-create': 'Criar servidores',
  'invite-create': 'Criar convites',
  'friend-requests': 'Pedidos de amizade',
  'friend-requests-protected': 'Pedidos de amizade para menores',
  'guardian-page': 'Página do responsável (IP)',
  nudges: 'Cutucadas',
  search: 'Busca',
  uploads: 'Envio de arquivos',
  reports: 'Denúncias',
};

/**
 * A chave de um limite pode ser uma conta, uma rede ou até um e-mail: no banco vai só o hash (com o segredo do
 * servidor). É a mesma conta dos limites guardados no banco (rate_events), então dá para liberar por ele.
 */
export const limitKeyHash = (name: string, key: string) =>
  createHash('sha256').update(`${config.jwtSecret}|${name}|${key}`).digest('base64url').slice(0, 22);

interface Open {
  id: number;
  until: number;
  count: number;
  wroteAt: number;
}
/** bloqueios em andamento, por limite e hash da chave */
const open = new Map<string, Open>();
const openId = (name: string, hash: string) => `${name}|${hash}`;

/** Para liberar: cada limite registra como esquecer uma chave, recebendo o hash dela (ver recovery.ts). */
const clearers = new Map<string, ((hash: string) => void)[]>();
export function registerLimit(name: string, clear: (hash: string) => void) {
  clearers.set(name, [...(clearers.get(name) ?? []), clear]);
}

/** Um limite barrou `key` até `until` (ms). Chamado pelos limites, a cada recusa. */
export function noteBlock(name: string, key: string, until: number) {
  const now = Date.now();
  const hash = limitKeyHash(name, key);
  const id = openId(name, hash);
  const cur = open.get(id);
  if (cur && cur.until > now) {
    cur.count += 1;
    cur.until = Math.max(cur.until, until);
    if (now - cur.wroteAt >= WRITE_EVERY_MS) {
      cur.wroteAt = now;
      run('UPDATE ip_blocks SET count = ?, last_at = ?, until = ? WHERE id = ?', cur.count, now, cur.until, cur.id);
    }
    return;
  }
  const caller = currentCaller();
  const row = get<{ id: number }>(
    'INSERT INTO ip_blocks (name, key_hash, ip, user_id, count, first_at, last_at, until) VALUES (?, ?, ?, ?, 1, ?, ?, ?) RETURNING id',
    name,
    hash,
    caller?.ip || null,
    caller?.userId ?? null,
    now,
    now,
    until,
  )!;
  open.set(id, { id: row.id, until, count: 1, wroteAt: now });
  if (open.size > 5_000) for (const [k, v] of open) if (v.until <= now) open.delete(k);
}

export interface BlockRow {
  id: number;
  name: string;
  label: string;
  ip: string | null;
  username: string | null;
  count: number;
  firstAt: number;
  lastAt: number;
  until: number;
  active: boolean;
  releasedAt: number | null;
}

export function listBlocks(opts: { active?: boolean; limit?: number } = {}): BlockRow[] {
  const now = Date.now();
  // as contagens em memória são mais novas que as do banco (gravadas a cada 5 s)
  const live = new Map([...open.values()].map((o) => [o.id, o]));
  const rows = all<{
    id: number;
    name: string;
    ip: string | null;
    username: string | null;
    count: number;
    first_at: number;
    last_at: number;
    until: number;
    released_at: number | null;
  }>(
    `SELECT b.id, b.name, b.ip, u.username, b.count, b.first_at, b.last_at, b.until, b.released_at
       FROM ip_blocks b LEFT JOIN users u ON u.id = b.user_id
      WHERE ${opts.active ? 'b.until > ? AND b.released_at IS NULL' : '? > 0'}
      ORDER BY b.last_at DESC LIMIT ?`,
    now,
    Math.min(Math.max(opts.limit ?? 200, 1), 2_000),
  );
  return rows.map((r) => {
    const l = live.get(r.id);
    const until = l ? Math.max(l.until, r.until) : r.until;
    return {
      id: r.id,
      name: r.name,
      label: LIMIT_LABELS[r.name] ?? r.name,
      ip: r.ip,
      username: r.username,
      count: l ? Math.max(l.count, r.count) : r.count,
      firstAt: r.first_at,
      lastAt: r.last_at,
      until,
      active: until > now && r.released_at === null,
      releasedAt: r.released_at,
    };
  });
}

/** Libera um bloqueio: o limite esquece a chave e quem foi barrado pode tentar de novo na hora. */
export function releaseBlock(id: number): boolean {
  const row = get<{ name: string; key_hash: string; released_at: number | null }>('SELECT name, key_hash, released_at FROM ip_blocks WHERE id = ?', id);
  if (!row || row.released_at !== null) return false;
  for (const clear of clearers.get(row.name) ?? []) clear(row.key_hash);
  open.delete(openId(row.name, row.key_hash));
  run('UPDATE ip_blocks SET released_at = ? WHERE id = ?', Date.now(), id);
  return true;
}

export function pruneBlocks() {
  run('DELETE FROM ip_blocks WHERE last_at < ?', Date.now() - KEEP_MS);
}
setInterval(pruneBlocks, 3_600_000).unref();
