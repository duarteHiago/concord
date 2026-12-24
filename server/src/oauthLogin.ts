// Entrar com uma conta de fora (Google, Discord): o que é igual para todos os provedores.
// Cada provedor (google.ts, discord.ts) só sabe montar o endereço de login e trocar o código pela conta;
// os pedidos em andamento, o cadastro, conectar a uma conta e a volta para o app desktop ficam aqui.
// Nada disso vai para o banco: tudo em memória, vale 10 minutos e é de uso único.
import { createHash, randomBytes } from 'node:crypto';

export type Provider = 'google' | 'discord';
export type OAuthMode = 'login' | 'link';

/**
 * App desktop: o Google não deixa entrar dentro do Electron, então o login abre no navegador padrão e o
 * resultado volta para um servidorzinho do próprio app em http://127.0.0.1:<port> (RFC 8252). O endereço
 * local só existe no computador de quem fez o login: quem mandar o link para outra pessoa não recebe nada.
 * O código entregue ali só é trocado pelo resultado com o `verifier` que o app guardou (challenge = sha256).
 * O provedor nunca vê esse endereço: ele volta para o nosso servidor, que manda o navegador para o app.
 */
export interface DesktopReturn {
  port: number;
  challenge: string;
}

/** O que o provedor contou da conta, para preencher o cadastro (só fica no ticket, nunca no banco). */
export interface ExternalProfile {
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  bannerUrl?: string;
}

export interface Pending {
  provider: Provider;
  mode: OAuthMode;
  verifier?: string; // PKCE (Google)
  userId?: string; // conectar conta (mode = link)
  desktop?: DesktopReturn;
  /** Discord a partir do convite de um servidor trazido do Discord: lê também os cargos da pessoa lá */
  guildId?: string;
  serverId?: string;
  at: number;
}

export interface SignupTicket {
  provider: Provider;
  sub: string;
  profile?: ExternalProfile;
  desktop?: DesktopReturn;
  at: number;
}

export type HandoffResult = { token: string } | { mfa: string } | { signup: string } | { linked: true } | { error: string };

const TTL = 10 * 60_000;

const states = new Map<string, Pending>();
const signups = new Map<string, SignupTicket>();
const handoffs = new Map<string, { result: HandoffResult; challenge: string; at: number }>();
const linkTickets = new Map<string, { provider: Provider; userId: string; at: number }>();
/** conectar uma conta de fora: espera a pessoa confirmar, na página, para qual conta do Concord vai */
const linkConfirms = new Map<string, { provider: Provider; sub: string; userId: string; desktop?: DesktopReturn; profile?: ExternalProfile; at: number }>();

function sweep() {
  const old = Date.now() - TTL;
  for (const m of [states, signups, handoffs, linkTickets, linkConfirms] as Map<string, { at: number }>[]) {
    for (const [k, v] of m) if (v.at < old) m.delete(k);
  }
}
setInterval(sweep, 60_000).unref();

export const rand = (n = 32) => randomBytes(n).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');

const take = <T extends { at: number }>(m: Map<string, T>, k: string): T | null => {
  const v = m.get(k);
  m.delete(k);
  return v && v.at > Date.now() - TTL ? v : null;
};
/** Tira do mapa, mas só se for do mesmo provedor (um ticket do Discord não serve, nem se gasta, no Google). */
const takeOf = <T extends { at: number; provider: Provider }>(m: Map<string, T>, provider: Provider, k: unknown): T | null => {
  if (typeof k !== 'string' || m.get(k)?.provider !== provider) return null;
  return take(m, k);
};

/** A volta para o app desktop pedida no início do login (porta local e o hash do segredo do app). */
export function desktopReturn(port: unknown, challenge: unknown): DesktopReturn | undefined {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) return undefined;
  if (typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge)) return undefined;
  return { port: p, challenge };
}

/** Guarda o pedido de login até o provedor voltar; o `state` vai e volta pela URL. */
export function newState(pending: Omit<Pending, 'at'>) {
  const state = rand();
  states.set(state, { ...pending, at: Date.now() });
  return state;
}
export const takeState = (provider: Provider, state: string) => takeOf(states, provider, state);

/** Conta de fora nova: a pessoa ainda escolhe o nome de usuário (ticket de 10 minutos). */
export function newSignup(provider: Provider, sub: string, profile?: ExternalProfile, desktop?: DesktopReturn) {
  const ticket = rand();
  signups.set(ticket, { provider, sub, profile, desktop, at: Date.now() });
  return ticket;
}
export const takeSignup = (provider: Provider, ticket: string) => takeOf(signups, provider, ticket);
export function peekSignup(provider: Provider, ticket: string) {
  const v = signups.get(ticket);
  return v && v.provider === provider && v.at > Date.now() - TTL ? v : null;
}

/**
 * App desktop: guarda o resultado e devolve o endereço local do app, com o código de uso único.
 * O caminho é /google para qualquer provedor: é o que as versões do app desktop já instaladas esperam.
 */
export function desktopRedirect(desktop: DesktopReturn, result: HandoffResult) {
  const code = rand();
  handoffs.set(code, { result, challenge: desktop.challenge, at: Date.now() });
  return `http://127.0.0.1:${desktop.port}/google?code=${code}`;
}

/** O app troca o código pelo resultado, provando que é ele com o segredo do início (uma vez só). */
export function takeHandoff(code: unknown, verifier: unknown): HandoffResult | null {
  if (typeof code !== 'string' || typeof verifier !== 'string') return null;
  const h = take(handoffs, code);
  return h && sha256(verifier) === h.challenge ? h.result : null;
}

/** Conectar uma conta de fora: guarda o pedido até a pessoa confirmar a conta na página (uso único). */
export function newLinkConfirm(provider: Provider, sub: string, userId: string, desktop?: DesktopReturn, profile?: ExternalProfile) {
  const nonce = rand();
  linkConfirms.set(nonce, { provider, sub, userId, desktop, profile, at: Date.now() });
  return nonce;
}
export const takeLinkConfirm = (provider: Provider, nonce: unknown) => takeOf(linkConfirms, provider, nonce);

/** Conectar a uma conta já logada: o navegador não manda o token, então vai um ticket de uso único. */
export function newLinkTicket(provider: Provider, userId: string) {
  const t = rand();
  linkTickets.set(t, { provider, userId, at: Date.now() });
  return t;
}
export const takeLinkTicket = (provider: Provider, t: string) => takeOf(linkTickets, provider, t)?.userId ?? null;
