// Moldura do PDF da estante, em tela cheia (abre crescendo a partir do cartão, como a lousa): a barra do iOS com o
// modo de leitura (cascata ou livro), quem está lendo junto (e o "Seguir") e o botão de baixar. O leitor em si
// (pdf.js) fica em PdfReader.tsx e só baixa quando alguém abre um PDF.
import { BookOpen, ChevronLeft, Download, ScrollText, Sparkles } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { StudyItem } from '../../../../shared/study.ts';
import { memberName, type Member } from '../../lib/types';
import { useApp } from '../../store/app';
import { useStudy } from '../../store/study';
import { Avatar, AvatarStack, Spinner, cx } from '../ui';
import { useSheetMotion } from './sheetMotion';
import { SubjectIcon } from './SubjectIcon';

const loadReader = () => import('./PdfReader');
const PdfReader = lazy(loadReader);

export type ReadMode = 'scroll' | 'book';
const MODE_KEY = 'concord.pdf.mode';
const ANIM_KEY = 'concord.pdf.flip';

function stored<T extends string>(key: string, fallback: T, ok: readonly T[]): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && ok.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function store(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    // sem armazenamento: vale só nesta vez
  }
}

export function FullPdf({
  itemId,
  channelId,
  origin,
  members,
}: {
  itemId: string;
  channelId: string;
  origin: { x: number; y: number; w: number; h: number } | null;
  members: Member[];
}) {
  const subjects = useStudy((s) => s.states[channelId]?.subjects);
  const me = useApp((s) => s.me?.id);
  const [item, setItem] = useState<StudyItem | null>(null);
  const [viewers, setViewers] = useState<string[]>([]);
  const [pages, setPages] = useState<Record<string, number>>({});
  const [mode, setModeState] = useState<ReadMode>(() => stored(MODE_KEY, 'scroll', ['scroll', 'book'] as const));
  const [animate, setAnimateState] = useState(() => stored(ANIM_KEY, 'on', ['on', 'off'] as const) === 'on');
  const [following, setFollowing] = useState<string | null>(null);
  const { style, settled, close } = useSheetMotion(origin, loadReader);
  const subject = subjects?.find((x) => x.id === item?.subjectId) ?? null;

  const setMode = (m: ReadMode) => {
    setModeState(m);
    store(MODE_KEY, m);
  };
  const setAnimate = (v: boolean) => {
    setAnimateState(v);
    store(ANIM_KEY, v ? 'on' : 'off');
  };
  // quem eu seguia fechou o PDF: paro de seguir
  useEffect(() => {
    if (following && !viewers.includes(following)) setFollowing(null);
  }, [following, viewers]);

  const others = viewers.filter((id) => id !== me);
  const followed = following ? members.find((m) => m.id === following) : undefined;

  return (
    <div className="study-sheet fixed inset-0 z-[70] flex flex-col overflow-hidden bg-surface-1 shadow-2xl [-webkit-app-region:no-drag]" style={style} role="dialog" aria-label={item?.title ?? 'PDF'}>
      <header className="relative z-10 flex h-[52px] shrink-0 items-center gap-2 border-b border-line bg-surface-2/80 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <button
          onClick={close}
          className="relative z-10 flex h-9 shrink-0 items-center gap-1 rounded-full pr-3.5 pl-2.5 text-[17px] leading-none font-medium text-accent transition-colors hover:bg-accent/10"
        >
          <ChevronLeft size={22} strokeWidth={2.4} className="-ml-0.5" />
          Estante
        </button>
        <div className="pointer-events-none absolute inset-x-28 text-center leading-tight max-sm:right-[152px] max-sm:left-[104px] sm:inset-x-56">
          <div className="truncate text-[16px] font-semibold">{item?.title ?? 'PDF'}</div>
          {item && (
            <div className="flex items-center justify-center gap-1 truncate text-[12px] text-fg-subtle">
              {subject && <SubjectIcon subject={subject} size={13} />}
              {[subject?.name, item.pages && `${item.pages} ${item.pages === 1 ? 'página' : 'páginas'}`].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Readers ids={others} members={members} following={following} onFollow={setFollowing} />
          {/* controle segmentado: ler rolando ou como livro */}
          <div role="radiogroup" aria-label="Modo de leitura" className="flex rounded-[10px] bg-surface-4/70 p-[3px]">
            {(
              [
                ['scroll', ScrollText, 'Cascata'],
                ['book', BookOpen, 'Livro'],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                role="radio"
                aria-checked={mode === id}
                title={label}
                onClick={() => setMode(id)}
                className={cx(
                  'flex h-7 items-center gap-1 rounded-[8px] px-2 text-[13px] font-semibold transition-all',
                  mode === id ? 'bg-surface-2 text-fg shadow-[0_3px_8px_rgb(0_0_0/0.12)]' : 'text-fg-muted hover:text-fg',
                )}
              >
                <Icon size={15} />
                <span className="hidden md:inline">{label}</span>
              </button>
            ))}
          </div>
          {mode === 'book' && (
            <button
              onClick={() => setAnimate(!animate)}
              title={animate ? 'Virada animada: ligada' : 'Virada animada: desligada'}
              aria-pressed={animate}
              className={cx(
                'flex h-9 w-9 items-center justify-center rounded-full transition-colors',
                animate ? 'text-accent hover:bg-accent/10' : 'text-fg-subtle hover:bg-surface-3',
              )}
            >
              <Sparkles size={18} />
            </button>
          )}
          {item?.fileUrl && (
            <a
              href={item.fileUrl}
              download={`${item.title}.pdf`}
              title="Baixar o PDF"
              aria-label="Baixar o PDF"
              className="flex h-9 w-9 items-center justify-center rounded-full text-accent transition-colors hover:bg-accent/10"
            >
              <Download size={18} />
            </a>
          )}
        </div>
      </header>
      {followed && (
        <div className="absolute top-[62px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-fg py-1 pr-1 pl-1.5 text-[14px] font-semibold text-surface-1 shadow-lg">
          <Avatar name={memberName(followed)} color={followed.avatarColor} src={followed.avatarUrl} size={24} />
          Seguindo {memberName(followed).split(' ')[0]}
          <button onClick={() => setFollowing(null)} className="rounded-full bg-surface-1/20 px-3 py-1 text-[13px] hover:bg-surface-1/30">
            Parar
          </button>
        </div>
      )}
      <div className="relative min-h-0 flex-1 bg-surface-3/60">
        {settled ? (
          <Suspense fallback={<Center />}>
            <PdfReader
              itemId={itemId}
              members={members}
              mode={mode}
              animate={animate}
              following={following}
              onFollow={setFollowing}
              onItem={setItem}
              onViewers={setViewers}
              onPages={setPages}
              pages={pages}
              onGone={close}
            />
          </Suspense>
        ) : (
          <Center />
        )}
      </div>
    </div>
  );
}

function Center() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner size={32} />
    </div>
  );
}

/** Quem está lendo junto; tocar abre a lista com o "Seguir" (a minha página acompanha a da pessoa). */
function Readers({ ids, members, following, onFollow }: { ids: string[]; members: Member[]; following: string | null; onFollow: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [open]);
  const people = ids.flatMap((id) => {
    const m = members.find((x) => x.id === id);
    return m ? [{ id, name: memberName(m), color: m.avatarColor, src: m.avatarUrl, frame: m.frame }] : [];
  });
  if (!people.length) return null;
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} title="Quem está lendo junto" className="flex h-9 items-center rounded-full px-1 hover:bg-surface-3">
        <AvatarStack people={people} size={26} max={4} />
      </button>
      {open && (
        <div className="absolute top-11 right-0 w-64 overflow-hidden rounded-[16px] bg-surface-2 py-1 shadow-xl ring-1 ring-line">
          <div className="px-4 pt-2 pb-1 text-[12px] font-semibold tracking-wide text-fg-subtle uppercase">Lendo junto</div>
          {people.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                onFollow(following === p.id ? null : p.id);
                setOpen(false);
              }}
              className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-3"
            >
              <Avatar name={p.name} color={p.color} src={p.src} size={30} />
              <span className="min-w-0 flex-1 truncate text-[15px]">{p.name}</span>
              <span className={cx('text-[14px] font-semibold', following === p.id ? 'text-fg-subtle' : 'text-accent')}>{following === p.id ? 'Parar' : 'Seguir'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
