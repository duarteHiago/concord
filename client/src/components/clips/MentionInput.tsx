// Marcar alguém nos clipes (título e comentários): ao digitar "@", sugere quem é do servidor, como no chat
// (setas escolhem, Enter ou Tab completam, Esc fecha). O texto guarda "@usuario", e quem foi marcado recebe aviso
// (ver server/src/highlights.ts#notifyClipMentions). MentionText pinta as menções na cor do tema.
import { Fragment, forwardRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react';
import { memberName } from '../../lib/types';
import { useApp } from '../../store/app';
import { Avatar, cx } from '../ui';

const MENTION_RE = /(@[a-zA-Z0-9_.]{3,32})/g;

/** Texto com as menções destacadas (sem links nem imagens: título e comentário de clipe são curtos). */
export function MentionText({ text }: { text: string }) {
  return (
    <>
      {text.split(MENTION_RE).map((piece, i) =>
        i % 2 === 1 ? (
          <span key={i} className="rounded-md bg-accent/15 px-0.5 font-semibold text-accent">
            {piece}
          </span>
        ) : (
          <Fragment key={i}>{piece}</Fragment>
        ),
      )}
    </>
  );
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  serverId: string;
  value: string;
  onValueChange: (v: string) => void;
  /** onde a lista abre: em cima do campo (padrão) ou embaixo */
  placement?: 'top' | 'bottom';
  wrapperClassName?: string;
};

export const MentionInput = forwardRef<HTMLInputElement, Props>(function MentionInput(
  { serverId, value, onValueChange, placement = 'top', wrapperClassName, onKeyDown, ...rest },
  ref,
) {
  const members = useApp((s) => s.details[serverId]?.members) ?? [];
  const me = useApp((s) => s.me?.id);
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  const match = /(^|\s)@([\w.]*)$/.exec(value);
  const q = match?.[2].toLowerCase() ?? '';
  const people = match
    ? members
        .filter((m) => m.id !== me && `${m.username} ${memberName(m)}`.toLowerCase().includes(q))
        .slice(0, 6)
    : [];
  const open = !dismissed && people.length > 0;
  const active = Math.min(selected, people.length - 1);

  const accept = (username: string) => {
    onValueChange(value.replace(/@[\w.]*$/, `@${username} `));
    setSelected(0);
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setSelected((active + d + people.length) % people.length);
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        accept(people[active].username);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(true);
        return;
      }
    }
    onKeyDown?.(e);
  };

  return (
    <div className={cx('relative', wrapperClassName)}>
      {open && (
        <div
          role="listbox"
          aria-label="Marcar alguém"
          className={cx('absolute inset-x-0 z-30 max-h-60 animate-pop-in overflow-y-auto rounded-2xl bg-popover p-1.5 shadow-2xl ring-1 ring-line', placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2')}
        >
          <div className="px-2.5 pt-1 pb-1 text-[11px] font-bold text-fg-subtle">Marcar</div>
          {people.map((m, i) => (
            <button
              key={m.id}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setSelected(i)}
              onClick={() => accept(m.username)}
              className={cx('flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left', i === active && 'bg-surface-4')}
            >
              <Avatar name={memberName(m)} color={m.avatarColor} src={m.avatarUrl} size={22} />
              <span className="shrink-0 text-[13px] font-bold text-fg">{memberName(m)}</span>
              <span className="truncate text-[12px] text-fg-muted">@{m.username}</span>
            </button>
          ))}
        </div>
      )}
      <input
        ref={ref}
        {...rest}
        value={value}
        onChange={(e) => {
          onValueChange(e.target.value);
          setDismissed(false);
        }}
        onKeyDown={keys}
      />
    </div>
  );
});
