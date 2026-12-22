// Trocar rápido de lousa ou PDF sem voltar para a estante: o título da tela cheia abre a lista do que tem na estante
// (o mais recente primeiro) e tocar troca na hora, sem a animação de abrir.
import { ChevronDown, FileText, PenLine } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useShelf } from '../../store/shelf';
import { Spinner, cx } from '../ui';

export function QuickSwitch({ channelId, itemId, children }: { channelId: string; itemId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const items = useShelf((s) => s.items[channelId]);
  useEffect(() => {
    if (open && !items) void useShelf.getState().load(channelId);
  }, [open, items, channelId]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false));
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const list = useMemo(() => (items ?? []).filter((i) => i.id !== itemId && !i.personal).sort((a, b) => b.updatedAt - a.updatedAt), [items, itemId]);

  return (
    <div ref={box} className="pointer-events-auto relative inline-flex max-w-full">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Trocar para outra lousa ou PDF"
        className="flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 transition-colors hover:bg-surface-3"
      >
        <span className="min-w-0 truncate">{children}</span>
        <ChevronDown size={15} className={cx('shrink-0 text-fg-subtle transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div role="menu" className="animate-pop-in absolute top-full left-1/2 z-30 mt-2 w-[300px] origin-top -translate-x-1/2 overflow-hidden rounded-[18px] bg-surface-2 text-left shadow-2xl ring-1 ring-line">
          <div className="px-4 pt-3 pb-1 text-[12px] font-semibold tracking-wide text-fg-subtle uppercase">Trocar para</div>
          <div className="max-h-[340px] overflow-y-auto pb-1.5">
            {!items ? (
              <div className="flex justify-center py-4">
                <Spinner size={20} />
              </div>
            ) : list.length === 0 ? (
              <div className="px-4 pb-3 text-[14px] font-normal text-fg-muted">A estante só tem esta.</div>
            ) : (
              list.map((i) => (
                <button
                  key={i.id}
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    useShelf.getState().show(channelId, i.id, null, true);
                  }}
                  className="flex w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-surface-3"
                >
                  <span className="relative flex h-10 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-white ring-1 ring-line">
                    {i.thumb ? (
                      <img src={i.thumb} alt="" className="h-full w-full object-cover object-top" />
                    ) : i.kind === 'pdf' ? (
                      <FileText size={18} className="text-[#ff6a55]" />
                    ) : (
                      <PenLine size={18} className="text-accent" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{i.title}</span>
                    <span className="block text-[12px] font-normal text-fg-subtle">{i.kind === 'pdf' ? `PDF${i.pages ? ` · ${i.pages} p.` : ''}` : 'Lousa'}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
