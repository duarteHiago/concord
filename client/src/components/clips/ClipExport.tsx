// Exportar um clipe do feed: escolhe o formato (Reels, Shorts e TikTok, o feed do Instagram, quadrado ou o
// original), como o vídeo deitado encaixa (fundo borrado ou cortado) e põe texto por cima. A prévia é desenhada com
// a mesma função do vídeo final, então o que aparece aqui é o que sai.
import { Download, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CLIP_FORMATS, blurCanvasFor, drawFormatted, exportClip, frameSize, needsRender, type ClipFormatId, type Fit } from '../../lib/clipFormat';
import type { TextLayer } from '../../lib/clipText';
import { useBackHandler } from '../../lib/backStack';
import { downloadBlob } from '../../lib/replayLibrary';
import type { Highlight } from '../../lib/types';
import { toast } from '../../store/toast';
import { Spinner, cx } from '../ui';
import { TextOverlay, TextPanel } from './TextLayers';

/** o desenho de proporção de cada formato, nos botões */
function Shape({ w, h }: { w: number; h: number }) {
  const k = 18 / Math.max(w, h);
  return <span className="block rounded-[3px] border-2 border-current" style={{ width: w * k, height: h * k }} />;
}

export function ClipExport({ clip, onClose }: { clip: Highlight; onClose: () => void }) {
  const [format, setFormat] = useState<ClipFormatId>('vertical');
  const [fit, setFit] = useState<Fit>('blur');
  const [cropX, setCropX] = useState(0.5);
  const [texts, setTexts] = useState<TextLayer[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const cropDrag = useRef<{ x: number; c: number } | null>(null);

  const close = useCallback(() => {
    if (busy === null) onClose();
  }, [busy, onClose]);
  useBackHandler(true, close);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const srcW = clip.width || 1920;
  const srcH = clip.height || 1080;
  const { W, H } = frameSize(format, srcW, srcH);
  const reshapes = Math.abs(W / H - srcW / srcH) > 0.01;

  // prévia: o vídeo (escondido) desenhado no canvas a cada quadro, do mesmo jeito que na exportação
  useEffect(() => {
    const v = video.current;
    const c = canvas.current;
    if (!v || !c) return;
    const g = c.getContext('2d')!;
    const blur = blurCanvasFor(W / 3, H / 3);
    let raf = 0;
    const tick = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.round(r.width * dpr);
      const ch = Math.round(r.height * dpr);
      if (c.width !== cw || c.height !== ch) {
        c.width = cw;
        c.height = ch;
      }
      if (v.videoWidth) {
        g.fillStyle = '#000';
        g.fillRect(0, 0, cw, ch);
        drawFormatted(g, v, v.videoWidth, v.videoHeight, cw, ch, fit, cropX, blur);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [W, H, fit, cropX]);

  const opts = { format, fit, cropX, texts };
  const info = CLIP_FORMATS.find((f) => f.id === format)!;

  const run = async () => {
    setBusy(0);
    try {
      const file = await (await fetch(clip.url)).blob();
      const out = needsRender(opts) ? await exportClip(file, opts, setBusy) : file;
      const safe = (clip.title || 'clipe').replace(/[\\/:*?"<>|\u0000-\u001f@]/g, '').trim().slice(0, 60) || 'clipe';
      downloadBlob(out, `Concord - ${safe} (${info.hint.replace(':', 'x')}).mp4`);
      toast.success('Clipe exportado.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err : 'Não deu para exportar o clipe neste navegador.');
    } finally {
      setBusy(null);
    }
  };

  return createPortal(
    // data-clip-lightbox: as setas não rolam o feed atrás, e o mini perfil abre por cima
    <div data-clip-lightbox className="fixed inset-0 z-[75] flex animate-fade-in items-center justify-center bg-black/55 backdrop-blur-xl md:p-6" onMouseDown={close}>
      <div
        role="dialog"
        aria-label="Exportar o clipe"
        onMouseDown={(e) => e.stopPropagation()}
        // no celular, tela cheia: a prévia numa faixa de altura fixa em cima, os controles rolando embaixo
        className="flex h-full max-h-full w-full max-w-[1100px] animate-pop-in flex-col overflow-hidden bg-surface-2 shadow-2xl md:h-auto md:flex-row md:rounded-[28px] md:ring-1 md:ring-line"
      >
        {/* prévia no formato escolhido */}
        <div
          className="relative flex h-[44dvh] shrink-0 items-center justify-center bg-surface-0 px-3 pt-[max(12px,env(safe-area-inset-top))] pb-3 md:h-auto md:min-h-[260px] md:min-w-0 md:flex-1 md:p-6"
          onClick={() => setSelected(null)}
        >
          <button
            onClick={close}
            disabled={busy !== null}
            aria-label="Fechar"
            className="absolute top-[max(12px,env(safe-area-inset-top))] right-3 z-20 grid h-9 w-9 place-items-center rounded-full bg-black/45 text-white backdrop-blur disabled:opacity-40 md:hidden"
          >
            <X size={18} />
          </button>
          <div
            ref={stage}
            // deitado: cresce pela largura; em pé ou quadrado: pela altura da faixa (nunca os dois, senão distorce)
            className={cx(
              'relative max-h-full max-w-full overflow-hidden rounded-[18px] bg-black shadow-xl ring-1 ring-line',
              W > H ? 'w-full' : 'h-full md:h-[min(68vh,720px)]',
            )}
            style={{ aspectRatio: `${W} / ${H}` }}
          >
            <canvas
              ref={canvas}
              className={cx('absolute inset-0 h-full w-full', reshapes && fit === 'crop' && 'cursor-ew-resize touch-none')}
              aria-label={reshapes && fit === 'crop' ? 'Arraste para escolher a parte do vídeo que aparece' : 'Prévia'}
              onPointerDown={(e) => {
                if (!reshapes || fit !== 'crop') return;
                e.currentTarget.setPointerCapture(e.pointerId);
                cropDrag.current = { x: e.clientX, c: cropX };
              }}
              onPointerMove={(e) => {
                const d = cropDrag.current;
                if (!d) return;
                // arrastar para a direita mostra mais da esquerda, como mover o vídeo por baixo da moldura
                // fração da largura do vídeo que cabe na moldura, e a que fica de fora
                const visible = (W * srcH) / (H * srcW);
                const hidden = Math.max(0.0001, 1 - visible);
                const r = e.currentTarget.getBoundingClientRect();
                const dx = (e.clientX - d.x) / r.width;
                setCropX(Math.min(1, Math.max(0, d.c - (dx * visible) / hidden)));
              }}
              onPointerUp={() => (cropDrag.current = null)}
              onPointerCancel={() => (cropDrag.current = null)}
            />
            <TextOverlay stage={stage} layers={texts} selected={selected} onSelect={setSelected} onChange={(l) => setTexts((cur) => cur.map((x) => (x.id === l.id ? l : x)))} />
          </div>
          <video ref={video} src={clip.url} autoPlay loop muted playsInline crossOrigin="anonymous" className="hidden" />
        </div>

        {/* controles */}
        <div className="flex min-h-0 w-full flex-1 flex-col md:w-[380px] md:flex-none">
          <div className="flex items-center gap-2 px-5 pt-4 pb-2 md:pt-5 md:pb-3">
            <h2 className="font-display text-lg font-bold">Exportar o clipe</h2>
            <button onClick={close} disabled={busy !== null} aria-label="Fechar" className="ml-auto grid h-9 w-9 place-items-center rounded-full bg-surface-3 hover:bg-surface-4 disabled:opacity-40 max-md:hidden">
              <X size={18} />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">
            <div>
              <div className="mb-2 text-[12px] font-bold text-fg-muted">Formato</div>
              <div className="grid grid-cols-2 gap-2">
                {CLIP_FORMATS.map((f) => {
                  const s = frameSize(f.id, srcW, srcH);
                  return (
                    <button
                      key={f.id}
                      onClick={() => setFormat(f.id)}
                      aria-pressed={format === f.id}
                      className={cx(
                        'flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left transition',
                        format === f.id ? 'bg-accent text-on-accent' : 'bg-surface-3 text-fg hover:bg-surface-4',
                      )}
                    >
                      <span className="grid h-6 w-6 shrink-0 place-items-center">
                        <Shape w={s.W} h={s.H} />
                      </span>
                      <span className="min-w-0 leading-tight">
                        <span className="block text-[13px] font-bold">{f.label}</span>
                        <span className={cx('text-[11px]', format === f.id ? 'opacity-80' : 'text-fg-muted')}>{f.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {reshapes && (
              <div>
                <div className="mb-2 text-[12px] font-bold text-fg-muted">Como o vídeo encaixa</div>
                <div className="flex rounded-full bg-surface-3 p-1" role="group" aria-label="Encaixe">
                  {(
                    [
                      ['blur', 'Inteiro, fundo borrado'],
                      ['crop', 'Cortado'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setFit(id)}
                      aria-pressed={fit === id}
                      className={cx('flex-1 rounded-full px-3 py-1.5 text-[13px] font-bold transition', fit === id ? 'bg-surface-1 text-fg shadow-sm' : 'text-fg-muted hover:text-fg')}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {fit === 'crop' && (
                  <label className="mt-2.5 flex items-center gap-2 text-[12px] text-fg-muted">
                    <span className="shrink-0">Parte que aparece</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={cropX}
                      onChange={(e) => setCropX(Number(e.target.value))}
                      aria-label="Parte do vídeo que aparece"
                      className="min-w-0 flex-1 accent-[var(--color-accent)]"
                    />
                  </label>
                )}
                {fit === 'crop' && <p className="mt-1 text-[11px] text-fg-subtle">Ou arraste o vídeo na prévia.</p>}
              </div>
            )}

            <TextPanel
              layers={texts}
              selected={selected}
              onSelect={setSelected}
              onChange={(l) => setTexts((cur) => cur.map((x) => (x.id === l.id ? l : x)))}
              onAdd={(l) => setTexts((cur) => [...cur, l])}
              onRemove={(id) => setTexts((cur) => cur.filter((x) => x.id !== id))}
            />
            <p className="text-[11px] text-fg-subtle">Tudo é feito neste aparelho: o vídeo não passa por nenhum outro lugar.</p>
          </div>

          {/* o botão fica preso embaixo, sempre à mão */}
          <div className="shrink-0 border-t border-line px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
            <button
              onClick={() => void run()}
              disabled={busy !== null}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-accent px-5 py-3 text-[14px] font-bold text-on-accent transition hover:bg-accent-hover disabled:opacity-60"
            >
              {busy !== null ? (
                <>
                  <Spinner size={16} /> Exportando {Math.round(busy * 100)}%
                </>
              ) : (
                <>
                  <Download size={16} /> Baixar em {info.hint}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
