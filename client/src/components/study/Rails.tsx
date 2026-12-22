// Prateleiras da biblioteca, no jeito da App Store e do Apple Music: título grande, "Ver tudo" à direita e uma fileira
// de cartões que rola para o lado (com encaixe), terminando num cartão "+" para criar.
import { ChevronRight, Plus } from 'lucide-react';
import { Children, useLayoutEffect, useRef, type ReactNode } from 'react';
import { cx } from '../ui';

export function Rail({
  title,
  count,
  more,
  onMore,
  children,
}: {
  title: string;
  count?: number;
  more?: string;
  onMore?: () => void;
  children: ReactNode;
}) {
  // o encaixe prende a fileira no cartão em que ela estava: se ela abriu só com o "+" e os cartões chegaram depois,
  // o navegador continuaria no "+", lá no fim. Quando a fileira ganha cartões, ela volta para o começo.
  const row = useRef<HTMLDivElement>(null);
  const n = Children.count(children);
  const last = useRef(n);
  useLayoutEffect(() => {
    if (last.current <= 1 && n > 1 && row.current) row.current.scrollLeft = 0;
    last.current = n;
  }, [n]);
  return (
    <section>
      <div className="mb-2.5 flex items-end justify-between px-1">
        <h2 className="text-[20px] leading-none font-bold tracking-tight">
          {title}
          {!!count && <span className="ml-1.5 text-[15px] font-semibold text-fg-subtle tabular-nums">{count}</span>}
        </h2>
        {onMore && (
          <button onClick={onMore} className="flex items-center text-[15px] font-medium text-accent hover:opacity-80">
            {more ?? 'Ver tudo'}
            <ChevronRight size={17} />
          </button>
        )}
      </div>
      {/* a fileira vaza até a borda da tela, como no iPhone; o encaixe para em cada cartão */}
      <div ref={row} className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pt-1 pb-3 [scrollbar-width:none] md:-mx-8 md:scroll-px-8 md:px-8 [&::-webkit-scrollbar]:hidden">
        {children}
      </div>
    </section>
  );
}

/** Cartão "+" no fim da fileira. */
export function AddTile({ label, hint, icon, onClick, className }: { label: string; hint?: string; icon?: ReactNode; onClick: () => void; className?: string }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'group flex shrink-0 snap-start flex-col items-center justify-center gap-2 rounded-[22px] border-2 border-dashed border-line text-fg-muted transition-all hover:border-accent/50 hover:text-accent active:scale-[0.97]',
        className,
      )}
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-3 transition-colors group-hover:bg-accent/12">
        {icon ?? <Plus size={22} strokeWidth={2.4} />}
      </span>
      <span className="text-[14px] font-semibold">{label}</span>
      {hint && <span className="-mt-1.5 px-3 text-center text-[12px] leading-tight text-fg-subtle">{hint}</span>}
    </button>
  );
}

/** Fundo do cartão na cor da matéria: um degradê bem leve, que funciona no tema claro e no escuro. */
export const tint = (color: string | undefined) =>
  color ? { background: `linear-gradient(145deg, color-mix(in srgb, ${color} 26%, transparent), color-mix(in srgb, ${color} 7%, transparent))` } : undefined;
