// Controles do vídeo do clipe (no feed e na tela cheia): linha do tempo que dá para clicar e arrastar,
// o tempo e o volume. O volume vale para o feed inteiro, como o mudo.
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { cx } from '../ui';
import { clock } from './clipUtils';

interface Props {
  video: RefObject<HTMLVideoElement | null>;
  muted: boolean;
  volume: number;
  onToggleMute: () => void;
  onVolume: (v: number) => void;
  /** na tela cheia os controles ficam um pouco maiores */
  large?: boolean;
}

export function ClipControls({ video, muted, volume, onToggleMute, onVolume, large }: Props) {
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [drag, setDrag] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const resume = useRef(false);

  // o tempo anda liso só enquanto o vídeo toca (os outros cartões do feed ficam parados)
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let raf = 0;
    const read = () => {
      setT(v.currentTime);
      if (Number.isFinite(v.duration)) setDur(v.duration);
    };
    const tick = () => {
      read();
      raf = requestAnimationFrame(tick);
    };
    const play = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      read();
    };
    read();
    if (!v.paused) play();
    v.addEventListener('play', play);
    v.addEventListener('pause', stop);
    v.addEventListener('seeked', read);
    v.addEventListener('loadedmetadata', read);
    v.addEventListener('durationchange', read);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener('play', play);
      v.removeEventListener('pause', stop);
      v.removeEventListener('seeked', read);
      v.removeEventListener('loadedmetadata', read);
      v.removeEventListener('durationchange', read);
    };
  }, [video]);

  const seekTo = (clientX: number) => {
    const v = video.current;
    const r = bar.current?.getBoundingClientRect();
    if (!v || !r || !dur) return;
    const at = Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * dur;
    v.currentTime = at;
    setT(at);
  };

  const step = (by: number) => {
    const v = video.current;
    if (!v || !dur) return;
    v.currentTime = Math.min(dur, Math.max(0, v.currentTime + by));
    setT(v.currentTime);
  };

  const level = muted ? 0 : volume;
  const VolIcon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  const pct = dur ? (t / dur) * 100 : 0;

  return (
    // clicar aqui não pausa o vídeo (o toque no vídeo pausa e o toque duplo curte)
    <div className="absolute inset-x-0 bottom-0 z-10" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div
        className={cx(
          'pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent opacity-0 transition-opacity group-hover/clip:opacity-100',
          large ? 'h-24' : 'h-16',
          drag && 'opacity-100',
        )}
      />
      <div className={cx('relative flex items-center gap-2 text-white', large ? 'px-4 pb-1' : 'px-3 pb-0.5')}>
        <span
          className={cx(
            'font-semibold tabular-nums opacity-0 transition-opacity group-hover/clip:opacity-100 [@media(hover:none)]:opacity-100',
            large ? 'text-[12px]' : 'text-[11px]',
            drag && 'opacity-100',
          )}
        >
          {clock(t)} / {clock(dur)}
        </span>
        <div className="group/vol ml-auto flex items-center">
          {/* o volume abre ao passar o mouse; no celular fica só o mudo (os botões do aparelho fazem o resto) */}
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={level}
            onChange={(e) => onVolume(Number(e.target.value))}
            aria-label="Volume"
            className="h-1 w-0 cursor-pointer accent-white opacity-0 transition-all duration-200 group-hover/vol:mr-2 group-hover/vol:w-20 group-hover/vol:opacity-100 focus-visible:mr-2 focus-visible:w-20 focus-visible:opacity-100 [@media(hover:none)]:hidden"
          />
          <button
            onClick={onToggleMute}
            aria-label={muted ? 'Ligar o som' : 'Tirar o som'}
            title={muted ? 'Ligar o som' : 'Tirar o som'}
            className={cx('grid place-items-center rounded-full bg-black/45 backdrop-blur transition hover:bg-black/65', large ? 'h-9 w-9' : 'h-8 w-8')}
          >
            <VolIcon size={large ? 17 : 15} />
          </button>
        </div>
      </div>
      {/* linha do tempo: clica para pular, arrasta para procurar o lance; setas andam 1 s */}
      <div
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label="Linha do tempo do clipe"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(t)}
        aria-valuetext={`${clock(t)} de ${clock(dur)}`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const v = video.current;
          resume.current = !!v && !v.paused;
          v?.pause();
          setDrag(true);
          seekTo(e.clientX);
        }}
        onPointerMove={(e) => drag && seekTo(e.clientX)}
        onPointerUp={() => {
          setDrag(false);
          if (resume.current) void video.current?.play().catch(() => {});
        }}
        onPointerCancel={() => setDrag(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            step(e.key === 'ArrowLeft' ? -1 : 1);
          }
        }}
        className="group/seek relative flex h-3.5 cursor-pointer touch-none items-end outline-none"
      >
        <div className={cx('relative w-full bg-white/25 transition-[height] group-hover/seek:h-[5px] group-focus-visible/seek:h-[5px]', drag ? 'h-[5px]' : 'h-[3px]')}>
          <div className="absolute inset-y-0 left-0 bg-accent" style={{ width: `${pct}%` }} />
          <div
            className={cx(
              'absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-md transition-opacity group-hover/seek:opacity-100 group-focus-visible/seek:opacity-100',
              drag ? 'opacity-100' : 'opacity-0',
            )}
            style={{ left: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
