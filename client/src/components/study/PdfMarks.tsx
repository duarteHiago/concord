// Anotações do PDF, por cima de cada página: a camada de texto (para selecionar e grifar), os grifos, os post-its e
// os marcadores. Cada anotação é de quem fez (a cor e a foto mostram de quem); a lista fica no painel "Anotações".
// Elas viajam como os elementos da lousa (board:update, versão maior vence) e ficam salvas no item.
import { TextLayer } from 'pdfjs-dist';
import { Bookmark, Download, Highlighter, StickyNote, Trash2, X } from 'lucide-react';
import { animate, motion, useMotionValue } from 'motion/react';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { reduceMotion } from '../../lib/motion';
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
  /** arrastou o próprio post-it para outro lugar da página */
  move: (mark: PdfMark, x: number, y: number) => void;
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

/** O valor depois de parar de mudar por `ms` (no zoom, redesenhar só quando o gesto termina). */
export function useSettled<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ------------------------------------------------------------------ por cima da página

/**
 * Tudo o que vai por cima do desenho de uma página: texto selecionável (transparente), grifos e post-its.
 * `data-page` marca a página para a seleção saber onde está.
 */
export function PageLayers({ doc, n, width }: { doc: PDFDocumentProxy; n: number; width: number }) {
  const api = useContext(MarksContext);
  const text = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const marks = api?.byPage.get(n);

  // a camada de texto do pdf.js: montada uma vez por página; no zoom só muda a escala (uma variável do CSS, na hora)
  // e, quando o zoom para, o pdf.js reajusta a largura de cada palavra
  const layer = useRef<{ layer: TextLayer; base: number; page: Awaited<ReturnType<PDFDocumentProxy['getPage']>> } | null>(null);
  const widthNow = useRef(width);
  widthNow.current = width;
  useLayoutEffect(() => {
    const box = text.current;
    if (!box) return;
    let dead = false;
    let made: TextLayer | null = null;
    void doc.getPage(n).then(async (page) => {
      if (dead) return;
      const base = page.getViewport({ scale: 1 }).width;
      const scale = Math.max(10, widthNow.current) / base;
      box.style.setProperty('--total-scale-factor', String(scale));
      box.replaceChildren();
      made = new TextLayer({ textContentSource: page.streamTextContent(), container: box, viewport: page.getViewport({ scale }) });
      await made.render().catch(() => {});
      if (dead) return;
      // como o leitor do pdf.js: um "fim do conteúdo" que, enquanto seleciona, cobre a página inteira (arrastar para
      // fora do texto não faz a seleção pular para o começo ou o fim)
      const end = document.createElement('div');
      end.className = 'endOfContent';
      box.append(end);
      layer.current = { layer: made, base, page };
    });
    return () => {
      dead = true;
      made?.cancel();
      layer.current = null;
    };
  }, [doc, n]);
  useLayoutEffect(() => {
    const l = layer.current;
    if (l && width >= 10) text.current?.style.setProperty('--total-scale-factor', String(width / l.base));
  }, [width]);
  const settled = useSettled(width, 220);
  useEffect(() => {
    const l = layer.current;
    if (l && settled >= 10) l.layer.update({ viewport: l.page.getViewport({ scale: settled / l.base }) });
  }, [settled]);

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
    <div ref={box} data-page={n} onClick={onClick} className={cx('absolute inset-0', api?.placing && 'cursor-crosshair')}>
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
      <div
        ref={text}
        className={cx('textLayer', api?.placing && 'pointer-events-none')}
        onPointerDown={(e) => {
          const el = e.currentTarget;
          el.classList.add('selecting');
          const up = () => {
            el.classList.remove('selecting');
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
          };
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
        }}
      />
      {marks?.some((m) => m.type === 'bookmark') && <Ribbon marks={marks.filter((m) => m.type === 'bookmark')} />}
      {marks
        ?.filter((m) => m.type === 'highlight' && m.text)
        .map((m) => <NotePin key={m.id} mark={m} />)}
      {marks
        ?.filter((m) => m.type === 'note')
        .map((m) => <Sticky key={m.id} mark={m} page={box} width={width} />)}
    </div>
  );
}

/** Inclinação de cada post-it (sempre a mesma para o mesmo, entre -5° e 5°): parece colado à mão. */
function tilt(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 100) / 100) * 10 - 5;
}

const SPRING_STICK = { type: 'spring', stiffness: 480, damping: 15, mass: 0.9 } as const;
const SPRING_SNAP = { type: 'spring', stiffness: 520, damping: 38, mass: 0.8 } as const;

/**
 * Post-it colado na página: um papelzinho com o texto, inclinado, com o canto dobrado. Quando é novo, cai e cola
 * (passa do ponto e volta, como a Oficina). Quem fez arrasta para onde quiser: levanta, endireita, a sombra cresce,
 * e ao soltar assenta no lugar. Quem está olhando vê ele deslizar até a posição nova.
 */
function Sticky({ mark, page, width }: { mark: PdfMark; page: React.RefObject<HTMLDivElement | null>; width: number }) {
  const api = useContext(MarksContext)!;
  const who = api.members.find((m) => m.id === mark.by);
  const mine = mark.by === api.me && api.canEdit;
  // do tamanho da página (no zoom cresce junto, colado no mesmo trecho)
  const size = Math.round(Math.max(70, width * 0.17));
  const angle = tilt(mark.id);
  const calm = reduceMotion();
  // novo (de agora há pouco): entra caindo e colando; o que já estava aparece parado
  const [fresh] = useState(() => Date.now() - mark.at < 4000 && !calm);
  const dx = useMotionValue(0);
  const dy = useMotionValue(0);
  const dropped = useRef(false);
  const dragging = useRef(false);
  // soltar depois de arrastar também conta como toque: o toque logo depois de um arrasto não abre o post-it
  const lastDrag = useRef(0);

  // a posição mudou: se fui eu que soltei, o arrasto vira a posição nova sem pular; se foi outra pessoa, desliza
  const pos = useRef({ x: mark.x!, y: mark.y! });
  useLayoutEffect(() => {
    const prev = pos.current;
    pos.current = { x: mark.x!, y: mark.y! };
    if (dropped.current) {
      dropped.current = false;
      dx.set(0);
      dy.set(0);
      return;
    }
    if (dragging.current || calm || !page.current || (prev.x === mark.x && prev.y === mark.y)) return;
    const r = page.current.getBoundingClientRect();
    dx.set((prev.x - mark.x!) * r.width);
    dy.set((prev.y - mark.y!) * r.height);
    void animate(dx, 0, SPRING_SNAP);
    void animate(dy, 0, SPRING_SNAP);
  }, [mark.x, mark.y, page, dx, dy, calm]);

  return (
    <motion.button
      type="button"
      drag={mine}
      dragConstraints={page}
      dragElastic={0.08}
      dragMomentum={false}
      onDragStart={() => (dragging.current = true)}
      onDragEnd={(_, info) => {
        dragging.current = false;
        lastDrag.current = Date.now();
        const r = page.current?.getBoundingClientRect();
        if (!r || (Math.abs(info.offset.x) < 3 && Math.abs(info.offset.y) < 3)) return;
        const x = Math.min(0.98, Math.max(0.02, mark.x! + dx.get() / r.width));
        const y = Math.min(0.98, Math.max(0.02, mark.y! + dy.get() / r.height));
        dropped.current = true;
        api.move(mark, +x.toFixed(4), +y.toFixed(4));
      }}
      onTap={() => !dragging.current && Date.now() - lastDrag.current > 300 && api.open(mark)}
      onClick={(e) => e.stopPropagation()}
      title={`${who ? memberName(who) : 'Alguém'}: ${mark.text || 'post-it'}`}
      className={cx('absolute z-10 touch-none text-left select-none', mine ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer')}
      style={{ left: `${mark.x! * 100}%`, top: `${mark.y! * 100}%`, width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2, x: dx, y: dy }}
      initial={fresh ? { opacity: 0, scale: 1.5, rotate: angle + 14, y: -40 } : false}
      animate={{ opacity: 1, scale: 1, rotate: angle, y: 0 }}
      transition={SPRING_STICK}
      whileHover={{ scale: 1.04, rotate: angle * 0.6, transition: SPRING_SNAP }}
      whileTap={mine ? { scale: 1.08 } : { scale: 0.97 }}
      whileDrag={{ scale: 1.12, rotate: 0, zIndex: 40, transition: SPRING_SNAP }}
    >
      {/* sombra: cresce quando o papel sai da página (arrastando ou caindo) */}
      <motion.span
        aria-hidden
        className="absolute inset-0 rounded-[3px]"
        initial={fresh ? { boxShadow: '0 30px 40px rgb(0 0 0 / 0.35)' } : false}
        animate={{ boxShadow: '0 3px 6px rgb(0 0 0 / 0.18), 0 10px 18px -8px rgb(0 0 0 / 0.25)' }}
        whileDrag={{ boxShadow: '0 22px 34px rgb(0 0 0 / 0.32)' }}
        transition={SPRING_SNAP}
      />
      <span
        className="absolute inset-0 overflow-hidden rounded-[3px] [clip-path:polygon(0_0,100%_0,100%_82%,82%_100%,0_100%)]"
        style={{ background: `linear-gradient(170deg, color-mix(in srgb, ${mark.color} 80%, white), ${mark.color})` }}
      >
        {/* fita adesiva no alto */}
        <span className="absolute top-0 left-0 h-[14%] w-full bg-black/[0.06]" />
        <span
          className="absolute inset-0 px-[9%] pt-[18%] pb-[12%] leading-snug font-medium break-words whitespace-pre-wrap text-neutral-800"
          style={{ fontSize: Math.max(9, size * 0.095) }}
        >
          <span className="line-clamp-6">{mark.text || <span className="text-neutral-700/50 italic">vazio</span>}</span>
        </span>
      </span>
      {/* canto dobrado */}
      <span
        aria-hidden
        className="absolute right-0 bottom-0 h-[18%] w-[18%] rounded-tl-[3px] [clip-path:polygon(0_0,100%_0,0_100%)]"
        style={{ background: `color-mix(in srgb, ${mark.color} 70%, black 18%)` }}
      />
      {who && (
        <span className="absolute -bottom-2 -left-2 rounded-full ring-2 ring-white">
          <Avatar name={memberName(who)} color={who.avatarColor} src={who.avatarUrl} size={Math.max(16, size * 0.17)} />
        </span>
      )}
    </motion.button>
  );
}

/** O balãozinho do comentário de um grifo, no fim dele. */
function NotePin({ mark }: { mark: PdfMark }) {
  const api = useContext(MarksContext)!;
  const who = api.members.find((m) => m.id === mark.by);
  const last = mark.rects![mark.rects!.length - 1];
  const x = Math.min(0.96, last.x + last.w);
  const y = last.y - 0.01;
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
