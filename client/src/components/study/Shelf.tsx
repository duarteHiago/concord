// Estante da biblioteca: as lousas e os PDFs da sala, cada um na sua fileira de cartões com a miniatura (como a
// galeria do Freeform no iPhone), com filtro por matéria no "Ver tudo". Tocar abre a lousa em tela cheia (BoardView.tsx).
import { BookPlus, ChevronRight, Ellipsis, FileText, Lock, PenLine, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ITEM_TITLE_MAX, TRASH_DAYS, type StudyItem, type StudyNotebook, type StudySubject, type StudyTrashItem } from '../../../../shared/study.ts';
import { memberName } from '../../lib/types';
import { useApp } from '../../store/app';
import { useNotebooks } from '../../store/notebooks';
import { useShelf } from '../../store/shelf';
import { readStatus } from '../../store/study';
import { Button, Modal, Spinner, cx } from '../ui';
import { NewBoardSheet, SubjectGrid } from './StudySheets';
import { CoverArt, CoverSheet } from './NotebookCover';
import { AddTile, Rail } from './Rails';
import { SubjectIcon } from './SubjectIcon';

const EMPTY: StudyItem[] = [];
const NO_NOTEBOOKS: StudyNotebook[] = [];
const NO_TRASH: StudyTrashItem[] = [];

function ago(t: number, now: number) {
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'ontem' : d < 30 ? `há ${d} dias` : new Date(t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
}

export function Shelf({
  channelId,
  subjects,
  canCreate,
  canModerate,
  now,
}: {
  channelId: string;
  subjects: StudySubject[];
  canCreate: boolean;
  canModerate: boolean;
  now: number;
}) {
  const items = useShelf((s) => s.items[channelId]) ?? EMPTY;
  const me = useApp((s) => s.me?.id);
  const [filter, setFilter] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<'board' | 'pdf' | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<StudyItem | null>(null);
  const uploading = useShelf((s) => s.uploading);
  const picker = useRef<HTMLInputElement>(null);
  const notebooks = useNotebooks((s) => s.lists[channelId]) ?? NO_NOTEBOOKS;
  const [newNotebook, setNewNotebook] = useState(false);
  const trash = useShelf((s) => s.trash[channelId]) ?? NO_TRASH;
  const [trashOpen, setTrashOpen] = useState(false);

  useEffect(() => {
    void useShelf.getState().load(channelId);
    void useNotebooks.getState().load(channelId);
    if (canCreate) void useShelf.getState().loadTrash(channelId);
  }, [channelId, canCreate]);

  const subjectOf = (id: string | null) => subjects.find((s) => s.id === id) ?? null;

  const create = async (subjectId: string | null, title: string) => {
    setCreating(false);
    const item = await useShelf.getState().create(channelId, title, subjectId);
    if (item) useShelf.getState().show(channelId, item.id, null);
  };
  const card = (item: StudyItem, className?: string) => (
    <Card
      key={item.id}
      item={item}
      subject={subjectOf(item.subjectId)}
      now={now}
      className={className}
      canEdit={item.createdBy === me || canModerate}
      onOpen={(el) => useShelf.getState().show(channelId, item.id, el)}
      onMore={() => setEditing(item)}
    />
  );
  const sendPdf = async (file: File | undefined) => {
    if (!file) return;
    const item = await useShelf.getState().uploadPdf(channelId, file, readStatus(channelId).subjectId);
    if (item) useShelf.getState().show(channelId, item.id, null);
  };
  const boards = items.filter((i) => i.kind !== 'pdf');
  const pdfs = items.filter((i) => i.kind === 'pdf');
  const tile = 'aspect-[4/3] w-[168px] self-start';
  const addBoard = canCreate && <AddTile label="Nova lousa" hint={boards.length ? undefined : 'desenhar junto e salvar em PDF'} onClick={() => setCreating(true)} className={tile} />;
  const addPdf = canCreate && (
    <>
      {uploading && (
        <div className="w-[168px] shrink-0 snap-start self-start">
          <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-[18px] bg-surface-3">
            <Spinner />
            <span className="text-[12px] text-fg-subtle">Enviando…</span>
          </div>
          <div className="mt-2 truncate px-1 text-[15px] font-semibold text-fg-muted">{uploading.replace(/\.pdf$/i, '')}</div>
        </div>
      )}
      <AddTile
        label="Enviar PDF"
        hint={pdfs.length ? undefined : 'ler junto, página por página'}
        icon={<FileText size={20} strokeWidth={2.2} />}
        onClick={() => picker.current?.click()}
        className={tile}
      />
      <input
        ref={picker}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          void sendPdf(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </>
  );
  // "Ver tudo" de uma das fileiras: a grade dela, com filtro por matéria
  const open = expanded === 'pdf' ? pdfs : boards;
  const used = subjects.filter((s) => open.some((i) => i.subjectId === s.id));
  const shown = filter ? open.filter((i) => i.subjectId === filter) : open;
  const rail = (kind: 'board' | 'pdf', list: StudyItem[], add: React.ReactNode) =>
    (list.length > 0 || canCreate) && (
      <Rail title={kind === 'pdf' ? 'PDFs' : 'Lousas'} count={list.length} onMore={list.length > 4 ? () => (setFilter(null), setExpanded(kind)) : undefined}>
        {list.map((i) => card(i, 'w-[168px] shrink-0 snap-start'))}
        {add}
      </Rail>
    );

  return (
    <>
      {expanded ? (
        <section>
          <div className="mb-2.5 flex items-end justify-between px-1">
            <h2 className="text-[20px] leading-none font-bold tracking-tight">{expanded === 'pdf' ? 'PDFs' : 'Lousas'}</h2>
            <button onClick={() => setExpanded(null)} className="text-[15px] font-medium text-accent hover:opacity-80">
              Mostrar menos
            </button>
          </div>
          {used.length > 1 && (
            <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
              <Chip on={filter === null} onClick={() => setFilter(null)}>
                Todas
              </Chip>
              {used.map((s) => (
                <Chip key={s.id} on={filter === s.id} onClick={() => setFilter(filter === s.id ? null : s.id)} color={s.color}>
                  {s.name}
                </Chip>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">{shown.map((i) => card(i))}</div>
        </section>
      ) : (
        <>
          {(notebooks.length > 0 || canCreate) && (
            <Rail title="Cadernos" count={notebooks.length}>
              {notebooks.map((n) => (
                <NotebookCard key={n.id} nb={n} onOpen={(el) => useNotebooks.getState().show(channelId, n.id, el)} />
              ))}
              {canCreate && (
                <AddTile
                  label="Novo caderno"
                  hint={notebooks.length ? undefined : 'um álbum com as lousas de cada sessão'}
                  icon={<BookPlus size={20} strokeWidth={2.2} />}
                  onClick={() => setNewNotebook(true)}
                  className="aspect-[3/4] w-[128px] self-start"
                />
              )}
            </Rail>
          )}
          {rail('board', boards, addBoard)}
          {rail('pdf', pdfs, addPdf)}
          {canCreate && trash.length > 0 && (
            <button
              onClick={() => setTrashOpen(true)}
              className="flex w-full items-center gap-3 rounded-[16px] bg-surface-3/60 px-4 py-3 text-left transition-colors hover:bg-surface-3"
            >
              <Trash2 size={18} className="text-fg-muted" />
              <span className="flex-1 text-[15px] font-medium">Lixeira</span>
              <span className="text-[14px] text-fg-subtle">{trash.length}</span>
              <ChevronRight size={18} className="text-fg-subtle" />
            </button>
          )}
        </>
      )}
      {trashOpen && <TrashSheet channelId={channelId} items={trash} canModerate={canModerate} now={now} onClose={() => setTrashOpen(false)} />}
      {creating && <NewBoardSheet subjects={subjects} initialSubject={readStatus(channelId).subjectId} onClose={() => setCreating(false)} onCreate={create} />}
      {editing && <ItemSheet channelId={channelId} item={editing} subjects={subjects} onClose={() => setEditing(null)} />}
      {newNotebook && (
        <CoverSheet
          creating
          onClose={() => setNewNotebook(false)}
          onSave={async (title, cover, locked) => {
            const nb = await useNotebooks.getState().create(channelId, title, cover, locked);
            if (!nb) return;
            setNewNotebook(false);
            useNotebooks.getState().show(channelId, nb.id, null);
          }}
        />
      )}
    </>
  );
}

/** Caderno na fileira: a capa em pé, que gira um pouco ao passar o mouse (como pegar da prateleira). */
function NotebookCard({ nb, onOpen }: { nb: StudyNotebook; onOpen: (el: Element) => void }) {
  return (
    <button onClick={(e) => onOpen(e.currentTarget.firstElementChild ?? e.currentTarget)} className="group w-[128px] shrink-0 snap-start self-start text-left">
      <div style={{ perspective: 700 }}>
        <div className="transition-transform duration-300 ease-out group-hover:[transform:rotateY(-16deg)_translateX(4px)] group-active:scale-[0.97]">
          <CoverArt cover={nb.cover} title={nb.title} count={nb.slots.length} size="sm" />
        </div>
      </div>
      <div className="mt-2.5 truncate px-1 text-[15px] font-semibold">{nb.title}</div>
      <div className="flex items-center gap-1 truncate px-1 text-[13px] text-fg-subtle">
        {nb.locked && <Lock size={11} aria-label="Caderno fechado" />}
        {nb.slots.length ? `${nb.slots.length} ${nb.slots.length === 1 ? 'lousa' : 'lousas'}` : 'vazio'}
      </div>
    </button>
  );
}

function Chip({ on, onClick, color, children }: { on: boolean; onClick: () => void; color?: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={cx(
        'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-semibold transition-all active:scale-95',
        on ? 'bg-fg text-surface-1' : 'bg-surface-3 text-fg-muted hover:text-fg',
      )}
    >
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {children}
    </button>
  );
}

function Card({
  item,
  subject,
  now,
  canEdit,
  onOpen,
  onMore,
  className,
}: {
  className?: string;
  item: StudyItem;
  subject: StudySubject | null;
  now: number;
  canEdit: boolean;
  onOpen: (el: Element) => void;
  onMore: () => void;
}) {
  return (
    <div className={cx('group relative', className)}>
      <button onClick={(e) => onOpen(e.currentTarget.firstElementChild ?? e.currentTarget)} className="block w-full text-left transition-transform duration-200 active:scale-[0.97]">
        <div className="relative aspect-[4/3] overflow-hidden rounded-[18px] bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.06)]">
          {item.thumb ? (
            <img
              src={item.thumb}
              alt=""
              draggable={false}
              className={cx('h-full w-full', item.kind === 'pdf' ? 'object-cover object-top' : 'object-contain p-2')}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-neutral-300">
              {item.kind === 'pdf' ? <FileText size={34} strokeWidth={1.5} /> : <PenLine size={34} strokeWidth={1.5} />}
            </div>
          )}
          {item.kind === 'pdf' && (
            <span className="absolute bottom-2 left-2 rounded-[6px] bg-black/60 px-1.5 py-0.5 text-[11px] font-bold text-white backdrop-blur">
              PDF{item.pages ? ` · ${item.pages} p.` : ''}
            </span>
          )}
          {subject && (
            <span className="absolute top-2 left-2">
              <SubjectIcon subject={subject} size={22} />
            </span>
          )}
        </div>
        <div className="mt-2 px-1">
          <div className="truncate text-[15px] leading-tight font-semibold">{item.title}</div>
          <div className="mt-0.5 text-[12px] text-fg-subtle">{ago(item.updatedAt, now)}</div>
        </div>
      </button>
      {canEdit && (
        <button
          onClick={onMore}
          aria-label={`Opções de ${item.title}`}
          title="Renomear ou apagar"
          className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
        >
          <Ellipsis size={16} />
        </button>
      )}
    </div>
  );
}

function ItemSheet({ channelId, item, subjects, onClose }: { channelId: string; item: StudyItem; subjects: StudySubject[]; onClose: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [subject, setSubject] = useState<string | null>(item.subjectId);
  const [confirm, setConfirm] = useState(false);
  const save = async () => {
    if (await useShelf.getState().rename(channelId, item.id, { title: title.trim() || item.title, subjectId: subject })) onClose();
  };
  const remove = async () => {
    if (await useShelf.getState().remove(channelId, item.id)) onClose();
  };
  return (
    <Modal
      title={item.kind === 'pdf' ? 'PDF' : 'Lousa'}
      onClose={onClose}
      footer={
        confirm ? (
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              Voltar
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              Apagar
            </Button>
          </>
        ) : (
          <>
            <button onClick={() => setConfirm(true)} className="mr-auto flex items-center gap-1.5 text-[15px] font-semibold text-danger hover:opacity-80">
              <Trash2 size={16} /> Apagar
            </button>
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={() => void save()}>Salvar</Button>
          </>
        )
      }
    >
      {confirm ? (
        <p className="text-[15px] text-fg-muted">
          {item.kind === 'pdf' ? 'O PDF sai da estante para todo mundo.' : 'A lousa e as imagens dela saem da estante para todo mundo.'} Fica {TRASH_DAYS} dias na
          lixeira da biblioteca, de onde dá para devolver.
        </p>
      ) : (
        <div className="space-y-4">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value.slice(0, ITEM_TITLE_MAX))}
            className="h-11 w-full rounded-[12px] bg-surface-3 px-4 text-[15px] outline-none focus:ring-2 focus:ring-accent"
          />
          <SubjectGrid subjects={subjects} value={subject} onPick={setSubject} allowNone />
        </div>
      )}
    </Modal>
  );
}

/** Lixeira da biblioteca: o que saiu da estante nos últimos dias. Devolve quem criou, quem apagou ou a moderação;
 *  apaga de vez quem criou ou a moderação (ver server/src/studyBoard.ts). */
function TrashSheet({ channelId, items, canModerate, now, onClose }: { channelId: string; items: StudyTrashItem[]; canModerate: boolean; now: number; onClose: () => void }) {
  const me = useApp((s) => s.me?.id);
  const members = useApp((s) => Object.values(s.details).find((d) => d.channels.some((c) => c.id === channelId))?.members);
  const name = (id: string) => (id === me ? 'você' : (() => {
    const m = members?.find((x) => x.id === id);
    return m ? memberName(m) : 'alguém';
  })());
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, fn: () => Promise<boolean>) => {
    setBusy(id);
    await fn();
    setBusy(null);
  };
  useEffect(() => {
    if (!items.length) onClose();
  }, [items.length, onClose]);
  return (
    <Modal title="Lixeira" subtitle={`O que saiu da estante fica aqui ${TRASH_DAYS} dias, e depois sai de vez.`} onClose={onClose} width={560}>
      <div className="-mx-2 max-h-[60vh] space-y-1 overflow-y-auto">
        {items.map((t) => {
          const days = Math.max(0, Math.ceil((t.purgeAt - now) / 86_400_000));
          const canRestore = t.createdBy === me || t.deletedBy === me || canModerate;
          const canPurge = t.createdBy === me || canModerate;
          return (
            <div key={t.id} className="flex items-center gap-3 rounded-[14px] px-2 py-2 hover:bg-surface-3/60">
              <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-white ring-1 ring-line">
                {t.thumb ? <img src={t.thumb} alt="" className="h-full w-full object-contain" /> : t.kind === 'pdf' ? <FileText size={18} className="text-[#ff6a55]" /> : <PenLine size={18} className="text-fg-subtle" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium">{t.title}</div>
                <div className="truncate text-[12px] text-fg-subtle">
                  apagada por {name(t.deletedBy)} {ago(t.deletedAt, now)} · {days <= 1 ? 'sai amanhã' : `sai em ${days} dias`}
                </div>
              </div>
              {canPurge && (
                <button
                  disabled={busy === t.id}
                  onClick={() => void run(t.id, () => useShelf.getState().purge(channelId, t.id))}
                  title="Apagar de vez"
                  aria-label="Apagar de vez"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
                >
                  <Trash2 size={16} />
                </button>
              )}
              {canRestore && (
                <Button className="h-9 shrink-0 rounded-full px-3.5 text-[14px]" variant="secondary" loading={busy === t.id} onClick={() => void run(t.id, () => useShelf.getState().restore(channelId, t.id))}>
                  <RotateCcw size={15} /> Devolver
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
