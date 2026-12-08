// "Conectar o Claude" (/oauth/authorize): a página do login OAuth do conector remoto da equipe (server/src/oauth.ts).
// O claude.ai (ou o Claude Code/Desktop) manda a pessoa para cá; ela entra com a conta de sempre, vê qual app está
// pedindo e o que ele vai poder fazer, e aprova ou recusa. Só a equipe (ADMIN_USERS) aprova.
// Sem login: guarda esta página e volta para ela depois de entrar (ver useOAuthReturn em App.tsx).
import { Bot, Check, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { applyTheme, normalizeTheme } from '../lib/theme';
import type { Me } from '../lib/types';
import { Button, Spinner } from './ui';

export const OAUTH_RETURN_KEY = 'concord.oauthReturn';

interface Preview {
  clientName: string;
  redirectHost: string;
  canApprove: boolean;
}

const params = () => Object.fromEntries(new URLSearchParams(location.search));

export default function OAuthConsent() {
  const [me, setMe] = useState<Me | null | 'none'>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<'approve' | 'deny' | null>(null);

  useEffect(() => {
    document.title = 'Conectar o Claude · Concord';
    api.get<Me>('/me').then(
      (m) => {
        applyTheme(normalizeTheme(m.settings?.theme));
        setMe(m);
        api.get<Preview>(`/oauth/authorize?${new URLSearchParams(params())}`).then(setPreview, (err) => setError(err instanceof ApiError ? err.message : String(err)));
      },
      () => setMe('none'),
    );
  }, []);

  const login = () => {
    try {
      localStorage.setItem(OAUTH_RETURN_KEY, JSON.stringify({ url: location.pathname + location.search, at: Date.now() }));
    } catch {
      // sem localStorage: a pessoa volta pelo app, conectando de novo
    }
    location.assign('/?entrar');
  };

  const decide = async (approve: boolean) => {
    setSending(approve ? 'approve' : 'deny');
    try {
      const r = await api.post<{ redirect: string }>('/oauth/authorize', { params: params(), approve });
      location.assign(r.redirect);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setSending(null);
    }
  };

  let body;
  if (me === null || (me !== 'none' && !preview && !error)) {
    body = <Spinner size={36} />;
  } else if (me === 'none') {
    body = (
      <>
        <p className="text-fg-muted">Entre na sua conta do Concord para conectar o Claude. Depois de entrar, você volta para esta página.</p>
        <Button onClick={login}>Entrar no Concord</Button>
      </>
    );
  } else if (error) {
    body = (
      <>
        <p className="rounded-2xl bg-danger/10 p-4 text-sm text-danger">{error}</p>
        <a href="/" className="text-sm text-fg-muted hover:text-fg">
          Voltar para o Concord
        </a>
      </>
    );
  } else if (preview && !preview.canApprove) {
    body = (
      <>
        <p className="text-fg-muted">
          Só a equipe do Concord pode conectar o Claude a estes dados. Você entrou como <b className="text-fg">@{me.username}</b>.
        </p>
        <Button variant="secondary" loading={sending === 'deny'} onClick={() => void decide(false)}>
          Voltar
        </Button>
      </>
    );
  } else if (preview) {
    body = (
      <>
        <p className="text-fg-muted">
          <b className="text-fg">{preview.clientName}</b> (em <b className="text-fg">{preview.redirectHost}</b>) quer acessar o Concord em nome da equipe, como{' '}
          <b className="text-fg">@{me.username}</b>.
        </p>
        <ul className="w-full space-y-2 rounded-3xl bg-surface-3/60 p-4 text-left text-sm ring-1 ring-line">
          <li className="flex gap-2">
            <Check size={16} className="mt-0.5 shrink-0 text-ok" /> Ler os feedbacks, sem quem mandou e sem os prints
          </li>
          <li className="flex gap-2">
            <Check size={16} className="mt-0.5 shrink-0 text-ok" /> Mudar a situação de um feedback (quem mandou recebe o aviso)
          </li>
          <li className="flex gap-2">
            <Check size={16} className="mt-0.5 shrink-0 text-ok" /> Ver os números do painel e a saúde da VPS
          </li>
          <li className="flex gap-2">
            <X size={16} className="mt-0.5 shrink-0 text-fg-subtle" /> Não lê mensagens, não vê contas e não apaga nada
          </li>
        </ul>
        <p className="flex items-center gap-1.5 text-xs text-fg-subtle">
          <ShieldCheck size={14} /> Você pode revogar quando quiser no portal, em Feedback → Uso pelo agente.
        </p>
        <div className="flex w-full gap-2">
          <Button variant="secondary" className="flex-1" loading={sending === 'deny'} disabled={!!sending} onClick={() => void decide(false)}>
            Recusar
          </Button>
          <Button className="flex-1" loading={sending === 'approve'} disabled={!!sending} onClick={() => void decide(true)}>
            Conectar
          </Button>
        </div>
      </>
    );
  }

  return (
    <div className="flex h-full items-center justify-center bg-surface-1 p-6">
      <main className="panel flex w-full max-w-md flex-col items-center gap-4 p-8 text-center">
        <div className="flex items-center gap-3">
          <img src="/brand/concord-simbolo.svg" alt="" className="h-12 w-12" />
          <span className="text-fg-subtle">+</span>
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-3 ring-1 ring-line">
            <Bot size={26} />
          </span>
        </div>
        <h1 className="font-display text-2xl font-extrabold">Conectar o Claude</h1>
        {body}
      </main>
    </div>
  );
}
