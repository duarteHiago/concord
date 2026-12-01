// Editor de clipes: abre um replay salvo (até 2 min), a pessoa escolhe um trecho de até 20 s na linha do tempo e
// publica no feed do servidor (ou só baixa). O recorte acontece no aparelho (lib/clipExport.ts); só o trecho sobe.
// Começa com os últimos 20 s marcados: quem salvou o replay acabou de ver o lance.
// Replays novos guardam as câmeras à parte: elas viram camadas por cima da prévia (CamLayers.tsx) e a exportação
// desenha o clipe de novo com o arranjo escolhido (lib/clipCompose.ts). Replays antigos só recortam.
import { Download, Pause, Play, Scissors, Send, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CLIP_MAX_SECONDS, CLIP_MIN_SECONDS, CLIP_TITLE_MAX } from '../../../../shared/highlights.ts';
import { useBackHandler } from '../../lib/backStack';
import { composeClip } from '../../lib/clipCompose';
import { cutClip } from '../../lib/clipExport';
import type { TextLayer } from '../../lib/clipText';
import { TextOverlay, TextPanel } from './TextLayers';
import { downloadBlob, replayCamFile, replayFile, replayFileName } from '../../lib/replayLibrary';
import { useApp } from '../../store/app';
import { useReplay } from '../../store/replay';
import { toast } from '../../store/toast';
import { Spinner, cx } from '../ui';
import { CamChips, CamLayers, ScreenLayers, initialLayout, type CamState } from './CamLayers';
import { clock, uploadClip } from './clipUtils';
import { MentionInput } from './MentionInput';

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

  // ---- câmeras em camadas (replays novos)
  const cams = useMemo(() => meta.cams ?? [], [meta.cams]);
  // telas transmitidas em camadas (replays a partir delas): dá para tirar a tela de alguém
  const screens = useMemo(() => meta.screens ?? [], [meta.screens]);
  const allLayers = useMemo(() => [...cams, ...screens], [cams, screens]);
  const [screenOn, setScreenOn] = useState<Record<string, boolean>>(() => Object.fromEntries((meta.screens ?? []).map((sc) => [sc.file, true])));
  const [layerDur, setLayerDur] = useState<Record<string, number>>({});
  const stage = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(16 / 9);
  const [camBlobs, setCamBlobs] = useState<Record<string, Blob>>({});
  const [camUrls, setCamUrls] = useState<Record<string, string>>({});
  const [layout, setLayout] = useState<Record<string, CamState>>(() => initialLayout(cams));
  const [texts, setTexts] = useState<TextLayer[]>([]);
  const [textSel, setTextSel] = useState<string | null>(null);
  const camEls = useRef(new Map<string, HTMLVideoElement>());

  useEffect(() => {
    const made: string[] = [];
    let dead = false;
    void (async () => {
      const blobs: Record<string, Blob> = {};
      const urls: Record<string, string> = {};
      for (const c of [...(meta.cams ?? []), ...(meta.screens ?? [])]) {
        const b = await replayCamFile(c.file);
        if (!b) continue;
        blobs[c.file] = b;
        urls[c.file] = URL.createObjectURL(b);
        made.push(urls[c.file]);
      }
      if (dead) return made.forEach((u) => URL.revokeObjectURL(u));
      setCamBlobs(blobs);
      setCamUrls(urls);
    })();
    return () => {
      dead = true;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [meta.id, meta.cams, meta.screens]);

  /** Deixa cada câmera no mesmo instante do vídeo da sala (e some quando ela não estava ligada). */
  const syncCams = useCallback(() => {
    const v = video.current;
    if (!v) return;
    for (const c of allLayers) {
      const el = camEls.current.get(c.file);
      if (!el) continue;
      const local = v.currentTime - c.offset;
      // folga de um pouco mais de um quadro: a câmera costuma começar uns milissegundos depois do vídeo da sala
      const off = local < -0.3 || (Number.isFinite(el.duration) && el.duration > 0 && local > el.duration + 0.3);
      const holder = el.closest<HTMLElement>('[data-cam]');
      if (holder) holder.style.visibility = off ? 'hidden' : '';
      if (off) {
        if (!el.paused) el.pause();
        continue;
      }
      if (Math.abs(el.currentTime - local) > (v.paused ? 0.03 : 0.15)) el.currentTime = local;
      if (!v.paused && el.paused) void el.play().catch(() => {});
      if (v.paused && !el.paused) el.pause();
    }
  }, [allLayers]);
  const registerCam = useCallback(
    (file: string, el: HTMLVideoElement | null) => {
      if (el) {
        camEls.current.set(file, el);
        el.onloadedmetadata = () => {
          if (Number.isFinite(el.duration)) setLayerDur((cur) => (cur[file] === el.duration ? cur : { ...cur, [file]: el.duration }));
          syncCams();
        };
      } else camEls.current.delete(file);
    },
    [syncCams],
  );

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
    if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight);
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
        syncCams();
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, syncCams]);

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
    const progress = (p: number) => setBusy({ label: 'Recortando', p });
    const written = texts.filter((x) => x.text.trim());
    if (!cams.length && !screens.length && !written.length) return cutClip(blob, a, b, progress);
    // com as câmeras em camadas: desenha o clipe de novo, com cada câmera onde a pessoa deixou
    const placed = cams
      .filter((c) => layout[c.file]?.visible && camBlobs[c.file])
      .map((c) => {
        const { visible: _v, ...place } = layout[c.file];
        return { blob: camBlobs[c.file], offset: c.offset, place };
      });
    const keptScreens = screens.filter((sc) => screenOn[sc.file] && camBlobs[sc.file]).map((sc) => ({ blob: camBlobs[sc.file], offset: sc.offset, name: sc.name }));
    return composeClip(blob, placed, a, b, progress, keptScreens, written);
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
    <div className="fixed inset-0 z-[70] flex animate-fade-in items-center justify-center bg-black/80 backdrop-blur-sm md:p-6" onMouseDown={() => !busy && close()}>
      <div
        // no celular, tela cheia (sem margem nem canto), respeitando o entalhe e a barra de baixo
        className="flex h-full max-h-full w-full max-w-[1040px] animate-pop-in flex-col overflow-hidden bg-surface-2 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-fg shadow-2xl md:h-auto md:rounded-[28px] md:pt-0 md:pb-0 md:ring-1 md:ring-line"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Recortar replay"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-3 md:px-6">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-surface-3">
            <Scissors size={18} />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <h2 className="font-display text-lg font-bold">Recortar o lance</h2>
            <p className="truncate text-[12px] text-fg-muted">
              {meta.roomName} · {meta.serverName} · {new Date(meta.createdAt).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
          <button onClick={close} disabled={!!busy} aria-label="Fechar o editor" className="grid h-9 w-9 place-items-center rounded-full bg-surface-3 hover:bg-surface-4 disabled:opacity-40">
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto px-5 pb-5 md:px-6 md:pb-6">
          {/* o quadro da prévia também é o palco das câmeras (sem overflow-hidden: os botões delas passam da borda) */}
          <div ref={stage} className="relative aspect-video w-full rounded-[20px] bg-black ring-1 ring-line">
            {missing ? (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-white/70">Este replay não está mais neste aparelho.</div>
            ) : url ? (
              <video
                ref={video}
                src={url}
                playsInline
                onLoadedMetadata={onMeta}
                onPlay={() => setPlaying(true)}
                onSeeked={(e) => {
                  setTime(e.currentTarget.currentTime);
                  syncCams();
                }}
                onPause={() => {
                  setPlaying(false);
                  syncCams();
                }}
                onClick={toggle}
                className="h-full w-full cursor-pointer rounded-[20px] object-contain"
              />
            ) : (
              <div className="grid h-full place-items-center">
                <Spinner />
              </div>
            )}
            {url && screens.length > 0 && (
              <ScreenLayers
                screens={screens}
                urls={camUrls}
                visible={screenOn}
                aspect={aspect}
                register={registerCam}
                // no ar neste instante: entre o começo e o fim do arquivo da tela (com a mesma folga das câmeras)
                live={(sc) => time >= sc.offset - 0.3 && (layerDur[sc.file] === undefined || time <= sc.offset + layerDur[sc.file] + 0.3)}
                onRemove={(file) => {
                  setScreenOn((cur) => ({ ...cur, [file]: false }));
                  requestAnimationFrame(syncCams);
                }}
              />
            )}
            {url && cams.length > 0 && (
              <CamLayers
                cams={cams}
                urls={camUrls}
                layout={layout}
                aspect={aspect}
                stage={stage}
                register={registerCam}
                onChange={(file, next) => {
                  setLayout((cur) => ({ ...cur, [file]: next }));
                  requestAnimationFrame(syncCams);
                }}
              />
            )}
            {url && <TextOverlay stage={stage} layers={texts} selected={textSel} onSelect={setTextSel} onChange={(l) => setTexts((cur) => cur.map((x) => (x.id === l.id ? l : x)))} />}
          </div>

          {/* linha do tempo */}
          <div className="mt-4 flex items-center gap-3">
            <button onClick={toggle} disabled={!url} aria-label={playing ? 'Pausar' : 'Tocar o trecho'} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition hover:bg-accent-hover disabled:opacity-40">
              {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" className="ml-0.5" />}
            </button>
            <div
              ref={track}
              onPointerDown={onDown('seek')}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              className="relative h-16 min-w-0 flex-1 cursor-pointer touch-none select-none overflow-hidden rounded-2xl bg-black ring-1 ring-line"
            >
              <div className="absolute inset-0 flex">
                {Array.from({ length: THUMBS }, (_, i) => (
                  <div key={i} className="h-full flex-1 bg-cover bg-center opacity-70" style={thumbs[i] ? { backgroundImage: `url(${thumbs[i]})` } : undefined} />
                ))}
              </div>
              {/* fora do trecho fica escuro */}
              <div className="absolute inset-y-0 left-0 bg-black/60" style={{ width: `${pct(a)}%` }} />
              <div className="absolute inset-y-0 right-0 bg-black/60" style={{ width: `${100 - pct(b)}%` }} />
              {dur > 0 && (
                <div onPointerDown={onDown('move')} className="absolute inset-y-0 cursor-grab rounded-xl ring-[3px] ring-accent ring-inset active:cursor-grabbing" style={{ left: `${pct(a)}%`, width: `${pct(len)}%` }}>
                  <Handle side="start" onPointerDown={onDown('start')} />
                  <Handle side="end" onPointerDown={onDown('end')} />
                </div>
              )}
              {dur > 0 && <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]" style={{ left: `${pct(time)}%` }} />}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-14 text-[12px] text-fg-muted">
            <span className="tabular-nums">
              {clock(a, true)} – {clock(b, true)}
            </span>
            <span className={cx('rounded-full px-2 py-0.5 font-bold tabular-nums', len > CLIP_MAX_SECONDS - 0.05 ? 'bg-accent/15 text-accent' : 'bg-surface-3 text-fg')}>
              {len.toFixed(1).replace('.', ',')} s de {CLIP_MAX_SECONDS} s
            </span>
            <span className="ml-auto max-sm:hidden">
              Arraste as bordas ou o trecho · <kbd className="font-mono text-fg">I</kbd> e <kbd className="font-mono text-fg">O</kbd> marcam começo e fim · espaço toca
            </span>
          </div>

          <CamChips
            screens={screens}
            screenOn={screenOn}
            onToggleScreen={(file) => {
              setScreenOn((cur) => ({ ...cur, [file]: !cur[file] }));
              requestAnimationFrame(syncCams);
            }}
            cams={cams}
            layout={layout}
            onToggle={(file) => {
              setLayout((cur) => ({ ...cur, [file]: { ...cur[file], visible: !cur[file]?.visible } }));
              requestAnimationFrame(syncCams);
            }}
            onReset={() => {
              setLayout(initialLayout(cams));
              setScreenOn(Object.fromEntries(screens.map((sc) => [sc.file, true])));
              requestAnimationFrame(syncCams);
            }}
          />

          <div className="mt-4">
            <TextPanel
              layers={texts}
              selected={textSel}
              onSelect={setTextSel}
              onChange={(l) => setTexts((cur) => cur.map((x) => (x.id === l.id ? l : x)))}
              onAdd={(l) => setTexts((cur) => [...cur, l])}
              onRemove={(id) => setTexts((cur) => cur.filter((x) => x.id !== id))}
            />
          </div>

          {/* título e publicar */}
          <div className="mt-5 flex flex-col gap-3 md:flex-row md:items-center">
            <MentionInput
              serverId={meta.serverId}
              value={title}
              onValueChange={setTitle}
              maxLength={CLIP_TITLE_MAX}
              disabled={!canPublish}
              placeholder={canPublish ? 'Dê um título (opcional, @ marca alguém): "a virada no último round"' : 'Os clipes não estão liberados neste servidor'}
              wrapperClassName="min-w-0 flex-1"
              className="w-full rounded-full bg-surface-3 px-4 py-2.5 text-[14px] outline-none ring-1 ring-line placeholder:text-fg-subtle focus:ring-2 focus:ring-accent/60 disabled:opacity-50"
            />
            <div className="flex gap-2">
              <button onClick={() => void download()} disabled={!blob || !!busy || !dur} className="flex flex-1 items-center justify-center gap-2 rounded-full bg-surface-3 px-4 py-2.5 text-[14px] font-bold transition hover:bg-surface-4 disabled:opacity-40 md:flex-none">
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
                <button onClick={() => void publish()} disabled={!blob || !!busy || !dur} className="flex flex-[2] items-center justify-center gap-2 rounded-full bg-accent px-5 py-2.5 text-[14px] font-bold text-on-accent transition hover:bg-accent-hover disabled:opacity-40 md:flex-none">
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
          {canPublish && <p className="mt-2.5 text-[12px] text-fg-subtle">Só o trecho marcado sai do seu aparelho. Quem é do servidor {detail?.server.name} vê, curte e comenta.</p>}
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
      className={cx('absolute inset-y-0 z-10 grid w-4 cursor-ew-resize place-items-center bg-accent', side === 'start' ? '-left-px rounded-l-xl' : '-right-px rounded-r-xl')}
    >
      <span className="h-6 w-1 rounded-full bg-white/90" />
    </div>
  );
}
