// Antispam do servidor: pega conta comprometida ou pessoa mal-intencionada disparando mensagens antes do
// estrago. Vem ligado em todo servidor (o dono pode desligar), e cada um escolhe a sensibilidade, quanto tempo dura a quarentena e quais
// cargos ficam de fora. Quem é pego vai para a quarentena: continua lendo e ouvindo, mas não escreve, não fala,
// não transmite nem convida ninguém (a máscara entra em access.ts). As mensagens do disparo somem e a moderação
// é avisada (api.ts), e decide na aba Quarentena: liberar, expulsar ou banir.
//
// Este módulo só depende do banco: access.ts usa a quarentena para calcular permissões.
import { P } from '../../shared/permissions.ts';
import { all, foldText, get, run } from './db.ts';


export type Sensitivity = 'low' | 'normal' | 'high';
export const SENSITIVITIES: Sensitivity[] = ['low', 'normal', 'high'];
/** Durações oferecidas (minutos; 0 = até a moderação liberar). */
export const QUARANTINE_MINUTES = [0, 10, 60, 1440];

export interface AntispamSettings {
  enabled: boolean;
  sensitivity: Sensitivity;
  quarantineMinutes: number;
  exemptRoleIds: string[];
}

export function antispamSettings(serverId: string): AntispamSettings {
  const row = get<{ enabled: number; sensitivity: Sensitivity; quarantine_minutes: number; exempt_role_ids: string }>(
    'SELECT * FROM antispam_settings WHERE server_id = ?',
    serverId,
  );
  let exempt: string[] = [];
  try {
    exempt = JSON.parse(row?.exempt_role_ids ?? '[]');
  } catch {
    // vazio
  }
  return {
    // vem ligado: servidor sem configuração salva está protegido (o dono pode desligar)
    enabled: row ? !!row.enabled : true,
    sensitivity: row?.sensitivity ?? 'normal',
    quarantineMinutes: row?.quarantine_minutes ?? 0,
    exemptRoleIds: Array.isArray(exempt) ? exempt.filter((x) => typeof x === 'string') : [],
  };
}

export function saveAntispamSettings(serverId: string, s: AntispamSettings) {
  run(
    `INSERT INTO antispam_settings (server_id, enabled, sensitivity, quarantine_minutes, exempt_role_ids) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (server_id) DO UPDATE SET enabled = excluded.enabled, sensitivity = excluded.sensitivity,
       quarantine_minutes = excluded.quarantine_minutes, exempt_role_ids = excluded.exempt_role_ids`,
    serverId,
    s.enabled ? 1 : 0,
    s.sensitivity,
    s.quarantineMinutes,
    JSON.stringify(s.exemptRoleIds),
  );
}

// ---- Quarentena (fica em memória também: access.ts consulta a cada cálculo de permissão)

const quarantined = new Map<string, number | null>(); // `${serverId}:${userId}` -> até quando (null = até liberar)
for (const r of all<{ server_id: string; user_id: string; until: number | null }>('SELECT server_id, user_id, until FROM quarantine')) {
  quarantined.set(`${r.server_id}:${r.user_id}`, r.until);
}

/** O que sobra para quem está na quarentena: ver os canais e entrar nas salas para ouvir. */
export const QUARANTINE_MASK = P.VIEW_CHANNEL | P.CONNECT;

export function isQuarantined(serverId: string, userId: string) {
  const key = `${serverId}:${userId}`;
  if (!quarantined.has(key)) return false;
  const until = quarantined.get(key);
  return until == null || until > Date.now();
}

export function quarantine(serverId: string, userId: string, reason: string, minutes: number) {
  const until = minutes > 0 ? Date.now() + minutes * 60_000 : null;
  run(
    `INSERT INTO quarantine (server_id, user_id, reason, created_at, until) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (server_id, user_id) DO UPDATE SET reason = excluded.reason, created_at = excluded.created_at, until = excluded.until`,
    serverId,
    userId,
    reason,
    Date.now(),
    until,
  );
  quarantined.set(`${serverId}:${userId}`, until);
  return until;
}

export function release(serverId: string, userId: string) {
  run('DELETE FROM quarantine WHERE server_id = ? AND user_id = ?', serverId, userId);
  quarantined.delete(`${serverId}:${userId}`);
}

export function quarantineList(serverId: string) {
  return all<{ user_id: string; reason: string; created_at: number; until: number | null }>(
    // só quem ainda é membro (quem foi expulso ou banido sai da lista; se voltar, continua na quarentena)
    `SELECT q.user_id, q.reason, q.created_at, q.until FROM quarantine q JOIN members m ON m.server_id = q.server_id AND m.user_id = q.user_id
     WHERE q.server_id = ? AND (q.until IS NULL OR q.until > ?) ORDER BY q.created_at DESC`,
    serverId,
    Date.now(),
  );
}

/** Quarentenas com prazo que já acabaram: some da tabela (a máscara já parou de valer na hora). */
export function expiredQuarantines(): { serverId: string; userId: string }[] {
  const rows = all<{ server_id: string; user_id: string }>('SELECT server_id, user_id FROM quarantine WHERE until IS NOT NULL AND until <= ?', Date.now());
  for (const r of rows) release(r.server_id, r.user_id);
  return rows.map((r) => ({ serverId: r.server_id, userId: r.user_id }));
}

// ---- Detector

interface Recent {
  at: number;
  channelId: string;
  messageId: string;
  text: string;
  invites: number;
}

const LIMITS: Record<Sensitivity, { burst: number; repeats: number; channels: number; mentions: number; links: number; invites: number }> = {
  // burst: mensagens em 10 s (o limite geral do envio é 10, então a baixa pega no teto); repeats: o mesmo texto
  // em 60 s; channels: o mesmo texto em canais diferentes; mentions/links: numa mensagem só; invites: convites e
  // encurtadores em 60 s
  low: { burst: 10, repeats: 5, channels: 4, mentions: 10, links: 6, invites: 4 },
  normal: { burst: 8, repeats: 4, channels: 3, mentions: 6, links: 4, invites: 2 },
  high: { burst: 5, repeats: 3, channels: 2, mentions: 4, links: 3, invites: 1 },
};

const WINDOW = 60_000;
const recent = new Map<string, Recent[]>(); // `${serverId}:${userId}` -> mensagens do último minuto

const LINK = /https?:\/\/[^\s<>"]+/gi;
// convites de outros lugares e encurtadores (escondem o destino): o golpe mais comum de conta roubada
const INVITE_OR_SHORT =
  /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite|chat\.whatsapp\.com|t\.me|telegram\.me|bit\.ly|tinyurl\.com|cutt\.ly|is\.gd|rb\.gy|t\.co|encurtador\.com\.br|shorturl\.at)\//i;
const CONCORD_INVITE = /\/invite\/([A-Za-z0-9_-]{3,64})/;

/** Convite de outro lugar (outro servidor do Concord, Discord, WhatsApp, Telegram) ou link encurtado. */
function isForeignInvite(link: string, serverId: string) {
  if (INVITE_OR_SHORT.test(link)) return true;
  const code = CONCORD_INVITE.exec(link)?.[1];
  if (!code) return false;
  // convite deste mesmo servidor é a galera chamando gente: não conta
  const target = get<{ server_id: string }>('SELECT server_id FROM invites WHERE code = ?', code);
  return !target || target.server_id !== serverId;
}
const MENTION = /(^|\s)@([a-zA-Z0-9_.]{3,32})/g;
const EVERYONE = /(^|\s)@(todos|everyone|all|here)\b/i;

/** Texto comparável: sem maiúsculas, acentos, espaços repetidos e números (o golpe varia só o número). */
function normalize(text: string) {
  return foldText(text).replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/**
 * Confere a mensagem que acabou de entrar. Devolve o motivo (para a moderação ler) se parece spam, e os ids das
 * mensagens do disparo (o último minuto da pessoa neste servidor), que devem sumir.
 */
export function checkMessage(
  serverId: string,
  userId: string,
  msg: { id: string; channelId: string; content: string },
  sensitivity: Sensitivity,
): { reason: string; messageIds: string[] } | null {
  const key = `${serverId}:${userId}`;
  const nowMs = Date.now();
  const limit = LIMITS[sensitivity];
  const links = msg.content.match(LINK) ?? [];
  const entry: Recent = {
    at: nowMs,
    channelId: msg.channelId,
    messageId: msg.id,
    text: normalize(msg.content),
    invites: links.filter((l) => isForeignInvite(l, serverId)).length,
  };
  const list = (recent.get(key) ?? []).filter((r) => nowMs - r.at < WINDOW);
  list.push(entry);
  recent.set(key, list);

  const ids = () => list.map((r) => r.messageId);
  const burst = list.filter((r) => nowMs - r.at < 10_000).length;
  if (burst >= limit.burst) return { reason: `${burst} mensagens em 10 segundos`, messageIds: ids() };

  if (entry.text.length >= 4) {
    const same = list.filter((r) => r.text === entry.text);
    const channels = new Set(same.map((r) => r.channelId)).size;
    if (channels >= limit.channels) return { reason: `a mesma mensagem em ${channels} canais`, messageIds: same.map((r) => r.messageId) };
    if (same.length >= limit.repeats) return { reason: `a mesma mensagem ${same.length} vezes em 1 minuto`, messageIds: same.map((r) => r.messageId) };
  }

  const mentions = [...msg.content.matchAll(MENTION)].length + (EVERYONE.test(msg.content) ? limit.mentions : 0);
  if (mentions >= limit.mentions) return { reason: EVERYONE.test(msg.content) ? 'menção a todo mundo com outras menções' : `${mentions} menções numa mensagem`, messageIds: [msg.id] };
  if (links.length >= limit.links) return { reason: `${links.length} links numa mensagem`, messageIds: [msg.id] };

  const invites = list.reduce((n, r) => n + r.invites, 0);
  if (invites >= limit.invites) {
    return { reason: invites === 1 ? 'convite de outro lugar ou link encurtado' : `${invites} convites ou links encurtados em 1 minuto`, messageIds: list.filter((r) => r.invites).map((r) => r.messageId) };
  }
  return null;
}

/** Esquece o histórico recente (depois de pegar alguém, para não pegar de novo pelas mesmas mensagens). */
export function forgetRecent(serverId: string, userId: string) {
  recent.delete(`${serverId}:${userId}`);
}

// o histórico recente não cresce sem fim: quem parou de escrever sai da memória
setInterval(() => {
  const cut = Date.now() - WINDOW;
  for (const [k, list] of recent) if (!list.some((r) => r.at > cut)) recent.delete(k);
}, WINDOW).unref();
