// O caderno de lousas aberto em tela cheia: um álbum de capa dura que abre (a capa gira sobre a lombada), com as lousas
// coladas como fotos de família (cantoneiras, um pouco tortas, legenda escrita à mão embaixo) e a página que vira em
// 3D. Tocar numa foto abre a lousa de verdade crescendo a partir dela. A foto acompanha a lousa; colar uma nova faz
// ela cair e assentar no papel.
import './notebook.css';
import { BookPlus, Check, ChevronLeft, ChevronRight, Download, EyeOff, ImagePlus, Lock, Palette, PenLine, Plus, Trash2, X } from 'lucide-react';
import { P, has } from '../../../../shared/permissions.ts';
import { useChannelPerms } from './EditModeMenu';
import { motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CAPTION_MAX, type NotebookSlot, type StudyItem, type StudyNotebook } from '../../../../shared/study.ts';
import { reduceMotion } from '../../lib/motion';
import { memberName, type Member } from '../../lib/types';
import { useApp } from '../../store/app';
import { useNotebook, useNotebooks } from '../../store/notebooks';
import { useShelf } from '../../store/shelf';
import { toast } from '../../store/toast';
import { Avatar, Button, Modal, Spinner, cx } from '../ui';
import { CoverArt, CoverSheet } from './NotebookCover';
import { useSheetMotion } from './sheetMotion';

const FLIP_MS = 700;
const SPRING_STICK = {
  type: 'spring',
  stiffness: 420,
  damping: 16,
  mass: 0.9,
} as const;

export function NotebookOverlay({ members, canEdit, canModerate }: { members: Member[]; canEdit: boolean; canModerate: boolean }) {
  const open = useNotebooks((s) => s.open);
  if (!open) return null;
  return createPortal(<NotebookView key={open.id} {...open} members={members} canEdit={canEdit} canModerate={canModerate} />, document.body);
}

type Page = { kind: 'title' } | { kind: 'photos'; slots: (NotebookSlot | 'add' | null)[]; n: number } | { kind: 'blank' };

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Inclinação de cada foto (sempre a mesma para a mesma lousa): colada à mão. */
function tilt(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 100) / 100) * 5 - 2.5;
}

function day(t: number) {
  return new Date(t).toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function NotebookView({
  id,
  channelId,
  origin,
  members,
  canEdit: canUse,
  canModerate,
}: {
  id: string;
  channelId: string;
  origin: { x: number; y: number; w: number; h: number } | null;
  members: Member[];
  canEdit: boolean;
  canModerate: boolean;
}) {
  const nb = useNotebook(channelId, id);
  const me = useApp((s) => s.me?.id);
  // caderno fechado: só quem criou (e a moderação) cola e escreve; os outros folheiam e baixam
  const mine = !!nb && nb.createdBy === me;
  const canEdit = canUse && (!nb?.locked || mine || canModerate);
  const { style, settled, close } = useSheetMotion(origin, undefined, false, () => useNotebooks.getState().close());
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const two = w >= 760;
  const [opened, setOpened] = useState(false);
  // depois de girar, a capa sai de cena: senão o verso dela (a página de rosto) tampa a página da esquerda
  const [coverAway, setCoverAway] = useState(false);
  const [spread, setSpread] = useState(0);
  const [flip, setFlip] = useState<{ dir: 1 | -1; to: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [editingCover, setEditingCover] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightbox, setLightbox] = useState<NotebookSlot | null>(null);
  const [exporting, setExporting] = useState(false);
  const justPasted = useNotebooks((s) => s.justPasted);

  // abre a capa sozinha quando a tela termina de crescer
  useEffect(() => {
    if (!settled) return;
    const t = window.setTimeout(() => setOpened(true), 260);
    return () => window.clearTimeout(t);
  }, [settled]);
  useEffect(() => {
    if (!opened) return;
    const t = window.setTimeout(() => setCoverAway(true), 950);
    return () => window.clearTimeout(t);
  }, [opened]);

  // o caderno foi apagado (por outra pessoa): fecha
  const existed = useRef(false);
  useEffect(() => {
    if (nb) existed.current = true;
    else if (existed.current) close();
  }, [nb, close]);

  // as páginas: a de rosto e duas lousas por página; quem pode colar vê o lugar da próxima
  const pages = useMemo<Page[]>(() => {
    const list: Page[] = [{ kind: 'title' }];
    const items: (NotebookSlot | 'add')[] = [...(nb?.slots ?? []), ...(canEdit ? (['add'] as const) : [])];
    for (let i = 0; i < items.length; i += 2)
      list.push({
        kind: 'photos',
        slots: [items[i], items[i + 1] ?? null],
        n: list.length,
      });
    if (list.length === 1) list.push({ kind: 'photos', slots: [null, null], n: 1 });
    if (two && list.length % 2) list.push({ kind: 'blank' });
    return list;
  }, [nb?.slots, canEdit, two]);
  const per = two ? 2 : 1;
  const spreads = Math.ceil(pages.length / per);
  const current = Math.min(spread, spreads - 1);

  const go = useCallback(
    (to: number) => {
      to = Math.max(0, Math.min(spreads - 1, to));
      if (to === current || flip) return;
      if (!two || reduceMotion() || Math.abs(to - current) > 1) return setSpread(to);
      setFlip({ dir: to > current ? 1 : -1, to });
      window.setTimeout(() => {
        setSpread(to);
        setFlip(null);
      }, FLIP_MS);
    },
    [spreads, current, flip, two],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, [contenteditable]') || picking || editingCover || lightbox) return;
      if (e.key === 'ArrowRight') (e.preventDefault(), opened ? go(current + 1) : setOpened(true));
      if (e.key === 'ArrowLeft') (e.preventDefault(), go(current - 1));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // colou uma lousa: vai para a página dela (e ela cai e assenta no papel)
  useEffect(() => {
    if (!justPasted || !nb) return;
    const i = nb.slots.findIndex((s) => s.itemId === justPasted);
    if (i < 0) return;
    const page = 1 + Math.floor(i / 2);
    setOpened(true);
    go(Math.floor(page / per));
    const t = window.setTimeout(() => useNotebooks.setState({ justPasted: null }), 2200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [justPasted, nb?.slots.length]);

  const pageW = Math.max(160, two ? Math.min((w - 150) / 2, (h - 40) * 0.75) : Math.min(w - 32, (h - 30) * 0.75));
  const pageH = pageW / 0.75;
  const canDelete = !!nb && (nb.createdBy === me || canModerate);

  const openSlot = (slot: NotebookSlot, el: Element) => {
    if (slot.hidden) return toast.info('A dona escondeu esta lousa pessoal. Quando ela mostrar de novo, a foto volta.');
    if (slot.gone) return setLightbox(slot);
    void useShelf
      .getState()
      .load(channelId)
      .then(() => useShelf.getState().show(channelId, slot.itemId, el));
  };

  const face = (i: number, side: 'l' | 'r', live = true) => (
    <PageFace
      key={`${i}-${side}`}
      page={pages[i]}
      side={side}
      width={pageW}
      height={pageH}
      nb={nb}
      live={live}
      members={members}
      me={me}
      canEdit={canEdit}
      canModerate={canModerate}
      justPasted={justPasted}
      onOpen={openSlot}
      onAdd={() => setPicking(true)}
      onCaption={(slot, caption) => void useNotebooks.getState().caption(channelId, id, slot.itemId, caption)}
      onRemove={(slot) => void useNotebooks.getState().unpaste(channelId, id, slot.itemId)}
    />
  );

  const exportPdf = async () => {
    if (!nb) return;
    setExporting(true);
    try {
      const { exportNotebook } = await import('../../lib/notebookExport');
      await exportNotebook(nb, (uid) => {
        const m = members.find((x) => x.id === uid);
        return m ? memberName(m) : 'Alguém';
      });
    } catch {
      toast.error('Não deu para gerar o PDF do caderno');
    } finally {
      setExporting(false);
    }
  };

  const L = flip ? (flip.dir === 1 ? current * 2 : flip.to * 2) : current * 2;
  const R = flip ? (flip.dir === 1 ? flip.to * 2 + 1 : current * 2 + 1) : current * 2 + 1;
  const count = nb?.slots.length ?? 0;

  return (
    <div
      className="study-sheet fixed inset-0 z-[70] flex flex-col overflow-hidden bg-[#2a2f45] shadow-2xl [-webkit-app-region:no-drag]"
      style={style}
      role="dialog"
      aria-label={nb?.title ?? 'Caderno'}
    >
      <header className="relative z-10 flex h-[52px] shrink-0 items-center gap-2 px-2 pt-[env(safe-area-inset-top)] text-white">
        <button
          onClick={close}
          className="relative z-10 flex h-9 shrink-0 items-center gap-1 rounded-full pr-3.5 pl-2.5 text-[17px] leading-none font-medium text-white/90 transition-colors hover:bg-white/10"
        >
          <ChevronLeft size={22} strokeWidth={2.4} className="-ml-0.5" />
          Estante
        </button>
        <div className="pointer-events-none absolute inset-x-28 text-center leading-tight sm:inset-x-56">
          <div className="truncate text-[17px] font-bold">{nb?.title ?? 'Caderno'}</div>
          <div className="flex items-center justify-center gap-1 truncate text-[12px] text-white/60">
            {nb?.locked && <Lock size={11} aria-label="Caderno fechado" />}
            {count ? `${count} ${count === 1 ? 'lousa colada' : 'lousas coladas'}` : 'Nenhuma lousa ainda'}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          {canEdit && (
            <>
              <IconButton label="Colar lousa" onClick={() => setPicking(true)}>
                <ImagePlus size={19} />
              </IconButton>
              <IconButton label="Capa" onClick={() => setEditingCover(true)}>
                <Palette size={19} />
              </IconButton>
            </>
          )}
          <IconButton label="Baixar em PDF" onClick={() => void exportPdf()} disabled={exporting || !count}>
            {exporting ? <Spinner size={18} /> : <Download size={19} />}
          </IconButton>
          {canDelete && (
            <IconButton label="Apagar caderno" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={18} />
            </IconButton>
          )}
        </div>
      </header>

      <div ref={box} className="relative min-h-0 flex-1 select-none">
        {!nb ? (
          <div className="flex h-full items-center justify-center">
            <Spinner size={32} />
          </div>
        ) : two ? (
          <div className="flex h-full items-center justify-center">
            {/* fechado: só a capa, no meio; abrindo, o livro desliza para o centro enquanto a capa gira */}
            <div
              className="relative flex"
              style={{
                width: pageW * 2,
                height: pageH,
                perspective: 2600,
                transform: opened ? 'none' : `translateX(${-pageW / 2}px)`,
                transition: 'transform 900ms cubic-bezier(0.5, 0.05, 0.2, 1)',
                ['--nb-flip' as string]: `${FLIP_MS}ms`,
              }}
            >
              <div
                className={cx('relative shadow-[0_18px_50px_rgb(0_0_0/0.45)] transition-opacity duration-300', opened ? 'opacity-100' : 'opacity-0')}
                style={{ width: pageW, height: pageH }}
              >
                {face(L, 'l')}
              </div>
              <div className="relative shadow-[0_18px_50px_rgb(0_0_0/0.45)]" style={{ width: pageW, height: pageH }}>
                {face(R, 'r')}
              </div>
              {flip && (
                <div
                  className={cx('nb-leaf', flip.dir === 1 ? 'nb-leaf-next' : 'nb-leaf-prev')}
                  style={{
                    width: pageW,
                    height: pageH,
                    left: flip.dir === 1 ? pageW : 0,
                    animationDuration: `${FLIP_MS}ms`,
                  }}
                >
                  <div className="nb-face">{face(flip.dir === 1 ? current * 2 + 1 : current * 2, flip.dir === 1 ? 'r' : 'l', false)}</div>
                  <div className="nb-face nb-back">{face(flip.dir === 1 ? flip.to * 2 : flip.to * 2 + 1, flip.dir === 1 ? 'l' : 'r', false)}</div>
                </div>
              )}
              {/* a capa: na frente o caderno de redação, no verso a página de rosto */}
              {!coverAway && (
                <button
                  onClick={() => setOpened(true)}
                  disabled={opened}
                  aria-label="Abrir o caderno"
                  className={cx('nb-cover-leaf absolute top-0', opened && 'open pointer-events-none')}
                  style={{
                    left: pageW,
                    width: pageW,
                    height: pageH,
                    zIndex: opened ? 1 : 25,
                  }}
                >
                  <div className="nb-face">
                    <CoverArt cover={nb.cover} title={nb.title} count={count} size="lg" className="h-full w-full" />
                  </div>
                  <div className="nb-face nb-back">{face(0, 'l', false)}</div>
                </button>
              )}
            </div>
            <Nav side="left" disabled={!opened || current <= 0} onClick={() => go(current - 1)} />
            <Nav side="right" disabled={opened && current >= spreads - 1} onClick={() => (opened ? go(current + 1) : setOpened(true))} />
          </div>
        ) : (
          // celular: uma página de cada vez, deslizando
          <div className="flex h-full flex-col items-center justify-center gap-3">
            {!opened ? (
              <button onClick={() => setOpened(true)} aria-label="Abrir o caderno" style={{ width: pageW * 0.86 }}>
                <CoverArt cover={nb.cover} title={nb.title} count={count} size="lg" />
              </button>
            ) : (
              <Swipe onNext={() => go(current + 1)} onPrev={() => go(current - 1)}>
                <div key={current} className="nb-slide relative shadow-[0_18px_50px_rgb(0_0_0/0.45)]" style={{ width: pageW, height: pageH }}>
                  {face(current, 'r')}
                </div>
              </Swipe>
            )}
          </div>
        )}
      </div>

      {nb && opened && (
        <div className="flex h-12 shrink-0 items-center justify-center gap-3 pb-[env(safe-area-inset-bottom)] text-[13px] text-white/70">
          <button
            onClick={() => go(current - 1)}
            disabled={current <= 0}
            className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30"
            aria-label="Página anterior"
          >
            <ChevronLeft size={18} />
          </button>
          <span className="tabular-nums">{two ? `${current + 1} de ${spreads}` : `Página ${current + 1} de ${spreads}`}</span>
          <button
            onClick={() => go(current + 1)}
            disabled={current >= spreads - 1}
            className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30"
            aria-label="Próxima página"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}

      {picking && nb && <PasteSheet channelId={channelId} nb={nb} onClose={() => setPicking(false)} />}
      {editingCover && nb && (
        <CoverSheet
          creating={false}
          initial={nb.cover}
          initialTitle={nb.title}
          initialLocked={nb.locked}
          canLock={mine || canModerate}
          onClose={() => setEditingCover(false)}
          onSave={async (title, cover, locked) => {
            const patch = mine || canModerate ? { title, cover, locked } : { title, cover };
            if (await useNotebooks.getState().update(channelId, id, patch)) setEditingCover(false);
          }}
        />
      )}
      {confirmDelete && nb && (
        <Modal
          title="Apagar este caderno?"
          subtitle="As lousas continuam na Estante. Só o caderno (a ordem e as legendas) vai embora."
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                Cancelar
              </Button>
              <Button variant="danger" onClick={() => void useNotebooks.getState().remove(channelId, id)}>
                Apagar
              </Button>
            </>
          }
        >
          <div />
        </Modal>
      )}
      {lightbox && (
        <Modal
          title={lightbox.title}
          subtitle="Esta lousa foi apagada da Estante. Ficou a última foto."
          onClose={() => setLightbox(null)}
          width={760}
        >
          {lightbox.thumb ? (
            <img src={lightbox.thumb} alt="" className="w-full rounded-xl bg-white" />
          ) : (
            <div className="py-10 text-center text-fg-muted">Sem foto</div>
          )}
        </Modal>
      )}
    </div>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function Nav({ side, disabled, onClick }: { side: 'left' | 'right'; disabled: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={side === 'left' ? 'Página anterior' : 'Próxima página'}
      className={cx(
        'absolute top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white backdrop-blur transition-all hover:scale-105 hover:bg-white/20 active:scale-95 disabled:pointer-events-none disabled:opacity-0',
        side === 'left' ? 'left-4' : 'right-4',
      )}
    >
      {side === 'left' ? <ChevronLeft size={24} /> : <ChevronRight size={24} />}
    </button>
  );
}

function Swipe({ onNext, onPrev, children }: { onNext: () => void; onPrev: () => void; children: React.ReactNode }) {
  const start = useRef<number | null>(null);
  return (
    <div
      onPointerDown={(e) => (start.current = e.clientX)}
      onPointerUp={(e) => {
        if (start.current === null) return;
        const dx = e.clientX - start.current;
        start.current = null;
        if (Math.abs(dx) > 50) (dx < 0 ? onNext : onPrev)();
      }}
    >
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ página

function PageFace({
  page,
  side,
  width,
  height,
  nb,
  live,
  members,
  me,
  canEdit,
  canModerate,
  justPasted,
  onOpen,
  onAdd,
  onCaption,
  onRemove,
}: {
  page: Page | undefined;
  side: 'l' | 'r';
  width: number;
  height: number;
  nb: StudyNotebook | undefined;
  /** página parada (a que vira é só imagem: sem botões nem animação) */
  live: boolean;
  members: Member[];
  me: string | undefined;
  canEdit: boolean;
  canModerate: boolean;
  justPasted: string | null;
  onOpen: (slot: NotebookSlot, el: Element) => void;
  onAdd: () => void;
  onCaption: (slot: NotebookSlot, caption: string) => void;
  onRemove: (slot: NotebookSlot) => void;
}) {
  const line = Math.max(14, Math.round(height / 30));
  const paper = (
    <div
      className={cx('nb-paper absolute inset-0 overflow-hidden', side === 'l' ? 'nb-page-l rounded-l-[6px]' : 'nb-page-r rounded-r-[6px]')}
      style={{
        ['--nb-line' as string]: `${line}px`,
        ['--nb-margin' as string]: side === 'l' ? '87%' : '13%',
      }}
    />
  );
  if (!page || page.kind === 'blank' || !nb)
    return (
      <div className="relative h-full w-full" style={{ width, height }}>
        {paper}
      </div>
    );
  if (page.kind === 'title') {
    const author = members.find((m) => m.id === nb.createdBy);
    return (
      <div className="nb-hand relative h-full w-full text-[#1d3a8f]" style={{ width, height }}>
        {paper}
        <div className="absolute inset-x-[16%] top-[22%] text-center">
          <div style={{ fontSize: width * 0.05 }} className="opacity-70">
            caderno de lousas
          </div>
          <div style={{ fontSize: width * 0.12, lineHeight: 1.1 }} className="mt-[6%] break-words">
            {nb.title}
          </div>
          {nb.cover.label && (
            <div style={{ fontSize: width * 0.06 }} className="mt-[4%] opacity-85">
              {nb.cover.label}
            </div>
          )}
          <div style={{ fontSize: width * 0.045 }} className="mt-[14%] opacity-70">
            começado em {day(nb.createdAt)}
            {author ? ` por ${memberName(author).split(' ')[0]}` : ''}
          </div>
          <div style={{ fontSize: width * 0.045 }} className="mt-[3%] opacity-70">
            {nb.slots.length} {nb.slots.length === 1 ? 'lousa' : 'lousas'}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="relative h-full w-full" style={{ width, height }}>
      {paper}
      <div className="absolute inset-x-[10%] top-[6%] bottom-[7%] flex flex-col justify-around">
        {page.slots.map((s, i) =>
          s === 'add' ? (
            live ? (
              <AddSlot key="add" width={width * 0.72} onClick={onAdd} />
            ) : (
              <div key="add" style={{ height: width * 0.72 * 0.75 + width * 0.12 }} />
            )
          ) : s ? (
            <PhotoSlot
              key={s.itemId}
              slot={s}
              width={width * 0.72}
              live={live}
              fresh={live && justPasted === s.itemId}
              canEdit={canEdit}
              canRemove={canEdit && (s.addedBy === me || nb.createdBy === me || canModerate)}
              who={members.find((m) => m.id === s.addedBy)}
              onOpen={onOpen}
              onCaption={onCaption}
              onRemove={onRemove}
            />
          ) : (
            <div key={`e${i}`} style={{ height: width * 0.72 * 0.75 + width * 0.12 }} />
          ),
        )}
      </div>
      <div
        className={cx('nb-hand absolute bottom-[2.5%] text-[#1d3a8f]/60', side === 'l' ? 'left-[6%]' : 'right-[6%]')}
        style={{ fontSize: Math.max(10, width * 0.04) }}
      >
        {page.n}
      </div>
    </div>
  );
}

function AddSlot({ width, onClick }: { width: number; onClick: () => void }) {
  return (
    <div className="flex flex-col items-center" style={{ height: width * 0.75 + width * 0.17 }}>
      <button
        onClick={onClick}
        className="flex flex-col items-center justify-center gap-2 rounded-[6px] border-2 border-dashed border-[#1d3a8f]/30 text-[#1d3a8f]/60 transition-colors hover:border-[#1d3a8f]/60 hover:bg-[#1d3a8f]/5 hover:text-[#1d3a8f]"
        style={{ width, height: width * 0.75 }}
      >
        <Plus size={Math.max(18, width * 0.1)} />
        <span className="nb-hand" style={{ fontSize: Math.max(12, width * 0.07) }}>
          colar uma lousa
        </span>
      </button>
    </div>
  );
}

function PhotoSlot({
  slot,
  width,
  live,
  fresh,
  canEdit,
  canRemove,
  who,
  onOpen,
  onCaption,
  onRemove,
}: {
  slot: NotebookSlot;
  width: number;
  live: boolean;
  fresh: boolean;
  canEdit: boolean;
  canRemove: boolean;
  who: Member | undefined;
  onOpen: (slot: NotebookSlot, el: Element) => void;
  onCaption: (slot: NotebookSlot, caption: string) => void;
  onRemove: (slot: NotebookSlot) => void;
}) {
  const angle = tilt(slot.itemId);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(slot.caption);
  useEffect(() => setText(slot.caption), [slot.caption]);
  const photoH = width * 0.75;
  const corner = Math.max(10, width * 0.08);
  const calm = reduceMotion();
  const save = () => {
    setEditing(false);
    const next = text.trim();
    if (next !== slot.caption) onCaption(slot, next);
  };

  return (
    <div className="flex flex-col items-center" style={{ height: photoH + width * 0.17 }}>
      <motion.div
        className="group relative"
        style={{ width, height: photoH }}
        initial={fresh && !calm ? { opacity: 0, y: -90, scale: 1.35, rotate: angle + 14 } : false}
        animate={{ opacity: 1, y: 0, scale: 1, rotate: angle }}
        transition={SPRING_STICK}
        whileHover={live ? { scale: 1.03, rotate: angle * 0.4 } : undefined}
      >
        <button
          disabled={!live}
          onClick={(e) => onOpen(slot, e.currentTarget)}
          title={slot.gone ? `${slot.title} (apagada da Estante)` : `Abrir ${slot.title}`}
          className="absolute inset-0 overflow-hidden bg-white p-[3.5%] shadow-[0_2px_4px_rgb(0_0_0/0.18),0_10px_18px_-8px_rgb(0_0_0/0.35)]"
        >
          {slot.hidden ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-neutral-100 text-neutral-400">
              <EyeOff size={Math.max(16, width * 0.09)} />
              <span className="text-[11px]">lousa pessoal escondida</span>
            </div>
          ) : slot.thumb ? (
            <img
              key={slot.thumb.length}
              src={slot.thumb}
              alt=""
              draggable={false}
              className="h-full w-full bg-white object-contain transition-opacity duration-300"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-neutral-50 text-neutral-400">
              <PenLine size={Math.max(16, width * 0.09)} />
              <span className="text-[11px]">a foto aparece quando alguém desenhar</span>
            </div>
          )}
        </button>
        {/* cantoneiras de álbum: entram depois que a foto assenta */}
        {(['tl', 'tr', 'bl', 'br'] as const).map((c, i) => (
          <motion.span
            key={c}
            aria-hidden
            className="pointer-events-none absolute"
            style={{
              width: corner,
              height: corner,
              background: 'linear-gradient(135deg, #2b2b31, #3d3d45)',
              opacity: 0.92,
              clipPath:
                c === 'tl'
                  ? 'polygon(0 0,100% 0,0 100%)'
                  : c === 'tr'
                    ? 'polygon(0 0,100% 0,100% 100%)'
                    : c === 'bl'
                      ? 'polygon(0 0,100% 100%,0 100%)'
                      : 'polygon(100% 0,100% 100%,0 100%)',
              top: c[0] === 't' ? -corner * 0.22 : undefined,
              bottom: c[0] === 'b' ? -corner * 0.22 : undefined,
              left: c[1] === 'l' ? -corner * 0.22 : undefined,
              right: c[1] === 'r' ? -corner * 0.22 : undefined,
            }}
            initial={fresh && !calm ? { opacity: 0, scale: 1.6 } : false}
            animate={{ opacity: 0.92, scale: 1 }}
            transition={{
              delay: fresh ? 0.45 + i * 0.07 : 0,
              type: 'spring',
              stiffness: 500,
              damping: 22,
            }}
          />
        ))}
        {slot.gone && (
          <span className="pointer-events-none absolute top-[6%] left-[6%] rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white">
            apagada da Estante
          </span>
        )}
        {live && canRemove && (
          <button
            onClick={() => onRemove(slot)}
            title="Descolar do caderno (a lousa continua na Estante)"
            aria-label="Descolar do caderno"
            className="absolute -top-2.5 -right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-white text-neutral-600 opacity-0 shadow-md transition-opacity group-hover:opacity-100 hover:text-red-600 focus-visible:opacity-100 max-md:opacity-100"
          >
            <X size={15} />
          </button>
        )}
      </motion.div>
      {/* legenda escrita à mão, como no álbum de família */}
      <div className="mt-[3%] flex w-full items-center justify-center gap-1.5" style={{ minHeight: width * 0.12 }}>
        {editing ? (
          <input
            value={text}
            autoFocus
            maxLength={CAPTION_MAX}
            onChange={(e) => setText(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') (setText(slot.caption), setEditing(false));
            }}
            className="nb-hand w-full border-b border-[#1d3a8f]/40 bg-transparent text-center text-[#1d3a8f] outline-none"
            style={{ fontSize: Math.max(12, width * 0.075) }}
          />
        ) : (
          <button
            disabled={!live || !canEdit}
            onClick={() => setEditing(true)}
            title={canEdit ? 'Escrever a legenda' : undefined}
            className="nb-hand flex min-w-0 items-center gap-1.5 truncate text-[#1d3a8f] disabled:cursor-default"
            style={{ fontSize: Math.max(12, width * 0.075) }}
          >
            {who && (
              <span className="shrink-0" title={`Colada por ${memberName(who)}`}>
                <Avatar name={memberName(who)} color={who.avatarColor} src={who.avatarUrl} size={Math.max(14, width * 0.07)} />
              </span>
            )}
            <span className="truncate">{slot.caption || (canEdit ? 'escreva uma legenda…' : '')}</span>
          </button>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ colar

/** Escolher a lousa da estante para colar (as que já estão no caderno não aparecem). */
function PasteSheet({ channelId, nb, onClose }: { channelId: string; nb: StudyNotebook; onClose: () => void }) {
  const items = useShelf((s) => s.items[channelId]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void useShelf.getState().load(channelId);
  }, [channelId]);
  const here = new Set(nb.slots.filter((s) => !s.gone).map((s) => s.itemId));
  const boards = (items ?? []).filter((i: StudyItem) => i.kind === 'board' && !here.has(i.id)).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <Modal title="Colar lousa" subtitle={`No caderno "${nb.title}". A foto acompanha a lousa.`} onClose={onClose} width={620}>
      {!items ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : boards.length === 0 ? (
        <div className="py-8 text-center text-[15px] text-fg-muted">Todas as lousas da Estante já estão neste caderno.</div>
      ) : (
        <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto p-0.5 sm:grid-cols-3">
          {boards.map((b) => (
            <button
              key={b.id}
              disabled={!!busy}
              onClick={async () => {
                setBusy(b.id);
                const ok = await useNotebooks.getState().paste(channelId, nb.id, b.id);
                setBusy(null);
                if (ok) onClose();
              }}
              className="group text-left disabled:opacity-60"
            >
              <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-[14px] bg-white ring-1 ring-line transition-transform group-hover:scale-[1.02]">
                {b.thumb ? <img src={b.thumb} alt="" className="h-full w-full object-contain" /> : <PenLine size={22} className="text-accent" />}
                {busy === b.id && (
                  <div className="absolute inset-0 flex items-center justify-center bg-white/70">
                    <Spinner />
                  </div>
                )}
              </div>
              <div className="mt-1.5 truncate px-1 text-[14px] font-semibold">{b.title}</div>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ da lousa para o caderno

/** Na lousa em tela cheia: colar esta lousa num caderno da biblioteca (ou num novo). */
export function PasteToNotebook({ channelId, itemId }: { channelId: string; itemId: string }) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const list = useNotebooks((s) => s.lists[channelId]);
  const box = useRef<HTMLDivElement>(null);
  const me = useApp((s) => s.me?.id);
  const moderator = has(useChannelPerms(channelId), P.MODERATE_STUDY);
  useEffect(() => {
    if (open && !list) void useNotebooks.getState().load(channelId);
  }, [open, list, channelId]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [open]);
  const paste = async (nb: StudyNotebook) => {
    setOpen(false);
    if (await useNotebooks.getState().paste(channelId, nb.id, itemId)) toast.success(`Colada no caderno "${nb.title}"`);
  };
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        title="Colar num caderno"
        aria-label="Colar num caderno"
        className={cx(
          'flex h-9 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium transition-colors',
          open ? 'bg-accent text-on-accent' : 'text-accent hover:bg-accent/10',
        )}
      >
        <BookPlus size={18} />
        <span className="max-md:hidden">Caderno</span>
      </button>
      {open && (
        <div
          role="menu"
          className="animate-pop-in absolute top-11 right-0 z-30 w-72 origin-top-right overflow-hidden rounded-[16px] bg-surface-2 py-1 shadow-xl ring-1 ring-line"
        >
          <div className="px-4 pt-2 pb-1 text-[12px] font-semibold tracking-wide text-fg-subtle uppercase">Colar no caderno</div>
          {!list ? (
            <div className="flex justify-center py-3">
              <Spinner size={18} />
            </div>
          ) : (
            list.map((nb) => {
              const here = nb.slots.some((s) => s.itemId === itemId && !s.gone);
              const closed = nb.locked && nb.createdBy !== me && !moderator;
              return (
                <button
                  key={nb.id}
                  role="menuitem"
                  disabled={here || closed}
                  title={closed ? 'Caderno fechado: só quem criou cola nele' : undefined}
                  onClick={() => void paste(nb)}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-3 disabled:opacity-60"
                >
                  <span className="w-7 shrink-0">
                    <CoverArt cover={nb.cover} title="" size="sm" className="!shadow-none" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[15px]">{nb.title}</span>
                  {here && <Check size={16} className="text-accent" />}
                  {closed && !here && <Lock size={14} className="text-fg-subtle" />}
                </button>
              );
            })
          )}
          <button
            role="menuitem"
            onClick={() => (setOpen(false), setCreating(true))}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-accent hover:bg-surface-3"
          >
            <Plus size={18} />
            <span className="text-[15px] font-medium">Novo caderno</span>
          </button>
        </div>
      )}
      {creating && (
        <CoverSheet
          creating
          onClose={() => setCreating(false)}
          onSave={async (title, cover, locked) => {
            const nb = await useNotebooks.getState().create(channelId, title, cover, locked);
            if (!nb) return;
            setCreating(false);
            await paste(nb);
          }}
        />
      )}
    </div>
  );
}
