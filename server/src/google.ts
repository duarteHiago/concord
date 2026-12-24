// Login com Google (OpenID Connect, fluxo "authorization code" com PKCE).
// Só guardamos o identificador da conta Google (sub): nada de e-mail, foto ou acesso a dados.
// O resto do fluxo (cadastro, conectar a uma conta, app desktop) é comum a todos: ver oauthLogin.ts.
import { createHash } from 'node:crypto';
import { config } from './config.ts';
import { newState, rand, takeState, type DesktopReturn, type OAuthMode, type Pending } from './oauthLogin.ts';

// (os endereços só mudam nos testes automatizados, que usam um Google de mentira)
const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';

export const googleEnabled = () => !!(config.google.clientId && config.google.clientSecret && config.publicUrl);
export const redirectUri = () => `${config.publicUrl}/api/auth/google/callback`;

/** Começa o login: devolve o endereço do Google para onde o navegador vai. */
export function startUrl(opts: { mode: OAuthMode; userId?: string; desktop?: DesktopReturn }) {
  const verifier = rand(48);
  const state = newState({ provider: 'google', verifier, ...opts });
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'openid',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `${AUTH_URL}?${q}`;
}

/** Troca o código pelo id_token e devolve o "sub" (identificador da conta Google). */
export async function finish(state: string, code: string): Promise<{ sub: string; pending: Pending }> {
  const pending = takeState('google', state);
  if (!pending) throw new Error('O login demorou demais ou já foi usado. Tente de novo.');
  const res = await fetch(TOKEN_URL, {
    signal: AbortSignal.timeout(10_000),
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      code,
      code_verifier: pending.verifier ?? '',
      grant_type: 'authorization_code',
      redirect_uri: redirectUri(),
    }),
  }).catch(() => {
    throw new Error('Não foi possível falar com o Google agora. Tente de novo em instantes.');
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: string };
  if (!res.ok || !body.id_token) throw new Error('O Google não confirmou o login. Tente de novo.');
  // O id_token veio direto do Google por HTTPS (troca servidor-servidor): pelo OpenID Connect, a
  // conexão TLS já garante a origem. Ainda assim conferimos para quem foi emitido e a validade.
  const claims = JSON.parse(Buffer.from(body.id_token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
    sub?: string;
    aud?: string;
    iss?: string;
    exp?: number;
  };
  const issOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  if (!claims.sub || claims.aud !== config.google.clientId || !issOk || !claims.exp || claims.exp * 1000 < Date.now()) {
    throw new Error('Resposta do Google inválida.');
  }
  return { sub: claims.sub, pending };
}
