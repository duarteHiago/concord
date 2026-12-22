// "Quem desenha" numa lousa da estante: quem criou (ou a moderação) escolhe entre todo mundo da biblioteca, só quem
// está numa mesa com a lousa aberta, ou só ela. Quem criou e a moderação desenham sempre (ver server/src/studyBoard.ts).
import { Check, Lock, LockOpen, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BoardEditMode } from '../../../../shared/study.ts';
import { has, P } from '../../../../shared/permissions.ts';
import { useApp } from '../../store/app';
import { useShelf } from '../../store/shelf';
import { cx } from '../ui';

const OPTIONS: { mode: BoardEditMode; label: string; hint: string; Icon: typeof Lock }[] = [
  { mode: 'all', label: 'Todo mundo da biblioteca', hint: 'Quem pode usar a biblioteca desenha', Icon: LockOpen },
  { mode: 'table', label: 'Só quem está na mesa', hint: 'Quem está numa mesa com esta lousa aberta', Icon: Users },
  { mode: 'owner', label: 'Só eu', hint: 'Os outros só veem (a moderação ainda mexe)', Icon: Lock },
];

/** As permissões que tenho nesta sala de estudo (do canal, já com as sobrescritas). */
export function useChannelPerms(channelId: string) {
  return useApp((s) => {
    for (const d of Object.values(s.details)) {
      const c = d.channels.find((x) => x.id === channelId);
      if (c) return c.permissions;
    }
    return 0;
  });
}

export const editModeText = (mode: BoardEditMode) => (mode === 'owner' ? 'trancada' : mode === 'table' ? 'só a mesa desenha' : null);

export function EditModeMenu({
  channelId,
  itemId,
  mode,
  onChange,
}: {
  channelId: string;
  itemId: string;
  mode: BoardEditMode;
  onChange: (m: BoardEditMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [open]);
  const current = OPTIONS.find((o) => o.mode === mode) ?? OPTIONS[0];
  const pick = async (m: BoardEditMode) => {
    setOpen(false);
    if (m !== mode && (await useShelf.getState().setEditMode(channelId, itemId, m))) onChange(m);
  };
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        title={`Quem desenha: ${current.label.toLowerCase()}`}
        aria-label="Quem desenha"
        aria-expanded={open}
        className={cx(
          'flex h-9 w-9 items-center justify-center rounded-full transition-colors',
          open ? 'bg-accent text-on-accent' : mode === 'all' ? 'text-accent hover:bg-accent/10' : 'bg-accent/12 text-accent',
        )}
      >
        <current.Icon size={18} />
      </button>
      {open && (
        <div
          role="menu"
          className="animate-pop-in absolute top-11 right-0 z-30 w-72 origin-top-right overflow-hidden rounded-[16px] bg-surface-2 py-1 shadow-xl ring-1 ring-line"
        >
          <div className="px-4 pt-2 pb-1 text-[12px] font-semibold tracking-wide text-fg-subtle uppercase">Quem desenha</div>
          {OPTIONS.map(({ mode: m, label, hint, Icon }) => (
            <button
              key={m}
              role="menuitemradio"
              aria-checked={m === mode}
              onClick={() => void pick(m)}
              className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-3"
            >
              <Icon size={18} className="shrink-0 text-fg-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px]">{label}</span>
                <span className="block text-[12px] text-fg-subtle">{hint}</span>
              </span>
              {m === mode && <Check size={16} className="text-accent" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Pode escolher quem desenha: lousa da estante (não pessoal), e é quem criou ou modera a biblioteca. */
export function canChooseEditMode(perms: number, me: string | undefined, item: { personal: boolean; kind: string; createdBy: string }) {
  return !item.personal && item.kind === 'board' && (item.createdBy === me || has(perms, P.MODERATE_STUDY));
}
