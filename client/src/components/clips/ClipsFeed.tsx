// Feed de clipes do servidor: um clipe por tela, rolando na vertical (como Reels e TikTok). O clipe que está na tela
// toca sozinho, os outros param; curtir (coração ou dois toques no vídeo) e comentar (painel ao lado, ou de baixo no
// celular). A aba "Meus replays" lista os replays guardados neste aparelho, para abrir o editor e recortar.
import { ChevronDown, ChevronUp, Clapperboard, Download, Heart, History, MessageCircle, Scissors, Send, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CLIP_COMMENT_MAX, CLIP_MAX_SECONDS, REPLAY_SECONDS } from '../../../../shared/highlights.ts';
import { P, has } from '../../../../shared/permissions.ts';
import { api } from '../../lib/api';
import { useBackHandler } from '../../lib/backStack';
import { useMobile } from '../../lib/mobile';
import { downloadBlob, removeReplay, replayFile, replayFileName, type ReplayMeta } from '../../lib/replayLibrary';
import { currentShortcuts } from '../../lib/shortcuts';
import type { Highlight, HighlightComment } from '../../lib/types';
import { useApp } from '../../store/app';
import { useReplay } from '../../store/replay';
import { toast } from '../../store/toast';
import { Avatar, Spinner, cx } from '../ui';
import { clock, compact, timeAgo } from './clipUtils';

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

/** o som vale para o feed inteiro (como no Reels): mutou um, os próximos vêm mudos */
let feedMuted = false;

export default function ClipsFeed() {
  const serverId = useReplay((s) => s.feedServerId)!;
  const tab = useReplay((s) => s.feedTab);
  const close = useReplay((s) => s.closeFeed);
  const detail = useApp((s) => s.details[serverId]);
  useBackHandler(true, close);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useReplay.getState().editing) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const setTab = (t: 'feed' | 'mine') => useReplay.setState({ feedTab: t });
  const library = useReplay((s) => s.library);
  useEffect(() => {
    void useReplay.getState().refreshLibrary();
  }, []);

  return (
    <div className="clips-root fixed inset-0 z-[60] flex flex-col bg-[#060914] text-white" role="dialog" aria-label="Clipes do servidor">
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-3 bg-gradient-to-b from-[#060914] via-[#060914]/70 to-transparent px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-6 md:px-6">
        <div className="pointer-events-auto flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#ff7a6a] text-white shadow-[0_8px_20px_-8px_#ff7a6a]">
            <Clapperboard size={19} />
          </span>
          <div className="min-w-0 leading-tight">
            <div className="font-display text-[17px] font-bold">Clipes</div>
            <div className="truncate text-[12px] text-white/55">{detail?.server.name ?? 'Servidor'}</div>
          </div>
        </div>
        <nav className="pointer-events-auto mx-auto flex rounded-full bg-white/8 p-1 text-[13px] font-bold ring-1 ring-white/10 backdrop-blur max-sm:ml-auto max-sm:mr-0">
          {(
            [
              ['feed', 'Feed'],
              ['mine', `Meus replays${library.length ? ` · ${library.length}` : ''}`],
            ] as const
          ).map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={cx('rounded-full px-3.5 py-1.5 transition', tab === id ? 'bg-white text-[#0f1b3d]' : 'text-white/70 hover:text-white')}>
              {label}
            </button>
          ))}
        </nav>
        <button onClick={close} aria-label="Fechar os clipes" className="pointer-events-auto grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/8 ring-1 ring-white/10 transition hover:bg-white/15">
          <X size={20} />
        </button>
      </header>
      {tab === 'feed' ? <Feed serverId={serverId} onOpenMine={() => setTab('mine')} /> : <MyReplays serverId={serverId} />}
    </div>
  );
}

// ---------------------------------------------------------------- feed

function Feed({ serverId, onOpenMine }: { serverId: string; onOpenMine: () => void }) {
  const [items, setItems] = useState<Highlight[] | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [fresh, setFresh] = useState(0);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const [muted, setMuted] = useState(feedMuted);
  const scroller = useRef<HTMLDivElement>(null);
  const mobile = useMobile();
  const library = useReplay((s) => s.library);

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

  // publicou agora (pelo editor): volta para o topo e mostra o clipe novo
  useEffect(() => {
    const on = () => {
      setFresh(0);
      void load().then(() => scroller.current?.scrollTo({ top: 0 }));
    };
    window.addEventListener('concord:clip-published', on);
    return () => window.removeEventListener('concord:clip-published', on);
  }, [load]);

  const me = useApp((s) => s.me);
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
  }, [items]);

  // perto do fim: busca mais
  useEffect(() => {
    if (!items?.length || !more || loading) return;
    if (active >= items.length - 3) void load(items[items.length - 1].createdAt);
  }, [active, items, more, loading, load]);

  const go = useCallback((delta: number) => {
    const root = scroller.current;
    if (!root) return;
    root.scrollBy({ top: delta * root.clientHeight, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (useReplay.getState().editing) return;
      if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'j') {
        e.preventDefault();
        go(1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'k') {
        e.preventDefault();
        go(-1);
      } else if (e.key === 'm') {
        feedMuted = !feedMuted;
        setMuted(feedMuted);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const toggleMute = () => {
    feedMuted = !feedMuted;
    setMuted(feedMuted);
  };

  if (!items) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner size={36} />
      </div>
    );
  }

  if (!items.length) return <EmptyFeed hasReplays={library.length > 0} onOpenMine={onOpenMine} />;

  const commentsClip = commentsFor ? items.find((x) => x.id === commentsFor) : undefined;

  return (
    <div className="relative flex min-h-0 flex-1">
      <div ref={scroller} className="no-scrollbar h-full min-w-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain">
        {items.map((clip, i) => (
          <section key={clip.id} data-index={i} className="relative flex h-full w-full snap-start snap-always items-center justify-center">
            <ClipCard
              clip={clip}
              active={i === active}
              near={Math.abs(i - active) <= 1}
              muted={muted}
              onToggleMute={toggleMute}
              onComments={() => setCommentsFor(commentsFor === clip.id ? null : clip.id)}
              commentsOpen={commentsFor === clip.id}
              onChange={(next) => setItems((cur) => cur?.map((x) => (x.id === next.id ? next : x)) ?? cur)}
              onRemoved={() => setItems((cur) => cur?.filter((x) => x.id !== clip.id) ?? cur)}
            />
          </section>
        ))}
        {loading && (
          <div className="flex h-24 items-center justify-center">
            <Spinner />
          </div>
        )}
      </div>

      {/* setas para trocar de clipe no computador (a roda do mouse e ↑ ↓ também trocam) */}
      {!mobile && (
        <div className="absolute top-1/2 right-5 z-10 flex -translate-y-1/2 flex-col gap-2">
          <button onClick={() => go(-1)} disabled={active === 0} aria-label="Clipe anterior" className="grid h-11 w-11 place-items-center rounded-full bg-white/8 ring-1 ring-white/10 transition hover:bg-white/15 disabled:opacity-30">
            <ChevronUp size={22} />
          </button>
          <button onClick={() => go(1)} disabled={active >= items.length - 1 && !more} aria-label="Próximo clipe" className="grid h-11 w-11 place-items-center rounded-full bg-white/8 ring-1 ring-white/10 transition hover:bg-white/15 disabled:opacity-30">
            <ChevronDown size={22} />
          </button>
        </div>
      )}

      {fresh > 0 && (
        <button
          onClick={() => {
            setFresh(0);
            void load().then(() => scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }));
          }}
          className="absolute top-[calc(env(safe-area-inset-top)+72px)] left-1/2 z-30 -translate-x-1/2 animate-pop-in rounded-full bg-[#ff7a6a] px-4 py-2 text-[13px] font-bold shadow-[0_10px_30px_-10px_#ff7a6a]"
        >
          {fresh === 1 ? '1 clipe novo' : `${fresh} clipes novos`} ↑
        </button>
      )}

      {commentsClip && (
        <Comments
          clip={commentsClip}
          onClose={() => setCommentsFor(null)}
          onCount={(commentCount) => setItems((cur) => cur?.map((x) => (x.id === commentsClip.id ? { ...x, commentCount } : x)) ?? cur)}
        />
      )}
    </div>
  );
}

function EmptyFeed({ hasReplays, onOpenMine }: { hasReplays: boolean; onOpenMine: () => void }) {
  const key = useApp((s) => (s.me ? currentShortcuts().saveReplay : ''));
  return (
    <div className="flex flex-1 items-center justify-center px-6">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-3xl bg-[#ff7a6a]/15 text-[#ff7a6a] ring-1 ring-[#ff7a6a]/30">
          <Clapperboard size={30} />
        </div>
        <h2 className="font-display text-2xl font-bold">Nenhum clipe por aqui ainda</h2>
        <ol className="mt-5 space-y-2.5 text-left text-[14px] text-white/70">
          <Step n={1}>
            Numa sala de voz, ligue o <b className="text-white">Replay</b> (o botão <History size={13} className="inline -mt-0.5" /> ao lado de gravar). Ele guarda os últimos {REPLAY_SECONDS / 60} minutos da
            sala, só no seu aparelho.
          </Step>
          <Step n={2}>
            Rolou um lance? Aperte <kbd className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[12px] text-white">{key}</kbd> ou "Salvar replay".
          </Step>
          <Step n={3}>Recorte até {CLIP_MAX_SECONDS} segundos e publique aqui para a galera curtir e comentar.</Step>
        </ol>
        {hasReplays && (
          <button onClick={onOpenMine} className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-[#0f1b3d] transition hover:bg-white/90">
            <Scissors size={16} /> Recortar um replay salvo
          </button>
        )}
      </div>
    </div>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/10 text-[12px] font-bold text-white">{n}</span>
      <span>{children}</span>
    </li>
  );
}

// ---------------------------------------------------------------- um clipe

interface CardProps {
  clip: Highlight;
  active: boolean;
  /** vizinho do que está na tela: já baixa o começo */
  near: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onComments: () => void;
  commentsOpen: boolean;
  onChange: (c: Highlight) => void;
  onRemoved: () => void;
}

function ClipCard({ clip, active, near, muted, onToggleMute, onComments, commentsOpen, onChange, onRemoved }: CardProps) {
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [burst, setBurst] = useState(0);
  const me = useApp((s) => s.me);
  const perms = useApp((s) => s.details[clip.serverId]?.permissions ?? 0);
  const canDelete = clip.author.id === me?.id || has(perms, P.MANAGE_MESSAGES);
  const lastTap = useRef(0);
  // apagar pede um segundo toque (a janela de confirmação do app fica por baixo do feed)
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
      // dois toques: curte (nunca descurte, como no Instagram)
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

  // vídeo da sala (16:9) no meio, ações à direita; no celular, as ações ficam por cima, no canto
  return (
    <div className={cx('flex h-full w-full items-center justify-center gap-5 px-3 pt-[calc(env(safe-area-inset-top)+76px)] pb-[calc(env(safe-area-inset-bottom)+20px)] transition-[padding] md:px-24', commentsOpen && 'md:pr-[420px]')}>
      <div className="relative w-full max-w-[min(1180px,calc((100dvh-170px)*16/9))]">
        <div className="relative aspect-video overflow-hidden rounded-[22px] bg-black shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)] ring-1 ring-white/10 md:rounded-[28px]">
          <video
            ref={video}
            src={clip.url}
            preload={active || near ? 'auto' : 'metadata'}
            playsInline
            loop
            muted={muted}
            onClick={tap}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.duration) setProgress(v.currentTime / v.duration);
            }}
            className="h-full w-full cursor-pointer object-contain"
          />
          {paused && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <span className="grid h-16 w-16 place-items-center rounded-full bg-black/45 backdrop-blur">
                <span className="ml-1 h-0 w-0 border-y-[12px] border-l-[20px] border-y-transparent border-l-white" />
              </span>
            </div>
          )}
          {burst > 0 && <HeartBurst key={burst} />}
          {/* nome e título por cima do vídeo, embaixo */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-4 pt-14 pb-4 md:px-5">
            <div className="flex items-center gap-2 text-[13px]">
              <Avatar name={clip.author.displayName} color={clip.author.avatarColor} src={clip.author.avatarUrl} size={26} />
              <b className="truncate">{clip.author.displayName}</b>
              <span className="shrink-0 text-white/55">· {timeAgo(clip.createdAt)}</span>
            </div>
            {clip.title && <p className="mt-1.5 line-clamp-2 pr-16 text-[15px] leading-snug font-semibold md:pr-0">{clip.title}</p>}
          </div>
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15">
            <div className="h-full bg-[#ff7a6a]" style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
      </div>

      {/* ações */}
      <div className="flex shrink-0 flex-col items-center gap-4 max-md:absolute max-md:right-4 max-md:bottom-[calc(env(safe-area-inset-bottom)+40%)]">
        <Action label={clip.liked ? 'Descurtir' : 'Curtir'} count={clip.likeCount} onClick={() => void like()} on={clip.liked}>
          <Heart size={26} className={cx('transition', clip.liked && 'scale-110 fill-[#ff7a6a] text-[#ff7a6a]')} />
        </Action>
        <Action label="Comentários" count={clip.commentCount} onClick={onComments} on={commentsOpen}>
          <MessageCircle size={25} />
        </Action>
        <Action label={muted ? 'Ligar o som' : 'Tirar o som'} onClick={onToggleMute}>
          {muted ? <VolumeX size={24} /> : <Volume2 size={24} />}
        </Action>
        <Action label="Baixar o clipe" onClick={() => void download(clip)}>
          <Download size={23} />
        </Action>
        {canDelete && (
          <Action label={arming ? 'Toque de novo para apagar' : 'Apagar o clipe'} onClick={() => void remove()} danger={arming}>
            <Trash2 size={22} />
          </Action>
        )}
      </div>
    </div>
  );
}

async function download(clip: Highlight) {
  try {
    const blob = await (await fetch(clip.url)).blob();
    const safe = (clip.title || 'clipe').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 60) || 'clipe';
    downloadBlob(blob, `Concord - ${safe}.mp4`);
  } catch {
    toast.error('Não deu para baixar o clipe.');
  }
}

function Action({ label, count, on, danger, onClick, children }: { label: string; count?: number; on?: boolean; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className="group flex flex-col items-center gap-1 text-[12px] font-bold">
      <span
        className={cx(
          'grid h-12 w-12 place-items-center rounded-full ring-1 backdrop-blur transition group-active:scale-90',
          danger ? 'animate-pop-in bg-[#e5484d] ring-[#e5484d]' : on ? 'bg-white/16 ring-white/25 group-hover:bg-white/20' : 'bg-white/8 ring-white/10 group-hover:bg-white/18',
        )}
      >
        {children}
      </span>
      {count !== undefined && <span className="tabular-nums text-white/85">{compact(count)}</span>}
      {danger && <span className="text-[11px] text-[#ff9d91]">Apagar?</span>}
    </button>
  );
}

function HeartBurst() {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <Heart size={110} className="animate-[clip-heart_700ms_ease-out_forwards] fill-[#ff7a6a] text-[#ff7a6a] drop-shadow-[0_10px_30px_rgba(255,122,106,0.6)]" />
    </div>
  );
}

// ---------------------------------------------------------------- comentários

function Comments({ clip, onClose, onCount }: { clip: Highlight; onClose: () => void; onCount: (n: number) => void }) {
  const [list, setList] = useState<HighlightComment[] | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const me = useApp((s) => s.me);
  const perms = useApp((s) => s.details[clip.serverId]?.permissions ?? 0);
  const mod = has(perms, P.MANAGE_MESSAGES);
  const end = useRef<HTMLDivElement>(null);
  useBackHandler(true, onClose);

  useEffect(() => {
    setList(null);
    api
      .get<HighlightComment[]>(`/highlights/${clip.id}/comments`)
      .then(setList)
      .catch((err) => {
        toast.error(err);
        setList([]);
      });
  }, [clip.id]);

  useHighlightEvents(clip.serverId, (e) => {
    if (e.type !== 'highlights:counts' || e.id !== clip.id) return;
    if (e.comment) setList((cur) => (cur && !cur.some((c) => c.id === e.comment!.id) ? [...cur, e.comment!] : cur));
    if (e.removedComment) setList((cur) => cur?.filter((c) => c.id !== e.removedComment) ?? cur);
  });

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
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

  const count = list?.length ?? clip.commentCount;
  return (
    <aside className="absolute z-30 flex flex-col bg-[#0d1224]/96 shadow-2xl ring-1 ring-white/10 backdrop-blur-xl max-md:inset-x-0 max-md:bottom-0 max-md:h-[62dvh] max-md:animate-slide-up max-md:rounded-t-[28px] md:top-[76px] md:right-4 md:bottom-4 md:w-[380px] md:animate-pop-in md:rounded-[28px]">
      <div className="flex items-center gap-2 px-5 pt-5 pb-3">
        <h3 className="flex-1 font-display text-lg font-bold">
          Comentários <span className="text-white/45">{count}</span>
        </h3>
        <button onClick={onClose} aria-label="Fechar os comentários" className="grid h-9 w-9 place-items-center rounded-full bg-white/8 hover:bg-white/15">
          <X size={18} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5">
        {!list ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : !list.length ? (
          <p className="py-10 text-center text-sm text-white/50">Ninguém comentou ainda. Seja a primeira pessoa!</p>
        ) : (
          <ul className="space-y-4 pb-3">
            {list.map((c) => (
              <li key={c.id} className="group flex gap-3">
                <Avatar name={c.author.displayName} color={c.author.avatarColor} src={c.author.avatarUrl} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 text-[13px]">
                    <b className="truncate">{c.author.displayName}</b>
                    <span className="shrink-0 text-[11px] text-white/45">{timeAgo(c.createdAt)}</span>
                  </div>
                  <p className="text-[14px] leading-snug break-words whitespace-pre-wrap text-white/85">{c.content}</p>
                </div>
                {(c.author.id === me?.id || mod) && (
                  <button onClick={() => void remove(c)} aria-label="Apagar comentário" className="h-7 w-7 shrink-0 place-items-center rounded-full text-white/40 hover:bg-white/10 hover:text-white md:hidden md:group-hover:grid max-md:grid">
                    <Trash2 size={14} />
                  </button>
                )}
              </li>
            ))}
            <div ref={end} />
          </ul>
        )}
      </div>
      <form
        className="flex items-center gap-2 border-t border-white/8 p-3 pb-[calc(env(safe-area-inset-bottom)+12px)]"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={CLIP_COMMENT_MAX}
          placeholder="Comente o lance…"
          className="min-w-0 flex-1 rounded-full bg-white/8 px-4 py-2.5 text-[14px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-2 focus:ring-[#ff7a6a]/70"
        />
        <button type="submit" disabled={!text.trim() || sending} aria-label="Enviar comentário" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#ff7a6a] transition hover:brightness-110 disabled:opacity-40">
          <Send size={17} />
        </button>
      </form>
    </aside>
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
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-[calc(env(safe-area-inset-top)+84px)] pb-10 md:px-10">
      <div className="mx-auto max-w-5xl">
        <div className="mb-5 flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-2xl font-bold">Meus replays</h2>
            <p className="mt-1 text-sm text-white/55">
              Ficam só neste aparelho, até 6 (os mais velhos saem sozinhos). Abra um para recortar até {CLIP_MAX_SECONDS} s e publicar.
            </p>
          </div>
          <span className={cx('rounded-full px-3 py-1.5 text-[12px] font-bold ring-1', status === 'on' ? 'bg-[#ff7a6a]/15 text-[#ff9d91] ring-[#ff7a6a]/30' : 'bg-white/5 text-white/55 ring-white/10')}>
            {status === 'on' ? `Replay ligado · ${key} salva` : 'Replay desligado'}
          </span>
        </div>
        {!sorted.length ? (
          <div className="rounded-[28px] bg-white/4 px-6 py-14 text-center ring-1 ring-white/8">
            <History size={30} className="mx-auto mb-3 text-white/40" />
            <p className="font-bold">Nenhum replay salvo neste aparelho</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-white/55">
              Ligue o replay numa sala de voz e aperte <b className="text-white/80">{key}</b> quando rolar um lance.
            </p>
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
    <li className="group overflow-hidden rounded-[24px] bg-white/5 ring-1 ring-white/10 transition hover:ring-white/25">
      <button onClick={onOpen} className="relative block aspect-video w-full overflow-hidden bg-black">
        {/* o quadro do meio como capa */}
        {url && <video src={`${url}#t=${Math.max(1, Math.round(meta.seconds * 0.85))}`} preload="metadata" muted className="h-full w-full object-cover opacity-90 transition group-hover:scale-[1.02] group-hover:opacity-100" />}
        <span className="absolute right-2.5 bottom-2.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold tabular-nums">{clock(meta.seconds)}</span>
        <span className="absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100">
          <span className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-bold text-[#0f1b3d]">
            <Scissors size={14} /> Recortar
          </span>
        </span>
      </button>
      <div className="flex items-center gap-2 px-4 py-3">
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[14px] font-bold">{meta.roomName}</div>
          <div className="truncate text-[12px] text-white/50">
            {meta.serverName} · {timeAgo(meta.createdAt)}
          </div>
        </div>
        <button onClick={() => void save()} aria-label="Baixar o replay inteiro" title="Baixar o replay inteiro" className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">
          <Download size={16} />
        </button>
        <button onClick={() => void remove()} aria-label="Apagar o replay" title="Apagar o replay deste aparelho" className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">
          <Trash2 size={16} />
        </button>
      </div>
    </li>
  );
}
