// Feed de clipes do servidor: uma parada pequena no meio da tela (no palco da sala de voz, ou no lugar do canal de
// texto), sem tirar o papo da lateral. Um clipe por vez, rolando na vertical: o vídeo à esquerda e, ao lado, quem
// postou, as curtidas e os comentários já abertos. O clipe que está na tela toca sozinho, os outros param.
// A aba "Meus replays" lista os replays guardados neste aparelho, para abrir o editor e recortar.
import { ChevronDown, ChevronUp, Download, Flag, Heart, History, Maximize2, Scissors, Send, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CLIP_COMMENT_MAX, CLIP_MAX_SECONDS, REPLAY_SECONDS } from '../../../../shared/highlights.ts';
import { P, has } from '../../../../shared/permissions.ts';
import { api } from '../../lib/api';
import { useBackHandler } from '../../lib/backStack';
import { downloadBlob, removeReplay, replayFile, replayFileName, type ReplayMeta } from '../../lib/replayLibrary';
import { currentShortcuts } from '../../lib/shortcuts';
import type { Highlight, HighlightComment } from '../../lib/types';
import { useApp } from '../../store/app';
import { usePopover } from '../../store/popover';
import { useReplay } from '../../store/replay';
import { toast } from '../../store/toast';
import { Avatar, Spinner, cx } from '../ui';
import type { User } from '../../lib/types';
import { ClipControls } from './ClipControls';
import { ClipExport } from './ClipExport';
import { clock, compact, timeAgo } from './clipUtils';
import { MentionInput, MentionText } from './MentionInput';

type HighlightEvent =
  | { type: 'highlights:new'; serverId: string; id: string; authorId: string }
  | { type: 'highlights:removed'; serverId: string; id: string }
  | { type: 'highlights:counts'; serverId: string; id: string; likeCount: number; commentCount: number; comment?: HighlightComment; removedComment?: string }
  | { type: 'highlights:commented'; serverId: string; id: string };

function useHighlightEvents(serverId: string, fn: (e: HighlightEvent) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<HighlightEvent>).detail;
      if (d.serverId === serverId) ref.current(d);
    };
    window.addEventListener('concord:highlights', on);
    return () => window.removeEventListener('concord:highlights', on);
  }, [serverId]);
}

/** Foto ou nome de alguém no clipe: o toque abre o mini perfil, como na lista de membros. */
function ProfileTrigger({ user, serverId, className, children }: { user: Pick<User, 'id' | 'displayName'>; serverId: string; className?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        usePopover.getState().open(user.id, serverId, e.currentTarget.getBoundingClientRect());
      }}
      aria-label={`Ver o perfil de ${user.displayName}`}
      className={cx('shrink-0 cursor-pointer rounded-full text-left', className)}
    >
      {children}
    </button>
  );
}

/** o som vale para o feed inteiro: mutou um (ou baixou o volume), os próximos vêm iguais */
let feedMuted = false;
let feedVolume = 1;

const SCROLL_HINT_KEY = 'concord.clipsScrolled';
const sawScroll = () => {
  try {
    return localStorage.getItem(SCROLL_HINT_KEY) === '1';
  } catch {
    return true;
  }
};

export default function ClipsFeed() {
  const serverId = useReplay((s) => s.feedServerId)!;
  const tab = useReplay((s) => s.feedTab);
  const close = useReplay((s) => s.closeFeed);
  const library = useReplay((s) => s.library);
  useBackHandler(true, close);

  useEffect(() => {
    void useReplay.getState().refreshLibrary();
  }, []);

  const setTab = (t: 'feed' | 'mine') => useReplay.setState({ feedTab: t });
  const scroller = useRef<HTMLDivElement>(null);

  return (
    <div className="clips-root @container relative flex h-full min-h-0 flex-1 flex-col" aria-label="Clipes do servidor">
      <div className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-1">
        <nav className="flex rounded-full bg-surface-3 p-1 text-[13px] font-bold">
          {(
            [
              ['feed', 'Clipes'],
              ['mine', `Meus replays${library.length ? ` · ${library.length}` : ''}`],
            ] as const
          ).map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={cx('rounded-full px-3 py-1 transition', tab === id ? 'bg-surface-1 text-fg shadow-sm' : 'text-fg-muted hover:text-fg')}>
              {label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          {/* com espaço, as setas ficam na trilha ao lado do clipe; estreito (celular), ficam aqui e o dedo rola */}
          {tab === 'feed' && (
            <>
              <button onClick={() => scroller.current?.scrollBy({ top: -scroller.current.clientHeight, behavior: 'smooth' })} aria-label="Clipe anterior" title="Clipe anterior (↑)" className="grid h-8 w-8 @lg:hidden place-items-center rounded-full text-fg-muted hover:bg-surface-3 hover:text-fg">
                <ChevronUp size={18} />
              </button>
              <button onClick={() => scroller.current?.scrollBy({ top: scroller.current.clientHeight, behavior: 'smooth' })} aria-label="Próximo clipe" title="Próximo clipe (↓)" className="grid h-8 w-8 @lg:hidden place-items-center rounded-full text-fg-muted hover:bg-surface-3 hover:text-fg">
                <ChevronDown size={18} />
              </button>
            </>
          )}
          <button onClick={close} aria-label="Fechar os clipes" title="Fechar os clipes" className="grid h-8 w-8 place-items-center rounded-full text-fg-muted hover:bg-surface-3 hover:text-fg">
            <X size={18} />
          </button>
        </div>
      </div>
      {tab === 'feed' ? <Feed serverId={serverId} scroller={scroller} onOpenMine={() => setTab('mine')} /> : <MyReplays serverId={serverId} />}
    </div>
  );
}

// ---------------------------------------------------------------- feed

function Feed({ serverId, scroller, onOpenMine }: { serverId: string; scroller: React.RefObject<HTMLDivElement | null>; onOpenMine: () => void }) {
  const [items, setItems] = useState<Highlight[] | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [fresh, setFresh] = useState(0);
  const [muted, setMuted] = useState(feedMuted);
  const [volume, setVolume] = useState(feedVolume);
  const [hint, setHint] = useState(() => !sawScroll());
  const library = useReplay((s) => s.library);
  const me = useApp((s) => s.me);

  const load = useCallback(
    async (before?: number) => {
      setLoading(true);
      try {
        const r = await api.get<{ items: Highlight[]; more: boolean }>(`/servers/${serverId}/highlights${before ? `?before=${before}` : ''}`);
        setItems((cur) => (before && cur ? [...cur, ...r.items.filter((x) => !cur.some((c) => c.id === x.id))] : r.items));
        setMore(r.more);
      } catch (err) {
        toast.error(err);
        setItems((cur) => cur ?? []);
      } finally {
        setLoading(false);
      }
    },
    [serverId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // veio do aviso "marcou você num clipe": leva até ele (busca à parte se não estiver na primeira página)
  const focus = useReplay((s) => s.feedFocus);
  useEffect(() => {
    if (!focus || !items) return;
    useReplay.setState({ feedFocus: null });
    const at = items.findIndex((x) => x.id === focus);
    if (at >= 0) {
      requestAnimationFrame(() => scroller.current?.scrollTo({ top: at * scroller.current.clientHeight }));
      return;
    }
    api
      .get<Highlight>(`/highlights/${focus}`)
      .then((clip) => {
        setItems((cur) => [clip, ...(cur ?? []).filter((x) => x.id !== clip.id)]);
        requestAnimationFrame(() => scroller.current?.scrollTo({ top: 0 }));
      })
      .catch(() => toast.info('Esse clipe não existe mais.'));
  }, [focus, items, scroller]);

  // publicou agora (pelo editor): volta para o topo e mostra o clipe novo
  useEffect(() => {
    const on = () => {
      setFresh(0);
      void load().then(() => scroller.current?.scrollTo({ top: 0 }));
    };
    window.addEventListener('concord:clip-published', on);
    return () => window.removeEventListener('concord:clip-published', on);
  }, [load, scroller]);

  useHighlightEvents(serverId, (e) => {
    if (e.type === 'highlights:new') {
      if (e.authorId !== me?.id) setFresh((n) => n + 1);
    } else if (e.type === 'highlights:removed') {
      setItems((cur) => cur?.filter((x) => x.id !== e.id) ?? cur);
    } else if (e.type === 'highlights:counts') {
      setItems((cur) => cur?.map((x) => (x.id === e.id ? { ...x, likeCount: e.likeCount, commentCount: e.commentCount } : x)) ?? cur);
    }
  });

  // qual clipe está na tela: o que ocupa mais da metade
  useEffect(() => {
    const root = scroller.current;
    if (!root || !items?.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) if (en.isIntersecting) setActive(Number((en.target as HTMLElement).dataset.index));
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll('[data-index]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [items, scroller]);

  // passou do primeiro clipe uma vez: já sabe que rola, o aviso some de vez
  useEffect(() => {
    if (active === 0 || !hint) return;
    setHint(false);
    try {
      localStorage.setItem(SCROLL_HINT_KEY, '1');
    } catch {
      /* sem armazenamento: o aviso volta na próxima vez, tudo bem */
    }
  }, [active, hint]);

  // perto do fim: busca mais
  useEffect(() => {
    if (!items?.length || !more || loading) return;
    if (active >= items.length - 3) void load(items[items.length - 1].createdAt);
  }, [active, items, more, loading, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      // o editor ou o clipe em tela cheia estão por cima: as setas não mexem no feed atrás
      if (useReplay.getState().editing || document.querySelector('[data-clip-lightbox]')) return;
      const root = scroller.current;
      if (!root) return;
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        root.scrollBy({ top: root.clientHeight, behavior: 'smooth' });
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        root.scrollBy({ top: -root.clientHeight, behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scroller]);

  const toggleMute = () => {
    feedMuted = !feedMuted;
    // ligou o som com o volume no zero: volta num volume que dá para ouvir
    if (!feedMuted && feedVolume === 0) {
      feedVolume = 0.6;
      setVolume(feedVolume);
    }
    setMuted(feedMuted);
  };
  const changeVolume = (v: number) => {
    feedVolume = v;
    feedMuted = v === 0;
    setVolume(v);
    setMuted(feedMuted);
  };
  const go = (dir: 1 | -1) => scroller.current?.scrollBy({ top: dir * scroller.current.clientHeight, behavior: 'smooth' });

  if (!items) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner size={32} />
      </div>
    );
  }

  if (!items.length) return <EmptyFeed hasReplays={library.length > 0} onOpenMine={onOpenMine} />;

  return (
    <div className="relative flex min-h-0 flex-1">
      <div ref={scroller} className="no-scrollbar h-full min-w-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain">
        {items.map((clip, i) => (
          <section key={clip.id} data-index={i} className="flex h-full w-full snap-start snap-always items-center justify-center px-4 py-3 @lg:pr-20">
            <ClipCard
              clip={clip}
              active={i === active}
              near={Math.abs(i - active) <= 1}
              muted={muted}
              volume={volume}
              onToggleMute={toggleMute}
              onVolume={changeVolume}
              onChange={(next) => setItems((cur) => cur?.map((x) => (x.id === next.id ? next : x)) ?? cur)}
              onRemoved={() => setItems((cur) => cur?.filter((x) => x.id !== clip.id) ?? cur)}
            />
          </section>
        ))}
        {loading && (
          <div className="flex h-16 items-center justify-center">
            <Spinner />
          </div>
        )}
      </div>

      {/* trilha ao lado do clipe: deixa claro que tem mais clipes e onde estão */}
      {items.length > 1 && (
        <nav
          aria-label="Navegar entre os clipes"
          // colada no lado direito do cartão (que fica no meio, com até 900px e 96px de folga somando as margens)
          style={{ left: 'calc(50% - 32px + min(450px, (100% - 96px) / 2) + 16px)' }}
          className="absolute top-1/2 z-20 hidden -translate-y-1/2 flex-col items-center gap-2 @lg:flex"
        >
          <button
            onClick={() => go(-1)}
            disabled={active === 0}
            aria-label="Clipe anterior"
            title="Clipe anterior (↑)"
            className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-fg shadow-sm ring-1 ring-line transition hover:bg-surface-3 disabled:opacity-30 disabled:hover:bg-surface-2"
          >
            <ChevronUp size={20} />
          </button>
          <span className="text-[11px] font-bold text-fg-muted tabular-nums" aria-live="polite">
            {active + 1}/{items.length}
            {more ? '+' : ''}
          </span>
          <div className="relative">
            <button
              onClick={() => go(1)}
              disabled={active >= items.length - 1}
              aria-label="Próximo clipe"
              title="Próximo clipe (↓)"
              className={cx(
                'grid h-10 w-10 place-items-center rounded-full shadow-sm transition disabled:opacity-30',
                hint ? 'bg-accent text-on-accent hover:bg-accent-hover' : 'bg-surface-2 text-fg ring-1 ring-line hover:bg-surface-3',
              )}
            >
              <ChevronDown size={20} className={cx(hint && 'animate-bounce')} />
            </button>
            {hint && (
              <span className="pointer-events-none absolute top-1/2 left-full ml-2 -translate-y-1/2 animate-pop-in rounded-full bg-accent px-2.5 py-1 text-[12px] font-bold whitespace-nowrap text-on-accent shadow-lg">
                Mais clipes
              </span>
            )}
          </div>
        </nav>
      )}

      {fresh > 0 && (
        <button
          onClick={() => {
            setFresh(0);
            void load().then(() => scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }));
          }}
          className="absolute top-2 left-1/2 z-30 -translate-x-1/2 animate-pop-in rounded-full bg-accent px-3.5 py-1.5 text-[12px] font-bold text-on-accent shadow-lg"
        >
          {fresh === 1 ? '1 clipe novo' : `${fresh} clipes novos`} ↑
        </button>
      )}
    </div>
  );
}

function EmptyFeed({ hasReplays, onOpenMine }: { hasReplays: boolean; onOpenMine: () => void }) {
  const key = useApp((s) => (s.me ? currentShortcuts().saveReplay : ''));
  return (
    <div className="flex flex-1 items-center justify-center px-6">
      <div className="max-w-sm text-center">
        <h2 className="font-display text-lg font-bold">Nenhum clipe por aqui ainda</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-muted">
          Numa sala de voz, ligue o replay (o botão <History size={12} className="-mt-0.5 inline" /> na barra de baixo). Ele guarda os últimos {REPLAY_SECONDS / 60} min. Rolou um lance? Aperte{' '}
          <kbd className="rounded bg-surface-3 px-1 font-mono text-[11px] text-fg">{key}</kbd>, recorte até {CLIP_MAX_SECONDS} s e publique aqui.
        </p>
        {hasReplays && (
          <button onClick={onOpenMine} className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-[13px] font-bold text-on-accent transition hover:bg-accent-hover">
            <Scissors size={14} /> Recortar um replay salvo
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- um clipe

interface CardProps {
  clip: Highlight;
  active: boolean;
  /** vizinho do que está na tela: já baixa o começo e os comentários */
  near: boolean;
  muted: boolean;
  volume: number;
  onToggleMute: () => void;
  onVolume: (v: number) => void;
  onChange: (c: Highlight) => void;
  onRemoved: () => void;
}

/** Cartão do clipe: vídeo à esquerda, conversa à direita (empilha quando o espaço é estreito). */
function ClipCard({ clip, active, near, muted, volume, onToggleMute, onVolume, onChange, onRemoved }: CardProps) {
  /** aberto em tela cheia (o vídeo pequeno pausa enquanto isso) */
  const [big, setBig] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [burst, setBurst] = useState(0);
  const me = useApp((s) => s.me);
  const perms = useApp((s) => s.details[clip.serverId]?.permissions ?? 0);
  const canDelete = clip.author.id === me?.id || has(perms, P.MANAGE_MESSAGES);
  const lastTap = useRef(0);
  // apagar pede um segundo toque
  const [arming, setArming] = useState(false);
  useEffect(() => {
    if (!arming) return;
    const t = setTimeout(() => setArming(false), 3000);
    return () => clearTimeout(t);
  }, [arming]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (active) {
      v.currentTime = 0;
      setPaused(false);
      v.play().catch(() => {
        // sem gesto (ex.: aba recarregada): toca mudo
        v.muted = true;
        void v.play().catch(() => setPaused(true));
      });
    } else v.pause();
  }, [active]);

  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted]);
  useEffect(() => {
    if (video.current) video.current.volume = volume;
  }, [volume]);

  const like = async (on = !clip.liked) => {
    onChange({ ...clip, liked: on, likeCount: Math.max(0, clip.likeCount + (on === clip.liked ? 0 : on ? 1 : -1)) });
    try {
      const r = await api.post<{ liked: boolean; likeCount: number }>(`/highlights/${clip.id}/like`, { on });
      onChange({ ...clip, liked: r.liked, likeCount: r.likeCount });
    } catch (err) {
      onChange(clip);
      toast.error(err);
    }
  };

  const tap = () => {
    const now = Date.now();
    if (now - lastTap.current < 280) {
      // dois toques: curte (nunca descurte)
      lastTap.current = 0;
      setBurst((b) => b + 1);
      if (!clip.liked) void like(true);
      return;
    }
    lastTap.current = now;
    setTimeout(() => {
      if (lastTap.current !== now) return;
      const v = video.current;
      if (!v) return;
      if (v.paused) {
        void v.play();
        setPaused(false);
      } else {
        v.pause();
        setPaused(true);
      }
    }, 280);
  };

  const remove = async () => {
    if (!arming) return setArming(true);
    try {
      await api.del(`/highlights/${clip.id}`);
      onRemoved();
      toast.success('Clipe apagado.');
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    // estreito (celular): o cartão ocupa a altura toda, o vídeo em cima e a conversa preenchendo o resto
    <article className="flex h-full w-full max-w-[900px] flex-col overflow-hidden rounded-[22px] bg-surface-2 ring-1 ring-line @2xl:h-auto @2xl:flex-row">
      {/* vídeo */}
      <div className="group/clip relative aspect-video w-full shrink-0 bg-black @2xl:w-[62%]">
        <video
          ref={video}
          src={clip.url}
          preload={active || near ? 'auto' : 'metadata'}
          playsInline
          loop
          muted={muted}
          onClick={tap}
          className="h-full w-full cursor-pointer object-contain"
        />
        {paused && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 backdrop-blur">
              <span className="ml-1 h-0 w-0 border-y-[9px] border-l-[15px] border-y-transparent border-l-white" />
            </span>
          </div>
        )}
        {burst > 0 && <HeartBurst key={burst} />}
        <button
          onClick={() => {
            const v = video.current;
            setBig(v?.currentTime ?? 0);
            v?.pause();
          }}
          aria-label="Abrir em tela cheia"
          title="Abrir em tela cheia"
          className="absolute top-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur transition group-hover/clip:opacity-100 hover:bg-black/65 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <Maximize2 size={15} />
        </button>
        {big !== null && (
          <ClipLightbox
            clip={clip}
            startAt={big}
            muted={muted}
            volume={volume}
            onToggleMute={onToggleMute}
            onVolume={onVolume}
            onLike={() => void like()}
            onCount={(commentCount) => onChange({ ...clip, commentCount })}
            onClose={(t) => {
              setBig(null);
              const v = video.current;
              if (v && active) {
                v.currentTime = t;
                void v.play().catch(() => {});
              }
            }}
          />
        )}
        <ClipControls video={video} muted={muted} volume={volume} onToggleMute={onToggleMute} onVolume={onVolume} />
      </div>

      {/* quem postou, curtidas e comentários */}
      <div className="relative min-h-[220px] min-w-0 flex-1 @2xl:min-h-0">
        <div className="absolute inset-0 flex flex-col">
          <div className="flex items-start gap-2.5 px-4 pt-3.5 pb-2.5">
            <ProfileTrigger user={clip.author} serverId={clip.serverId}>
              <Avatar name={clip.author.displayName} color={clip.author.avatarColor} src={clip.author.avatarUrl} size={30} />
            </ProfileTrigger>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-baseline gap-1.5 text-[13px]">
                <ProfileTrigger user={clip.author} serverId={clip.serverId} className="min-w-0 truncate rounded-md font-bold hover:underline">
                  {clip.author.displayName}
                </ProfileTrigger>
                <span className="shrink-0 text-[11px] text-fg-subtle">{timeAgo(clip.createdAt)}</span>
              </div>
              {clip.title && (
                <p className="mt-0.5 line-clamp-2 text-[13px] text-fg">
                  <MentionText text={clip.title} />
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 border-y border-line px-2.5 py-1.5">
            <button
              onClick={() => void like()}
              aria-label={clip.liked ? 'Descurtir' : 'Curtir'}
              className={cx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-bold transition hover:bg-surface-3', clip.liked ? 'text-danger' : 'text-fg-muted')}
            >
              <Heart size={16} className={cx(clip.liked && 'fill-danger')} />
              <span className="tabular-nums">{compact(clip.likeCount)}</span>
            </button>
            <span className="px-1.5 text-[12px] text-fg-subtle tabular-nums">
              {clip.commentCount} {clip.commentCount === 1 ? 'comentário' : 'comentários'}
            </span>
            <div className="ml-auto flex items-center">
              <button
                onClick={() => {
                  video.current?.pause();
                  setExporting(true);
                }}
                aria-label="Baixar ou exportar (Reels, Shorts, TikTok)"
                title="Baixar ou exportar (Reels, Shorts, TikTok)"
                className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-bold text-fg-muted hover:bg-surface-3 hover:text-fg"
              >
                <Download size={15} /> Exportar
              </button>
              {exporting && (
                <ClipExport
                  clip={clip}
                  onClose={() => {
                    setExporting(false);
                    if (active) void video.current?.play().catch(() => {});
                  }}
                />
              )}
              {canDelete && (
                <button
                  onClick={() => void remove()}
                  aria-label={arming ? 'Toque de novo para apagar' : 'Apagar o clipe'}
                  title={arming ? 'Toque de novo para apagar' : 'Apagar o clipe'}
                  className={cx('flex h-8 items-center gap-1 rounded-full px-2 text-[12px] font-bold transition', arming ? 'bg-danger text-white' : 'text-fg-muted hover:bg-surface-3 hover:text-fg')}
                >
                  <Trash2 size={15} />
                  {arming && 'Apagar?'}
                </button>
              )}
            </div>
          </div>
          {near ? <Comments clip={clip} onCount={(commentCount) => onChange({ ...clip, commentCount })} /> : <div className="flex-1" />}
        </div>
      </div>
    </article>
  );
}

function HeartBurst() {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <Heart size={72} className="animate-[clip-heart_700ms_ease-out_forwards] fill-danger text-danger drop-shadow-[0_8px_20px_rgba(0,0,0,0.45)]" />
    </div>
  );
}

// ---------------------------------------------------------------- comentários (já abertos ao lado do vídeo)

// ---------------------------------------------------------------- clipe em tela cheia

/** O clipe grande por cima de tudo, com o app borrado atrás e a conversa ao lado. Esc, X ou clicar fora fecham. */
function ClipLightbox({
  clip,
  startAt,
  muted,
  volume,
  onToggleMute,
  onVolume,
  onLike,
  onCount,
  onClose,
}: {
  clip: Highlight;
  startAt: number;
  muted: boolean;
  volume: number;
  onToggleMute: () => void;
  onVolume: (v: number) => void;
  onLike: () => void;
  onCount: (n: number) => void;
  onClose: (t: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (video.current) video.current.volume = volume;
  }, [volume]);
  const close = useCallback(() => onClose(video.current?.currentTime ?? 0), [onClose]);
  useBackHandler(true, close);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  return createPortal(
    <div data-clip-lightbox className="fixed inset-0 z-[70] flex animate-fade-in items-center justify-center bg-black/45 p-4 backdrop-blur-xl md:p-8" onMouseDown={close}>
      <div
        role="dialog"
        aria-label="Clipe em tela cheia"
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-[1400px] animate-pop-in flex-col overflow-hidden rounded-[26px] bg-surface-2 shadow-2xl ring-1 ring-line lg:flex-row"
      >
        <div className="group/clip relative flex min-w-0 flex-1 items-center bg-black">
          <video
            ref={video}
            src={clip.url}
            autoPlay
            loop
            playsInline
            muted={muted}
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = startAt;
              e.currentTarget.volume = volume;
            }}
            onClick={(e) => (e.currentTarget.paused ? void e.currentTarget.play() : e.currentTarget.pause())}
            className="aspect-video max-h-[calc(100dvh-4rem)] w-full cursor-pointer object-contain"
          />
          <ClipControls video={video} muted={muted} volume={volume} onToggleMute={onToggleMute} onVolume={onVolume} large />
        </div>
        <div className="flex h-[300px] w-full shrink-0 flex-col lg:h-auto lg:w-[340px]">
          <div className="flex items-start gap-2.5 px-4 pt-4 pb-3">
            <ProfileTrigger user={clip.author} serverId={clip.serverId}>
              <Avatar name={clip.author.displayName} color={clip.author.avatarColor} src={clip.author.avatarUrl} size={34} />
            </ProfileTrigger>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-baseline gap-1.5 text-[14px]">
                <ProfileTrigger user={clip.author} serverId={clip.serverId} className="min-w-0 truncate rounded-md font-bold hover:underline">
                  {clip.author.displayName}
                </ProfileTrigger>
                <span className="shrink-0 text-[11px] text-fg-subtle">{timeAgo(clip.createdAt)}</span>
              </div>
              {clip.title && (
                <p className="mt-0.5 text-[14px] text-fg">
                  <MentionText text={clip.title} />
                </p>
              )}
            </div>
            <button onClick={close} aria-label="Fechar a tela cheia" title="Fechar (Esc)" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-fg-muted hover:bg-surface-3 hover:text-fg">
              <X size={18} />
            </button>
          </div>
          <div className="flex items-center gap-1 border-y border-line px-2.5 py-1.5">
            <button onClick={onLike} aria-label={clip.liked ? 'Descurtir' : 'Curtir'} className={cx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-bold transition hover:bg-surface-3', clip.liked ? 'text-danger' : 'text-fg-muted')}>
              <Heart size={16} className={cx(clip.liked && 'fill-danger')} />
              <span className="tabular-nums">{compact(clip.likeCount)}</span>
            </button>
            <span className="px-1.5 text-[12px] text-fg-subtle tabular-nums">
              {clip.commentCount} {clip.commentCount === 1 ? 'comentário' : 'comentários'}
            </span>
          </div>
          <Comments clip={clip} onCount={onCount} onLeave={close} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** onLeave: chamado antes de abrir um modal (a tela cheia fecha, senão o modal abriria por baixo dela) */
function Comments({ clip, onCount, onLeave }: { clip: Highlight; onCount: (n: number) => void; onLeave?: () => void }) {
  const [list, setList] = useState<HighlightComment[] | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const me = useApp((s) => s.me);
  const perms = useApp((s) => s.details[clip.serverId]?.permissions ?? 0);
  const mod = has(perms, P.MANAGE_MESSAGES);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let dead = false;
    api
      .get<HighlightComment[]>(`/highlights/${clip.id}/comments`)
      .then((l) => !dead && setList(l))
      .catch(() => !dead && setList([]));
    return () => {
      dead = true;
    };
  }, [clip.id]);

  useHighlightEvents(clip.serverId, (e) => {
    if (e.type !== 'highlights:counts' || e.id !== clip.id) return;
    if (e.comment) setList((cur) => (cur && !cur.some((c) => c.id === e.comment!.id) ? [...cur, e.comment!] : cur));
    if (e.removedComment) setList((cur) => cur?.filter((c) => c.id !== e.removedComment) ?? cur);
  });

  // o mais novo embaixo, perto do campo
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [list?.length]);

  const send = async () => {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      const c = await api.post<HighlightComment>(`/highlights/${clip.id}/comments`, { content });
      setList((cur) => (cur && !cur.some((x) => x.id === c.id) ? [...cur, c] : cur));
      onCount(clip.commentCount + 1);
      setText('');
    } catch (err) {
      toast.error(err);
    } finally {
      setSending(false);
    }
  };

  const remove = async (c: HighlightComment) => {
    try {
      await api.del(`/highlight-comments/${c.id}`);
      setList((cur) => cur?.filter((x) => x.id !== c.id) ?? cur);
      onCount(Math.max(0, clip.commentCount - 1));
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto px-4 py-2.5">
        {!list ? (
          <div className="flex justify-center py-4">
            <Spinner size={18} />
          </div>
        ) : !list.length ? (
          <p className="py-4 text-center text-[12px] text-fg-subtle">Ninguém comentou ainda.</p>
        ) : (
          <ul className="space-y-2.5">
            {list.map((c) => (
              <li key={c.id} className="group relative flex gap-2">
                <ProfileTrigger user={c.author} serverId={clip.serverId} className="h-fit">
                  <Avatar name={c.author.displayName} color={c.author.avatarColor} src={c.author.avatarUrl} size={22} />
                </ProfileTrigger>
                <p className="min-w-0 flex-1 text-[13px] leading-snug break-words">
                  <ProfileTrigger user={c.author} serverId={clip.serverId} className="mr-1.5 inline rounded-md font-bold hover:underline">
                    {c.author.displayName}
                  </ProfileTrigger>
                  <span className="text-fg">
                    <MentionText text={c.content} />
                  </span>
                  <span className="ml-1.5 text-[11px] text-fg-subtle">{timeAgo(c.createdAt)}</span>
                </p>
                {/* ações por cima do canto (não empurram o texto); no toque, sem passar o mouse, ficam sempre à vista */}
                {(c.author.id === me?.id || mod || !me?.bot) && (
                  <div className="absolute -top-2 right-0 hidden items-center rounded-full bg-surface-1 p-0.5 shadow-md ring-1 ring-line group-focus-within:flex group-hover:flex [@media(hover:none)]:static [@media(hover:none)]:flex [@media(hover:none)]:bg-transparent [@media(hover:none)]:shadow-none [@media(hover:none)]:ring-0">
                    {c.author.id !== me?.id && !me?.bot && (
                      <button
                        onClick={() => {
                          onLeave?.();
                          useApp.getState().openModal({ type: 'report', target: { kind: 'clip_comment', id: c.id, authorName: c.author.displayName } });
                        }}
                        aria-label="Denunciar comentário"
                        title="Denunciar comentário"
                        className="grid h-6 w-6 place-items-center rounded-full text-fg-subtle hover:bg-surface-3 hover:text-danger"
                      >
                        <Flag size={12} />
                      </button>
                    )}
                    {(c.author.id === me?.id || mod) && (
                      <button
                        onClick={() => void remove(c)}
                        aria-label="Apagar comentário"
                        title="Apagar comentário"
                        className="grid h-6 w-6 place-items-center rounded-full text-fg-subtle hover:bg-surface-3 hover:text-fg"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <form
        className="flex items-center gap-1.5 border-t border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <MentionInput
          serverId={clip.serverId}
          value={text}
          onValueChange={setText}
          maxLength={CLIP_COMMENT_MAX}
          placeholder="Comente o lance… (@ marca alguém)"
          wrapperClassName="min-w-0 flex-1"
          className="w-full rounded-full bg-surface-3 px-3.5 py-2 text-[13px] text-fg outline-none placeholder:text-fg-subtle focus:ring-2 focus:ring-accent/60"
        />
        <button type="submit" disabled={!text.trim() || sending} aria-label="Enviar comentário" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition hover:bg-accent-hover disabled:opacity-40">
          <Send size={14} />
        </button>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- meus replays (neste aparelho)

function MyReplays({ serverId }: { serverId: string }) {
  const library = useReplay((s) => s.library);
  const openEditor = useReplay((s) => s.openEditor);
  const status = useReplay((s) => s.status);
  const key = useApp((s) => (s.me ? currentShortcuts().saveReplay : ''));
  const sorted = useMemo(() => [...library].sort((a, b) => Number(b.serverId === serverId) - Number(a.serverId === serverId) || b.createdAt - a.createdAt), [library, serverId]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-6">
      <div className="mx-auto max-w-[900px]">
        <p className="mb-3 text-[12px] text-fg-muted">
          Ficam só neste aparelho, até 6 (os mais velhos saem sozinhos). Abra um para recortar até {CLIP_MAX_SECONDS} s e publicar.
          {status === 'on' && <span className="ml-1 font-bold text-accent">Replay ligado · {key} salva.</span>}
        </p>
        {!sorted.length ? (
          <div className="rounded-[22px] bg-surface-2 px-6 py-10 text-center ring-1 ring-line">
            <History size={26} className="mx-auto mb-2 text-fg-subtle" />
            <p className="text-sm font-bold">Nenhum replay salvo neste aparelho</p>
            <p className="mx-auto mt-1 max-w-xs text-[12px] text-fg-muted">
              Ligue o replay numa sala de voz e aperte <b className="text-fg">{key}</b> quando rolar um lance.
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
            {sorted.map((r) => (
              <ReplayCard key={r.id} meta={r} onOpen={() => openEditor(r)} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ReplayCard({ meta, onOpen }: { meta: ReplayMeta; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    let dead = false;
    void replayFile(meta.id).then((b) => {
      if (!b || dead) return;
      u = URL.createObjectURL(b);
      setUrl(u);
    });
    return () => {
      dead = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [meta.id]);

  const save = async () => {
    const b = await replayFile(meta.id);
    if (b) downloadBlob(b, replayFileName(meta));
  };
  const remove = async () => {
    await removeReplay(meta.id);
    await useReplay.getState().refreshLibrary();
  };

  return (
    <li className="group overflow-hidden rounded-[18px] bg-surface-2 ring-1 ring-line transition hover:ring-line-strong">
      <button onClick={onOpen} className="relative block aspect-video w-full overflow-hidden bg-black">
        {/* um quadro perto do fim como capa (onde o lance costuma estar) */}
        {url && <video src={`${url}#t=${Math.max(1, Math.round(meta.seconds * 0.85))}`} preload="metadata" muted className="h-full w-full object-cover" />}
        <span className="absolute right-2 bottom-2 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">{clock(meta.seconds)}</span>
        <span className="absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100">
          <span className="flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-[12px] font-bold text-on-accent">
            <Scissors size={13} /> Recortar
          </span>
        </span>
      </button>
      <div className="flex items-center gap-1 px-3 py-2">
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-bold">{meta.roomName}</div>
          <div className="truncate text-[11px] text-fg-muted">
            {meta.serverName} · {timeAgo(meta.createdAt)}
          </div>
        </div>
        <button onClick={() => void save()} aria-label="Baixar o replay inteiro" title="Baixar o replay inteiro" className="grid h-7 w-7 place-items-center rounded-full text-fg-muted hover:bg-surface-3 hover:text-fg">
          <Download size={14} />
        </button>
        <button onClick={() => void remove()} aria-label="Apagar o replay" title="Apagar o replay deste aparelho" className="grid h-7 w-7 place-items-center rounded-full text-fg-muted hover:bg-surface-3 hover:text-fg">
          <Trash2 size={14} />
        </button>
      </div>
    </li>
  );
}
