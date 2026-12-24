// Login com Discord (OAuth2, fluxo "authorization code", escopo `identify`: sem e-mail).
// Só guardamos o identificador da conta do Discord (discord_id). O nome, o @, a foto e o banner servem
// para preencher o cadastro: ficam no ticket de 10 minutos e a foto só vem se a pessoa marcar.
// O token do Discord é usado uma vez, para ler a conta, e revogado em seguida.
// O resto do fluxo (cadastro, conectar a uma conta, app desktop) é comum a todos: ver oauthLogin.ts.
import { config } from './config.ts';
import { newState, takeState, type DesktopReturn, type ExternalProfile, type OAuthMode, type Pending } from './oauthLogin.ts';

// (os endereços só mudam nos testes automatizados, que usam um Discord de mentira)
const AUTH_URL = process.env.DISCORD_AUTH_URL || 'https://discord.com/oauth2/authorize';
const API_URL = process.env.DISCORD_API_URL || 'https://discord.com/api/v10';
const CDN_URL = process.env.DISCORD_CDN_URL || 'https://cdn.discordapp.com';

export const discordEnabled = () => !!(config.discord.clientId && config.discord.clientSecret && config.publicUrl);
export const redirectUri = () => `${config.publicUrl}/api/auth/discord/callback`;

/** Começa o login: devolve o endereço do Discord para onde o navegador vai. */
export function startUrl(opts: { mode: OAuthMode; userId?: string; desktop?: DesktopReturn; guildId?: string; serverId?: string }) {
  const state = newState({ provider: 'discord', ...opts });
  const q = new URLSearchParams({
    client_id: config.discord.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    // vindo do convite de um servidor trazido do Discord: também os cargos da pessoa naquele servidor
    scope: opts.guildId ? 'identify guilds.members.read' : 'identify',
    state,
  });
  return `${AUTH_URL}?${q}`;
}

interface DiscordUser {
  id?: string;
  username?: string;
  global_name?: string | null;
  avatar?: string | null;
  banner?: string | null;
}

const ID = /^\d{5,25}$/;
// hash de imagem do Discord: 32 hexadecimais, com "a_" na frente quando é animada
const HASH = /^(a_)?[0-9a-f]{32}$/;

/** Endereço da imagem no CDN do Discord, montado só com id e hash conferidos (nada que venha pronto). */
function cdnImage(kind: 'avatars' | 'banners', id: string, hash: string | null | undefined, size: number) {
  if (!hash || !HASH.test(hash)) return undefined;
  const ext = hash.startsWith('a_') ? 'gif' : 'png';
  return `${CDN_URL}/${kind}/${id}/${hash}.${ext}?size=${size}`;
}

/** Nome do Discord como sugestão de @ no Concord (só se couber nas regras daqui). */
function suggestUsername(name: string | undefined) {
  return name && /^[a-zA-Z0-9_.]{3,32}$/.test(name) ? name : undefined;
}

function profileOf(u: DiscordUser & { id: string }): ExternalProfile {
  const display = (u.global_name || u.username || '').trim().slice(0, 32);
  return {
    username: suggestUsername(u.username),
    displayName: display || undefined,
    avatarUrl: cdnImage('avatars', u.id, u.avatar, 512),
    bannerUrl: cdnImage('banners', u.id, u.banner, 1024),
  };
}

const fail = (msg: string) => {
  throw new Error(msg);
};

export interface GuildMember {
  roles: string[];
  nick: string | null;
}

/** Troca o código pelo token, lê a conta e devolve o id, o perfil e o pedido do início. */
export async function finish(
  state: string,
  code: string,
): Promise<{ sub: string; profile: ExternalProfile; pending: Pending; member?: GuildMember | null }> {
  const pending = takeState('discord', state);
  if (!pending) fail('O login demorou demais ou já foi usado. Tente de novo.');
  const offline = () => fail('Não foi possível falar com o Discord agora. Tente de novo em instantes.');
  const res = await fetch(`${API_URL}/oauth2/token`, {
    signal: AbortSignal.timeout(10_000),
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.discord.clientId,
      client_secret: config.discord.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri(),
    }),
  }).catch(offline);
  const token = (await res!.json().catch(() => ({}))) as { access_token?: string; scope?: string };
  if (!res!.ok || !token.access_token) fail('O Discord não confirmou o login. Tente de novo.');
  const access = token.access_token!;
  try {
    const me = await fetch(`${API_URL}/users/@me`, {
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${access}` },
    }).catch(offline);
    const user = (await me!.json().catch(() => ({}))) as DiscordUser;
    if (!me!.ok || typeof user.id !== 'string' || !ID.test(user.id)) fail('Resposta do Discord inválida.');
    const member = pending!.guildId ? await readMember(access, pending!.guildId) : undefined;
    return { sub: user.id!, profile: profileOf(user as DiscordUser & { id: string }), pending: pending!, member };
  } finally {
    revoke(access);
  }
}

/** Os cargos da pessoa num servidor do Discord (null: não está nele; erro de rede: sem cargos, o login segue). */
async function readMember(access: string, guildId: string): Promise<GuildMember | null> {
  if (!ID.test(guildId)) return null;
  try {
    const res = await fetch(`${API_URL}/users/@me/guilds/${guildId}/member`, {
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${access}` },
    });
    if (!res.ok) return null;
    const m = (await res.json()) as { roles?: unknown; nick?: unknown };
    const roles = Array.isArray(m.roles) ? m.roles.filter((r): r is string => typeof r === 'string' && ID.test(r)) : [];
    return { roles, nick: typeof m.nick === 'string' ? m.nick : null };
  } catch {
    return null;
  }
}

/** Não guardamos o token: depois de ler a conta, ele deixa de valer também no Discord. */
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

const MAX_IMAGE = 8 * 1024 * 1024;

/**
 * Baixa a foto ou o banner do Discord, para guardar no nosso armazenamento (não guardamos o link do Discord).
 * Só aceita endereços do CDN do Discord montados por cdnImage. Falhou: devolve null e o cadastro segue sem a foto.
 */
export async function downloadImage(url: string | undefined): Promise<Buffer | null> {
  if (!url || !url.startsWith(`${CDN_URL}/`)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_IMAGE) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length <= MAX_IMAGE ? buf : null;
  } catch {
    return null;
  }
}
