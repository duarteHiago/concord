// Trazer um servidor do Discord (ver docs/plano-importador-discord.md).
// Quem traz autoriza o nosso bot no servidor (OAuth `scope=bot identify`). Só quem tem "Gerenciar servidor" lá
// consegue fazer isso. O `identify` diz quem autorizou: comparamos com o dono do servidor no Discord (a cópia
// trazida pelo dono é a oficial e não deixa outra ser montada; ver api.ts).
// Com o token do bot (da .env) lemos só a estrutura pela API REST: o servidor com os cargos e emojis, e os canais.
// Mensagens e lista de membros não são lidas. Depois de ler, o bot fica no servidor só para postar, se o dono quiser,
// o aviso com o convite ("Avisar no Discord"), e sai assim que posta, quando o dono pula, ou em 15 minutos.
// A leitura fica em memória por 15 minutos, até a pessoa conferir a prévia e confirmar. Nada vai pro banco antes.
import { randomBytes } from 'node:crypto';
import { P, DEFAULT_EVERYONE } from '../../shared/permissions.ts';
import { CHANNEL_NAME_MAX } from '../../shared/channels.ts';
import { MAX_CUSTOM_STICKERS } from '../../shared/cosmetics.ts';
import { config } from './config.ts';
import { all, run } from './db.ts';
import { downloadImage } from './discord.ts';
import { RISKY_PERMS } from './discordRoles.ts';
import { ANNOUNCE_NOTE_MAX, announceLines, noteHasLink } from '../../shared/discordAnnounce.ts';

const AUTH_URL = process.env.DISCORD_AUTH_URL || 'https://discord.com/oauth2/authorize';
const API_URL = process.env.DISCORD_API_URL || 'https://discord.com/api/v10';
const CDN_URL = process.env.DISCORD_CDN_URL || 'https://cdn.discordapp.com';

export const importEnabled = () =>
  !!(config.discord.clientId && config.discord.clientSecret && config.discord.botToken && config.publicUrl);
export const importRedirectUri = () => `${config.publicUrl}/api/discord/import/callback`;

/** Tetos do importador (o Discord aceita 500 canais e 250 cargos). */
export const MAX_IMPORT_CHANNELS = 200;
export const MAX_IMPORT_ROLES = 100;
export const MAX_IMPORT_CATEGORIES = 50;

const TTL = 15 * 60_000;
/** VIEW_CHANNEL, SEND_MESSAGES, EMBED_LINKS e MENTION_EVERYONE do Discord. */
const ANNOUNCE_PERMS = (1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 17n);
const ID = /^\d{5,25}$/;
const HASH = /^(a_)?[0-9a-f]{32}$/;

// ------------------------------------------------------------------ começo: o `state` liga o Discord à conta

const states = new Map<string, { userId: string; at: number }>();

function sweep<T extends { at: number }>(m: Map<string, T>) {
  const t = Date.now();
  for (const [k, v] of m) if (t - v.at > TTL) m.delete(k);
}

export function startUrl(userId: string) {
  sweep(states);
  const state = randomBytes(24).toString('base64url');
  states.set(state, { userId, at: Date.now() });
  const q = new URLSearchParams({
    client_id: config.discord.clientId,
    // só o que o aviso precisa: ver o canal, escrever, mostrar o link e (se o dono quiser) marcar @everyone
    permissions: String(ANNOUNCE_PERMS),
    scope: 'bot identify',
    redirect_uri: importRedirectUri(),
    response_type: 'code',
    state,
  });
  return `${AUTH_URL}?${q}`;
}

// ------------------------------------------------------------------ o que o Discord devolve (só o que usamos)

interface DRole {
  id: string;
  name: string;
  color: number;
  hoist: boolean;
  position: number;
  permissions: string;
  managed: boolean;
}
interface DOverwrite {
  id: string;
  type: number; // 0 cargo, 1 pessoa
  allow: string;
  deny: string;
}
interface DChannel {
  id: string;
  type: number;
  name: string;
  position: number;
  parent_id?: string | null;
  topic?: string | null;
  user_limit?: number;
  permission_overwrites?: DOverwrite[];
}
interface DEmoji {
  id: string | null;
  name: string | null;
  animated?: boolean;
  available?: boolean;
}
interface DGuild {
  id: string;
  name: string;
  icon: string | null;
  description?: string | null;
  afk_channel_id?: string | null;
  afk_timeout?: number;
  approximate_member_count?: number;
  owner_id?: string;
  roles: DRole[];
  emojis: DEmoji[];
}

// ------------------------------------------------------------------ tradução das permissões

/** Bit do Discord → bits do Concord. Os bits do Discord passam de 2³¹ e vêm como texto: BigInt. */
const PERM_MAP: [bigint, number][] = [
  [1n << 10n, P.VIEW_CHANNEL],
  [1n << 11n, P.SEND_MESSAGES],
  [1n << 38n, P.SEND_MESSAGES],
  [1n << 20n, P.CONNECT],
  [1n << 21n, P.SPEAK],
  [1n << 9n, P.STREAM],
  [1n << 0n, P.CREATE_INVITE],
  [1n << 13n, P.MANAGE_MESSAGES | P.MODERATE_STUDY],
  [1n << 22n, P.MUTE_MEMBERS],
  [1n << 23n, P.MUTE_MEMBERS],
  [1n << 24n, P.MOVE_MEMBERS],
  [1n << 1n, P.KICK_MEMBERS],
  [1n << 2n, P.BAN_MEMBERS],
  [1n << 4n, P.MANAGE_CHANNELS],
  [1n << 28n, P.MANAGE_ROLES],
  [1n << 5n, P.MANAGE_SERVER],
  [1n << 3n, P.ADMINISTRATOR],
  [1n << 26n, P.CHANGE_NICKNAME],
  [1n << 27n, P.MANAGE_NICKNAMES],
  [1n << 42n, P.USE_SOUNDBOARD],
  [1n << 17n, P.MENTION_EVERYONE],
  [1n << 7n, P.VIEW_AUDIT_LOG],
];

/** Permissões do Discord que não existem aqui: aparecem no resumo do que fica pra trás. */
const LOST_PERMS: [bigint, string][] = [
  [1n << 15n, 'anexar arquivos'],
  [1n << 14n, 'links com prévia'],
  [1n << 6n, 'reações'],
  [1n << 16n, 'ler o histórico'],
  [1n << 18n, 'emojis de fora'],
  [1n << 8n, 'voz prioritária'],
  [1n << 40n, 'castigo'],
  [1n << 33n, 'eventos'],
  [1n << 34n, 'threads'],
  [1n << 35n, 'threads'],
  [1n << 36n, 'threads'],
];

const big = (s: unknown) => {
  try {
    return typeof s === 'string' && /^\d{1,25}$/.test(s) ? BigInt(s) : 0n;
  } catch {
    return 0n;
  }
};

export function translatePerms(discord: string): number {
  const bits = big(discord);
  let out = 0;
  for (const [d, c] of PERM_MAP) if (bits & d) out |= c;
  return out;
}

// ------------------------------------------------------------------ a prévia (o que vai ser montado)

export type ImportChannelType = 'text' | 'voice' | 'forum';

export interface ImportRole {
  id: string; // snowflake do Discord
  name: string;
  color: string | null;
  hoist: boolean;
  permissions: number;
}
export interface ImportOverwrite {
  roleId: string; // snowflake do cargo (o @everyone tem o id do servidor)
  allow: number;
  deny: number;
}
export interface ImportChannel {
  id: string;
  name: string;
  type: ImportChannelType;
  stage: boolean;
  topic: string;
  userLimit: number;
  categoryId: string | null;
  overwrites: ImportOverwrite[];
}
export interface ImportCategory {
  id: string;
  name: string;
}
export interface ImportEmoji {
  id: string;
  name: string;
  animated: boolean;
}
export interface ImportPlan {
  guildId: string;
  name: string;
  description: string;
  memberCount: number | null;
  iconUrl: string | null;
  /** o ícone já baixado na leitura: aparece na prévia e vira o ícone do servidor (não baixamos duas vezes) */
  icon?: Buffer | null;
  everyone: number;
  roles: ImportRole[]; // do mais baixo para o mais alto, sem o @everyone
  categories: ImportCategory[];
  channels: ImportChannel[];
  emojis: ImportEmoji[];
  afkChannelId: string | null;
  afkMinutes: number | null;
  /** canais de texto do Discord onde o aviso pode ir (o primeiro é o sugerido) */
  announceChannels: { id: string; name: string }[];
  /** dono do servidor no Discord */
  guildOwnerId: string | null;
  /** quem autorizou o bot (conta do Discord), quando o Discord disse */
  authorizerId: string | null;
  /** quem autorizou é o dono do servidor no Discord */
  byOwner: boolean;
  /** o que fica pra trás, em frases curtas */
  lost: string[];
}

const color = (n: number) => (Number.isInteger(n) && n > 0 && n <= 0xffffff ? `#${n.toString(16).padStart(6, '0')}` : null);
const clip = (s: unknown, max: number) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const TYPE: Record<number, { type: ImportChannelType; stage?: boolean }> = {
  0: { type: 'text' },
  5: { type: 'text' }, // anúncios
  2: { type: 'voice' },
  13: { type: 'voice', stage: true },
  15: { type: 'forum' },
  16: { type: 'forum' }, // mídia
};

/** Monta a prévia a partir do que o Discord devolveu. Pura: os testes chamam direto. */
export function buildPlan(guild: DGuild, channels: DChannel[]): ImportPlan {
  const lost: string[] = [];
  const allRoles = Array.isArray(guild.roles) ? guild.roles.filter((r) => r && typeof r.id === 'string' && ID.test(r.id)) : [];
  const everyoneRole = allRoles.find((r) => r.id === guild.id);
  const managed = allRoles.filter((r) => r.id !== guild.id && r.managed);
  let roles = allRoles
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
  if (managed.length) lost.push(`${plural(managed.length, 'cargo de bot ou integração', 'cargos de bot ou integração')} (o Discord cria sozinho)`);
  if (roles.length > MAX_IMPORT_ROLES) {
    lost.push(`${roles.length - MAX_IMPORT_ROLES} cargos acima do limite de ${MAX_IMPORT_ROLES}`);
    roles = roles.slice(-MAX_IMPORT_ROLES);
  }
  const lostPerms = new Set<string>();
  for (const r of [everyoneRole, ...roles]) {
    if (!r) continue;
    const bits = big(r.permissions);
    if (bits & (1n << 3n)) continue; // administrador já tem tudo
    for (const [d, label] of LOST_PERMS) if (bits & d) lostPerms.add(label);
  }
  if (lostPerms.size) lost.push(`Permissões que o Concord não tem: ${[...lostPerms].join(', ')}`);

  const roleIds = new Set([guild.id, ...roles.map((r) => r.id)]);
  const list = (Array.isArray(channels) ? channels : []).filter((c) => c && typeof c.id === 'string' && ID.test(c.id));
  const byPos = (a: DChannel, b: DChannel) => a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1);

  let categories = list.filter((c) => c.type === 4).sort(byPos);
  if (categories.length > MAX_IMPORT_CATEGORIES) {
    lost.push(`${categories.length - MAX_IMPORT_CATEGORIES} categorias acima do limite de ${MAX_IMPORT_CATEGORIES}`);
    categories = categories.slice(0, MAX_IMPORT_CATEGORIES);
  }
  const catIds = new Set(categories.map((c) => c.id));
  const catOrder = new Map(categories.map((c, i) => [c.id, i]));

  let memberOverwrites = 0;
  let skipped = 0;
  const out: ImportChannel[] = [];
  // na ordem da barra lateral do Discord: sem categoria primeiro, depois cada categoria
  const sorted = list
    .filter((c) => c.type !== 4)
    .sort((a, b) => {
      const ca = a.parent_id && catIds.has(a.parent_id) ? catOrder.get(a.parent_id)! : -1;
      const cb = b.parent_id && catIds.has(b.parent_id) ? catOrder.get(b.parent_id)! : -1;
      return ca - cb || byPos(a, b);
    });
  for (const c of sorted) {
    // threads (10, 11, 12) não entram e já estão no aviso das mensagens
    if (c.type >= 10 && c.type <= 12) continue;
    const t = TYPE[c.type];
    if (!t) {
      skipped++;
      continue;
    }
    const ows = Array.isArray(c.permission_overwrites) ? c.permission_overwrites : [];
    const personal = ows.filter((o) => o.type === 1).length;
    if (personal) memberOverwrites++;
    out.push({
      id: c.id,
      name: clip(c.name, CHANNEL_NAME_MAX) || 'canal',
      type: t.type,
      stage: !!t.stage,
      topic: clip(c.topic, 300),
      userLimit: t.type === 'voice' ? Math.max(0, Math.min(99, Number(c.user_limit) | 0)) : 0,
      categoryId: c.parent_id && catIds.has(c.parent_id) ? c.parent_id : null,
      overwrites: ows
        .filter((o) => o.type === 0 && roleIds.has(o.id))
        .map((o) => ({ roleId: o.id, allow: translatePerms(o.allow), deny: translatePerms(o.deny) }))
        .filter((o) => o.allow || o.deny),
    });
  }
  if (skipped) lost.push(`${plural(skipped, 'canal de um tipo que o Concord não tem', 'canais de tipos que o Concord não tem')}`);
  if (memberOverwrites)
    lost.push(`${plural(memberOverwrites, 'canal tinha', 'canais tinham')} permissão só pra uma pessoa: refaça com um cargo`);
  let channelsOut = out;
  if (out.length > MAX_IMPORT_CHANNELS) {
    lost.push(`${out.length - MAX_IMPORT_CHANNELS} canais acima do limite de ${MAX_IMPORT_CHANNELS}`);
    channelsOut = out.slice(0, MAX_IMPORT_CHANNELS);
  }

  const allEmojis = (Array.isArray(guild.emojis) ? guild.emojis : []).filter(
    (e) => e && typeof e.id === 'string' && ID.test(e.id) && e.available !== false,
  );
  if (allEmojis.length > MAX_CUSTOM_STICKERS) lost.push(`${allEmojis.length - MAX_CUSTOM_STICKERS} emojis acima do limite de ${MAX_CUSTOM_STICKERS} stickers`);
  const emojis = allEmojis.slice(0, MAX_CUSTOM_STICKERS).map((e) => ({
    id: e.id!,
    name: clip(e.name, 32) || 'emoji',
    animated: !!e.animated,
  }));

  // onde postar o aviso: o canal de anúncios primeiro, depois um "avisos"/"anúncios"/"geral", depois o resto
  const texts = sorted.filter((c) => c.type === 0 || c.type === 5);
  const score = (c: DChannel) => (c.type === 5 ? 0 : /an[uú]ncio|aviso|news/i.test(c.name) ? 1 : /geral|general|chat/i.test(c.name) ? 2 : 3);
  const announceChannels = [...texts]
    .sort((a, b) => score(a) - score(b))
    .slice(0, 100)
    .map((c) => ({ id: c.id, name: clip(c.name, CHANNEL_NAME_MAX) || 'canal' }));

  const afk = guild.afk_channel_id && channelsOut.some((c) => c.id === guild.afk_channel_id && c.type === 'voice') ? guild.afk_channel_id : null;
  const afkSeconds = Number(guild.afk_timeout);
  lost.push('As threads e a lista de membros ficam no Discord');

  // o @everyone vale pra qualquer um que entrar, até quem nunca foi ao Discord: poder de moderação nele fica de fora
  const everyoneRaw = (everyoneRole ? translatePerms(everyoneRole.permissions) : DEFAULT_EVERYONE) | P.USE_STUDY;
  const everyone = everyoneRaw & ~RISKY_PERMS;
  if (everyone !== everyoneRaw) lost.unshift('O @everyone tinha poderes de moderação: aqui ele chega sem eles (dê a um cargo, se quiser)');
  const guildOwnerId = typeof guild.owner_id === 'string' && ID.test(guild.owner_id) ? guild.owner_id : null;

  return {
    guildId: guild.id,
    name: clip(guild.name, 50).padEnd(2, '.'),
    description: clip(guild.description, 300),
    memberCount: Number.isInteger(guild.approximate_member_count) ? guild.approximate_member_count! : null,
    iconUrl: guild.icon && HASH.test(guild.icon) ? `${CDN_URL}/icons/${guild.id}/${guild.icon}.png?size=256` : null,
    // o @everyone do Discord vira o do Concord; a sala de estudo é do Concord e entra como no padrão
    everyone,
    roles: roles.map((r) => ({
      id: r.id,
      name: clip(r.name, 32) || 'cargo',
      color: color(r.color),
      hoist: !!r.hoist,
      permissions: translatePerms(r.permissions),
    })),
    categories: categories.map((c) => ({ id: c.id, name: clip(c.name, CHANNEL_NAME_MAX) || 'categoria' })),
    channels: channelsOut,
    emojis,
    afkChannelId: afk,
    // Discord guarda em segundos (de 1 a 60 min); aqui vai de 10 a 120 min
    afkMinutes: afk && afkSeconds > 0 ? Math.max(10, Math.min(120, Math.round(afkSeconds / 60))) : null,
    announceChannels,
    guildOwnerId,
    authorizerId: null,
    byOwner: false,
    lost,
  };
}

export const emojiUrl = (e: ImportEmoji) => `${CDN_URL}/emojis/${e.id}.${e.animated ? 'gif' : 'png'}?size=128`;

// ------------------------------------------------------------------ volta do Discord: ler e sair

const plans = new Map<string, { userId: string; plan: ImportPlan; at: number }>();

const fail = (msg: string): never => {
  throw new Error(msg);
};

async function discordGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bot ${config.discord.botToken}` },
  }).catch(() => fail('Não foi possível falar com o Discord agora. Tente de novo em instantes.'));
  if (!res.ok) fail(res.status === 403 || res.status === 404 ? 'O bot não conseguiu ler esse servidor.' : 'O Discord não respondeu direito. Tente de novo.');
  return (await res.json()) as T;
}

/** Troca o código, confere qual servidor foi autorizado, lê a estrutura e tira o bot de lá. Devolve o id da prévia. */
export async function finishImport(state: string, code: string): Promise<string> {
  const pending = typeof state === 'string' ? states.get(state) : undefined;
  states.delete(state);
  if (!pending || Date.now() - pending.at > TTL) fail('A autorização demorou demais ou já foi usada. Tente de novo.');
  if (typeof code !== 'string' || !code) fail('O Discord não autorizou o bot.');
  // o servidor vem na resposta do token (não confiamos no guild_id da barra de endereço)
  const res = await fetch(`${API_URL}/oauth2/token`, {
    signal: AbortSignal.timeout(10_000),
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.discord.clientId,
      client_secret: config.discord.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: importRedirectUri(),
    }),
  }).catch(() => fail('Não foi possível falar com o Discord agora. Tente de novo em instantes.'));
  const token = (await res.json().catch(() => ({}))) as { access_token?: string; guild?: { id?: string } };
  if (!res.ok || !token.access_token) fail('O Discord não confirmou a autorização. Tente de novo.');
  const authorizerId = await whoAuthorized(token.access_token!);
  revoke(token.access_token!);
  const guildId = token.guild?.id;
  if (typeof guildId !== 'string' || !ID.test(guildId)) fail('O Discord não disse qual servidor foi escolhido.');
  try {
    const guild = await discordGet<DGuild>(`/guilds/${guildId}?with_counts=true`);
    const channels = await discordGet<DChannel[]>(`/guilds/${guildId}/channels`);
    if (guild?.id !== guildId) fail('Resposta do Discord inválida.');
    const plan = buildPlan(guild, channels);
    plan.authorizerId = authorizerId;
    plan.byOwner = !!authorizerId && authorizerId === plan.guildOwnerId;
    plan.icon = await downloadImage(plan.iconUrl ?? undefined);
    sweep(plans);
    const id = randomBytes(18).toString('base64url');
    plans.set(id, { userId: pending!.userId, plan, at: Date.now() });
    // fica só pra postar o aviso, se o dono quiser
    run('INSERT OR REPLACE INTO discord_bot_stays (guild_id, leave_at) VALUES (?, ?)', guildId!, Date.now() + TTL);
    return id;
  } catch (e) {
    void leave(guildId!);
    throw e;
  }
}

/** A conta do Discord que autorizou o bot (null se o Discord não disser: aí conta como quem não é o dono). */
async function whoAuthorized(access: string): Promise<string | null> {
  try {
    const r = await fetch(`${API_URL}/users/@me`, { signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${access}` } });
    const u = r.ok ? ((await r.json()) as { id?: unknown }) : {};
    return typeof u.id === 'string' && ID.test(u.id) ? u.id : null;
  } catch {
    return null;
  }
}

/** O bot sai do servidor do Discord. Só esquece o servidor quando o Discord confirma (senão tenta de novo depois). */
async function leave(guildId: string) {
  try {
    const res = await fetch(`${API_URL}/users/@me/guilds/${guildId}`, {
      signal: AbortSignal.timeout(10_000),
      method: 'DELETE',
      headers: { Authorization: `Bot ${config.discord.botToken}` },
    });
    // 404: já não estava lá (alguém tirou o bot antes)
    if (res.ok || res.status === 404) run('DELETE FROM discord_bot_stays WHERE guild_id = ?', guildId);
  } catch {
    // tenta de novo na próxima volta
  }
}

/** A cada minuto, tira o bot dos servidores em que o prazo acabou (também os que sobraram de antes de um reinício). */
setInterval(() => {
  if (!config.discord.botToken) return;
  for (const r of all<{ guild_id: string }>('SELECT guild_id FROM discord_bot_stays WHERE leave_at < ?', Date.now())) void leave(r.guild_id);
}, 60_000).unref();

// ------------------------------------------------------------------ avisar no Discord (o bot posta o convite e sai)

interface Announce {
  userId: string;
  guildId: string;
  name: string;
  channels: { id: string; name: string }[];
  link: string;
  at: number;
}
const announces = new Map<string, Announce>();

/** Depois de montar o servidor: o dono pode mandar o bot postar o convite num canal do Discord. */
export function newAnnounce(userId: string, plan: ImportPlan, link: string) {
  sweep(announces);
  const id = randomBytes(18).toString('base64url');
  announces.set(id, { userId, guildId: plan.guildId, name: plan.name, channels: plan.announceChannels, link, at: Date.now() });
  // o servidor acabou de ser montado: o bot fica mais 15 minutos a partir daqui (não da prévia), pro aviso dar tempo
  run('UPDATE discord_bot_stays SET leave_at = ? WHERE guild_id = ?', Date.now() + TTL, plan.guildId);
  return id;
}

/**
 * Posta o aviso (texto fixo + recado curto, ver shared/discordAnnounce.ts) e o bot sai do servidor. Devolve o nome
 * do canal. Golpe ou spam postado pelo nosso bot faria o Discord punir o app de todo mundo: por isso não é livre.
 */
export async function announce(id: unknown, userId: string, o: { channelId: unknown; everyone: unknown; note: unknown }): Promise<string> {
  sweep(announces);
  const a = typeof id === 'string' ? announces.get(id) : undefined;
  if (!a || a.userId !== userId) fail('O bot já saiu do servidor do Discord. Copie o texto e cole lá.');
  const channel = a!.channels.find((c) => c.id === o.channelId) ?? fail('Escolha um canal da lista.');
  const note = typeof o.note === 'string' ? o.note.replace(/\s+/g, ' ').trim() : '';
  if (note.length > ANNOUNCE_NOTE_MAX) fail(`O recado pode ter até ${ANNOUNCE_NOTE_MAX} letras.`);
  if (noteHasLink(note)) fail('O recado não pode ter link: o botão já leva ao convite.');
  const [title, body] = announceLines(a!.name, 'botão');
  const text = [`**${title}**`, body, ...(note ? ['', note] : [])].join('\n');
  const everyone = o.everyone === true;
  const res = await fetch(`${API_URL}/channels/${channel.id}/messages`, {
    signal: AbortSignal.timeout(10_000),
    method: 'POST',
    headers: { Authorization: `Bot ${config.discord.botToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: `${everyone ? '@everyone ' : ''}${text}`,
      // só marca @everyone se o dono ligou; nenhuma outra menção (nem as que estiverem no texto) vira aviso
      allowed_mentions: { parse: everyone ? ['everyone'] : [] },
      components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Entrar no Concord', url: a!.link }] }],
    }),
  }).catch(() => fail('Não foi possível falar com o Discord agora. Tente de novo.'));
  if (!res.ok) {
    fail(res.status === 403 ? `O bot não pode escrever em #${channel.name}. Escolha outro canal.` : 'O Discord não aceitou o aviso. Tente de novo.');
  }
  announces.delete(id as string);
  void leave(a!.guildId);
  return channel.name;
}

/** O dono não quis avisar: o bot sai já. */
export function skipAnnounce(id: unknown, userId: string) {
  const a = typeof id === 'string' ? announces.get(id) : undefined;
  if (!a || a.userId !== userId) return;
  announces.delete(id as string);
  void leave(a.guildId);
}

function revoke(token: string) {
  fetch(`${API_URL}/oauth2/token/revoke`, {
    signal: AbortSignal.timeout(10_000),
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.discord.clientId,
      client_secret: config.discord.clientSecret,
      token,
      token_type_hint: 'access_token',
    }),
  }).catch(() => {});
}

/** A prévia guardada, só para quem começou a importação. */
export function peekPlan(id: unknown, userId: string): ImportPlan | null {
  sweep(plans);
  const p = typeof id === 'string' ? plans.get(id) : undefined;
  return p && p.userId === userId ? p.plan : null;
}

/** Usa a prévia uma vez só (na criação). */
export function takePlan(id: unknown, userId: string): ImportPlan | null {
  const plan = peekPlan(id, userId);
  if (plan) plans.delete(id as string);
  return plan;
}

/** Ícone e emojis: as mesmas regras de download do login (só do CDN do Discord, até 8 MB, sem redirecionar). */
export { downloadImage };
