// Replay na barra de baixo da call: desligado, o botão abre a explicação e liga; ligado, fica azul e o balão salva,
// escolhe se liga sozinho nas próximas salas e desliga. O atalho (Ctrl+Shift+F10) salva sem abrir nada.
// Também a linha "Clipes" na lista de canais (o feed abre no meio da tela) e o ícone discreto de quem está com o
// replay ligado.
import { Clapperboard, History } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { REPLAY_SECONDS } from '../../../../shared/highlights.ts';
import { currentShortcuts } from '../../lib/shortcuts';
import { useApp } from '../../store/app';
import { replayAuto, replayQuality, setReplayAuto, setReplayQuality, useReplay, type ReplayQuality } from '../../store/replay';
import { cx } from '../ui';

/** O botão redondo do replay. O balão abre fixo na tela: a barra rola de lado e cortaria. */
export function ReplayButton({ className, iconSize = 16 }: { className: string; iconSize?: number }) {
  const status = useReplay((s) => s.status);
  const saving = useReplay((s) => s.saving);
  const key = useApp((s) => (s.me ? currentShortcuts().saveReplay : ''));
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [quality, setQuality] = useState<ReplayQuality>(replayQuality);
  const [auto, setAuto] = useState(replayAuto);
  const pop = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const on = status === 'on';
  const toggleAuto = () => {
    setAuto(!auto);
    setReplayAuto(!auto);
  };

  return (
    <div ref={ref} className="relative">
      <button
        title={on ? `Replay ligado (${key} salva os últimos ${REPLAY_SECONDS / 60} min)` : 'Replay: guardar os últimos 2 min para clipes'}
        aria-label={on ? 'Replay ligado' : 'Ligar o replay'}
        disabled={status === 'starting'}
        onClick={(e) => {
          setAnchor(e.currentTarget.getBoundingClientRect());
          setOpen(!open);
        }}
        className={cx(className, on ? 'bg-accent text-on-accent hover:bg-accent-hover' : 'bg-surface-3 text-fg hover:bg-surface-4', 'disabled:opacity-50')}
      >
        <History size={iconSize} />
      </button>
      {open &&
        anchor &&
        createPortal(
          <div
            ref={pop}
            style={{ bottom: window.innerHeight - anchor.top + 10, left: Math.max(12, Math.min(window.innerWidth - 302, anchor.left + anchor.width / 2 - 145)) }}
            className="fixed z-50 w-[290px] animate-pop-in rounded-3xl bg-popover p-4 text-left shadow-2xl ring-1 ring-line"
          >
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-accent/12 text-accent">
                <History size={17} />
              </span>
              <b className="flex-1 font-display text-[16px]">Replay</b>
              {on && <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-bold text-accent">ligado</span>}
            </div>
            {on ? (
              <>
                <p className="mt-2 text-[13px] leading-snug text-fg-muted">
                  Sempre com os últimos {REPLAY_SECONDS / 60} min da sala. Salvar não desliga: dá para clipar quantas vezes quiser e recortar depois em Clipes → Meus replays.
                </p>
                <button
                  onClick={() => {
                    setOpen(false);
                    void useReplay.getState().save();
                  }}
                  disabled={saving}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-accent py-2 text-[14px] font-bold text-on-accent transition hover:bg-accent-hover disabled:opacity-60"
                >
                  {saving ? 'Salvando…' : 'Salvar os últimos 2 min'}
                  <kbd className="rounded bg-white/20 px-1.5 font-mono text-[10px]">{key}</kbd>
                </button>
              </>
            ) : (
              <>
                <p className="mt-2 text-[13px] leading-snug text-fg-muted">
                  Guarda sempre os últimos {REPLAY_SECONDS / 60} min da sala (tela, câmeras e vozes), só no seu aparelho. Rolou um lance? <b className="text-fg">{key}</b> salva, e depois você
                  recorta até 20 s para os clipes do servidor.
                </p>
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
              </>
            )}
            <label className="mt-3 flex cursor-pointer items-center gap-2.5 rounded-2xl bg-surface-3 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 leading-tight">
                <b className="block">Deixar ligado</b>
                <span className="text-[12px] text-fg-muted">Liga sozinho quando você entra numa sala</span>
              </span>
              <input type="checkbox" checked={auto} onChange={toggleAuto} className="h-4 w-4 accent-[var(--color-accent)]" />
            </label>
            {on ? (
              <button
                onClick={() => {
                  setOpen(false);
                  void useReplay.getState().stop();
                }}
                className="mt-2 w-full rounded-full py-1.5 text-[13px] font-bold text-fg-muted transition hover:bg-surface-3 hover:text-fg"
              >
                Desligar o replay
              </button>
            ) : (
              <button
                onClick={() => {
                  setOpen(false);
                  void useReplay.getState().start();
                }}
                className="mt-3 w-full rounded-full bg-accent py-2 text-[14px] font-bold text-on-accent transition hover:bg-accent-hover"
              >
                Ligar o replay
              </button>
            )}
            <p className="mt-2.5 text-[11px] leading-snug text-fg-subtle">Quem está na sala vê um ícone pequeno de replay ao lado do seu nome.</p>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** "Clipes" na lista de canais: abre o feed do servidor no meio da tela, como um canal. */
export function ClipsRow({ serverId }: { serverId: string }) {
  const active = useReplay((s) => s.feedServerId === serverId);
  const openFeed = useReplay((s) => s.openFeed);
  // já baixa o feed enquanto a linha está na tela
  useEffect(() => {
    void import('./ClipsFeed');
  }, []);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openFeed(serverId)}
      onKeyDown={(e) => e.key === 'Enter' && openFeed(serverId)}
      className={cx(
        'group flex h-11 cursor-pointer items-center gap-2 rounded-2xl px-3 text-[15px] transition-colors',
        active ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:bg-surface-3/60 hover:text-fg',
      )}
    >
      <Clapperboard size={17} className="shrink-0 opacity-70" />
      <span className="flex-1 truncate font-semibold">Clipes</span>
    </div>
  );
}

/** Ícone discreto no nome de quem está com o replay ligado (a sala fica sabendo, sem chamar atenção). */
export function ReplayBadge() {
  return (
    <span title="Replay ligado: os últimos 2 min desta sala ficam guardados no aparelho" aria-label="replay ligado" className="shrink-0 text-fg-subtle">
      <History size={13} />
    </span>
  );
}
