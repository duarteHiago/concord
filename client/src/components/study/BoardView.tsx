// Moldura da lousa: em tela cheia (abre crescendo a partir do cartão da estante, como um app no iPhone, e fecha
// voltando para ele) ou dentro do palco de uma mesa, com a galera em bolhas por cima. O Excalidraw em si fica em
// BoardCanvas.tsx e só baixa quando alguém abre uma lousa.
import { BookPlus, ChevronLeft, Eye, EyeOff, FileDown } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../../lib/backStack';
import { memberName, type Member } from '../../lib/types';
import { useApp } from '../../store/app';
import { useShelf } from '../../store/shelf';
import { toast } from '../../store/toast';
import { useStudy } from '../../store/study';
import { AvatarStack, Spinner, cx } from '../ui';
import type { BoardController, BoardInfo } from './BoardCanvas';
import { SubjectIcon } from './SubjectIcon';

const loadCanvas = () => import('./BoardCanvas');
const BoardCanvas = lazy(loadCanvas);

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const OPEN_MS = 480;

/** Quem está com a lousa aberta, em fotinhas sobrepostas. */
function Viewers({ ids, members }: { ids: string[]; members: Member[] }) {
  const people = ids.flatMap((id) => {
    const m = members.find((x) => x.id === id);
    return m ? [{ id, name: memberName(m), color: m.avatarColor, src: m.avatarUrl, frame: m.frame }] : [];
  });
  if (!people.length) return null;
  return (
    <div title={people.map((p) => p.name).join(', ')} className="flex items-center gap-1.5">
      <AvatarStack people={people} size={26} max={4} />
    </div>
  );
}

function PdfButton({ onClick, compact }: { onClick: () => void; compact?: boolean }) {
  return (
    <button
      onClick={onClick}
      title="Exportar em PDF"
      aria-label="Exportar em PDF"
      className={cx(
        'flex shrink-0 items-center justify-center gap-1.5 rounded-full font-semibold text-accent transition-all hover:bg-accent/10 active:scale-95',
        compact ? 'h-9 w-9 bg-surface-2/90 shadow-sm backdrop-blur' : 'h-9 px-3 text-[15px]',
      )}
    >
      <FileDown size={18} />
      {!compact && <span className="hidden sm:inline">PDF</span>}
    </button>
  );
}

function Loading() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner size={32} />
    </div>
  );
}

/** A lousa aberta da estante, em tela cheia. */
export function BoardOverlay({ members }: { members: Member[] }) {
  const open = useShelf((s) => s.open);
  if (!open) return null;
  return createPortal(<FullBoard key={open.itemId} itemId={open.itemId} channelId={open.channelId} origin={open.origin} members={members} />, document.body);
}

function FullBoard({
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
  const [shown, setShown] = useState(false);
  const [info, setInfo] = useState<BoardInfo | null>(null);
  const [viewers, setViewers] = useState<string[]>([]);
  const controller = useRef<BoardController | null>(null);
  const subject = subjects?.find((x) => x.id === info?.item.subjectId) ?? null;
  const me = useApp((s) => s.me?.id);
  // lousa pessoal: a minha (com o "mostrar para a galera") ou a de alguém (só para ver)
  const personal = !!info?.item.personal;
  const mine = personal && info?.item.createdBy === me;
  const owner = personal && !mine ? members.find((m) => m.id === info?.item.createdBy) : undefined;
  const [busy, setBusy] = useState(false);
  const closing = useRef(false);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // O Excalidraw mede a área quando monta (e não percebe transform depois): montado no meio da animação, ele
  // achava que a lousa tinha o tamanho do cartão (só um cantinho desenhava e virava a versão de celular).
  // Então ele só entra quando a lousa termina de crescer; o código já vai baixando enquanto isso.
  const [settled, setSettled] = useState(reduced);

  useEffect(() => {
    void loadCanvas();
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    const t = window.setTimeout(() => setSettled(true), OPEN_MS + 40);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, []);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setShown(false);
    window.setTimeout(() => useShelf.getState().close(), reduced ? 0 : OPEN_MS - 80);
  };
  useBackHandler(true, close);

  const W = window.innerWidth;
  const H = window.innerHeight;
  // fechado: do tamanho e no lugar do cartão (cantos redondos proporcionais); aberto: a tela toda
  const from = origin && !reduced ? `translate(${origin.x}px, ${origin.y}px) scale(${origin.w / W}, ${origin.h / H})` : 'scale(0.96)';
  const style = {
    transformOrigin: '0 0',
    transform: shown ? 'none' : from,
    opacity: shown ? 1 : origin ? 0.4 : 0,
    borderRadius: shown ? 0 : 22 * (origin ? W / origin.w : 1),
    // voltando para o cartão, só some no finzinho (senão parece que apaga em vez de encolher)
    transition: reduced
      ? 'none'
      : `transform ${OPEN_MS}ms ${EASE}, border-radius ${OPEN_MS}ms ${EASE}, opacity ${closing.current ? `160ms ease ${OPEN_MS - 240}ms` : `${OPEN_MS * 0.5}ms ease`}`,
  };

  return (
    <div className="fixed inset-0 z-[70] flex flex-col overflow-hidden bg-surface-1 shadow-2xl" style={style} role="dialog" aria-label={info?.item.title ?? 'Lousa'}>
      {/* barra de navegação do iOS: voltar à esquerda, título no meio, ações à direita, fundo translúcido */}
      <header className="relative z-10 flex h-[52px] shrink-0 items-center gap-2 border-b border-line bg-surface-2/80 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <button
          onClick={close}
          className="relative z-10 flex h-9 shrink-0 items-center gap-1 rounded-full pr-3.5 pl-2.5 text-[17px] leading-none font-medium text-accent transition-colors hover:bg-accent/10"
        >
          <ChevronLeft size={22} strokeWidth={2.4} className="-ml-0.5" />
          {personal ? 'Voltar' : 'Estante'}
        </button>
        <div className="pointer-events-none absolute inset-x-28 text-center leading-tight sm:inset-x-48">
          <div className="truncate text-[16px] font-semibold">
            {mine ? 'Minha lousa' : owner ? `Lousa de ${memberName(owner).split(' ')[0]}` : (info?.item.title ?? 'Lousa')}
          </div>
          {info && (
            <div className="flex items-center justify-center gap-1 truncate text-[12px] text-fg-subtle">
              {subject && <SubjectIcon subject={subject} size={13} />}
              {mine
                ? info.item.shared
                  ? 'A biblioteca pode ver'
                  : 'Só você vê'
                : [subject?.name, !personal && 'na Estante', !info.canEdit && 'só para ver'].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Viewers ids={viewers} members={members} />
          {mine && info && (
            <>
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const next = !info.item.shared;
                  if (await useShelf.getState().setShared(info.item.id, next)) setInfo({ ...info, item: { ...info.item, shared: next } });
                  setBusy(false);
                }}
                title={info.item.shared ? 'Esconder da biblioteca' : 'Deixar quem está na biblioteca ver'}
                className={cx(
                  'flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold transition-all active:scale-95 disabled:opacity-60',
                  info.item.shared ? 'bg-accent text-white' : 'bg-surface-3 text-fg-muted hover:text-fg',
                )}
              >
                {info.item.shared ? <Eye size={16} /> : <EyeOff size={16} />}
                <span className="hidden sm:inline">{info.item.shared ? 'Mostrando' : 'Mostrar'}</span>
              </button>
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  if (await useShelf.getState().toShelf(channelId, info.item.id)) {
                    setInfo({ ...info, item: { ...info.item, personal: false, shared: false } });
                    toast.success('Foi para a Estante. A próxima "Minha lousa" começa em branco.');
                  }
                  setBusy(false);
                }}
                title="Pôr na Estante (vira uma lousa da sala)"
                aria-label="Pôr na Estante"
                className="flex h-9 w-9 items-center justify-center rounded-full text-accent transition-colors hover:bg-accent/10 disabled:opacity-60"
              >
                <BookPlus size={19} />
              </button>
            </>
          )}
          <PdfButton onClick={() => void controller.current?.exportPdf()} />
        </div>
      </header>
      <div className="relative min-h-0 flex-1">
        {settled && (
          <Suspense fallback={<Loading />}>
            <BoardCanvas itemId={itemId} members={members} controller={controller} onInfo={setInfo} onViewers={setViewers} onGone={close} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

/** A lousa da mesa, ocupando o palco; `overlay` vai por cima (as bolhas da galera). */
export function EmbeddedBoard({ itemId, members, overlay, onGone }: { itemId: string; members: Member[]; overlay?: ReactNode; onGone: () => void }) {
  const [viewers, setViewers] = useState<string[]>([]);
  const controller = useRef<BoardController | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  // só esmaece: com transform o Excalidraw mediria a área errada (ver FullBoard)
  return (
    <div className="absolute inset-0 overflow-hidden bg-surface-1" style={{ opacity: shown ? 1 : 0, transition: 'opacity 260ms ease' }}>
      <Suspense fallback={<Loading />}>
        <BoardCanvas itemId={itemId} members={members} controller={controller} onInfo={() => {}} onViewers={setViewers} onGone={onGone} />
      </Suspense>
      <div className="pointer-events-none absolute right-3 bottom-3 z-10 flex items-center gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-surface-2/85 py-1 pr-1 pl-2 shadow-sm backdrop-blur">
          <Viewers ids={viewers} members={members} />
          <PdfButton compact onClick={() => void controller.current?.exportPdf()} />
        </div>
      </div>
      {overlay}
    </div>
  );
}
