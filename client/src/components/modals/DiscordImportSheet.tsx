import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { P } from '../../../../shared/permissions.ts';
import { ANNOUNCE_NOTE_MAX, announceLines, noteHasLink } from '../../../../shared/discordAnnounce.ts';
import { api } from '../../lib/api';
import type { ServerSummary } from '../../lib/types';
import { useApp, type Modal } from '../../store/app';
import { toast } from '../../store/toast';
import { DiscordLogo, goViaDiscord } from '../ExternalLogin';
import { Spinner, cx } from '../ui';

/**
 * Trazer do Discord: folha por cima do app com 4 passos.
 * 0 apresentação (vai pro Discord autorizar o bot) → 1 conferir (volta com a prévia) → 2 montando → 3 pronto.
 * As animações são CSS (index.css, classes imp-* e arr-brilho).
 */

type PlanRole = { id: string; name: string; color: string | null; permissions: number; risky: boolean };
type PlanChannel = { id: string; name: string; type: 'text' | 'voice' | 'forum'; stage: boolean; categoryId: string | null; overwrites: { roleId: string; deny: number }[] };
type Plan = {
  guildId: string;
  name: string;
  memberCount: number | null;
  iconData: string | null;
  roles: PlanRole[];
  categories: { id: string; name: string }[];
  channels: PlanChannel[];
  emojis: { id: string; name: string }[];
  lost: string[];
  /** esse servidor do Discord já foi trazido antes (as cópias que ainda existem) */
  existing: { serverId: string; name: string | null; mine: boolean; member: boolean; ownerUsername: string; byGuildOwner: boolean; at: number }[];
  /** quem autorizou o bot é o dono do servidor no Discord */
  byOwner: boolean;
  /** o dono no Discord já trouxe: quem não é o dono não monta outra cópia */
  blocked: boolean;
};
/**
 * O mesmo servidor do Discord já está no Concord: avisa antes de criar uma segunda cópia (a turma se dividiria
 * entre as duas). Leva pra cópia que já existe, quando dá. A cópia trazida pelo dono no Discord é a oficial: quem
 * não é o dono não monta outra.
 */
function AlreadyHere({ plan }: { plan: Plan }) {
  // a oficial primeiro (se houver), depois a mais nova
  const first = plan.existing.find((e) => e.byGuildOwner) ?? plan.existing[0];
  const when = new Date(first.at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
  const open = (id: string) => {
    useApp.setState({ modal: null });
    useApp.getState().openServer(id);
  };
  return (
    <div className={cx('mt-4 rounded-2xl p-3.5 ring-1', plan.blocked ? 'bg-danger/10 ring-danger/30' : 'bg-warn/12 ring-warn/30')}>
      <div className="text-[15px] font-bold">{plan.blocked ? 'O dono já trouxe esse servidor' : 'Esse servidor já está no Concord'}</div>
      <p className="mt-0.5 text-[13px] leading-snug text-fg-muted">
        {first.mine ? 'Você trouxe' : `@${first.ownerUsername} trouxe`} em {when}.{!first.member && ' Peça o convite e a turma fica num lugar só.'}
      </p>
      {first.member && first.name && (
        <button type="button" onClick={() => open(first.serverId)} className="mt-2.5 rounded-full bg-surface-0 px-3.5 py-1.5 text-[13px] font-bold ring-1 ring-line hover:bg-surface-3">
          Abrir {first.name}
        </button>
      )}
    </div>
  );
}

/** Quem trouxe não é o dono do servidor no Discord: a cópia vale, mas o dono pode trazer a oficial depois. */
function NotOwner() {
  return (
    <div className="mt-4 rounded-2xl bg-surface-2 p-3.5 ring-1 ring-line">
      <div className="text-[15px] font-bold">Você não é o dono no Discord</div>
      <p className="mt-0.5 text-[13px] leading-snug text-fg-muted">Combine com ele: se o dono trouxer depois, a cópia dele vira a oficial.</p>
    </div>
  );
}

type Result = {
  server: ServerSummary;
  invite: string;
  counts: { roles: number; categories: number; channels: number; stickers: number };
  /** o bot ainda está no servidor do Discord, esperando para postar o aviso (ou sair) */
  announce: { id: string; channels: { id: string; name: string }[] } | null;
};

const I = {
  hash: 'M5 9h14M5 15h14M10 4 8 20M16 4l-2 16',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 8.5h.01',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z',
  voz: 'M11 5 6 9H3v6h3l5 4V5zM16 9a4 4 0 0 1 0 6',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  forum: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
};
const BUILD_SECONDS = 4.4;
const delay = (s: number): CSSProperties => ({ animationDelay: `${s}s` });
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /\p{L}|\p{N}/u.test(w))
    .slice(0, 2)
    .map((w) => [...w][0]!.toUpperCase())
    .join('') || '?';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A barra com as coisas caindo do caminhão: cada uma cai quando a ponta da barra chega nela. */
function Truck({ icons, seconds, loop, height = 6, className }: { icons: (keyof typeof I)[]; seconds: number; loop?: boolean; height?: number; className?: string }) {
  const xs = icons.map((_, i) => (i + 0.6) / (icons.length + 0.2));
  const anim = (s: CSSProperties): CSSProperties => ({ ...s, animationDuration: `${seconds}s`, ...(loop ? { animationIterationCount: 'infinite' } : {}) });
  return (
    <div aria-hidden="true" className={cx('relative h-11', className)}>
      {icons.map((icon, i) => (
        <span
          key={i}
          className="imp-cai absolute bottom-2.5 -ml-[11px] grid h-[22px] w-[22px] place-items-center rounded-[7px] bg-surface-2 text-accent shadow-md"
          style={anim({ left: `${xs[i]! * 100}%`, ...delay(xs[i]! * 0.85 * seconds - 0.15 * seconds) })}
        >
          <Icon d={I[icon]} size={13} />
        </span>
      ))}
      <div className="absolute inset-x-0 bottom-0 overflow-hidden rounded-full bg-surface-4" style={{ height }}>
        <div className="imp-enche h-full rounded-full bg-accent" style={anim({})} />
      </div>
    </div>
  );
}

function Icon({ d, size = 16, className }: { d: string; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={d} />
    </svg>
  );
}

export function Arrow({ width = 56 }: { width?: number }) {
  return (
    <span aria-hidden="true" className="flex items-center">
      <span className="arr-brilho h-[3px] rounded-full" style={{ width }} />
      <svg viewBox="0 0 12 12" width="12" height="12" className="-ml-0.5 text-accent">
        <path d="M3 1.5 9 6l-6 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function GuildIcon({ plan, size }: { plan: Plan; size: 'sm' | 'lg' }) {
  const box = size === 'sm' ? 'h-10 w-10 rounded-xl text-sm' : 'h-14 w-14 rounded-2xl text-lg';
  return plan.iconData ? (
    <img src={plan.iconData} alt="" className={cx('shrink-0 object-cover', box)} />
  ) : (
    <span className={cx('grid shrink-0 place-items-center bg-fg font-display font-extrabold text-surface-2', box)}>{initials(plan.name)}</span>
  );
}

const ConcordTile = () => (
  <span className="relative grid h-14 w-14 place-items-center rounded-2xl bg-accent">
    <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
      <path fill="#fff" d="M4 7.5A3.5 3.5 0 0 1 7.5 4h9A3.5 3.5 0 0 1 20 7.5v6a3.5 3.5 0 0 1-3.5 3.5H11l-4.2 3.2c-.5.4-1.3 0-1.3-.6V17A3.5 3.5 0 0 1 4 13.5z" />
    </svg>
    <span className="absolute top-[9px] right-[9px] h-2.5 w-2.5 rounded-full border-2 border-accent bg-accent-2" />
  </span>
);

function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={cx('relative h-7 w-[46px] shrink-0 rounded-full transition-colors duration-200', on ? 'bg-accent' : 'bg-line-strong')}
    >
      <i
        className="absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-[left] duration-200 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{ left: on ? 20 : 2 }}
      />
    </button>
  );
}

const Label = ({ children }: { children: ReactNode }) => (
  <div className="px-3.5 pt-[18px] pb-1.5 text-[11px] font-extrabold tracking-wide text-fg-subtle uppercase">{children}</div>
);
const Group = ({ children }: { children: ReactNode }) => (
  <div className="divide-y divide-line overflow-hidden rounded-xl bg-surface-2">{children}</div>
);
const Primary = ({ children, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button
    type="button"
    {...rest}
    className={cx('flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-accent font-extrabold text-on-accent transition hover:bg-accent-hover disabled:opacity-60', className)}
  >
    {children}
  </button>
);

export function DiscordImportSheet({ planId }: Extract<Modal, { type: 'discordImport' }>) {
  const close = () => useApp.setState({ modal: null });
  const [step, setStep] = useState(planId ? 1 : 0);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [emojis, setEmojis] = useState(true);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && step !== 2 && useApp.setState({ modal: null });
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  useEffect(() => {
    if (!planId) return;
    api.get<Plan>(`/discord/import/${encodeURIComponent(planId)}`).then(
      (p) => {
        setPlan(p);
        // cargos que mandam no servidor começam desligados: o dono liga se quiser
        setOff(new Set(p.roles.filter((r) => r.risky).map((r) => `r:${r.id}`)));
      },
      (e) => setError((e as Error).message),
    );
  }, [planId]);

  async function start() {
    setBusy(true);
    setError('');
    try {
      const { url } = await api.post<{ url: string }>('/discord/import/start');
      await goViaDiscord(url);
      setBusy(false);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const groups = useMemo(() => {
    if (!plan) return [];
    const loose = plan.channels.filter((c) => !c.categoryId);
    return [
      ...(loose.length ? [{ id: 'none', name: 'Sem categoria', channels: loose }] : []),
      ...plan.categories.map((c) => ({ ...c, channels: plan.channels.filter((ch) => ch.categoryId === c.id) })),
    ].filter((g) => g.channels.length);
  }, [plan]);

  const flip = (k: string) =>
    setOff((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const nChannels = groups.filter((g) => !off.has(`c:${g.id}`)).reduce((n, g) => n + g.channels.length, 0);
  const nRoles = plan ? plan.roles.filter((r) => !off.has(`r:${r.id}`)).length : 0;

  async function build() {
    if (!plan || !planId) return;
    setStep(2);
    setError('');
    const started = Date.now();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      const res = await api.post<Result>(`/discord/import/${encodeURIComponent(planId)}`, {
        skipCategories: groups.filter((g) => off.has(`c:${g.id}`)).map((g) => g.id),
        skipRoles: plan.roles.filter((r) => off.has(`r:${r.id}`)).map((r) => r.id),
        emojis,
      });
      // a animação termina antes de mostrar o "pronto" (o servidor costuma ser mais rápido que ela)
      const wait = (still ? 1200 : BUILD_SECONDS * 1000 + 200) - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const st = useApp.getState();
      if (!st.servers.some((s) => s.id === res.server.id)) useApp.setState({ servers: [...st.servers, res.server] });
      setResult(res);
      setStep(3);
    } catch (e) {
      setError((e as Error).message);
      setStep(1);
    }
  }

  const inviteLink = result ? `${location.origin}/invite/${result.invite}` : '';
  // o aviso do bot: texto fixo + recado curto (shared/discordAnnounce.ts). "Só copiar" leva o link no lugar do botão
  const [note, setNote] = useState('');
  const linkInNote = noteHasLink(note);
  const [title, body] = announceLines(result?.server.name ?? '', 'botão');
  const discordText = result
    ? (([t, b]) => [`**${t}**`, b, ...(note.trim() ? ['', note.trim()] : []), inviteLink].join('\n'))(announceLines(result.server.name, 'link'))
    : '';
  // avisar no Discord: o bot posta o aviso no canal escolhido e sai de lá
  const [channelId, setChannelId] = useState('');
  const [everyone, setEveryone] = useState(true);
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (!result) return;
    setChannelId(result.announce?.channels[0]?.id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  async function postToDiscord() {
    if (!result?.announce) return;
    setPosting(true);
    setError('');
    try {
      const { channel } = await api.post<{ channel: string }>(`/discord/import/announce/${encodeURIComponent(result.announce.id)}`, { channelId, everyone, note: note.trim() });
      setPosted(channel);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPosting(false);
    }
  }

  /** Sai da folha. Se não avisou, o bot sai do Discord já (senão sairia sozinho em alguns minutos). */
  function leave(open: boolean) {
    if (result?.announce && !posted) void api.post(`/discord/import/announce/${encodeURIComponent(result.announce.id)}/skip`).catch(() => {});
    if (open && result) useApp.getState().openServer(result.server.id);
    close();
  }

  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${what} copiado.`),
      () => toast.error('Não deu para copiar. Selecione e copie à mão.'),
    );

  return (
    <div className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-fg/30 p-3 backdrop-blur-xl backdrop-saturate-150">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Trazer do Discord"
        className="arr-sobe flex h-[min(600px,calc(100dvh-24px))] w-full max-w-[480px] flex-col overflow-hidden rounded-[28px] bg-surface-1 shadow-2xl ring-1 ring-line"
      >
        {/* topo: voltar, os pontinhos dos passos, fechar */}
        <div className="flex h-12 shrink-0 items-center justify-between px-3">
          {step === 1 && plan ? (
            <button type="button" onClick={() => setStep(0)} className="flex h-8 items-center pr-2 text-[15px] font-bold text-accent">
              <Icon d="M15 5l-7 7 7 7" size={20} />
              Voltar
            </button>
          ) : (
            <span className="w-8" />
          )}
          <div className="flex gap-[5px]" aria-label={`Passo ${step + 1} de 4`}>
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={cx('h-[5px] rounded-full transition-all duration-300', i <= step ? 'bg-accent' : 'bg-line-strong')}
                style={{ width: i === step ? 18 : 5 }}
              />
            ))}
          </div>
          <button
            type="button"
            aria-label="Fechar"
            disabled={step === 2}
            onClick={() => (step === 3 ? leave(false) : close())}
            className="grid h-7 w-7 place-items-center rounded-full bg-fg/10 text-fg-muted disabled:opacity-0"
          >
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {step === 0 && (
          <div className="imp-entra flex min-h-0 flex-1 flex-col overflow-y-auto px-7 pt-2 pb-6">
            <div className="flex flex-col items-center gap-3.5">
              <div className="flex items-center gap-3.5">
                <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[#5865F2]">
                  <DiscordLogo color="#fff" size={30} />
                </span>
                <Arrow />
                <ConcordTile />
              </div>
              <Truck icons={['hash', 'tag', 'voz', 'smile']} seconds={3.2} loop className="w-[210px]" />
            </div>
            <h2 className="mt-[18px] mb-1.5 text-center font-display text-2xl leading-tight font-bold">Traga seu servidor do Discord</h2>
            <p className="mb-5 text-center text-sm leading-snug text-fg-muted">Ele chega montado do jeito que vocês conhecem. Você confere tudo antes.</p>
            <div className="flex flex-col gap-3.5">
              {(
                [
                  [I.hash, 'Canais e categorias', 'Na mesma ordem, com as permissões.'],
                  [I.tag, 'Cada um com o seu cargo', 'Quem entra com o Discord chega com o cargo de lá.'],
                  [I.lock, 'As conversas ficam no Discord', 'O bot lê a estrutura, monta aqui e sai.'],
                ] as const
              ).map(([icon, title, text]) => (
                <div key={title} className="flex items-center gap-3.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-accent/10 text-accent">
                    <Icon d={icon} />
                  </span>
                  <div>
                    <div className="text-sm font-extrabold">{title}</div>
                    <div className="text-[13px] leading-snug text-fg-subtle">{text}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-auto flex flex-col gap-2 pt-5">
              {error && <p className="text-center text-sm font-semibold text-danger">{error}</p>}
              <Primary onClick={start} disabled={busy}>
                {busy && <Spinner size={16} />}
                Continuar com o Discord
              </Primary>
              <div className="text-center text-xs leading-relaxed text-fg-subtle">
                Precisa ser dono ou ter <b className="font-bold text-fg-muted">Gerenciar servidor</b> lá · até 200 canais e 100 cargos
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="imp-entra flex min-h-0 flex-1 flex-col">
            {!plan ? (
              <div className="grid flex-1 place-items-center p-8 text-center">
                {error ? (
                  <div>
                    <p className="text-sm font-semibold text-danger">{error}</p>
                    <button type="button" onClick={() => { setError(''); setStep(0); }} className="mt-3 text-sm font-bold text-accent">
                      Começar de novo
                    </button>
                  </div>
                ) : (
                  <Spinner />
                )}
              </div>
            ) : (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                  <div className="flex items-center gap-3 px-1.5">
                    <GuildIcon plan={plan} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate font-display text-xl leading-tight font-bold">{plan.name}</div>
                      <div className="text-[13px] text-fg-subtle">
                        {plan.memberCount != null ? `${plural(plan.memberCount, 'membro', 'membros')} no Discord` : 'Servidor do Discord'}
                      </div>
                    </div>
                  </div>

                  {plan.existing.length > 0 && <AlreadyHere plan={plan} />}
                  {!plan.byOwner && !plan.blocked && <NotOwner />}

                  <Label>Categorias e canais (sem as mensagens)</Label>
                  <Group>
                    {groups.map((g) => {
                      const on = !off.has(`c:${g.id}`);
                      const priv = g.channels.some((c) => c.overwrites.some((o) => o.roleId === plan.guildId && o.deny & P.VIEW_CHANNEL));
                      return (
                        <div key={g.id} className="flex items-center gap-3 px-3.5 py-2">
                          <div className={cx('min-w-0 flex-1 transition-opacity', !on && 'opacity-40')}>
                            <div className="text-[15px] font-bold">{g.name}</div>
                            <div className="truncate text-xs text-fg-subtle">
                              {g.channels.map((c) => (c.type === 'voice' ? `🔊 ${c.name}${c.stage ? ' (palco)' : ''}` : c.type === 'forum' ? `💬 ${c.name}` : `#${c.name}`)).join('  ')}
                              {priv && ' · privado'}
                            </div>
                          </div>
                          <Toggle on={on} onChange={() => flip(`c:${g.id}`)} label={`Trazer ${g.name}`} />
                        </div>
                      );
                    })}
                  </Group>

                  {plan.roles.length > 0 && (
                    <>
                      <Label>Cargos</Label>
                      <Group>
                        {[...plan.roles].reverse().map((r) => {
                          const on = !off.has(`r:${r.id}`);
                          return (
                            <div key={r.id} className="flex items-center gap-3 px-3.5 py-2">
                              <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', !on && 'opacity-40')} style={{ background: r.color ?? 'var(--color-fg-subtle)' }} />
                              <div className={cx('min-w-0 flex-1 transition-opacity', !on && 'opacity-40')}>
                                <div className="truncate text-[15px] font-bold">{r.name}</div>
                                <div className="text-xs text-fg-subtle">{roleHint(r)}</div>
                              </div>
                              <Toggle on={on} onChange={() => flip(`r:${r.id}`)} label={`Trazer ${r.name}`} />
                            </div>
                          );
                        })}
                      </Group>
                    </>
                  )}

                  {plan.emojis.length > 0 && (
                    <>
                      <Label>Emojis</Label>
                      <Group>
                        <div className="flex items-center gap-3 px-3.5 py-2">
                          <div className={cx('min-w-0 flex-1 transition-opacity', !emojis && 'opacity-40')}>
                            <div className="text-[15px] font-bold">{plural(plan.emojis.length, 'emoji vira sticker', 'emojis viram stickers')}</div>
                            <div className="truncate text-xs text-fg-subtle">{plan.emojis.map((e) => `:${e.name}:`).join(' ')}</div>
                          </div>
                          <Toggle on={emojis} onChange={() => setEmojis((v) => !v)} label="Trazer os emojis" />
                        </div>
                      </Group>
                    </>
                  )}

                  <div className="px-3.5 pt-2 text-xs leading-relaxed text-fg-subtle">
                    {plan.roles.some((r) => r.risky) && <p>Cargos de moderação começam desligados.</p>}
                    {plan.lost.map((l) => (
                      <p key={l}>{l}.</p>
                    ))}
                  </div>
                </div>
                <div className="shrink-0 border-t border-line bg-surface-1 px-4 pt-3 pb-4">
                  {error && <p className="mb-2 text-center text-sm font-semibold text-danger">{error}</p>}
                  <Primary onClick={build} disabled={nChannels === 0 || plan.blocked}>
                    {plan.blocked
                      ? 'Já está no Concord'
                      : plan.existing.length > 0
                      ? 'Montar outra cópia'
                      : `Montar ${plural(nChannels, 'canal', 'canais')} e ${plural(nRoles, 'cargo', 'cargos')}`}
                  </Primary>
                </div>
              </>
            )}
          </div>
        )}

        {step === 2 && plan && (
          <div className="imp-entra flex min-h-0 flex-1 flex-col items-center px-7 pt-7 pb-6">
            <div className="flex items-center gap-3.5">
              <GuildIcon plan={plan} size="lg" />
              <Arrow />
              <ConcordTile />
            </div>
            <Truck icons={['tag', 'tag', 'hash', 'hash', 'forum', 'voz', 'smile', 'smile']} seconds={BUILD_SECONDS} height={8} className="mt-3.5 h-[52px] w-full" />
            <h2 className="mt-[22px] mb-1 max-w-full truncate font-display text-[22px] font-bold">Montando {plan.name}</h2>
            <div className="text-[13px] text-fg-subtle">Leva só alguns segundos</div>
            <div className="mt-5 w-full">
              <Group>
                {(
                  [
                    ['Cargos e permissões', plural(nRoles, 'cargo', 'cargos'), 0.22],
                    ['Categorias', plural(groups.filter((g) => g.id !== 'none' && !off.has(`c:${g.id}`)).length, 'categoria', 'categorias'), 0.42],
                    ['Canais', plural(nChannels, 'canal', 'canais'), 0.68],
                    ['Stickers e ícone', emojis ? plural(plan.emojis.length, 'sticker', 'stickers') : 'só o ícone', 0.86],
                  ] as const
                ).map(([name, count, at]) => (
                  <div key={name} className="flex items-center gap-3 px-3.5 py-[11px]">
                    <span className="flex-1 text-sm font-bold">{name}</span>
                    <span className="text-[13px] text-fg-subtle">{count}</span>
                    <span className="imp-marca grid h-5 w-5 place-items-center rounded-full bg-accent text-white" style={delay(at * BUILD_SECONDS)}>
                      <Icon d="M5 12l5 5L20 7" size={12} />
                    </span>
                  </div>
                ))}
              </Group>
            </div>
          </div>
        )}

        {step === 3 && result && (
          <div className="imp-entra flex min-h-0 flex-1 flex-col">
            {/* conteúdo rola; os botões ficam presos embaixo */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <div className="flex flex-col items-center pt-1 text-center">
                <span className="arr-pop grid h-[52px] w-[52px] place-items-center rounded-full bg-ok shadow-[0_6px_20px_-6px_var(--color-ok)]">
                  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path className="imp-risca" d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                </span>
                <h2 className="mt-3 max-w-full truncate font-display text-[22px] leading-tight font-bold">{result.server.name} chegou</h2>
                <p className="mt-1 text-[13px] text-fg-muted">
                  {plural(result.counts.channels, 'canal', 'canais')}, {plural(result.counts.roles, 'cargo', 'cargos')}
                  {result.counts.stickers ? ` e ${plural(result.counts.stickers, 'sticker', 'stickers')}` : ''}.
                </p>
              </div>

              <Label>Convite</Label>
              <Group>
                <div className="flex items-center gap-3 py-2 pr-2 pl-3.5">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{inviteLink.replace(/^https?:\/\//, '')}</span>
                  <button type="button" onClick={() => copy(inviteLink, 'Convite')} className="h-8 shrink-0 rounded-full bg-accent/10 px-3.5 text-[13px] font-extrabold text-accent">
                    Copiar
                  </button>
                </div>
              </Group>

              {result.announce && !posted ? (
                <>
                  <Label>Avisar no Discord</Label>
                  <Group>
                    <button type="button" onClick={() => setPicking((v) => !v)} aria-expanded={picking} className="flex w-full items-center gap-3 px-3.5 py-3 text-left">
                      <span className="flex-1 text-[15px] font-bold">Canal</span>
                      <span className="min-w-0 truncate text-[15px] font-semibold text-fg-muted">#{result.announce.channels.find((c) => c.id === channelId)?.name}</span>
                      <Icon d={picking ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} size={16} className="shrink-0 text-fg-subtle" />
                    </button>
                    {picking && (
                      <div className="max-h-44 overflow-y-auto bg-surface-1/60">
                        {result.announce.channels.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setChannelId(c.id);
                              setPicking(false);
                            }}
                            className="flex w-full items-center gap-3 py-2.5 pr-3.5 pl-6 text-left text-[15px] transition-colors hover:bg-surface-3"
                          >
                            <span className="min-w-0 flex-1 truncate">#{c.name}</span>
                            {c.id === channelId && <Icon d="M5 12l5 5L20 7" size={16} className="shrink-0 text-accent" />}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-3 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1 text-[15px] font-bold">Marcar @everyone</div>
                      <Toggle on={everyone} onChange={() => setEveryone((v) => !v)} label="Marcar @everyone" />
                    </div>
                    <div className="px-3.5 pt-3 pb-2.5">
                      <div className="mb-1.5 text-[15px] font-bold">Mensagem</div>
                      <div className="rounded-[10px] bg-surface-1 px-3 py-2.5 text-[13px] leading-normal">
                        {everyone && <span className="mb-1 inline-block rounded bg-[#5865F2]/15 px-1 font-semibold text-[#4752c4]">@everyone</span>}
                        <div className="text-fg-muted">
                          <b className="block font-bold text-fg">{title}</b>
                          {body}
                        </div>
                        <textarea
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          maxLength={ANNOUNCE_NOTE_MAX}
                          rows={2}
                          placeholder="Recado seu (opcional)"
                          aria-label="Recado no aviso"
                          className="mt-2 block w-full resize-none rounded-lg bg-surface-2 px-2 py-1.5 text-[13px] leading-normal text-fg outline-none placeholder:text-fg-subtle"
                        />
                      </div>
                      {linkInNote && <div className="mt-1.5 text-[11px] font-semibold text-danger">Sem link no recado: o botão já leva ao convite.</div>}
                    </div>
                  </Group>
                  <p className="px-3.5 pt-2 text-xs text-fg-subtle">Vai com o botão "Entrar no Concord". O bot posta e sai do servidor.</p>
                </>
              ) : posted ? (
                <>
                  <Label>Discord</Label>
                  <Group>
                    <div className="flex items-center gap-3 px-3.5 py-3">
                      <span className="arr-pop grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ok text-white">
                        <Icon d="M5 12l5 5L20 7" size={13} />
                      </span>
                      <span className="flex-1 text-sm font-bold">Avisado em #{posted}</span>
                      <span className="text-xs text-fg-subtle">o bot já saiu</span>
                    </div>
                  </Group>
                </>
              ) : (
                <>
                  <Label>Texto pro Discord</Label>
                  <div className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13px] leading-normal break-words whitespace-pre-line text-fg-muted select-text">{discordText.replace(/\*\*/g, '')}</div>
                </>
              )}
            </div>

            <div className="shrink-0 border-t border-line bg-surface-1 px-4 pt-3 pb-3">
              {error && <p className="mb-2 text-center text-sm font-semibold text-danger">{error}</p>}
              {result.announce && !posted ? (
                <>
                  <Primary onClick={postToDiscord} disabled={posting || linkInNote || !channelId}>
                    {posting ? <Spinner size={16} /> : <DiscordLogo color="#fff" size={18} />}
                    Postar no Discord
                  </Primary>
                  <div className="mt-1 flex">
                    <button type="button" onClick={() => void copy(discordText, 'Texto')} className="h-9 flex-1 text-sm font-bold text-accent">
                      Só copiar o texto
                    </button>
                    <button type="button" onClick={() => leave(true)} className="h-9 flex-1 text-sm font-bold text-accent">
                      Pular e abrir o servidor
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <Primary
                    onClick={() => {
                      if (!posted) void copy(discordText, 'Texto');
                      leave(true);
                    }}
                  >
                    {posted ? 'Abrir o servidor' : 'Copiar texto e abrir o servidor'}
                  </Primary>
                  {!posted && (
                    <button type="button" onClick={() => leave(true)} className="mt-1 h-9 w-full text-sm font-bold text-accent">
                      Só abrir o servidor
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** O que o cargo faz, em poucas palavras. */
function roleHint(r: PlanRole) {
  const p = r.permissions;
  if (p & P.ADMINISTRATOR) return 'Administrador';
  const parts: string[] = [];
  if (p & (P.KICK_MEMBERS | P.BAN_MEMBERS)) parts.push('expulsa e bane');
  else if (p & P.MANAGE_MESSAGES) parts.push('apaga mensagens');
  else if (p & (P.MUTE_MEMBERS | P.MOVE_MEMBERS)) parts.push('modera a voz');
  if (p & P.MANAGE_CHANNELS) parts.push('mexe nos canais');
  if (p & P.MANAGE_ROLES) parts.push('mexe nos cargos');
  if (p & P.MANAGE_SERVER) parts.push('gerencia o servidor');
  return parts.length ? parts.join(', ').replace(/^./, (c) => c.toUpperCase()) : 'Sem permissão extra';
}
