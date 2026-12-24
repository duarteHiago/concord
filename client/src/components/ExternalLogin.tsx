// Entrar com uma conta de fora (Google, Discord). No navegador é um redirecionamento normal. No app desktop o
// Google não deixa entrar dentro do Electron, então o login abre no navegador padrão e volta para um endereço
// local do próprio app (ver desktop/main.cjs), que troca o código pelo resultado com um segredo só dele.
// O Discord segue o mesmo caminho, para os dois funcionarem igual.
import { Check, Link2, Unlink } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { desktop } from '../lib/desktop';
import type { Me } from '../lib/types';
import { LINK_SIGNUP_KEY, useApp, type ExternalProvider } from '../store/app';
import { toast } from '../store/toast';
import { CLAIM_ROLES_KEY } from '../lib/carriedRoles';
import { BirthDateInput, birthDateError } from './BirthDate';
import { Button, Input } from './ui';

const LABEL: Record<ExternalProvider, string> = { google: 'Google', discord: 'Discord' };
const ACCOUNT: Record<ExternalProvider, string> = { google: 'conta Google', discord: 'conta do Discord' };

// o que esta instalação tem ligado (uma leitura do /config por tela aberta; o último resultado fica de ponto de partida)
type Enabled = { google: boolean; discord: boolean; discordImport: boolean };
let enabledCache: Enabled = { google: false, discord: false, discordImport: false };
let configReq: Promise<Enabled> | null = null;
function useEnabled() {
  const [on, setOn] = useState(enabledCache);
  useEffect(() => {
    configReq ??= api
      .get<{ googleLogin?: boolean; discordLogin?: boolean; discordImport?: boolean }>('/config')
      .then((c) => (enabledCache = { google: !!c.googleLogin, discord: !!c.discordLogin, discordImport: !!c.discordImport }))
      .finally(() => setTimeout(() => (configReq = null), 0));
    configReq.then(setOn, () => {});
  }, []);
  return on;
}
/** "Trazer do Discord" ligado nesta instalação (o bot de leitura configurado). */
export const useDiscordImportEnabled = () => useEnabled().discordImport;
export function useExternalEnabled(): Record<ExternalProvider, boolean> {
  const { google, discord } = useEnabled();
  return { google, discord };
}

type HandoffResult = { token: string } | { mfa: string } | { signup: string } | { linked: true } | { error: string };

/**
 * Abre o login no navegador padrão e espera ele voltar para o app (até 10 min). O Discord só funciona nas
 * versões do app que já sabem abrir outros logins além do Google (oauthAuth).
 */
function useDesktopHandoff(provider: ExternalProvider, onResult: (r: HandoffResult) => void) {
  const [waiting, setWaiting] = useState(false);
  const alive = useRef(true);
  const cancelBridge = () => void (desktop?.oauthAuthCancel ?? desktop?.googleAuthCancel)?.();
  const cancel = () => {
    cancelBridge();
    setWaiting(false);
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      cancelBridge();
    };
  }, []);

  async function start(link?: string) {
    const open = desktop?.oauthAuth
      ? (l?: string) => desktop!.oauthAuth!(provider, l)
      : provider === 'google' && desktop?.googleAuth
        ? (l?: string) => desktop!.googleAuth!(l)
        : null;
    if (!open) {
      onResult({ error: `Atualize o app do Concord para entrar com o ${LABEL[provider]}: feche e abra o app de novo, ou baixe a versão nova no site.` });
      return;
    }
    setWaiting(true);
    try {
      const back = await open(link);
      if (back && alive.current) onResult(await api.post<HandoffResult>('/auth/handoff', back));
    } catch (err) {
      if (alive.current) onResult({ error: (err as Error).message });
    } finally {
      if (alive.current) setWaiting(false);
    }
  }
  return { waiting, start, cancel };
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function DiscordLogo({ color = '#5865F2', size = 18 }: { color?: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path
        fill={color}
        d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"
      />
    </svg>
  );
}

const Logo = ({ provider }: { provider: ExternalProvider }) => (provider === 'google' ? <GoogleLogo /> : <DiscordLogo />);

/** Um botão "Entrar com …" (o login abre no navegador; no app desktop, no navegador padrão). */
function ProviderButton({
  provider,
  onError,
  onStart,
  onAbort,
}: {
  provider: ExternalProvider;
  onError: (msg: string) => void;
  onStart?: () => void;
  /** o login foi cancelado ou deu erro (no app desktop): desfaz o que onStart preparou */
  onAbort?: () => void;
}) {
  const loginWithToken = useApp((s) => s.loginWithToken);
  const handoff = useDesktopHandoff(provider, (r) => {
    if ('token' in r) void loginWithToken(r.token).catch((e) => onError((e as Error).message));
    else if ('mfa' in r) useApp.setState({ mfaTicket: r.mfa });
    else if ('signup' in r) useApp.setState({ externalSignup: { provider, ticket: r.signup } });
    else if ('error' in r) {
      onAbort?.();
      onError(r.error);
    }
  });
  const { waiting, start } = handoff;
  const cancel = () => {
    onAbort?.();
    handoff.cancel();
  };

  if (waiting) {
    return (
      <div className="rounded-2xl bg-surface-3 p-3 text-center text-sm text-fg-muted">
        Continue no navegador que abriu. Assim que você entrar, o app continua sozinho.
        <button type="button" onClick={cancel} className="mt-1 block w-full text-xs font-semibold text-fg-subtle hover:text-fg">
          Cancelar
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        onError('');
        onStart?.();
        if (desktop) void start();
        else {
          // vindo de um convite: volta pra ele depois do login (e, no Discord, já traz os cargos)
          const code = useApp.getState().pendingInvite;
          if (code) sessionStorage.setItem(PENDING_INVITE_KEY, code);
          location.href = `/api/auth/${provider}/start${code && provider === 'discord' ? `?invite=${encodeURIComponent(code)}` : ''}`;
        }
      }}
      className={
        provider === 'google'
          ? 'flex h-11 w-full items-center justify-center gap-3 rounded-full bg-white font-display text-sm font-bold text-[#1f1f1f] transition-colors hover:bg-[#f1f1f1]'
          : 'flex h-11 w-full items-center justify-center gap-3 rounded-full bg-[#5865F2] font-display text-sm font-bold text-white transition-colors hover:bg-[#4752c4]'
      }
    >
      {provider === 'google' ? <GoogleLogo /> : <DiscordLogo color="#fff" />} Entrar com {LABEL[provider]}
    </button>
  );
}

/**
 * Vai ao Discord e volta (trazer servidor, trazer cargos). No navegador, a própria aba vai. No app desktop, o Discord
 * abre numa janela do app e, na volta, esta página recarrega com o resultado no # (como faria no navegador).
 */
export async function goViaDiscord(url: string) {
  if (!desktop) {
    location.href = url;
    return;
  }
  if (!desktop.discordWindow) throw new Error('Atualize o app do Concord para usar isso: feche e abra o app de novo, ou baixe a versão nova no site.');
  const back = await desktop.discordWindow(new URL(url, location.origin).href);
  if (!back) return;
  location.hash = new URL(back).hash;
  location.reload();
}

/** Guarda o convite enquanto a pessoa vai ao Discord (a página recarrega na volta) e entra direto nele depois. */
export const PENDING_INVITE_KEY = 'concord.pendingInvite';

/**
 * Vai pro Discord a partir do convite de um servidor trazido de lá: o login também lê os cargos da pessoa nele.
 * Sem login: entra ou cria a conta pelo Discord. Com login e Discord conectado: entra de novo (mesma conta).
 * Com login e sem Discord: conecta o Discord a esta conta (com a página de confirmar).
 */
export async function goDiscordWithRoles(code: string) {
  sessionStorage.setItem(PENDING_INVITE_KEY, code);
  const me = useApp.getState().me;
  const invite = `invite=${encodeURIComponent(code)}`;
  if (me && !me.discordLinked) {
    const { ticket } = await api.post<{ ticket: string }>('/me/discord/link-ticket');
    return goViaDiscord(`/api/auth/discord/start?link=${encodeURIComponent(ticket)}&${invite}`);
  }
  return goViaDiscord(`/api/auth/discord/start?${invite}`);
}

/**
 * Quem já é membro de um servidor trazido traz os cargos do Discord depois: vai ao Discord (conectando a conta,
 * se ainda não estiver) e, na volta, o app pede os cargos (ver claimRolesNow no store).
 */
export async function claimDiscordRoles(serverId: string) {
  sessionStorage.setItem(CLAIM_ROLES_KEY, serverId);
  const { ticket } = await api.post<{ ticket: string }>('/me/discord/link-ticket');
  return goViaDiscord(`/api/auth/discord/start?link=${encodeURIComponent(ticket)}&server=${encodeURIComponent(serverId)}`);
}

/** Botões "Entrar com Google" e "Entrar com Discord" da tela de login (só os que o servidor tiver configurados). */
export function ExternalLoginButtons() {
  const enabled = useExternalEnabled();
  const [error, setError] = useState('');
  const list = (['google', 'discord'] as const).filter((p) => enabled[p]);
  if (list.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 text-xs text-fg-subtle">
        <span className="h-px flex-1 bg-line" /> ou <span className="h-px flex-1 bg-line" />
      </div>
      {list.map((p) => (
        <ProviderButton key={p} provider={p} onError={setError} />
      ))}
      {error && <p className="rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
    </div>
  );
}

interface SignupPreview {
  profile: { username: string | null; displayName: string | null; avatar: boolean; banner: boolean } | null;
}

/**
 * Conta de fora que ainda não está em nenhuma conta do Concord. Antes de criar uma conta nova,
 * pergunta se a pessoa já tem conta: aí ela entra com a senha e a conta de fora fica conectada a essa
 * conta (sem isso, quem já tinha conta acabava criando uma segunda, vazia). Pelo Discord, o nome, o @ e
 * a foto de lá já vêm preenchidos.
 */
export function ExternalSignupForm() {
  const pending = useApp((s) => s.externalSignup)!;
  const provider = pending.provider;
  const label = LABEL[provider];
  const submit = useApp((s) => s.externalSignupSubmit);
  const link = useApp((s) => s.externalSignupLink);
  const [step, setStep] = useState<'choose' | 'link' | 'create'>('choose');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [copyPhotos, setCopyPhotos] = useState(true);
  const [profile, setProfile] = useState<SignupPreview['profile']>(null);
  const [error, setError] = useState('');
  const [nameTaken, setNameTaken] = useState(false);
  const [loading, setLoading] = useState(false);
  const [desktopDone, setDesktopDone] = useState<'created' | 'linked' | null>(null);
  const enabled = useExternalEnabled();
  const others = (['google', 'discord'] as const).filter((o) => o !== provider && enabled[o]);

  // o que dá para trazer da conta de fora (só o Discord manda)
  useEffect(() => {
    api.get<SignupPreview>(`/auth/${provider}/signup/${encodeURIComponent(pending.ticket)}`).then((r) => {
      if (!r.profile) return;
      setProfile(r.profile);
      if (r.profile.username) setUsername((u) => u || r.profile!.username!);
      if (r.profile.displayName) setDisplayName((d) => d || r.profile!.displayName!);
    }, () => {});
  }, [provider, pending.ticket]);

  const go = (s: typeof step) => {
    setStep(s);
    setError('');
    setNameTaken(false);
    setPassword('');
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNameTaken(false);
    setLoading(true);
    try {
      const ageError = step === 'create' ? birthDateError(birthDate) : null;
      if (ageError) throw new Error(ageError);
      const r = step === 'link' ? await link(username, password) : await submit(username, displayName, birthDate, copyPhotos && hasPhotos);
      if (r === 'desktop') setDesktopDone(step === 'link' ? 'linked' : 'created');
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      setNameTaken(step === 'create' && /já está em uso/.test(msg));
      if (/expirou/.test(msg)) useApp.setState({ externalSignup: null });
    } finally {
      setLoading(false);
    }
  }

  const hasPhotos = !!(profile?.avatar || profile?.banner);
  const photoLabel = profile?.avatar && profile?.banner ? 'a foto e o banner' : profile?.avatar ? 'a foto' : 'o banner';

  if (desktopDone) {
    return (
      <div className="space-y-3 p-8 text-center md:p-10">
        <h2 className="text-2xl font-bold">{desktopDone === 'linked' ? `${label} conectado! 🎉` : 'Conta criada! 🎉'}</h2>
        <p className="text-sm text-fg-muted">Pode voltar para o app do Concord: ele já entrou na sua conta.</p>
      </div>
    );
  }

  const back = (
    <button
      type="button"
      onClick={() => (step === 'choose' ? useApp.setState({ externalSignup: null }) : go('choose'))}
      className="w-full text-sm font-semibold text-fg-muted hover:text-fg"
    >
      Voltar
    </button>
  );

  if (step === 'choose') {
    return (
      // tela curta: fica no meio do cartão, não grudada no topo
      <div className="flex flex-col justify-center gap-3 p-8 md:p-10">
        <div className="mb-4">
          <h2 className="flex items-center gap-2 text-2xl font-bold">
            <Logo provider={provider} /> Você já tem conta no Concord?
          </h2>
          <p className="mt-1 text-sm text-fg-muted">Essa {ACCOUNT[provider]} ainda não está ligada a nenhuma conta do Concord.</p>
        </div>
        <Button className="h-11 w-full" onClick={() => go('link')}>
          Já tenho conta: conectar o {label} a ela
        </Button>
        <Button variant="secondary" className="h-11 w-full" onClick={() => go('create')}>
          Não tenho: criar uma conta nova
        </Button>
        <div className="pt-1">{back}</div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 p-8 md:p-10">
      <div className="mb-6">
        <h2 className="flex items-center gap-2 text-2xl font-bold">
          <Logo provider={provider} /> {step === 'link' ? 'Conectar sua conta' : 'Quase lá!'}
        </h2>
        <p className="mt-1 text-sm text-fg-muted">
          {step === 'link'
            ? `Entre com seu usuário e senha do Concord uma vez. Depois disso, "Entrar com ${label}" já abre essa conta.`
            : profile
              ? `Trouxemos o seu nome do ${label}. Confira e mude o que quiser. Você entra sempre pelo ${label}, sem senha.`
              : `Escolha como você vai aparecer no Concord. Você entra sempre pelo ${label}, sem senha.`}
        </p>
      </div>
      <Input label={step === 'link' ? 'Usuário' : 'Nome de usuário'} value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required autoComplete="username" hint={step === 'create' ? 'Letras, números, _ e .' : undefined} />
      {step === 'link' ? (
        <Input label="Senha" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
      ) : (
        <>
          <Input label="Nome de exibição" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Como os outros vão te ver" />
          <BirthDateInput value={birthDate} onChange={setBirthDate} />
          {hasPhotos && (
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-surface-3 p-3 text-sm">
              <input type="checkbox" checked={copyPhotos} onChange={(e) => setCopyPhotos(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
              <span>
                <span className="font-semibold">Usar {photoLabel} do {label}</span>
                <span className="block text-xs text-fg-muted">Copiamos uma vez para o Concord. Dá para trocar depois. Quem tem menos de 18 escolhe a foto na galeria.</span>
              </span>
            </label>
          )}
        </>
      )}
      {error && (
        <div className="rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-red-300">
          {error}
          {nameTaken && (
            <button type="button" onClick={() => go('link')} className="mt-1 block font-semibold text-fg hover:underline">
              Essa conta é minha: conectar o {label} a ela
            </button>
          )}
        </div>
      )}
      <Button type="submit" loading={loading} className="h-11 w-full">
        {step === 'link' ? 'Entrar e conectar' : 'Criar conta'}
      </Button>
      {step === 'link' && others.length > 0 && (
        // quem entra pelo Google não tem senha: entra por lá e o {label} é conectado na volta
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-xs text-fg-subtle">
            <span className="h-px flex-1 bg-line" /> ou, sem senha <span className="h-px flex-1 bg-line" />
          </div>
          {others.map((o) => (
            <ProviderButton
              key={o}
              provider={o}
              onError={setError}
              onStart={() => sessionStorage.setItem(LINK_SIGNUP_KEY, JSON.stringify({ provider, ticket: pending.ticket, at: Date.now() }))}
              onAbort={() => sessionStorage.removeItem(LINK_SIGNUP_KEY)}
            />
          ))}
        </div>
      )}
      {back}
    </form>
  );
}

/** Configurações > Conta: conectar ou desconectar uma conta de fora. */
export function ExternalAccountSection({ provider }: { provider: ExternalProvider }) {
  const enabled = useExternalEnabled()[provider];
  const me = useApp((s) => s.me)!;
  const setMe = useApp((s) => s.setMe);
  const label = LABEL[provider];
  const linked = provider === 'google' ? !!me.googleLinked : !!me.discordLinked;
  // sem senha, dá para desconectar se a outra conta de fora continuar ligada
  const otherLinked = provider === 'google' ? !!me.discordLinked : !!me.googleLinked;
  const canUnlink = !!me.hasPassword || otherLinked;
  const refresh = async () => setMe(await api.get<Me>('/me'));
  const { waiting, start, cancel } = useDesktopHandoff(provider, (r) => {
    if ('linked' in r) {
      toast.success(`${provider === 'google' ? 'Conta Google conectada' : 'Conta do Discord conectada'}.`);
      void refresh();
    } else if ('error' in r) toast.error(r.error);
  });
  if (!enabled && !linked) return null;

  async function connect() {
    try {
      const { ticket } = await api.post<{ ticket: string }>(`/me/${provider}/link-ticket`);
      if (desktop) void start(ticket);
      else location.href = `/api/auth/${provider}/start?link=${encodeURIComponent(ticket)}`;
    } catch (err) {
      toast.error(err);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface-0 p-4">
      <Logo provider={provider} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{provider === 'google' ? 'Conta Google' : 'Conta do Discord'}</div>
        <div className="text-xs text-fg-muted">
          {linked ? `Conectada: você pode entrar com o ${label}.` : `Conecte para entrar com o ${label}, sem digitar senha.`}
          {linked && !canUnlink && ' Sua conta não tem senha: crie uma abaixo se quiser poder desconectar.'}
        </div>
      </div>
      {linked ? (
        <>
          <span className="flex items-center gap-1 text-sm font-semibold text-ok">
            <Check size={15} /> Conectada
          </span>
          {canUnlink && (
            <Button variant="ghost" className="h-9" onClick={() => void api.del<Me>(`/me/${provider}`).then(setMe, toast.error)}>
              <Unlink size={14} /> Desconectar
            </Button>
          )}
        </>
      ) : waiting ? (
        <Button variant="secondary" className="h-9" onClick={cancel}>
          Cancelar (continue no navegador)
        </Button>
      ) : (
        <Button variant="secondary" className="h-9" onClick={() => void connect()}>
          <Link2 size={14} /> Conectar
        </Button>
      )}
    </div>
  );
}
