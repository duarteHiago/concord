// Pomodoro da sala: uma pílula preta no cabeçalho, como a Dynamic Island do iPhone, com o anel do tempo e a
// contagem. É o mesmo relógio para todo mundo da biblioteca (o servidor troca as fases).
import { Pause, Play, SkipForward, Square, Timer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BREAK_OPTIONS, FOCUS_OPTIONS, type Pomodoro } from '../../../../shared/study.ts';
import { useStudy } from '../../store/study';
import { cx } from '../ui';

function useTick(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [on]);
  return now;
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export function PomodoroPill({
  channelId,
  pomodoro,
  offset,
  canControl,
}: {
  channelId: string;
  pomodoro: Pomodoro | null;
  offset: number;
  canControl: boolean;
}) {
  const now = useTick(!!pomodoro) + offset;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const run = (action: 'start' | 'stop' | 'skip', focus?: number, rest?: number) => {
    setOpen(false);
    useStudy.getState().pomodoro(channelId, action, focus, rest);
  };

  let pill;
  if (!pomodoro) {
    pill = (
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 items-center gap-1.5 rounded-full bg-surface-3 px-3.5 text-[14px] font-semibold text-fg-muted transition-colors hover:text-fg"
      >
        <Timer size={17} />
        <span className="max-sm:hidden">Pomodoro</span>
      </button>
    );
  } else {
    const total = (pomodoro.phase === 'focus' ? pomodoro.focusMin : pomodoro.breakMin) * 60_000;
    const left = pomodoro.endsAt - now;
    const progress = Math.min(1, Math.max(0, 1 - left / total));
    const focus = pomodoro.phase === 'focus';
    const R = 9;
    const C = 2 * Math.PI * R;
    pill = (
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={`${focus ? 'Foco' : 'Pausa'}: faltam ${mmss(left)}`}
        className="flex h-10 items-center gap-2 rounded-full bg-black pr-4 pl-2 text-white shadow-[0_6px_18px_rgb(0_0_0/0.25)] transition-transform active:scale-95"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" className="-rotate-90">
          <circle cx="12" cy="12" r={R} fill="none" stroke="rgb(255 255 255 / 0.18)" strokeWidth="3" />
          <circle
            cx="12"
            cy="12"
            r={R}
            fill="none"
            stroke={focus ? '#FF9500' : '#34C759'}
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
            style={{ transition: 'stroke-dashoffset 1s linear' }}
          />
        </svg>
        <span className="text-[13px] font-semibold text-white/70">{focus ? 'Foco' : 'Pausa'}</span>
        <span className="text-[15px] font-semibold tabular-nums">{mmss(left)}</span>
      </button>
    );
  }

  return (
    <div ref={ref} className="relative">
      {pill}
      {open && (
        <div className="absolute top-12 right-0 z-30 w-64 animate-pop-in overflow-hidden rounded-[16px] bg-popover/95 shadow-2xl ring-1 ring-line backdrop-blur-xl">
          {!canControl ? (
            <p className="p-4 text-[13px] text-fg-muted">Sente na biblioteca para ligar ou mexer no pomodoro. Ele é o mesmo para todo mundo daqui.</p>
          ) : pomodoro ? (
            <div className="divide-y divide-line">
              <MenuItem icon={<SkipForward size={17} />} onClick={() => run('skip')}>
                {pomodoro.phase === 'focus' ? 'Ir para a pausa' : 'Voltar ao foco'}
              </MenuItem>
              <MenuItem icon={<Square size={15} />} danger onClick={() => run('stop')}>
                Parar o pomodoro
              </MenuItem>
              <p className="px-4 py-2.5 text-[12px] text-fg-subtle">
                {pomodoro.focusMin} min de foco, {pomodoro.breakMin} de pausa · {pomodoro.rounds} {pomodoro.rounds === 1 ? 'rodada' : 'rodadas'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-line">
              <p className="px-4 pt-3 pb-2 text-[12px] font-semibold tracking-wide text-fg-subtle uppercase">Foco junto com a sala</p>
              {FOCUS_OPTIONS.map((f, i) => (
                <MenuItem key={f} icon={<Play size={16} />} onClick={() => run('start', f, BREAK_OPTIONS[i])}>
                  {f} min de foco · {BREAK_OPTIONS[i]} de pausa
                </MenuItem>
              ))}
              <p className="flex items-center gap-1.5 px-4 py-2.5 text-[12px] text-fg-subtle">
                <Pause size={12} /> Toca um sininho a cada troca.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon, children, onClick, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-[15px] transition-colors hover:bg-surface-4/60',
        danger && 'text-danger',
      )}
    >
      {children}
      <span className={cx('shrink-0', danger ? 'text-danger' : 'text-fg-subtle')}>{icon}</span>
    </button>
  );
}
