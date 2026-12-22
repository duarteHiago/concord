// Anotações do PDF, por cima de cada página: a camada de texto (para selecionar e grifar), os grifos, os post-its e
// os marcadores. Cada anotação é de quem fez (a cor e a foto mostram de quem); a lista fica no painel "Anotações".
// Elas viajam como os elementos da lousa (board:update, versão maior vence) e ficam salvas no item.
import { TextLayer } from 'pdfjs-dist';
import { Bookmark, Download, Highlighter, StickyNote, Trash2, X } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MARK_COLORS, MARK_TEXT_MAX, type MarkRect, type PdfMark } from '../../../../shared/study.ts';
import type { PDFDocumentProxy } from '../../lib/pdf';
import { memberName, type Member } from '../../lib/types';
import { Avatar, Button, Modal, cx } from '../ui';

export interface MarksApi {
  me: string | undefined;
  members: Member[];
  canEdit: boolean;
  canModerate: boolean;
  byPage: Map<number, PdfMark[]>;
  /** clicar na página põe um post-it ali */
  placing: boolean;
  place: (page: number, x: number, y: number) => void;
  open: (mark: PdfMark) => void;
}

export const MarksContext = createContext<MarksApi | null>(null);

export const newId = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
export const nonce = () => Math.floor(Math.random() * 2 ** 31);

export function ago(t: number) {
  const min = Math.floor((Date.now() - t) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  return new Date(t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
}

// ------------------------------------------------------------------ por cima da página

/**
 * Tudo o que vai por cima do desenho de uma página: texto selecionável (transparente), grifos e post-its.
 * `data-page` marca a página para a seleção saber onde está.
 */
export function PageLayers({ doc, n, width }: { doc: PDFDocumentProxy; n: number; width: number }) {
  const api = useContext(MarksContext);
  const text = useRef<HTMLDivElement>(null);
  const marks = api?.byPage.get(n);

  // a camada de texto do pdf.js, na mesma escala do desenho
  useLayoutEffect(() => {
    const box = text.current;
    if (!box || width < 10) return;
    let layer: TextLayer | null = null;
    let dead = false;
    void doc.getPage(n).then(async (page) => {
      if (dead) return;
      const base = page.getViewport({ scale: 1 });
      const scale = width / base.width;
      box.style.setProperty('--total-scale-factor', String(scale));
      box.replaceChildren();
      layer = new TextLayer({ textContentSource: page.streamTextContent(), container: box, viewport: page.getViewport({ scale }) });
      await layer.render().catch(() => {});
    });
    return () => {
      dead = true;
      layer?.cancel();
    };
  }, [doc, n, width]);

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!api) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (api.placing) return api.place(n, Math.min(0.97, x), Math.min(0.97, y));
    // tocou num grifo (sem selecionar texto): abre o grifo
    if (!window.getSelection()?.isCollapsed) return;
    const hit = marks?.find((m) => m.type === 'highlight' && m.rects?.some((q) => x >= q.x && x <= q.x + q.w && y >= q.y - 0.004 && y <= q.y + q.h + 0.004));
    if (hit) api.open(hit);
  };

  return (
    <div data-page={n} onClick={onClick} className={cx('absolute inset-0', api?.placing && 'cursor-crosshair')}>
      {/* grifos por baixo do texto (que é transparente), com a cor misturada ao papel como marca-texto */}
      <div className="pointer-events-none absolute inset-0 mix-blend-multiply">
        {marks
          ?.filter((m) => m.type === 'highlight')
          .flatMap((m) =>
            (m.rects ?? []).map((q, i) => (
              <div
                key={`${m.id}-${i}`}
                className="absolute rounded-[2px]"
                style={{ left: `${q.x * 100}%`, top: `${q.y * 100}%`, width: `${q.w * 100}%`, height: `${q.h * 100}%`, background: m.color, opacity: 0.45 }}
              />
            )),
          )}
      </div>
      <div ref={text} className={cx('textLayer', api?.placing && 'pointer-events-none')} />
      {marks?.some((m) => m.type === 'bookmark') && <Ribbon marks={marks.filter((m) => m.type === 'bookmark')} />}
      {marks
        ?.filter((m) => m.type === 'note' || (m.type === 'highlight' && m.text))
        .map((m) => <NotePin key={m.id} mark={m} />)}
    </div>
  );
}

/** Post-it na página (ou o balãozinho do comentário de um grifo, no fim dele). */
function NotePin({ mark }: { mark: PdfMark }) {
  const api = useContext(MarksContext)!;
  const who = api.members.find((m) => m.id === mark.by);
  const last = mark.rects?.[mark.rects.length - 1];
  const x = mark.type === 'note' ? mark.x! : Math.min(0.96, last!.x + last!.w);
  const y = mark.type === 'note' ? mark.y! : last!.y - 0.01;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        api.open(mark);
      }}
      title={`${who ? memberName(who) : 'Alguém'}: ${mark.text || 'post-it'}`}
      className="group absolute z-10 -translate-x-1/2 -translate-y-1/2 transition-transform hover:scale-110 active:scale-95"
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
    >
      <span
        className="flex h-7 w-7 rotate-[-4deg] items-center justify-center rounded-[6px] shadow-[0_2px_6px_rgb(0_0_0/0.25)]"
        style={{ background: mark.color }}
      >
        <StickyNote size={15} className="text-black/55" />
      </span>
      {who && (
        <span className="absolute -right-2 -bottom-2 rounded-full ring-2 ring-white">
          <Avatar name={memberName(who)} color={who.avatarColor} src={who.avatarUrl} size={16} />
        </span>
      )}
    </button>
  );
}

/** Fitinha de marcador no canto da página, com as fotos de quem marcou. */
function Ribbon({ marks }: { marks: PdfMark[] }) {
  const api = useContext(MarksContext)!;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        api.open(marks[0]);
      }}
      title="Página marcada"
      className="absolute top-0 right-6 z-10 flex flex-col items-center"
    >
      <span className="flex h-9 w-6 items-start justify-center pt-1.5 text-white shadow-md [clip-path:polygon(0_0,100%_0,100%_100%,50%_78%,0_100%)]" style={{ background: marks[0].color }}>
        <Bookmark size={12} fill="currentColor" />
      </span>
    </button>
  );
}

// ------------------------------------------------------------------ seleção → grifo

/** Os retângulos do trecho selecionado dentro da página, em fração dela, juntando os pedaços da mesma linha. */
export function rectsOf(range: Range, pageEl: Element): MarkRect[] {
  const box = pageEl.getBoundingClientRect();
  const raw = [...range.getClientRects()]
    .map((r) => ({ x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height }))
    .filter((r) => r.w > 1 && r.h > 2 && r.x + r.w > 0 && r.y + r.h > 0 && r.x < box.width && r.y < box.height)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { x: number; y: number; w: number; h: number }[] = [];
  for (const r of raw) {
    const line = lines.find((l) => Math.abs(l.y + l.h / 2 - (r.y + r.h / 2)) < Math.min(l.h, r.h) * 0.5);
    if (line) {
      const x2 = Math.max(line.x + line.w, r.x + r.w);
      const y2 = Math.max(line.y + line.h, r.y + r.h);
      line.x = Math.min(line.x, r.x);
      line.y = Math.min(line.y, r.y);
      line.w = x2 - line.x;
      line.h = y2 - line.y;
    } else lines.push({ ...r });
  }
  const f = (v: number) => Math.min(1, Math.max(0, +v.toFixed(4)));
  return lines.slice(0, 80).map((l) => ({ x: f(l.x / box.width), y: f(l.y / box.height), w: f(l.w / box.width), h: f(l.h / box.height) })).filter((l) => l.w > 0 && l.h > 0);
}

/** A barrinha que aparece em cima do texto selecionado: as cores do marca-texto e o post-it. */
export function SelectionBar({ at, onPick, onNote, onClose }: { at: { x: number; y: number }; onPick: (color: string) => void; onNote: () => void; onClose: () => void }) {
  return (
    <div
      className="fixed z-[80] flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-full bg-neutral-900/95 p-1.5 text-white shadow-xl backdrop-blur"
      style={{ left: Math.min(window.innerWidth - 150, Math.max(150, at.x)), top: Math.max(70, at.y - 10) }}
      onPointerDown={(e) => e.preventDefault()}
    >
      <Highlighter size={16} className="mx-1.5 text-white/70" />
      {MARK_COLORS.slice(0, 4).map((c) => (
        <button key={c} onClick={() => onPick(c)} aria-label="Grifar" title="Grifar" className="h-7 w-7 rounded-full ring-2 ring-white/20 transition-transform hover:scale-110" style={{ background: c }} />
      ))}
      <span className="mx-1 h-5 w-px bg-white/20" />
      <button onClick={onNote} className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold hover:bg-white/10">
        <StickyNote size={14} /> Comentar
      </button>
      <button onClick={onClose} aria-label="Fechar" className="flex h-7 w-7 items-center justify-center rounded-full text-white/60 hover:bg-white/10">
        <X size={14} />
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ uma anotação

const LABEL = { highlight: 'Grifo', note: 'Post-it', bookmark: 'Marcador' } as const;

/** Tocar numa anotação: de quem é, o trecho, o comentário (editável por quem fez), a cor e apagar. */
export function MarkSheet({ mark, onSave, onDelete, onClose }: { mark: PdfMark; onSave: (m: PdfMark) => void; onDelete: () => void; onClose: () => void }) {
  const api = useContext(MarksContext)!;
  const mine = mark.by === api.me;
  const who = api.members.find((m) => m.id === mark.by);
  const [text, setText] = useState(mark.text ?? '');
  const [color, setColor] = useState(mark.color);
  const editable = mine && api.canEdit && mark.type !== 'bookmark';
  const dirty = text !== (mark.text ?? '') || color !== mark.color;
  const close = () => {
    if (editable && dirty) onSave({ ...mark, text: text.trim(), color });
    onClose();
  };
  return (
    <Modal onClose={close} width={420} title={LABEL[mark.type]} subtitle={`Página ${mark.page}`}>
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          {who && <Avatar name={memberName(who)} color={who.avatarColor} src={who.avatarUrl} size={32} />}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold">{mine ? 'Você' : who ? memberName(who) : 'Alguém'}</div>
            <div className="text-[13px] text-fg-subtle">{ago(mark.at)}</div>
          </div>
        </div>
        {mark.excerpt && (
          <blockquote className="rounded-[12px] border-l-4 bg-surface-3 px-3 py-2 text-[15px] leading-snug" style={{ borderColor: color }}>
            {mark.excerpt}
          </blockquote>
        )}
        {editable ? (
          <>
            <textarea
              autoFocus={mark.type === 'note' && !mark.text}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, MARK_TEXT_MAX))}
              placeholder={mark.type === 'note' ? 'Escreva no post-it…' : 'Comentar este trecho…'}
              rows={4}
              className="w-full resize-none rounded-[12px] p-3 text-[15px] text-neutral-900 shadow-inner outline-none placeholder:text-neutral-600/60"
              style={{ background: `color-mix(in srgb, ${color} 55%, white)` }}
            />
            <div className="flex items-center gap-2">
              {MARK_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  aria-label="Cor"
                  className={cx('h-8 w-8 rounded-full transition-transform hover:scale-110', c === color && 'ring-[3px] ring-accent ring-offset-2 ring-offset-surface-2')}
                  style={{ background: c }}
                />
              ))}
            </div>
          </>
        ) : (
          mark.text && (
            <p className="rounded-[12px] p-3 text-[15px] whitespace-pre-wrap text-neutral-900" style={{ background: `color-mix(in srgb, ${mark.color} 55%, white)` }}>
              {mark.text}
            </p>
          )
        )}
        <div className="flex items-center gap-2 pt-1">
          {(mine || api.canModerate) && (
            <button onClick={onDelete} className="flex items-center gap-1.5 text-[15px] font-semibold text-danger hover:opacity-80">
              <Trash2 size={16} /> Apagar
            </button>
          )}
          <Button className="ml-auto" onClick={close}>
            {editable && dirty ? 'Salvar' : 'Fechar'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ painel

/**
 * Todas as anotações do PDF, por página, com filtro por pessoa ("Grifos de"): esconder alguém tira as marcas dela
 * das páginas também. Tocar leva à página. No fim, baixar o PDF com as anotações desenhadas.
 */
export function NotesPanel({
  marks,
  hidden,
  setHidden,
  onJump,
  onExport,
  exporting,
  onClose,
}: {
  marks: PdfMark[];
  hidden: Set<string>;
  setHidden: (s: Set<string>) => void;
  onJump: (m: PdfMark) => void;
  onExport: () => void;
  exporting: boolean;
  onClose: () => void;
}) {
  const api = useContext(MarksContext)!;
  const authors = useMemo(() => [...new Set(marks.map((m) => m.by))], [marks]);
  const shown = marks.filter((m) => !hidden.has(m.by)).sort((a, b) => a.page - b.page || a.at - b.at);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const toggle = (id: string) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setHidden(next);
  };
  return (
    <aside className="pdf-panel absolute inset-y-0 right-0 z-30 flex w-full flex-col border-l border-line bg-surface-2/95 shadow-2xl backdrop-blur-xl sm:w-[360px]">
      <div className="flex h-14 shrink-0 items-center gap-2 px-4">
        <h2 className="flex-1 text-[20px] font-bold tracking-tight">Anotações</h2>
        <button onClick={onClose} aria-label="Fechar" className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-3 text-fg-muted hover:text-fg">
          <X size={18} />
        </button>
      </div>
      {authors.length > 1 && (
        <div className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-3">
          {authors.map((id) => {
            const who = api.members.find((m) => m.id === id);
            const on = !hidden.has(id);
            return (
              <button
                key={id}
                onClick={() => toggle(id)}
                aria-pressed={on}
                className={cx('flex h-8 shrink-0 items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-[13px] font-semibold transition-all', on ? 'bg-fg text-surface-1' : 'bg-surface-3 text-fg-subtle line-through')}
              >
                {who && <Avatar name={memberName(who)} color={who.avatarColor} src={who.avatarUrl} size={22} />}
                {id === api.me ? 'Você' : who ? memberName(who).split(' ')[0] : 'Alguém'}
              </button>
            );
          })}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {shown.length ? (
          shown.map((m, i) => {
            const who = api.members.find((x) => x.id === m.by);
            const head = i === 0 || shown[i - 1].page !== m.page;
            return (
              <div key={m.id}>
                {head && <div className="px-2 pt-3 pb-1 text-[12px] font-semibold tracking-wide text-fg-subtle uppercase">Página {m.page}</div>}
                <button onClick={() => onJump(m)} className="flex w-full gap-3 rounded-[14px] p-2 text-left hover:bg-surface-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-black/60" style={{ background: m.color }}>
                    {m.type === 'highlight' ? <Highlighter size={15} /> : m.type === 'note' ? <StickyNote size={15} /> : <Bookmark size={15} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    {m.excerpt && <span className="line-clamp-2 text-[14px] leading-snug">“{m.excerpt}”</span>}
                    {m.text && <span className={cx('line-clamp-3 text-[14px] leading-snug', m.excerpt && 'mt-0.5 text-fg-muted')}>{m.text}</span>}
                    {m.type === 'bookmark' && <span className="text-[14px]">Página marcada</span>}
                    {m.type === 'note' && !m.text && <span className="text-[14px] text-fg-subtle">Post-it vazio</span>}
                    <span className="mt-1 flex items-center gap-1.5 text-[12px] text-fg-subtle">
                      {who && <Avatar name={memberName(who)} color={who.avatarColor} src={who.avatarUrl} size={16} />}
                      {m.by === api.me ? 'Você' : who ? memberName(who).split(' ')[0] : 'Alguém'} · {ago(m.at)}
                    </span>
                  </span>
                </button>
              </div>
            );
          })
        ) : (
          <div className="flex flex-col items-center gap-2 px-6 pt-16 text-center text-fg-subtle">
            <Highlighter size={34} strokeWidth={1.5} />
            <div className="text-[15px] font-semibold text-fg-muted">Nada anotado ainda</div>
            <div className="text-[14px]">Selecione um trecho para grifar ou comentar, ou use o post-it e o marcador lá embaixo.</div>
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button variant="secondary" className="h-11 w-full rounded-full" loading={exporting} disabled={!shown.length} onClick={onExport}>
          <Download size={17} /> Baixar com as anotações
        </Button>
      </div>
    </aside>
  );
}
