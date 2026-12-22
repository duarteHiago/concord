// Estante da biblioteca: as lousas guardadas da sala, em cartões com a miniatura (como a galeria do Freeform no
// iPhone), com filtro por matéria. Tocar abre a lousa em tela cheia (BoardView.tsx).
import { Ellipsis, PenLine, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ITEM_TITLE_MAX, type StudyItem, type StudySubject } from '../../../../shared/study.ts';
import { useApp } from '../../store/app';
import { useShelf } from '../../store/shelf';
import { readStatus } from '../../store/study';
import { Button, Modal, cx } from '../ui';
import { NewBoardSheet, SubjectGrid } from './StudySheets';
import { SubjectIcon } from './SubjectIcon';

const EMPTY: StudyItem[] = [];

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
  header,
}: {
  channelId: string;
  subjects: StudySubject[];
  canCreate: boolean;
  canModerate: boolean;
  now: number;
  header: (title: string, action: React.ReactNode, footer: React.ReactNode, body: React.ReactNode) => React.ReactNode;
}) {
  const items = useShelf((s) => s.items[channelId]) ?? EMPTY;
  const me = useApp((s) => s.me?.id);
  const [filter, setFilter] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<StudyItem | null>(null);

  useEffect(() => {
    void useShelf.getState().load(channelId);
  }, [channelId]);

  // só as matérias que têm alguma lousa viram filtro
  const used = useMemo(() => subjects.filter((s) => items.some((i) => i.subjectId === s.id)), [subjects, items]);
  const shown = filter ? items.filter((i) => i.subjectId === filter) : items;
  const subjectOf = (id: string | null) => subjects.find((s) => s.id === id) ?? null;

  const create = async (subjectId: string | null, title: string) => {
    setCreating(false);
    const item = await useShelf.getState().create(channelId, title, subjectId);
    if (item) useShelf.getState().show(channelId, item.id, null);
  };

  return (
    <>
      {header(
        `Estante${items.length ? ` · ${items.length}` : ''}`,
        canCreate && (
          <button onClick={() => setCreating(true)} className="flex items-center gap-1 text-[15px] font-semibold text-accent hover:opacity-80">
            <Plus size={17} strokeWidth={2.5} /> Nova lousa
          </button>
        ),
        items.length ? null : 'Lousas para desenhar, escrever e colar imagens com a galera, ao mesmo tempo. Ficam guardadas aqui e saem em PDF.',
        items.length > 0 && (
          <div className="space-y-3">
            {used.length > 1 && (
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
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
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {shown.map((item) => (
                <Card
                  key={item.id}
                  item={item}
                  subject={subjectOf(item.subjectId)}
                  now={now}
                  canEdit={item.createdBy === me || canModerate}
                  onOpen={(el) => useShelf.getState().show(channelId, item.id, el)}
                  onMore={() => setEditing(item)}
                />
              ))}
            </div>
          </div>
        ),
      )}
      {creating && <NewBoardSheet subjects={subjects} initialSubject={readStatus(channelId).subjectId} onClose={() => setCreating(false)} onCreate={create} />}
      {editing && <ItemSheet channelId={channelId} item={editing} subjects={subjects} onClose={() => setEditing(null)} />}
    </>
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
}: {
  item: StudyItem;
  subject: StudySubject | null;
  now: number;
  canEdit: boolean;
  onOpen: (el: Element) => void;
  onMore: () => void;
}) {
  return (
    <div className="group relative">
      <button onClick={(e) => onOpen(e.currentTarget.firstElementChild ?? e.currentTarget)} className="block w-full text-left transition-transform duration-200 active:scale-[0.97]">
        <div className="relative aspect-[4/3] overflow-hidden rounded-[18px] bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.06)]">
          {item.thumb ? (
            <img src={item.thumb} alt="" draggable={false} className="h-full w-full object-contain p-2" />
          ) : (
            <div className="flex h-full items-center justify-center text-neutral-300">
              <PenLine size={34} strokeWidth={1.5} />
            </div>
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
      title="Lousa"
      onClose={onClose}
      footer={
        confirm ? (
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              Voltar
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              Apagar de vez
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
        <p className="text-[15px] text-fg-muted">A lousa e as imagens dela saem da estante para todo mundo. Não dá para desfazer.</p>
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
