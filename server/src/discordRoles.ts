// Cargos na chegada: quem entra num servidor trazido do Discord entrando com o Discord recebe os cargos que tinha lá.
// No login com Discord a partir de um convite desses, pedimos também `guilds.members.read` e lemos só os cargos da
// pessoa naquele servidor (GET /users/@me/guilds/{id}/member). Os cargos ficam aqui em memória por 30 minutos,
// presos ao id do Discord. Quando a conta com esse id entra pelo convite, os cargos do mapa são dados.
// Não há como pegar o cargo de outra pessoa: a leitura usa o token de quem autorizou, e a entrega exige que a conta
// do Concord seja a dona desse id do Discord (uma conta do Discord entra em uma conta do Concord só).
import { P } from '../../shared/permissions.ts';
import { all, get, run, tx } from './db.ts';

/**
 * Poderes que nunca chegam sozinhos (nem no @everyone de um servidor trazido): mandar no servidor, moderar pessoas,
 * mexer em canais e mensagens dos outros, marcar todo mundo. Quem chega com um cargo desses espera o dono confirmar.
 */
export const RISKY_PERMS =
  P.ADMINISTRATOR | P.MANAGE_ROLES | P.MANAGE_SERVER | P.BAN_MEMBERS | P.KICK_MEMBERS | P.MANAGE_CHANNELS | P.MANAGE_MESSAGES |
  P.MUTE_MEMBERS | P.MOVE_MEMBERS | P.MANAGE_NICKNAMES | P.MENTION_EVERYONE | P.VIEW_AUDIT_LOG | P.MODERATE_STUDY;

const TTL = 30 * 60_000;
/** Por quanto tempo depois da importação os cargos são devolvidos. */
export const ROLES_DAYS = 60;

interface Carried {
  roles: string[];
  nick: string | null;
  at: number;
}
const carried = new Map<string, Carried>();
const key = (discordId: string, serverId: string) => `${discordId}|${serverId}`;

function sweep() {
  const t = Date.now();
  for (const [k, v] of carried) if (t - v.at > TTL) carried.delete(k);
}

/** O servidor do Concord e o do Discord por trás de um convite, se o servidor foi trazido e ainda devolve cargos. */
export function importOfInvite(code: unknown): { serverId: string; guildId: string } | null {
  if (typeof code !== 'string' || !/^[\w-]{4,32}$/.test(code)) return null;
  const row = get<{ server_id: string; guild_id: string; roles_until: number; expires_at: number | null; max_uses: number; uses: number }>(
    `SELECT d.server_id, d.guild_id, d.roles_until, i.expires_at, i.max_uses, i.uses
       FROM invites i JOIN discord_imports d ON d.server_id = i.server_id
      WHERE i.code = ?`,
    code,
  );
  if (!row || row.roles_until < Date.now()) return null;
  if ((row.expires_at && row.expires_at < Date.now()) || (row.max_uses && row.uses >= row.max_uses)) return null;
  return { serverId: row.server_id, guildId: row.guild_id };
}

export function importInfo(serverId: string) {
  return (
    get<{ guild_id: string; roles_until: number; created_at: number; member_count: number | null; guild_owner_id: string | null; by_guild_owner: number }>(
      'SELECT guild_id, roles_until, created_at, member_count, guild_owner_id, by_guild_owner FROM discord_imports WHERE server_id = ?',
      serverId,
    ) ?? null
  );
}

/** Servidor trazido que ainda devolve cargos (para quem já é membro trazer os cargos sem o convite). */
export function importOfServer(serverId: unknown): { serverId: string; guildId: string } | null {
  if (typeof serverId !== 'string') return null;
  const info = importInfo(serverId);
  return info && info.roles_until > Date.now() ? { serverId, guildId: info.guild_id } : null;
}

/** Esse servidor do Discord já foi trazido antes? (os que ainda existem, do mais novo pro mais velho) */
export function earlierImports(guildId: string) {
  return all<{ server_id: string; name: string; owner_id: string; owner_username: string; created_at: number; by_guild_owner: number }>(
    `SELECT d.server_id, s.name, s.owner_id, u.username AS owner_username, d.created_at, d.by_guild_owner
       FROM discord_imports d JOIN servers s ON s.id = d.server_id JOIN users u ON u.id = s.owner_id
      WHERE d.guild_id = ? ORDER BY d.created_at DESC`,
    guildId,
  );
}

/** Marca quem chegou do Discord (era membro do servidor de lá). */
export function recordArrival(serverId: string, userId: string, discordId: string | null) {
  run('INSERT OR IGNORE INTO discord_arrivals (server_id, user_id, at, discord_id) VALUES (?, ?, ?, ?)', serverId, userId, Date.now(), discordId);
}

/** Quem chegou do Discord e continua no servidor. */
export function arrivals(serverId: string) {
  return all<{ user_id: string; at: number; display_name: string; avatar_url: string | null; avatar_color: string }>(
    `SELECT a.user_id, a.at, u.display_name, u.avatar_url, u.avatar_color
       FROM discord_arrivals a JOIN users u ON u.id = a.user_id
      WHERE a.server_id = ? AND EXISTS (SELECT 1 FROM members m WHERE m.server_id = a.server_id AND m.user_id = a.user_id)
      ORDER BY a.at DESC`,
    serverId,
  );
}

export function arrivedIds(serverId: string): Set<string> {
  return new Set(all<{ user_id: string }>('SELECT user_id FROM discord_arrivals WHERE server_id = ?', serverId).map((r) => r.user_id));
}

export const hasArrived = (serverId: string, userId: string) => !!get('SELECT 1 FROM discord_arrivals WHERE server_id = ? AND user_id = ?', serverId, userId);

/** Guarda o que veio do Discord no login (só ids de cargo que existem no mapa daquele servidor). */
export function stash(discordId: string, serverId: string, member: { roles: string[]; nick: string | null }) {
  sweep();
  carried.set(key(discordId, serverId), { roles: member.roles.slice(0, 250), nick: member.nick, at: Date.now() });
}

export interface Applied {
  granted: string[];
  pending: string[];
  /** apelido de lá (quem chama decide se pode usar: permissão de apelido, filtro do servidor) */
  nick: string | null;
  /** é o dono do servidor no Discord (e não foi quem trouxe) */
  guildOwner: boolean;
}

/** Por que não deu para trazer os cargos (a rota de trazer pela faixa explica). */
export type NotApplied = 'already' | 'used' | 'none';

/**
 * A pessoa acabou de entrar (ou já estava) no servidor: dá os cargos que ela trouxe. Uma vez por pessoa e por conta
 * do Discord em cada servidor: tirar o cargo ou recusar o pedido vale (não volta trazendo de novo), e trocar de conta
 * do Concord não repete. Se o cargo chega sozinho é decidido agora, pelo que ele pode hoje (o dono pode ter mudado
 * o cargo depois de trazer): cargo com poder de moderação vira pedido pro dono confirmar.
 */
export function applyCarried(serverId: string, userId: string): Applied | NotApplied {
  const user = get<{ discord_id: string | null }>('SELECT discord_id FROM users WHERE id = ?', userId);
  if (!user?.discord_id) return 'none';
  const k = key(user.discord_id, serverId);
  const c = carried.get(k);
  carried.delete(k);
  if (!c || Date.now() - c.at > TTL) return 'none';
  const info = importInfo(serverId);
  if (!info || info.roles_until < Date.now()) return 'none';
  if (hasArrived(serverId, userId)) return 'already';
  if (get('SELECT 1 FROM discord_arrivals WHERE server_id = ? AND discord_id = ?', serverId, user.discord_id)) return 'used';
  const ids = new Set(c.roles);
  const map = all<{ discord_role_id: string; role_id: string; auto: number; name: string; permissions: number }>(
    `SELECT m.discord_role_id, m.role_id, m.auto, r.name, r.permissions
       FROM discord_role_map m JOIN roles r ON r.id = m.role_id
      WHERE m.server_id = ? ORDER BY r.position DESC`,
    serverId,
  ).filter((m) => ids.has(m.discord_role_id));
  const out: Applied = {
    granted: [],
    pending: [],
    nick: c.nick?.trim().slice(0, 32) || null,
    guildOwner: !!info.guild_owner_id && info.guild_owner_id === user.discord_id && !info.by_guild_owner,
  };
  tx(() => {
    // estava no servidor do Discord: conta no "X de Y já chegaram" e ganha o selo
    recordArrival(serverId, userId, user.discord_id);
    for (const m of map) {
      if (get('SELECT 1 FROM member_roles WHERE server_id = ? AND user_id = ? AND role_id = ?', serverId, userId, m.role_id)) continue;
      if (m.auto && !(m.permissions & RISKY_PERMS)) {
        run('INSERT INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)', serverId, userId, m.role_id);
        out.granted.push(m.name);
      } else {
        run('INSERT OR IGNORE INTO discord_role_requests (server_id, user_id, role_id, created_at) VALUES (?, ?, ?, ?)', serverId, userId, m.role_id, Date.now());
        out.pending.push(m.name);
      }
    }
  });
  return out;
}

/** Pedidos de cargo esperando o dono (cargos que mandam no servidor). */
export function listRequests(serverId: string) {
  return all<{ user_id: string; role_id: string; created_at: number; display_name: string; username: string; avatar_url: string | null; avatar_color: string; role_name: string; color: string | null }>(
    `SELECT q.user_id, q.role_id, q.created_at, u.display_name, u.username, u.avatar_url, u.avatar_color, r.name AS role_name, r.color
       FROM discord_role_requests q JOIN users u ON u.id = q.user_id JOIN roles r ON r.id = q.role_id
      WHERE q.server_id = ? AND EXISTS (SELECT 1 FROM members m WHERE m.server_id = q.server_id AND m.user_id = q.user_id)
      ORDER BY q.created_at`,
    serverId,
  );
}

/** Responde um pedido: dá o cargo ou recusa. Devolve false se o pedido não existe mais. */
export function answerRequest(serverId: string, userId: string, roleId: string, give: boolean): boolean {
  const has = get('SELECT 1 FROM discord_role_requests WHERE server_id = ? AND user_id = ? AND role_id = ?', serverId, userId, roleId);
  if (!has) return false;
  tx(() => {
    run('DELETE FROM discord_role_requests WHERE server_id = ? AND user_id = ? AND role_id = ?', serverId, userId, roleId);
    if (give) run('INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)', serverId, userId, roleId);
  });
  return true;
}
