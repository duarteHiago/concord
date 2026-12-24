import { Mail, MonitorUp, ShieldCheck, Users } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { EMAIL_PROVIDER_NAMES, emailDomainAllowed } from '../../../shared/email.ts';
import { api } from '../lib/api';
import { useSignupConfig } from '../lib/serverConfig';
import type { InvitePreview } from '../lib/types';
import { useApp } from '../store/app';
import { toast } from '../store/toast';
import { Captcha } from './Captcha';
import { ForgotByEmail, useEmailRecovery } from './EmailRecovery';
import { ExternalLoginButtons, ExternalSignupForm } from './ExternalLogin';
import { TwoFactorStep } from './TwoFactor';
import { BirthDateInput, birthDateError } from './BirthDate';
import { Avatar, Button, Input } from './ui';

type Mode = 'login' | 'register' | 'reset' | 'forgot';

const TITLES: Record<Mode, [string, string]> = {
  login: ['Bem-vindo de volta!', 'Que bom te ver de novo.'],
  register: ['Criar uma conta', 'Leva menos de um minuto.'],
  reset: ['Esqueci minha senha', 'Use o código de recuperação que você guardou ao criar a conta.'],
  forgot: ['Esqueci minha senha', 'Mandamos um link para o e-mail cadastrado na sua conta.'],
};

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  // cadastro com e-mail: depois do formulário, a tela do código
  const [signup, setSignup] = useState<{ signupId: string; email: string } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login, register, resetPassword } = useApp();
  const signupConfig = useSignupConfig();
  const emailRequired = !!signupConfig?.emailRequired;
  const captchaKey = signupConfig?.captchaSiteKey ?? null;

  const switchMode = (m: Mode) => {
    setMode(m);
    setError('');
    setPassword('');
  };
  const pendingInvite = useApp((s) => s.pendingInvite);
  const externalSignup = useApp((s) => s.externalSignup);
  const mfaTicket = useApp((s) => s.mfaTicket);
  const emailOn = useEmailRecovery();
  const [invite, setInvite] = useState<InvitePreview | null>(null);

  useEffect(() => {
    if (!pendingInvite) return;
    api.get<InvitePreview>(`/invites/${encodeURIComponent(pendingInvite)}`).then((p) => {
      setInvite(p);
      setMode('register');
    }, () => setInvite(null));
  }, [pendingInvite]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const ageError = mode === 'register' ? birthDateError(birthDate) : null;
      if (ageError) throw new Error(ageError);
      if (mode === 'login') await login(username, password);
      else if (mode === 'register' && emailRequired) {
        if (!emailDomainAllowed(email.trim())) throw new Error(`Use um e-mail do ${EMAIL_PROVIDER_NAMES}.`);
        setSignup(await api.post<{ signupId: string; email: string }>('/auth/register/start', { username, password, displayName, email: email.trim(), captchaToken: captcha, birthDate }));
      } else if (mode === 'register') await register(username, password, displayName, captcha, birthDate);
      else await resetPassword(username, code, password);
    } catch (err) {
      setError((err as Error).message);
      // o token do captcha vale uma vez só
      if (mode === 'register' && captchaKey) setCaptchaReset((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }

  const needsCaptcha = mode === 'register' && !!captchaKey && !captcha;

  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden p-4">
      <div className="pointer-events-none absolute -top-40 -left-40 h-[520px] w-[520px] rounded-full bg-accent/25 blur-[120px]" />
      <div className="pointer-events-none absolute -right-40 -bottom-40 h-[520px] w-[520px] rounded-full bg-accent-2/20 blur-[120px]" />

      <div className="relative grid w-full max-w-4xl animate-pop-in overflow-hidden rounded-3xl border border-line bg-surface-2/80 shadow-2xl backdrop-blur-xl md:min-h-[500px] md:grid-cols-2">
        <div className="hidden flex-col justify-between gap-8 bg-gradient-to-br from-accent/20 via-transparent to-accent-2/10 p-10 md:flex">
          <img src="/brand/concord-logo.png" alt="Concord" className="h-11 w-auto self-start" />
          <div className="space-y-6">
            <h1 className="text-4xl leading-tight font-extrabold">
              Transmita sua tela a <span className="text-brand">60 fps</span>, junto com quem importa.
            </h1>
            <ul className="space-y-3 text-sm text-fg-muted">
              <li className="flex items-center gap-3">
                <MonitorUp size={18} className="text-accent-2" /> Tela inteira, janela ou aba em até 4K
              </li>
              <li className="flex items-center gap-3">
                <Users size={18} className="text-accent-2" /> Servidores, salas de voz e chat em tempo real
              </li>
              <li className="flex items-center gap-3">
                <ShieldCheck size={18} className="text-accent-2" /> Cargos e permissões no estilo Discord
              </li>
            </ul>
          </div>
          <p className="text-xs text-fg-subtle">
            Hospedado por você, sem limites de qualidade. ·{' '}
            <a href="/privacidade/" target="_blank" rel="noreferrer" className="hover:text-fg">
              Privacidade
            </a>{' '}
            ·{' '}
            <a href="/termos/" target="_blank" rel="noreferrer" className="hover:text-fg">
              Termos
            </a>
          </p>
        </div>

        {mfaTicket ? (
          <TwoFactorStep />
        ) : externalSignup ? (
          <ExternalSignupForm />
        ) : signup && mode === 'register' ? (
          <SignupCodeStep
            signup={signup}
            onBack={() => {
              setSignup(null);
              setCaptchaReset((n) => n + 1);
            }}
          />
        ) : mode === 'forgot' ? (
          <div className="space-y-4 p-8 md:p-10">
            <div className="mb-6">
              <h2 className="text-2xl font-bold">{TITLES.forgot[0]}</h2>
              <p className="mt-1 text-sm text-fg-muted">{TITLES.forgot[1]}</p>
            </div>
            <ForgotByEmail login={username} setLogin={setUsername} />
            <button type="button" onClick={() => switchMode('reset')} className="text-sm font-semibold text-fg-muted hover:text-accent">
              Não cadastrei e-mail: usar o código de recuperação
            </button>
            <p className="text-sm text-fg-muted">
              Lembrou a senha?{' '}
              <button type="button" className="font-semibold text-accent hover:underline" onClick={() => switchMode('login')}>
                Entrar
              </button>
            </p>
          </div>
        ) : (
        <form onSubmit={submit} className="space-y-4 p-8 md:p-10">
          {invite && (
            <div className="mb-2 flex items-center gap-3 rounded-xl border border-accent/40 bg-accent/10 p-3">
              <Avatar name={invite.server.name} color={invite.server.iconColor} src={invite.server.iconUrl} size={44} className="[&>*]:rounded-2xl" />
              <div className="min-w-0">
                <div className="text-xs text-fg-muted">Você foi convidado para</div>
                <div className="truncate font-bold">{invite.server.name}</div>
                <div className="text-xs text-fg-subtle">
                  {invite.discordRoles
                    ? 'Veio do Discord: entre com ele e chegue com seus cargos'
                    : `${invite.memberCount} membro(s) · entre ou crie sua conta para aceitar`}
                </div>
              </div>
            </div>
          )}
          <div className="mb-6">
            <h2 className="text-2xl font-bold">{TITLES[mode][0]}</h2>
            <p className="mt-1 text-sm text-fg-muted">{TITLES[mode][1]}</p>
          </div>
          {/* no login dá para usar o e-mail da conta; cadastro e código de recuperação continuam pelo usuário */}
          <Input
            label={mode === 'login' ? 'Usuário ou e-mail' : 'Usuário'}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoFocus
            autoComplete="username"
            required
          />
          {mode === 'register' && (
            <Input label="Nome de exibição" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Como os outros vão te ver" />
          )}
          {mode === 'register' && <BirthDateInput value={birthDate} onChange={setBirthDate} />}
          {mode === 'register' && emailRequired && (
            <Input
              label="E-mail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              hint={`${EMAIL_PROVIDER_NAMES}. Mandamos um código para confirmar; ninguém vê seu e-mail.`}
              required
            />
          )}
          {mode === 'reset' && (
            <Input
              label="Código de recuperação"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="one-time-code"
              className="font-mono tracking-wider uppercase"
              required
            />
          )}
          <Input
            label={mode === 'reset' ? 'Nova senha' : 'Senha'}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            hint={mode === 'login' ? undefined : 'Mínimo de 6 caracteres'}
            required
          />
          {mode === 'login' && (
            <button type="button" onClick={() => switchMode(emailOn ? 'forgot' : 'reset')} className="-mt-2 text-sm font-semibold text-fg-muted hover:text-accent">
              Esqueci minha senha
            </button>
          )}
          {mode === 'register' && captchaKey && <Captcha siteKey={captchaKey} onToken={setCaptcha} resetKey={captchaReset} />}
          {error && <p className="rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
          <Button type="submit" loading={loading} disabled={needsCaptcha} className="h-11 w-full">
            {mode === 'login' ? 'Entrar' : mode === 'register' ? (emailRequired ? 'Continuar' : 'Criar conta') : 'Redefinir senha'}
          </Button>
          {mode !== 'reset' && <ExternalLoginButtons />}
          {mode === 'reset' && emailOn && (
            <button type="button" onClick={() => switchMode('forgot')} className="text-sm font-semibold text-fg-muted hover:text-accent">
              Receber um link por e-mail
            </button>
          )}
          {mode === 'reset' && (
            <p className="text-xs text-fg-subtle">
              Sem código e sem e-mail cadastrado? Fale com quem administra o Concord.
            </p>
          )}
          {mode === 'register' && (
            <p className="text-xs text-fg-subtle">
              Ao criar a conta você concorda com os{' '}
              <a href="/termos/" target="_blank" rel="noreferrer" className="underline hover:text-fg">
                Termos
              </a>{' '}
              e a{' '}
              <a href="/privacidade/" target="_blank" rel="noreferrer" className="underline hover:text-fg">
                Política de Privacidade
              </a>
              .
            </p>
          )}
          <p className="text-sm text-fg-muted">
            {mode === 'login' ? 'Precisa de uma conta? ' : mode === 'register' ? 'Já tem uma conta? ' : 'Lembrou a senha? '}
            <button type="button" className="font-semibold text-accent hover:underline" onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}>
              {mode === 'login' ? 'Cadastre-se' : 'Entrar'}
            </button>
          </p>
        </form>
        )}
      </div>
    </div>
  );
}

/** Segunda etapa do cadastro: o código de 6 dígitos que chegou no e-mail cria a conta. */
function SignupCodeStep({ signup, onBack }: { signup: { signupId: string; email: string }; onBack: () => void }) {
  const confirm = useApp((s) => s.registerConfirm);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [waitUntil, setWaitUntil] = useState(Date.now() + 60_000);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await confirm(signup.signupId, code);
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  }

  async function resend() {
    try {
      await api.post('/auth/register/resend', { signupId: signup.signupId });
      setWaitUntil(Date.now() + 60_000);
      toast.success('Mandamos um código novo.');
    } catch (err) {
      toast.error(err);
    }
  }

  const wait = Math.max(0, Math.ceil((waitUntil - now) / 1000));
  return (
    <form onSubmit={submit} className="space-y-4 p-8 md:p-10">
      <div className="mb-6">
        <h2 className="flex items-center gap-2 text-2xl font-bold">
          <Mail size={22} className="text-accent" /> Confira seu e-mail
        </h2>
        <p className="mt-1 text-sm text-fg-muted">
          Mandamos um código de 6 dígitos para <b className="text-fg">{signup.email}</b>. Ele vale por 15 minutos. Olhe também o spam.
        </p>
      </div>
      <Input
        label="Código"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="000000"
        className="text-center font-mono text-2xl tracking-[0.4em]"
        autoFocus
        required
      />
      {error && <p className="rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
      <Button type="submit" loading={loading} disabled={code.length !== 6} className="h-11 w-full">
        Criar conta
      </Button>
      <div className="flex items-center justify-between text-sm">
        <button type="button" onClick={onBack} className="font-semibold text-fg-muted hover:text-fg">
          Voltar
        </button>
        <button type="button" disabled={wait > 0} onClick={() => void resend()} className="font-semibold text-accent hover:underline disabled:text-fg-subtle disabled:no-underline">
          {wait > 0 ? `Mandar outro código (${wait} s)` : 'Mandar outro código'}
        </button>
      </div>
    </form>
  );
}
