// Replay na barra da call (ChannelSidebar → VoicePanel): o botão liga o replay (com a explicação e a qualidade) e,
// ligado, salva os últimos 2 min. A linha de baixo mostra quanto já está guardado e desliga.
// Também a entrada dos clipes na barra lateral do servidor e o selo REPLAY no nome de quem está com ele ligado.
import { ChevronRight, Clapperboard, History } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { REPLAY_SECONDS } from '../../../../shared/highlights.ts';
import { currentShortcuts } from '../../lib/shortcuts';
import { useApp } from '../../store/app';
import { replayQuality, setReplayQuality, useReplay, type ReplayQuality } from '../../store/replay';
import { cx } from '../ui';
import { clock } from './clipUtils';

/** O botão redondo do replay (na barra de baixo da call). O balão abre fixo na tela: a barra rola de lado e cortaria. */
export function ReplayButton({ className, iconSize = 16 }: { className: string; iconSize?: number }) {
  const status = useReplay((s) => s.status);
  const saving = useReplay((s) => s.saving);
  const key = useApp((s) => (s.me ? currentShortcuts().saveReplay : ''));
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [quality, setQuality] = useState<ReplayQuality>(replayQuality);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const on = status === 'on';
  return (
    <div ref={ref} className="relative">
      <button
        title={on ? `Salvar replay: os últimos ${REPLAY_SECONDS / 60} min (${key})` : 'Replay: guardar os últimos 2 min para clipes'}
        aria-label={on ? 'Salvar replay' : 'Ligar o replay'}
        disabled={status === 'starting' || saving}
        onClick={(e) => {
          if (on) return void useReplay.getState().save();
          setAnchor(e.currentTarget.getBoundingClientRect());
          setOpen(!open);
        }}
        className={cx(className, on ? 'bg-[#ff7a6a] text-white hover:brightness-110' : 'bg-surface-4 text-fg-muted hover:text-fg', 'disabled:opacity-50')}
      >
        <History size={iconSize} />
      </button>
      {open && !on && anchor && createPortal(
        <div
          ref={pop}
          style={{ bottom: window.innerHeight - anchor.top + 10, left: Math.max(12, Math.min(window.innerWidth - 302, anchor.left + anchor.width / 2 - 145)) }}
          className="fixed z-50 w-[290px] animate-pop-in rounded-3xl bg-popover p-4 text-left shadow-2xl ring-1 ring-line"
        >
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#ff7a6a]/15 text-[#ff7a6a]">
              <History size={17} />
            </span>
            <b className="font-display text-[16px]">Replay</b>
          </div>
          <p className="mt-2 text-[13px] leading-snug text-fg-muted">
            Guarda sempre os últimos {REPLAY_SECONDS / 60} min da sala (tela, câmeras e vozes), só na memória do seu aparelho. Rolou um lance? <b className="text-fg">{key}</b> salva, e você recorta até
            20 s para os clipes do servidor.
          </p>
          <p className="mt-2 text-[12px] text-fg-subtle">Todo mundo na sala vê o selo REPLAY no seu nome enquanto ele estiver ligado.</p>
          <div className="mt-3 flex rounded-full bg-surface-3 p-1 text-[12px] font-bold">
            {(
              [
                ['720p30', '720p · leve'],
                ['1080p30', '1080p · nítido'],
              ] as const
            ).map(([q, label]) => (
              <button
                key={q}
                onClick={() => {
                  setQuality(q);
                  setReplayQuality(q);
                }}
                className={cx('flex-1 rounded-full py-1.5 transition', quality === q ? 'bg-surface-1 text-fg shadow-sm' : 'text-fg-muted hover:text-fg')}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            onClick={() => {
              setOpen(false);
              void useReplay.getState().start();
            }}
            className="mt-3 w-full rounded-full bg-accent py-2 text-[14px] font-bold text-on-accent transition hover:bg-accent-hover"
          >
            Ligar o replay
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** Ligado: quanto do replay já está guardado, salvar e desligar. */
export function ReplayLine() {
  const status = useReplay((s) => s.status);
  const startedAt = useReplay((s) => s.startedAt);
  const saving = useReplay((s) => s.saving);
  const key = useApp((s) => (s.me ? currentShortcuts().saveReplay : ''));
  const [, tick] = useState(0);
  useEffect(() => {
    if (status !== 'on') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [status]);
  if (status === 'idle') return null;
  const kept = startedAt ? Math.min(REPLAY_SECONDS, (Date.now() - startedAt) / 1000) : 0;
  return (
    <div className="mt-2.5 rounded-xl bg-[#ff7a6a]/12 px-2.5 py-2">
      <div className="flex items-center gap-2 text-xs font-semibold text-fg">
        <History size={13} className="text-[#ff7a6a]" />
        {status === 'starting' ? 'Ligando o replay…' : saving ? 'Salvando o replay…' : `Replay · ${clock(kept)} de ${clock(REPLAY_SECONDS)}`}
        {status === 'on' && (
          <button onClick={() => void useReplay.getState().stop()} className="ml-auto font-normal text-fg-muted hover:text-fg hover:underline">
            Desligar
          </button>
        )}
      </div>
      {status === 'on' && (
        <>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#ff7a6a]/20">
            <div className="h-full rounded-full bg-[#ff7a6a] transition-[width] duration-1000 ease-linear" style={{ width: `${(kept / REPLAY_SECONDS) * 100}%` }} />
          </div>
          <button
            onClick={() => void useReplay.getState().save()}
            disabled={saving}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full bg-[#ff7a6a] py-1.5 text-[12px] font-bold text-white transition hover:brightness-110 disabled:opacity-60"
          >
            Salvar replay <kbd className="rounded bg-white/20 px-1 font-mono text-[10px]">{key}</kbd>
          </button>
        </>
      )}
    </div>
  );
}

/** Entrada dos clipes na barra lateral do servidor, abaixo do nome (e da Praça, quando tem). */
export function ClipsButton({ serverId }: { serverId: string }) {
  const openFeed = useReplay((s) => s.openFeed);
  const replayOn = useReplay((s) => s.status === 'on');
  // já baixa o feed enquanto a entrada está na tela
  useEffect(() => {
    void import('./ClipsFeed');
  }, []);
  return (
    <button
      onClick={() => openFeed(serverId)}
      className="group mt-2 flex w-full items-center gap-2.5 rounded-2xl bg-surface-3 py-1.5 pr-2.5 pl-1.5 text-left transition hover:bg-surface-4 active:scale-[0.98]"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#ff7a6a] text-white shadow-[0_6px_14px_-8px_#ff7a6a]">
        <Clapperboard size={18} />
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block font-display text-[15px] font-bold">Clipes</span>
        <span className="block truncate text-[12px] text-fg-muted">{replayOn ? 'Replay ligado · salve o lance' : 'Os lances da galera'}</span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-fg-subtle transition group-hover:translate-x-0.5 group-hover:text-fg" />
    </button>
  );
}

/** Selo no nome de quem está com o replay ligado (como o REC da gravação). */
export function ReplayBadge() {
  return (
    <span title="Replay ligado: guarda os últimos 2 min desta sala no aparelho" className="flex shrink-0 items-center gap-0.5 rounded-full bg-[#ff7a6a] px-1.5 py-px text-[9px] font-black tracking-wide text-white">
      <History size={9} strokeWidth={3} />
      REPLAY
    </span>
  );
}
