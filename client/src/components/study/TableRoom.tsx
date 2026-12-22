// A mesa em que estou, com jeito próprio: a call de sempre e, por cima do palco, abas com o que a mesa está usando
// (lousas e PDFs da estante). Abrir uma coisa nova (ou "Trazer a mesa") leva todo mundo de lá para ela; trocar de aba
// é só meu. Tudo sem sair da call: o "+" cria lousa, envia PDF ou pega algo da estante.
import { ArrowDownToDot, FilePlus2, FileText, PenLine, Plus, Users, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { StudyItem, StudyTab, StudyTable } from '../../../../shared/study.ts';
import { api } from '../../lib/api';
import type { Channel, Member } from '../../lib/types';
import { useApp } from '../../store/app';
import { useShelf } from '../../store/shelf';
import { EditModeMenu, canChooseEditMode, useChannelPerms } from './EditModeMenu';
import { toast } from '../../store/toast';
import { useVoice } from '../../store/voice';
import { Spinner, cx } from '../ui';
import { VoiceView } from '../VoiceView';
import { EmbeddedBoard } from './BoardView';
import { EmbeddedPdf } from './PdfView';

type View = 'people' | string;

export function TableRoom({
  channel,
  studyId,
  table,
  members,
  onBack,
}: {
  channel: Channel;
  /** a biblioteca (o canal de verdade) de onde vem a estante */
  studyId: string;
  table: StudyTable;
  members: Member[];
  onBack: () => void;
}) {
  const tabs = table.tabs;
  const [view, setView] = useState<View>(() => (table.itemId && tabs.some((t) => t.id === table.itemId) ? table.itemId : 'people'));
  const [busy, setBusy] = useState(false);

  // alguém abriu algo (ou chamou a mesa para uma aba): todo mundo da mesa vai para lá
  const seen = useRef(`${table.itemId}:${table.openedAt}`);
  useEffect(() => {
    const key = `${table.itemId}:${table.openedAt}`;
    if (key === seen.current) return;
    seen.current = key;
    if (table.itemId) setView(table.itemId);
  }, [table.itemId, table.openedAt]);
  // a aba que eu olhava foi fechada (ou o item apagado): volto para a galera
  useEffect(() => {
    if (view !== 'people' && !tabs.some((t) => t.id === view)) setView('people');
  }, [tabs, view]);

  const open = async (body: { itemId?: string; fresh?: boolean }) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api.post<{ itemId: string }>(`/study/tables/${table.id}/board`, body);
      setView(r.itemId);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  const close = async (id: string) => {
    if (view === id) {
      const i = tabs.findIndex((t) => t.id === id);
      const next = tabs[i + 1] ?? tabs[i - 1];
      setView(next ? next.id : 'people');
    }
    try {
      await api.del(`/study/tables/${table.id}/board?itemId=${encodeURIComponent(id)}`);
    } catch (err) {
      toast.error(err);
    }
  };

  // Alt + 1…9: troca de aba sem tirar a mão do teclado (1 é a galera)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || !/^Digit[1-9]$/.test(e.code)) return;
      const n = Number(e.code.slice(5));
      const target = n === 1 ? 'people' : tabs[n - 2]?.id;
      if (!target) return;
      e.preventDefault();
      setView(target);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [tabs]);

  const current = tabs.find((t) => t.id === view) ?? null;
  const content = current ? (
    current.kind === 'pdf' ? (
      <EmbeddedPdf key={current.id} itemId={current.id} members={members} onGone={() => setView('people')} />
    ) : (
      <EmbeddedBoard key={current.id} itemId={current.id} members={members} onGone={() => setView('people')} />
    )
  ) : null;

  return (
    <VoiceView
      channel={channel}
      onBack={onBack}
      workspace={{
        bar: (
          <TabBar
            studyId={studyId}
            tableId={table.id}
            subjectId={table.subjectId}
            tabs={tabs}
            view={view}
            setView={setView}
            busy={busy}
            onOpen={(body) => void open(body)}
            onClose={(id) => void close(id)}
          />
        ),
        content,
      }}
    />
  );
}

// ------------------------------------------------------------------ abas

function TabBar({
  studyId,
  tableId,
  subjectId,
  tabs,
  view,
  setView,
  busy,
  onOpen,
  onClose,
}: {
  studyId: string;
  tableId: string;
  subjectId: string | null;
  tabs: StudyTab[];
  view: View;
  setView: (v: View) => void;
  busy: boolean;
  onOpen: (body: { itemId?: string; fresh?: boolean }) => void;
  onClose: (id: string) => void;
}) {
  const people = useApp((s) => s.voiceStates[s.activeServerId ?? '']?.filter((v) => v.channelId === tableId).length ?? 0);
  const alone = useVoice((s) => (s.room ? s.room.remoteParticipants.size === 0 : true));
  const current = tabs.find((t) => t.id === view);
  // quem desenha na lousa aberta: quem criou (ou a moderação) escolhe daqui mesmo
  const me = useApp((s) => s.me?.id);
  const perms = useChannelPerms(studyId);
  const items = useShelf((s) => s.items[studyId]);
  useEffect(() => {
    if (current?.kind === 'board' && !items) void useShelf.getState().load(studyId);
  }, [current?.kind, items, studyId]);
  const board = current?.kind === 'board' ? items?.find((i) => i.id === current.id) : undefined;
  return (
    <div className="flex items-center gap-2 px-1.5">
      <div role="tablist" aria-label="O que a mesa está usando" className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
        <TabPill active={view === 'people'} onClick={() => setView('people')} hint="Alt 1" icon={<Users size={16} />} label="Galera" badge={people || undefined} />
        {tabs.map((t, i) => (
          <TabPill
            key={t.id}
            active={view === t.id}
            onClick={() => setView(t.id)}
            hint={i < 8 ? `Alt ${i + 2}` : undefined}
            icon={<KindIcon kind={t.kind} />}
            label={t.title}
            onClose={() => onClose(t.id)}
          />
        ))}
        <OpenMenu studyId={studyId} subjectId={subjectId} tabs={tabs} busy={busy} onOpen={onOpen} />
      </div>
      {board && canChooseEditMode(perms, me, board) && <EditModeMenu channelId={studyId} itemId={board.id} mode={board.editMode} onChange={() => {}} />}
      {current && !alone && (
        <button
          onClick={() => onOpen({ itemId: current.id })}
          title="Leva todo mundo da mesa para esta aba"
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-accent/12 px-3.5 text-[14px] font-semibold text-accent transition-all hover:bg-accent/18 active:scale-95"
        >
          <ArrowDownToDot size={16} />
          <span className="max-sm:hidden">Trazer a mesa</span>
        </button>
      )}
    </div>
  );
}

function KindIcon({ kind, size = 'sm' }: { kind: StudyTab['kind']; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-[22px] w-[22px] rounded-[7px]' : 'h-9 w-9 rounded-[10px]';
  return (
    <span className={cx('flex shrink-0 items-center justify-center text-white', box, kind === 'pdf' ? 'bg-[#ff6a55]' : 'bg-accent')}>
      {kind === 'pdf' ? <FileText size={size === 'sm' ? 13 : 18} /> : <PenLine size={size === 'sm' ? 13 : 18} />}
    </span>
  );
}

function TabPill({
  active,
  onClick,
  icon,
  label,
  badge,
  hint,
  onClose,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  badge?: number;
  hint?: string;
  onClose?: () => void;
}) {
  return (
    <div
      className={cx(
        'group relative flex h-10 shrink-0 items-center rounded-full transition-all',
        active ? 'bg-surface-2 text-fg shadow-[0_3px_10px_rgb(0_0_0/0.1),0_0_0_0.5px_rgb(0_0_0/0.05)]' : 'bg-surface-3/70 text-fg-muted hover:bg-surface-3 hover:text-fg',
      )}
    >
      <button
        role="tab"
        aria-selected={active}
        onClick={onClick}
        title={hint ? `${label} (${hint})` : label}
        className={cx('flex h-full items-center gap-2 pl-2 text-[14px] font-semibold active:scale-[0.97]', onClose ? 'pr-1' : 'pr-3.5')}
      >
        {icon}
        <span className="max-w-[180px] truncate">{label}</span>
        {badge !== undefined && <span className="rounded-full bg-surface-4 px-1.5 text-[11px] leading-[18px] tabular-nums">{badge}</span>}
      </button>
      {onClose && (
        <button
          onClick={onClose}
          title="Fechar na mesa (continua na estante)"
          aria-label={`Fechar ${label} na mesa`}
          className={cx(
            'mr-1.5 flex h-6 w-6 items-center justify-center rounded-full text-fg-subtle transition-opacity hover:bg-surface-4 hover:text-fg',
            active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100',
          )}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ abrir

/** O "+": lousa nova, enviar um PDF ou abrir algo que já está na estante (abre para a mesa inteira). */
function OpenMenu({
  studyId,
  subjectId,
  tabs,
  busy,
  onOpen,
}: {
  studyId: string;
  subjectId: string | null;
  tabs: StudyTab[];
  busy: boolean;
  onOpen: (body: { itemId?: string; fresh?: boolean }) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const items = useShelf((s) => s.items[studyId]);
  const uploading = useShelf((s) => s.uploading);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (open && !items) void useShelf.getState().load(studyId);
  }, [open, items, studyId]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const shelf = useMemo(() => {
    const here = new Set(tabs.map((t) => t.id));
    return (items ?? []).filter((i) => !here.has(i.id) && (!i.personal || i.shared)).sort((a, b) => b.updatedAt - a.updatedAt);
  }, [items, tabs]);
  const hasBoard = tabs.some((t) => t.kind === 'board');

  const pick = (body: { itemId?: string; fresh?: boolean }) => {
    setOpen(false);
    onOpen(body);
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setOpen(false);
    const item = await useShelf.getState().uploadPdf(studyId, f, subjectId);
    if (item) onOpen({ itemId: item.id });
  };

  return (
    <div ref={box} className="relative shrink-0">
      <button
        onClick={(e) => {
          // o menu sai da barra (que rola de lado): posição fixa, logo abaixo do botão
          const r = e.currentTarget.getBoundingClientRect();
          setPos({ left: Math.min(r.left, window.innerWidth - 328), top: r.bottom + 8 });
          setOpen((o) => !o);
        }}
        disabled={busy || !!uploading}
        aria-expanded={open}
        title="Abrir na mesa: lousa, PDF ou algo da estante"
        className={cx(
          'flex h-10 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold transition-all active:scale-95 disabled:opacity-60',
          open ? 'bg-accent text-on-accent' : 'text-accent hover:bg-accent/10',
        )}
      >
        {busy || uploading ? <Spinner size={16} /> : <Plus size={18} strokeWidth={2.4} />}
        <span className={cx(tabs.length > 0 && 'max-md:hidden')}>{uploading ? 'Enviando…' : tabs.length ? 'Abrir' : 'Abrir lousa ou PDF'}</span>
      </button>
      {open && pos && (
        <div
          className="animate-pop-in fixed z-50 origin-top-left w-[320px] overflow-hidden rounded-[18px] bg-surface-2 shadow-2xl ring-1 ring-line"
          style={{ left: Math.max(8, pos.left), top: pos.top }}
          role="menu"
        >
          <div className="grid grid-cols-2 gap-2 p-2">
            <button
              role="menuitem"
              onClick={() => pick(hasBoard ? { fresh: true } : {})}
              className="flex flex-col items-start gap-2 rounded-[14px] bg-surface-3/70 p-3 text-left transition-colors hover:bg-surface-3"
            >
              <KindIcon kind="board" size="md" />
              <span className="text-[14px] leading-tight font-semibold">{hasBoard ? 'Nova lousa' : 'Lousa da mesa'}</span>
            </button>
            <button
              role="menuitem"
              onClick={() => file.current?.click()}
              className="flex flex-col items-start gap-2 rounded-[14px] bg-surface-3/70 p-3 text-left transition-colors hover:bg-surface-3"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#ff6a55] text-white">
                <FilePlus2 size={18} />
              </span>
              <span className="text-[14px] leading-tight font-semibold">Enviar PDF</span>
            </button>
          </div>
          <div className="px-4 pt-1 pb-1.5 text-[12px] font-semibold tracking-wide text-fg-subtle uppercase">Da estante</div>
          <div className="max-h-[300px] overflow-y-auto pb-1.5">
            {!items ? (
              <div className="flex justify-center py-4">
                <Spinner size={20} />
              </div>
            ) : shelf.length === 0 ? (
              <div className="px-4 pb-3 text-[14px] text-fg-muted">Tudo da estante já está aberto aqui.</div>
            ) : (
              shelf.map((i) => <ShelfRow key={i.id} item={i} onClick={() => pick({ itemId: i.id })} />)
            )}
          </div>
        </div>
      )}
      <input ref={file} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void onFile(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
    </div>
  );
}

function ShelfRow({ item, onClick }: { item: StudyItem; onClick: () => void }) {
  return (
    <button role="menuitem" onClick={onClick} className="flex w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-surface-3">
      <span className="relative flex h-10 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-white ring-1 ring-line">
        {item.thumb ? <img src={item.thumb} alt="" className="h-full w-full object-cover object-top" /> : <KindIcon kind={item.kind} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{item.title}</span>
        <span className="block text-[12px] text-fg-subtle">{item.kind === 'pdf' ? `PDF${item.pages ? ` · ${item.pages} p.` : ''}` : item.personal ? 'Lousa pessoal' : 'Lousa'}</span>
      </span>
    </button>
  );
}
