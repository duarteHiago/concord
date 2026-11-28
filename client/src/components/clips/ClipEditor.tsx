// Editor de clipes: abre um replay salvo (até 2 min), a pessoa escolhe um trecho de até 20 s na linha do tempo e
// publica no feed do servidor (ou só baixa). O recorte acontece no aparelho (lib/clipExport.ts); só o trecho sobe.
// Começa com os últimos 20 s marcados: quem salvou o replay acabou de ver o lance.
import { Download, Pause, Play, Scissors, Send, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CLIP_MAX_SECONDS, CLIP_MIN_SECONDS, CLIP_TITLE_MAX } from '../../../../shared/highlights.ts';
import { useBackHandler } from '../../lib/backStack';
import { cutClip } from '../../lib/clipExport';
import { downloadBlob, replayFile, replayFileName } from '../../lib/replayLibrary';
import { useApp } from '../../store/app';
import { useReplay } from '../../store/replay';
import { toast } from '../../store/toast';
import { Spinner, cx } from '../ui';
import { clock, uploadClip } from './clipUtils';

const THUMBS = 12;

type Drag = { mode: 'start' | 'end' | 'move' | 'seek'; x0: number; a0: number; b0: number };

export default function ClipEditor() {
  const meta = useReplay((s) => s.editing)!;
  const close = useReplay((s) => s.closeEditor);
  const detail = useApp((s) => s.details[meta.serverId]);
  const canPublish = !!detail?.highlights;
  useBackHandler(true, close);

  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [missing, setMissing] = useState(false);
  const [dur, setDur] = useState(meta.seconds || 0);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState<null | { label: string; p: number }>(null);
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const rangeRef = useRef(range);
  rangeRef.current = range;

  useEffect(() => {
    let u: string | null = null;
    let dead = false;
    void replayFile(meta.id).then((b) => {
      if (dead) return;
      if (!b) return setMissing(true);
      setBlob(b);
      u = URL.createObjectURL(b);
      setUrl(u);
    });
    return () => {
      dead = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [meta.id]);

  // miniaturas da linha do tempo: um vídeo escondido pula de ponto em ponto e desenha num canvas pequeno
  useEffect(() => {
    if (!url || !dur) return;
    let dead = false;
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const g = c.getContext('2d')!;
    const seek = (t: number) =>
      new Promise<void>((resolve) => {
        const done = () => {
          v.removeEventListener('seeked', done);
          resolve();
        };
        v.addEventListener('seeked', done);
        v.currentTime = t;
        setTimeout(done, 1500);
      });
    void (async () => {
      await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }));
      const out: string[] = [];
      for (let i = 0; i < THUMBS && !dead; i++) {
        await seek(((i + 0.5) / THUMBS) * dur);
        g.drawImage(v, 0, 0, c.width, c.height);
        out.push(c.toDataURL('image/jpeg', 0.6));
        setThumbs([...out]);
      }
    })();
    return () => {
      dead = true;
      v.removeAttribute('src');
      v.load();
    };
  }, [url, dur]);

  const onMeta = () => {
    const v = video.current;
    if (!v) return;
    const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : meta.seconds;
    setDur(d);
    const len = Math.min(CLIP_MAX_SECONDS, d);
    setRange([Math.max(0, d - len), d]);
    v.currentTime = Math.max(0, d - len);
  };

  // tocando: o marcador anda liso e o trecho repete (do começo ao fim da seleção)
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => {
      const v = video.current;
      if (v) {
        const [a, b] = rangeRef.current;
        if (v.currentTime >= b - 0.02 || v.currentTime < a - 0.25) v.currentTime = a;
        setTime(v.currentTime);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.paused) {
      const [a, b] = rangeRef.current;
      if (v.currentTime < a || v.currentTime >= b - 0.05) v.currentTime = a;
      void v.play();
    } else v.pause();
  }, []);

  const seekTo = (t: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(dur, t));
    setTime(v.currentTime);
  };

  /** Marca o começo (I) ou o fim (O) do trecho onde está o marcador. */
  const mark = useCallback(
    (side: 'in' | 'out') => {
      const t = video.current?.currentTime ?? 0;
      setRange(([a, b]) => {
        if (side === 'in') {
          const na = Math.min(t, dur - CLIP_MIN_SECONDS);
          return [na, Math.min(Math.max(b, na + CLIP_MIN_SECONDS), na + CLIP_MAX_SECONDS, dur)];
        }
        const nb = Math.max(t, CLIP_MIN_SECONDS);
        return [Math.max(Math.min(a, nb - CLIP_MIN_SECONDS), nb - CLIP_MAX_SECONDS, 0), nb];
      });
    },
    [dur],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === ' ') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'i' || e.key === 'I') mark('in');
      else if (e.key === 'o' || e.key === 'O') mark('out');
      else if (e.key === 'Escape' && !busy) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle, mark, close, busy]);

  // ---- linha do tempo: arrastar as bordas, o trecho inteiro, ou clicar para ir até o ponto
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return (Math.max(0, Math.min(r.width, clientX - r.left)) / r.width) * dur;
  };

  const onDown = (mode: Drag['mode']) => (e: React.PointerEvent) => {
    if (!dur) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x0: e.clientX, a0: range[0], b0: range[1] };
    if (mode === 'seek') seekTo(at(e.clientX));
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !track.current) return;
    const w = track.current.getBoundingClientRect().width;
    const dt = ((e.clientX - d.x0) / w) * dur;
    if (d.mode === 'seek') return seekTo(at(e.clientX));
    if (d.mode === 'move') {
      const len = d.b0 - d.a0;
      const a = Math.max(0, Math.min(dur - len, d.a0 + dt));
      setRange([a, a + len]);
      seekTo(a);
    } else if (d.mode === 'start') {
      const a = Math.max(0, d.b0 - CLIP_MAX_SECONDS, Math.min(d.a0 + dt, d.b0 - CLIP_MIN_SECONDS));
      setRange([a, d.b0]);
      seekTo(a);
    } else {
      const b = Math.min(dur, d.a0 + CLIP_MAX_SECONDS, Math.max(d.b0 + dt, d.a0 + CLIP_MIN_SECONDS));
      setRange([d.a0, b]);
      seekTo(b);
    }
  };

  const onUp = () => {
    drag.current = null;
  };

  const [a, b] = range;
  const len = b - a;
  const pct = (t: number) => (dur ? (t / dur) * 100 : 0);

  const cut = async () => {
    if (!blob) throw new Error('O replay não carregou.');
    video.current?.pause();
    setBusy({ label: 'Recortando', p: 0 });
    return cutClip(blob, a, b, (p) => setBusy({ label: 'Recortando', p }));
  };

  const download = async () => {
    try {
      const clip = await cut();
      downloadBlob(clip, replayFileName(meta, ' - clipe'));
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  const publish = async () => {
    try {
      const clip = await cut();
      setBusy({ label: 'Enviando', p: 0 });
      await uploadClip(meta.serverId, clip, title.trim(), (p) => setBusy({ label: 'Enviando', p }));
      window.dispatchEvent(new Event('concord:clip-published'));
      close();
      const { feedServerId, openFeed } = useReplay.getState();
      if (feedServerId === meta.serverId) {
        useReplay.setState({ feedTab: 'feed' });
        toast.success('Clipe publicado!');
      } else toast.action('Clipe publicado!', 'Ver no feed', () => openFeed(meta.serverId));
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex animate-fade-in items-center justify-center bg-black/80 p-3 backdrop-blur-sm md:p-6" onMouseDown={() => !busy && close()}>
      <div
        className="flex max-h-full w-full max-w-[1040px] animate-pop-in flex-col overflow-hidden rounded-[28px] bg-[#0d1224] text-white shadow-2xl ring-1 ring-white/10"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Recortar replay"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-3 md:px-6">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/8">
            <Scissors size={18} />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <h2 className="font-display text-lg font-bold">Recortar o lance</h2>
            <p className="truncate text-[12px] text-white/50">
              {meta.roomName} · {meta.serverName} · {new Date(meta.createdAt).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
          <button onClick={close} disabled={!!busy} aria-label="Fechar o editor" className="grid h-9 w-9 place-items-center rounded-full bg-white/8 hover:bg-white/15 disabled:opacity-40">
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto px-5 pb-5 md:px-6 md:pb-6">
          <div className="relative aspect-video w-full overflow-hidden rounded-[20px] bg-black ring-1 ring-white/10">
            {missing ? (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-white/60">Este replay não está mais neste aparelho.</div>
            ) : url ? (
              <video
                ref={video}
                src={url}
                playsInline
                onLoadedMetadata={onMeta}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onSeeked={(e) => setTime(e.currentTarget.currentTime)}
                onClick={toggle}
                className="h-full w-full cursor-pointer object-contain"
              />
            ) : (
              <div className="grid h-full place-items-center">
                <Spinner />
              </div>
            )}
          </div>

          {/* linha do tempo */}
          <div className="mt-4 flex items-center gap-3">
            <button onClick={toggle} disabled={!url} aria-label={playing ? 'Pausar' : 'Tocar o trecho'} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-[#0f1b3d] transition hover:bg-white/90 disabled:opacity-40">
              {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" className="ml-0.5" />}
            </button>
            <div
              ref={track}
              onPointerDown={onDown('seek')}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              className="relative h-16 min-w-0 flex-1 cursor-pointer touch-none select-none overflow-hidden rounded-2xl bg-white/6 ring-1 ring-white/10"
            >
              <div className="absolute inset-0 flex">
                {Array.from({ length: THUMBS }, (_, i) => (
                  <div key={i} className="h-full flex-1 bg-cover bg-center opacity-70" style={thumbs[i] ? { backgroundImage: `url(${thumbs[i]})` } : undefined} />
                ))}
              </div>
              {/* fora do trecho fica escuro */}
              <div className="absolute inset-y-0 left-0 bg-[#060914]/75" style={{ width: `${pct(a)}%` }} />
              <div className="absolute inset-y-0 right-0 bg-[#060914]/75" style={{ width: `${100 - pct(b)}%` }} />
              {dur > 0 && (
                <div onPointerDown={onDown('move')} className="absolute inset-y-0 cursor-grab rounded-xl ring-[3px] ring-[#ff7a6a] ring-inset active:cursor-grabbing" style={{ left: `${pct(a)}%`, width: `${pct(len)}%` }}>
                  <Handle side="start" onPointerDown={onDown('start')} />
                  <Handle side="end" onPointerDown={onDown('end')} />
                </div>
              )}
              {dur > 0 && <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]" style={{ left: `${pct(time)}%` }} />}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-14 text-[12px] text-white/55">
            <span className="tabular-nums">
              {clock(a, true)} – {clock(b, true)}
            </span>
            <span className={cx('rounded-full px-2 py-0.5 font-bold tabular-nums', len > CLIP_MAX_SECONDS - 0.05 ? 'bg-[#ff7a6a]/20 text-[#ff9d91]' : 'bg-white/8 text-white/80')}>
              {len.toFixed(1).replace('.', ',')} s de {CLIP_MAX_SECONDS} s
            </span>
            <span className="ml-auto max-sm:hidden">
              Arraste as bordas ou o trecho · <kbd className="font-mono text-white/70">I</kbd> e <kbd className="font-mono text-white/70">O</kbd> marcam começo e fim · espaço toca
            </span>
          </div>

          {/* título e publicar */}
          <div className="mt-5 flex flex-col gap-3 md:flex-row md:items-center">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={CLIP_TITLE_MAX}
              disabled={!canPublish}
              placeholder={canPublish ? 'Dê um título (opcional): "a virada no último round"' : 'Os clipes não estão liberados neste servidor'}
              className="min-w-0 flex-1 rounded-full bg-white/8 px-4 py-2.5 text-[14px] outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-2 focus:ring-[#ff7a6a]/70 disabled:opacity-50"
            />
            <div className="flex gap-2">
              <button onClick={() => void download()} disabled={!blob || !!busy || !dur} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-white/8 px-4 py-2.5 text-[14px] font-bold ring-1 ring-white/10 transition hover:bg-white/14 disabled:opacity-40 md:flex-none">
                {busy && !canPublish ? (
                  <>
                    <Spinner size={16} /> {Math.round(busy.p * 100)}%
                  </>
                ) : (
                  <>
                    <Download size={16} /> Baixar
                  </>
                )}
              </button>
              {canPublish && (
                <button onClick={() => void publish()} disabled={!blob || !!busy || !dur} className="flex flex-[2] items-center justify-center gap-2 rounded-full bg-[#ff7a6a] px-5 py-2.5 text-[14px] font-bold shadow-[0_10px_30px_-12px_#ff7a6a] transition hover:brightness-110 disabled:opacity-40 md:flex-none">
                  {busy ? (
                    <>
                      <Spinner size={16} /> {busy.label} {Math.round(busy.p * 100)}%
                    </>
                  ) : (
                    <>
                      <Send size={16} /> Publicar nos clipes
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
          {canPublish && <p className="mt-2.5 text-[12px] text-white/40">Só o trecho marcado sai do seu aparelho. Quem é do servidor {detail?.server.name} vê, curte e comenta.</p>}
        </div>
      </div>
    </div>
  );
}

function Handle({ side, onPointerDown }: { side: 'start' | 'end'; onPointerDown: (e: React.PointerEvent) => void }) {
  return (
    <div
      onPointerDown={onPointerDown}
      aria-label={side === 'start' ? 'Começo do trecho' : 'Fim do trecho'}
      className={cx('absolute inset-y-0 z-10 grid w-4 cursor-ew-resize place-items-center bg-[#ff7a6a]', side === 'start' ? '-left-px rounded-l-xl' : '-right-px rounded-r-xl')}
    >
      <span className="h-6 w-1 rounded-full bg-white/90" />
    </div>
  );
}
