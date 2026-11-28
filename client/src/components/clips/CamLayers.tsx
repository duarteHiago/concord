// Câmeras em camadas no editor de clipes: cada câmera guardada à parte pelo replay vira um balão por cima da
// prévia. Arrastar move (segue o dedo na hora e, ao soltar, assenta com mola no lugar, encaixando nas bordas e nos
// cantos), o canto aumenta e diminui, o botão troca entre retângulo e círculo e o X tira (dá para trazer de volta
// nos chips de baixo). O arranjo vale para o clipe todo e é o mesmo que a exportação desenha (lib/clipCompose.ts).
import { Circle, MonitorUp, RectangleHorizontal, RotateCcw, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { camHeight, camWidth, screenSlots, type CamPlacement } from '../../lib/clipCompose';
import { reduceMotion } from '../../lib/motion';
import type { ReplayCam, ReplayScreen } from '../../lib/replayLibrary';
import { cx } from '../ui';

export interface CamState extends CamPlacement {
  visible: boolean;
}

/** margem das bordas e distância que puxa para encaixar (frações do quadro) */
const EDGE = 0.025;
const PULL = 0.04;
const MIN_W = 0.1;
const MAX_W = 0.6;

/** Onde cada câmera começa: o lugar que ela tinha no vídeo da sala (ou uma fila no canto, se não coube). */
export function initialLayout(cams: ReplayCam[]): Record<string, CamState> {
  const out: Record<string, CamState> = {};
  let slot = 0;
  for (const c of cams) {
    if (c.rect) out[c.file] = { x: c.rect.x, y: c.rect.y, w: c.rect.w, shape: 'rect', visible: true };
    else {
      // num quadro 16:9, a altura da câmera (em fração da altura) é igual à largura (em fração da largura)
      const w = 0.2;
      out[c.file] = { x: 1 - EDGE - w - slot * (w + 0.012), y: 1 - EDGE - w, w, shape: 'rect', visible: true };
      slot++;
    }
  }
  return out;
}

/** Junto das bordas e dos cantos, gruda (o "imã" que deixa tudo alinhado sem esforço). */
function snap(p: CamPlacement, aspect: number): CamPlacement {
  const w = camWidth(p);
  const h = camHeight(p, aspect, 1);
  let { x, y } = p;
  x = Math.min(Math.max(x, 0), 1 - w);
  y = Math.min(Math.max(y, 0), 1 - h);
  if (x < PULL) x = EDGE;
  else if (1 - (x + w) < PULL) x = 1 - EDGE - w;
  else if (Math.abs(x + w / 2 - 0.5) < PULL / 2) x = 0.5 - w / 2;
  if (y < PULL) y = EDGE;
  else if (1 - (y + h) < PULL) y = 1 - EDGE - h;
  return { ...p, x, y };
}

/** Mola (a mesma "snappy" da Oficina): o valor corre atrás do alvo e assenta, sem duração fixa. */
function useSpring(target: CamPlacement, immediate: boolean) {
  const [v, setV] = useState(target);
  const cur = useRef({ ...target });
  const vel = useRef({ x: 0, y: 0, w: 0 });
  const goal = useRef(target);
  goal.current = target;

  useLayoutEffect(() => {
    if (immediate || reduceMotion()) {
      cur.current = { ...target };
      vel.current = { x: 0, y: 0, w: 0 };
      setV(target);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const k = 520;
    const c = 38;
    const m = 0.8;
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      let moving = false;
      for (const key of ['x', 'y', 'w'] as const) {
        const dx = goal.current[key] - cur.current[key];
        const a = (k * dx - c * vel.current[key]) / m;
        vel.current[key] += a * dt;
        cur.current[key] += vel.current[key] * dt;
        if (Math.abs(dx) > 0.0005 || Math.abs(vel.current[key]) > 0.002) moving = true;
      }
      if (!moving) {
        cur.current = { x: goal.current.x, y: goal.current.y, w: goal.current.w, shape: goal.current.shape };
        setV(goal.current);
        return;
      }
      setV({ ...goal.current, x: cur.current.x, y: cur.current.y, w: cur.current.w });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target.x, target.y, target.w, target.shape, immediate]); // eslint-disable-line react-hooks/exhaustive-deps

  return v;
}

interface LayerProps {
  cam: ReplayCam;
  url: string;
  state: CamState;
  /** proporção do quadro (largura / altura) */
  aspect: number;
  stage: React.RefObject<HTMLDivElement | null>;
  onChange: (next: CamState) => void;
  register: (file: string, el: HTMLVideoElement | null) => void;
}

function CamLayer({ cam, url, state, aspect, stage, onChange, register }: LayerProps) {
  const [drag, setDrag] = useState<null | { mode: 'move' | 'size'; px: number; py: number; from: CamPlacement }>(null);
  const [live, setLive] = useState<CamPlacement>(state);
  useEffect(() => {
    if (!drag) setLive(state);
  }, [state, drag]);
  const shown = useSpring(live, !!drag);
  const [leaving, setLeaving] = useState(false);

  const w = camWidth(shown);
  const h = camHeight(shown, aspect, 1);

  const down = (mode: 'move' | 'size') => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ mode, px: e.clientX, py: e.clientY, from: live });
  };
  const move = (e: React.PointerEvent) => {
    if (!drag || !stage.current) return;
    const r = stage.current.getBoundingClientRect();
    const dx = (e.clientX - drag.px) / r.width;
    const dy = (e.clientY - drag.py) / r.height;
    if (drag.mode === 'move') setLive({ ...drag.from, x: drag.from.x + dx, y: drag.from.y + dy });
    else {
      // o canto de baixo à direita: cresce mantendo o de cima à esquerda no lugar (o círculo tem largura = altura)
      const fromX = drag.from.shape === 'circle' ? (dx * 16) / 9 : dx;
      const fromY = (dy * 16) / (9 * aspect);
      const nw = Math.min(MAX_W, Math.max(MIN_W, drag.from.w + Math.max(fromX, fromY)));
      setLive({ ...drag.from, w: nw });
    }
  };
  const up = () => {
    if (!drag) return;
    const next = snap(live, aspect);
    setDrag(null);
    setLive(next);
    onChange({ ...state, ...next });
  };

  const remove = () => {
    if (reduceMotion()) return onChange({ ...state, visible: false });
    setLeaving(true);
    setTimeout(() => onChange({ ...state, visible: false }), 180);
  };

  return (
    <div
      data-cam={cam.file}
      onPointerDown={down('move')}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      className={cx(
        'group absolute touch-none select-none',
        drag?.mode === 'move' ? 'z-20 cursor-grabbing' : 'z-10 cursor-grab',
        leaving ? 'scale-50 opacity-0 transition-[transform,opacity] duration-200 ease-in' : 'animate-pop-in',
      )}
      style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}
    >
      <div
        className={cx(
          'relative h-full w-full overflow-hidden bg-black shadow-[0_8px_24px_-6px_rgba(0,0,0,0.6)] transition-[border-radius,box-shadow] duration-200',
          shown.shape === 'circle' ? 'rounded-full' : 'rounded-[12px]',
          drag ? 'shadow-[0_16px_40px_-8px_rgba(0,0,0,0.75)] ring-2 ring-accent' : 'group-hover:ring-2 group-hover:ring-white/70',
        )}
      >
        <video ref={(el) => register(cam.file, el)} src={url} muted playsInline preload="auto" className="pointer-events-none h-full w-full object-cover" />
      </div>
      {/* nome, formato e tirar: aparecem passando o mouse */}
      <div className="pointer-events-none absolute -top-8 left-1/2 flex -translate-x-1/2 items-center gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
        <span className="rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-bold whitespace-nowrap text-white">{cam.name}</span>
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onChange({ ...state, shape: state.shape === 'circle' ? 'rect' : 'circle' })}
          aria-label={state.shape === 'circle' ? 'Deixar retangular' : 'Deixar redonda'}
          title={state.shape === 'circle' ? 'Deixar retangular' : 'Deixar redonda'}
          className="grid h-6 w-6 place-items-center rounded-full bg-black/75 text-white hover:bg-black"
        >
          {state.shape === 'circle' ? <RectangleHorizontal size={13} /> : <Circle size={13} />}
        </button>
        <button onPointerDown={(e) => e.stopPropagation()} onClick={remove} aria-label={`Tirar a câmera de ${cam.name}`} title="Tirar do clipe" className="grid h-6 w-6 place-items-center rounded-full bg-black/75 text-white hover:bg-danger">
          <X size={13} />
        </button>
      </div>
      {/* alça de tamanho */}
      <div
        onPointerDown={down('size')}
        aria-label="Mudar o tamanho"
        className={cx(
          'absolute -right-1.5 -bottom-1.5 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-accent opacity-0 shadow transition-opacity group-hover:opacity-100',
          drag?.mode === 'size' && 'opacity-100',
        )}
      />
    </div>
  );
}

/** Todas as camadas por cima da prévia (o `stage` é o quadro do vídeo). */
export function CamLayers({
  cams,
  urls,
  layout,
  aspect,
  stage,
  onChange,
  register,
}: {
  cams: ReplayCam[];
  urls: Record<string, string>;
  layout: Record<string, CamState>;
  aspect: number;
  stage: React.RefObject<HTMLDivElement | null>;
  onChange: (file: string, next: CamState) => void;
  register: (file: string, el: HTMLVideoElement | null) => void;
}) {
  return (
    <>
      {cams.map((c) =>
        layout[c.file]?.visible && urls[c.file] ? (
          <CamLayer key={c.file} cam={c} url={urls[c.file]} state={layout[c.file]} aspect={aspect} stage={stage} onChange={(n) => onChange(c.file, n)} register={register} />
        ) : null,
      )}
    </>
  );
}

// ---------------------------------------------------------------- telas transmitidas

/**
 * As telas transmitidas por cima da prévia. Não se arrastam: dividem o quadro lado a lado, como no vídeo da sala.
 * Tirar a tela de alguém (X) faz as outras crescerem, deslizando para o lugar novo.
 */
export function ScreenLayers({
  screens,
  urls,
  visible,
  live,
  aspect,
  onRemove,
  register,
}: {
  screens: ReplayScreen[];
  urls: Record<string, string>;
  visible: Record<string, boolean>;
  /** no ar neste instante do replay (quem começou a transmitir depois ainda não ocupa lugar) */
  live: (s: ReplayScreen) => boolean;
  aspect: number;
  onRemove: (file: string) => void;
  register: (file: string, el: HTMLVideoElement | null) => void;
}) {
  const [leaving, setLeaving] = useState<string | null>(null);
  const shown = screens.filter((s) => visible[s.file] && urls[s.file]);
  const placed = shown.filter((s) => live(s) && s.file !== leaving);
  const slots = screenSlots(placed.length, aspect, 1);
  const motion = reduceMotion() ? 'none' : 'left 420ms cubic-bezier(0.2,0.9,0.25,1.04), top 420ms cubic-bezier(0.2,0.9,0.25,1.04), width 420ms cubic-bezier(0.2,0.9,0.25,1.04), height 420ms cubic-bezier(0.2,0.9,0.25,1.04), opacity 200ms, transform 200ms';
  return (
    <>
      {shown.map((sc) => {
        const i = placed.indexOf(sc);
        const slot = i >= 0 ? slots[i] : null;
        const gone = sc.file === leaving;
        return (
          <div
            key={sc.file}
            data-cam={sc.file}
            className="group absolute z-[5] overflow-hidden rounded-[10px] bg-black"
            style={{
              left: `${((slot?.x ?? 0) / aspect) * 100}%`,
              top: `${(slot?.y ?? 0) * 100}%`,
              width: `${((slot?.w ?? aspect) / aspect) * 100}%`,
              height: `${(slot?.h ?? 1) * 100}%`,
              opacity: slot && !gone ? 1 : 0,
              transform: gone ? 'scale(0.92)' : 'none',
              pointerEvents: slot && !gone ? 'auto' : 'none',
              transition: motion,
            }}
          >
            <video ref={(el) => register(sc.file, el)} src={urls[sc.file]} muted playsInline preload="auto" className="pointer-events-none h-full w-full object-contain" />
            <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold text-white">Tela de {sc.name}</span>
            <button
              onClick={() => {
                if (reduceMotion()) return onRemove(sc.file);
                setLeaving(sc.file);
                setTimeout(() => {
                  setLeaving(null);
                  onRemove(sc.file);
                }, 200);
              }}
              aria-label={`Tirar a tela de ${sc.name}`}
              title="Tirar esta tela do clipe"
              className="absolute top-2 right-2 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white opacity-0 transition hover:bg-danger group-hover:opacity-100"
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </>
  );
}

/** Chips embaixo da prévia: telas e câmeras no clipe, tirar e trazer de volta, e voltar ao arranjo original. */
export function CamChips({
  cams,
  layout,
  onToggle,
  onReset,
  screens = [],
  screenOn = {},
  onToggleScreen,
}: {
  cams: ReplayCam[];
  layout: Record<string, CamState>;
  onToggle: (file: string) => void;
  onReset: () => void;
  screens?: ReplayScreen[];
  screenOn?: Record<string, boolean>;
  onToggleScreen?: (file: string) => void;
}) {
  if (!cams.length && !screens.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {screens.length > 0 && <span className="mr-1 text-[12px] font-bold text-fg-muted">Telas</span>}
      {screens.map((sc) => {
        const on = !!screenOn[sc.file];
        return (
          <button
            key={sc.file}
            onClick={() => onToggleScreen?.(sc.file)}
            className={cx('flex items-center gap-1.5 rounded-full py-1 pr-2.5 pl-2 text-[12px] font-bold transition', on ? 'bg-accent/12 text-accent' : 'bg-surface-3 text-fg-subtle line-through hover:text-fg')}
            title={on ? 'Tirar esta tela do clipe' : 'Pôr a tela de volta no clipe'}
          >
            <MonitorUp size={13} /> {sc.name}
          </button>
        );
      })}
      {screens.length > 0 && cams.length > 0 && <span className="mx-1 h-4 w-px bg-line" />}
      {cams.length > 0 && <span className="mr-1 text-[12px] font-bold text-fg-muted">Câmeras</span>}
      {cams.map((c) => {
        const on = !!layout[c.file]?.visible;
        return (
          <button
            key={c.file}
            onClick={() => onToggle(c.file)}
            className={cx('flex items-center gap-1.5 rounded-full py-1 pr-2.5 pl-1 text-[12px] font-bold transition', on ? 'bg-accent/12 text-accent' : 'bg-surface-3 text-fg-subtle line-through hover:text-fg')}
            title={on ? 'Tirar do clipe' : 'Pôr de volta no clipe'}
          >
            <span className="grid h-5 w-5 place-items-center rounded-full text-[10px] text-white" style={{ background: c.color }}>
              {(c.name.trim()[0] ?? '?').toUpperCase()}
            </span>
            {c.name}
          </button>
        );
      })}
      <button onClick={onReset} className="ml-1 flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-bold text-fg-muted transition hover:bg-surface-3 hover:text-fg" title="Voltar telas e câmeras para como estavam">
        <RotateCcw size={12} /> Original
      </button>
      <span className="ml-auto text-[11px] text-fg-subtle max-sm:hidden">Arraste para mover · canto muda o tamanho</span>
    </div>
  );
}
