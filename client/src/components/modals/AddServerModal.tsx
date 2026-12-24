import { Link2, MessagesSquare, Sparkles, Users } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import type { CarriedRoles, InvitePreview, ServerSummary } from '../../lib/types';
import { announceCarried } from '../../lib/carriedRoles';
import { useApp } from '../../store/app';
import { Avatar, Button, Input, Modal, Spinner, cx } from '../ui';
import { DiscordLogo, goDiscordWithRoles, useDiscordImportEnabled } from '../ExternalLogin';

function extractCode(input: string) {
  const v = input.trim();
  const m = v.match(/invite\/([\w-]+)/);
  return m ? m[1] : v;
}

export function AddServerModal({ initialTab = 'create', code, autoJoin }: { initialTab?: 'create' | 'join'; code?: string; autoJoin?: boolean }) {
  const close = useApp((s) => s.closeModal);
  const [tab, setTab] = useState(initialTab);

  return (
    <Modal title="Adicionar servidor" subtitle="Crie seu próprio espaço ou entre em um existente." onClose={close}>
      <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-surface-0 p-1">
        {(['create', 'join'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cx(
              'flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors',
              tab === t ? 'bg-surface-4 text-fg' : 'text-fg-muted hover:text-fg',
            )}
          >
            {t === 'create' ? <Sparkles size={16} /> : <Link2 size={16} />}
            {t === 'create' ? 'Criar' : 'Entrar com convite'}
          </button>
        ))}
      </div>
      {tab === 'create' ? <CreateForm /> : <JoinForm initialCode={code} autoJoin={autoJoin} />}
    </Modal>
  );
}

function CreateForm() {
  const me = useApp((s) => s.me)!;
  const [name, setName] = useState(`Servidor de ${me.displayName}`);
  const [template, setTemplate] = useState<'friends' | 'community'>('friends');
  // servidor baixinho: só adolescentes criam (o servidor confere idade e responsável)
  const [kids, setKids] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const server = await api.post<ServerSummary>('/servers', { name, template, ...(kids ? { kids: true } : {}) });
      const st = useApp.getState();
      useApp.setState({ servers: [...st.servers, server] });
      st.openServer(server.id);
      st.closeModal();
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <FromDiscord />
      <Input label="Nome do servidor" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Modelo">
        {(
          [
            ['friends', <Users key="i" size={20} />, 'Amigos', 'Chat e salas pra jogar junto'],
            ['community', <MessagesSquare key="i" size={20} />, 'Comunidade', 'Anúncios e fóruns de ideias, bugs e ajuda'],
          ] as const
        ).map(([id, icon, label, hint]) => (
          <button
            type="button"
            role="radio"
            aria-checked={template === id}
            key={id}
            onClick={() => setTemplate(id)}
            className={cx(
              'rounded-xl border p-3 text-left transition-colors',
              template === id ? 'border-accent bg-accent/10' : 'border-line bg-surface-0 hover:bg-surface-3',
            )}
          >
            {icon}
            <div className="mt-1 font-semibold">{label}</div>
            <div className="text-xs text-fg-muted">{hint}</div>
          </button>
        ))}
      </div>
      <p className="text-xs text-fg-subtle">
        {template === 'friends' ? (
          <>
            Já vem com <b>#geral</b>, <b>#clipes-e-prints</b>, as salas <b>Sala de Transmissão</b> e <b>Lounge</b>, e os cargos Admin e Moderador.
          </>
        ) : (
          <>
            Já vem com <b>#anúncios</b> e <b>#boas-vindas</b> (só a moderação escreve), os fóruns <b>ideias</b>, <b>bugs</b>, <b>feedback</b> e{' '}
            <b>ajuda</b>, <b>#geral</b>, <b>#off-topic</b> e duas salas de voz.
          </>
        )}
      </p>
      {me.ageBand === 'minor' && (
        <label className="flex cursor-pointer gap-3 rounded-xl border border-line bg-surface-0 p-3 text-sm">
          <input type="checkbox" checked={kids} onChange={(e) => setKids(e.target.checked)} className="mt-0.5 accent-[var(--color-accent)]" />
          <span>
            <b>Só para adolescentes</b>
            <span className="block text-xs text-fg-muted">
              Só entra quem tem de 13 a 17 anos, nenhum adulto. Ninguém liga câmera (dá para transmitir a tela). Quem tem menos de 16 precisa da
              autorização de um responsável, em Configurações → Conta.
            </span>
          </span>
        </label>
      )}
      {error && <p className="text-sm text-red-300">{error}</p>}
      <Button type="submit" loading={loading} className="w-full">
        Criar servidor
      </Button>
    </form>
  );
}

/** Atalho pro importador: só aparece com o bot de leitura configurado. */
function FromDiscord() {
  const on = useDiscordImportEnabled();
  if (!on) return null;
  return (
    <button
      type="button"
      onClick={() => useApp.setState({ modal: { type: 'discordImport' } })}
      className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface-0 p-3 text-left transition-colors hover:bg-surface-3"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#5865F2]">
        <DiscordLogo color="#fff" size={22} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Trazer do Discord</span>
        <span className="block text-xs text-fg-muted">Canais, cargos e emojis do seu servidor de lá, montados aqui.</span>
      </span>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="text-fg-subtle" aria-hidden="true">
        <path d="M9 5l7 7-7 7" />
      </svg>
    </button>
  );
}

function JoinForm({ initialCode, autoJoin }: { initialCode?: string; autoJoin?: boolean }) {
  const [input, setInput] = useState(initialCode ?? '');
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const code = extractCode(input);
    setPreview(null);
    setError('');
    if (code.length < 6) return;
    const t = setTimeout(() => {
      api.get<InvitePreview>(`/invites/${encodeURIComponent(code)}`).then(setPreview).catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(t);
  }, [input]);

  // voltou do Discord a partir deste convite: entra sozinho, com os cargos
  useEffect(() => {
    if (autoJoin && preview && !loading) void join();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoJoin, preview]);

  async function join(e?: FormEvent) {
    e?.preventDefault();
    setLoading(true);
    try {
      const server = await api.post<ServerSummary & { carried?: CarriedRoles }>(`/invites/${encodeURIComponent(extractCode(input))}`);
      announceCarried(server.carried);
      const st = useApp.getState();
      if (!st.servers.some((s) => s.id === server.id)) useApp.setState({ servers: [...st.servers, server] });
      st.openServer(server.id);
      st.closeModal();
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  }

  return (
    <form onSubmit={join} className="space-y-4">
      <Input
        label="Link ou código do convite"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder={`${location.origin}/invite/abc123`}
        autoFocus
      />
      {preview ? (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-0 p-3">
          <Avatar name={preview.server.name} color={preview.server.iconColor} src={preview.server.iconUrl} size={48} className="[&>*]:rounded-2xl" />
          <div>
            <div className="font-bold">{preview.server.name}</div>
            <div className="text-xs text-fg-muted">{preview.memberCount} membro(s)</div>
          </div>
        </div>
      ) : (
        input.length >= 6 && !error && (
          <div className="flex justify-center py-2">
            <Spinner />
          </div>
        )
      )}
      {preview?.discordRoles && !autoJoin ? (
        <div className="rounded-xl border border-[#5865F2]/30 bg-[#5865F2]/8 p-3">
          <div className="text-sm font-semibold">Esse servidor veio do Discord</div>
          <p className="mt-0.5 text-xs text-fg-muted">Entre com o Discord e chegue com os mesmos cargos que você tem lá.</p>
          <button
            type="button"
            onClick={() => void goDiscordWithRoles(extractCode(input)).catch((err: Error) => setError(err.message))}
            className="mt-2.5 flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#5865F2] font-display text-sm font-bold text-white transition-colors hover:bg-[#4752c4]"
          >
            <DiscordLogo color="#fff" /> Entrar com Discord e trazer meus cargos
          </button>
        </div>
      ) : null}
      {error && <p className="text-sm text-red-300">{error}</p>}
      <Button type="submit" loading={loading} disabled={!preview} className="w-full">
        {preview?.alreadyMember ? 'Abrir servidor' : 'Entrar no servidor'}
      </Button>
    </form>
  );
}
