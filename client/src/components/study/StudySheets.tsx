// Folhas da sala de estudo (sobem de baixo no celular, como no iPhone): escolher a matéria, abrir uma mesa e, para
// quem gerencia o canal, montar a lista de matérias da sala (nome, ícone e cor).
import { Check, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  MAX_SUBJECTS,
  STUDY_COLORS,
  STUDY_ICONS,
  ITEM_TITLE_MAX,
  SUBJECT_NAME_MAX,
  TABLE_NAME_MAX,
  subjectId,
  type StudyIcon,
  type StudySubject,
} from '../../../../shared/study.ts';
import { useStudy } from '../../store/study';
import { Button, Modal, cx } from '../ui';
import { SubjectIcon } from './SubjectIcon';

/** Grade de matérias, como a tela inicial do iPhone: ícone e o nome embaixo. */
export function SubjectGrid({
  subjects,
  value,
  onPick,
  allowNone,
}: {
  subjects: StudySubject[];
  value: string | null;
  onPick: (id: string | null) => void;
  allowNone?: boolean;
}) {
  const cell = (on: boolean) => cx('flex flex-col items-center gap-1.5 rounded-2xl p-2 transition-colors', on ? 'bg-accent/12' : 'hover:bg-surface-3');
  return (
    <div className="grid grid-cols-4 gap-1 sm:grid-cols-5">
      {subjects.map((s) => (
        <button key={s.id} onClick={() => onPick(s.id)} className={cell(value === s.id)} aria-pressed={value === s.id}>
          <SubjectIcon subject={s} size={52} />
          <span className="line-clamp-2 text-center text-[12px] leading-tight font-medium">{s.name}</span>
        </button>
      ))}
      {allowNone && (
        <button onClick={() => onPick(null)} className={cell(value === null)} aria-pressed={value === null}>
          <SubjectIcon size={52} />
          <span className="text-center text-[12px] leading-tight font-medium text-fg-muted">Nenhuma</span>
        </button>
      )}
    </div>
  );
}

export function SubjectPickerSheet({
  subjects,
  value,
  onPick,
  onClose,
}: {
  subjects: StudySubject[];
  value: string | null;
  onPick: (id: string | null) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Matéria" subtitle="O que você está estudando agora" onClose={onClose}>
      <SubjectGrid subjects={subjects} value={value} onPick={onPick} allowNone />
    </Modal>
  );
}

export function NewTableSheet({
  subjects,
  initialSubject,
  onCreate,
  onClose,
}: {
  subjects: StudySubject[];
  initialSubject: string | null;
  onCreate: (subjectId: string | null, name: string) => void;
  onClose: () => void;
}) {
  const [subject, setSubject] = useState<string | null>(subjects.some((s) => s.id === initialSubject) ? initialSubject : (subjects[0]?.id ?? null));
  const [name, setName] = useState('');
  const picked = subjects.find((s) => s.id === subject);
  return (
    <Modal
      title="Nova mesa"
      subtitle="Voz, câmera e tela para estudar junto. Ela some quando todo mundo sai."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => onCreate(subject, name.trim())}>Abrir e sentar</Button>
        </>
      }
    >
      <div className="space-y-4">
        <SubjectGrid subjects={subjects} value={subject} onPick={setSubject} allowNone />
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold tracking-wide text-fg-subtle uppercase">Nome (opcional)</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, TABLE_NAME_MAX))}
            placeholder={picked ? `Mesa de ${picked.name}` : 'Mesa'}
            className="h-11 w-full rounded-[12px] bg-surface-3 px-4 text-[15px] outline-none placeholder:text-fg-subtle focus:ring-2 focus:ring-accent"
          />
        </label>
      </div>
    </Modal>
  );
}

export function NewBoardSheet({
  subjects,
  initialSubject,
  onCreate,
  onClose,
}: {
  subjects: StudySubject[];
  initialSubject: string | null;
  onCreate: (subjectId: string | null, title: string) => void;
  onClose: () => void;
}) {
  const [subject, setSubject] = useState<string | null>(subjects.some((s) => s.id === initialSubject) ? initialSubject : null);
  const [title, setTitle] = useState('');
  const picked = subjects.find((s) => s.id === subject);
  return (
    <Modal
      title="Nova lousa"
      subtitle="Fica na estante da sala: dá para voltar nela depois, desenhar junto e exportar em PDF."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => onCreate(subject, title.trim())}>Criar e abrir</Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold tracking-wide text-fg-subtle uppercase">Nome</span>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value.slice(0, ITEM_TITLE_MAX))}
            onKeyDown={(e) => e.key === 'Enter' && onCreate(subject, title.trim())}
            placeholder={picked ? `${picked.name} · hoje` : 'Lousa · hoje'}
            className="h-11 w-full rounded-[12px] bg-surface-3 px-4 text-[15px] outline-none placeholder:text-fg-subtle focus:ring-2 focus:ring-accent"
          />
        </label>
        <SubjectGrid subjects={subjects} value={subject} onPick={setSubject} allowNone />
      </div>
    </Modal>
  );
}

export function SubjectsEditorSheet({ channelId, subjects: initial, onClose }: { channelId: string; subjects: StudySubject[]; onClose: () => void }) {
  const [list, setList] = useState<StudySubject[]>(initial);
  const [editing, setEditing] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const cur = editing === null ? null : list[editing];

  const patch = (i: number, p: Partial<StudySubject>) => setList((l) => l.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const add = () => {
    if (list.length >= MAX_SUBJECTS) return;
    const color = STUDY_COLORS[list.length % (STUDY_COLORS.length - 1)];
    setList((l) => [...l, { id: '', name: 'Nova matéria', icon: 'book', color }]);
    setEditing(list.length);
  };
  const save = async () => {
    setSaving(true);
    // matéria nova ganha id pelo nome (as antigas mantêm o id, e quem estava nelas continua)
    const ok = await useStudy.getState().saveSubjects(
      channelId,
      list.filter((s) => s.name.trim()).map((s) => ({ ...s, id: s.id || subjectId(s.name) })),
    );
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Modal
      title="Matérias da sala"
      subtitle="Cada uma com ícone e cor. Aparecem no status de quem senta e nas mesas."
      onClose={onClose}
      width={560}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={saving} disabled={!list.some((s) => s.name.trim())} onClick={() => void save()}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="overflow-hidden rounded-[18px] bg-surface-3 [&>*+*]:border-t [&>*+*]:border-line">
          {list.map((s, i) => (
            <div key={i} className={cx('flex items-center gap-3 px-3 py-2', editing === i && 'bg-accent/8')}>
              <button onClick={() => setEditing(editing === i ? null : i)} aria-label={`Editar ${s.name}`}>
                <SubjectIcon subject={s} size={34} />
              </button>
              <input
                value={s.name}
                onFocus={() => setEditing(i)}
                onChange={(e) => patch(i, { name: e.target.value.slice(0, SUBJECT_NAME_MAX) })}
                className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
              />
              <button
                onClick={() => {
                  setList((l) => l.filter((_, j) => j !== i));
                  setEditing(null);
                }}
                aria-label={`Tirar ${s.name}`}
                className="flex h-8 w-8 items-center justify-center rounded-full text-fg-subtle hover:bg-danger/12 hover:text-danger"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          {list.length < MAX_SUBJECTS && (
            <button onClick={add} className="flex w-full items-center gap-3 px-3 py-3 text-[15px] font-semibold text-accent hover:bg-surface-4/50">
              <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[8px] bg-accent/12">
                <Plus size={18} />
              </span>
              Adicionar matéria
            </button>
          )}
        </div>

        {cur && editing !== null && (
          <div className="space-y-3 rounded-[18px] bg-surface-3 p-4">
            <p className="text-[13px] font-semibold tracking-wide text-fg-subtle uppercase">Cor</p>
            <div className="flex flex-wrap gap-2">
              {STUDY_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => patch(editing, { color: c })}
                  aria-label={`Cor ${c}`}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-white transition-transform active:scale-90"
                  style={{
                    background: c,
                    boxShadow: cur.color === c ? `0 0 0 2px var(--color-surface-3), 0 0 0 4px ${c}` : undefined,
                  }}
                >
                  {cur.color === c && <Check size={15} strokeWidth={3} />}
                </button>
              ))}
            </div>
            <p className="pt-1 text-[13px] font-semibold tracking-wide text-fg-subtle uppercase">Ícone</p>
            <div className="grid grid-cols-7 gap-2">
              {STUDY_ICONS.map((ic: StudyIcon) => (
                <button
                  key={ic}
                  onClick={() => patch(editing, { icon: ic })}
                  aria-label={`Ícone ${ic}`}
                  className={cx(
                    'flex items-center justify-center rounded-[12px] p-1 transition-all',
                    cur.icon === ic ? 'bg-accent/15 ring-2 ring-accent' : 'hover:bg-surface-4',
                  )}
                >
                  <SubjectIcon icon={ic} color={cur.color} size={36} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
