// Leitor de PDF da estante, para ler junto: em cascata (rolando, páginas desenhadas só perto da tela) ou como livro
// (duas páginas, virada animada ou não). Cada um vê em que página a galera está (fotos na barra de progresso e no
// canto de cada página) e pode "Seguir" alguém. A página de cada um vai pelo socket (pdf:page) e some quando sai.
import './pdf.css';
import { Bookmark, ChevronLeft, ChevronRight, Highlighter, ListTree, Minus, Plus, StickyNote } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MARK_COLORS, newerElement, type PdfMark, type StudyItem } from '../../../../shared/study.ts';
import { openPdf, renderPage, type PDFDocumentProxy } from '../../lib/pdf';
import { getSocket } from '../../lib/socket';
import { memberName, type Member } from '../../lib/types';
import { useApp } from '../../store/app';
import { toast } from '../../store/toast';
import { Avatar, Spinner, cx } from '../ui';
import { MarkSheet, MarksContext, NotesPanel, PageLayers, SelectionBar, newId, nonce, rectsOf, useSettled, type MarksApi } from './PdfMarks';
import type { ReadMode } from './PdfView';

interface Selected {
  at: { x: number; y: number };
  page: number;
  rects: PdfMark['rects'];
  excerpt: string;
}

interface OpenAck {
  ok: boolean;
  error?: string;
  item?: StudyItem;
  viewers?: string[];
  pages?: Record<string, number>;
  elements?: PdfMark[];
  canEdit?: boolean;
  canModerate?: boolean;
}

function emitAck<T>(event: string, data: unknown): Promise<T> {
  const socket = getSocket();
  if (!socket?.connected) return Promise.resolve({ ok: false, error: 'Sem conexão. Tente de novo em instantes.' } as T);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'O servidor não respondeu. Tente de novo.' } as T), 10_000);
    socket.emit(event, data, (r: T) => {
      clearTimeout(timer);
      resolve(r);
    });
  });
}

const FLIP_MS = 620;
const GAP = 16;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, +z.toFixed(3)));

export default function PdfReader({
  itemId,
  members,
  mode,
  animate,
  following,
  onFollow,
  onItem,
  onViewers,
  onPages,
  pages,
  onGone,
}: {
  itemId: string;
  members: Member[];
  mode: ReadMode;
  animate: boolean;
  following: string | null;
  onFollow: (id: string | null) => void;
  onItem: (item: StudyItem) => void;
  onViewers: (ids: string[]) => void;
  onPages: (p: Record<string, number>) => void;
  pages: Record<string, number>;
  onGone: () => void;
}) {
  const me = useApp((s) => s.me?.id);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const total = doc?.numPages ?? 0;
  const cb = useRef({ onItem, onViewers, onPages, onGone });
  cb.current = { onItem, onViewers, onPages, onGone };

  // ---- anotações ----
  const [marks, setMarks] = useState<Record<string, PdfMark>>({});
  const [perm, setPerm] = useState({ edit: false, moderate: false });
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [title, setTitle] = useState('PDF');
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [placing, setPlacing] = useState(false);
  const [panel, setPanel] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [sel, setSel] = useState<Selected | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /** marca-texto na mão (a cor): arrastar sobre o texto já grifa, sem a barrinha */
  const [marker, setMarker] = useState<string | null>(null);
  const markerRef = useRef(marker);
  markerRef.current = marker;

  // ---- zoom (o mesmo na cascata e no livro) ----
  const [zoom, setZoom] = useState(1);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  const merge = useCallback((list: PdfMark[]) => {
    setMarks((cur) => {
      let next = cur;
      for (const m of list) {
        if (!newerElement(cur[m.id], m)) continue;
        if (next === cur) next = { ...cur };
        next[m.id] = m;
      }
      return next;
    });
  }, []);

  /** cria ou muda uma anotação: aqui na hora, e para a galera pelo socket */
  const put = useCallback(
    (m: PdfMark) => {
      const next = { ...m, version: m.version + 1, versionNonce: nonce(), at: m.at || Date.now(), by: m.by || me || '' };
      merge([next]);
      void emitAck<{ ok: boolean; error?: string }>('board:update', { itemId, elements: [next] }).then((r) => {
        if (!r.ok) toast.error(r.error ?? 'A anotação não foi salva');
      });
      return next;
    },
    [itemId, merge, me],
  );
  const fresh = (p: Partial<PdfMark> & Pick<PdfMark, 'type' | 'page'>): PdfMark => ({
    id: newId(),
    version: 0,
    versionNonce: 0,
    isDeleted: false,
    by: me ?? '',
    at: Date.now(),
    color: MARK_COLORS[0],
    ...p,
  });

  const visible = useMemo(() => Object.values(marks).filter((m) => !m.isDeleted), [marks]);
  const marksByPage = useMemo(() => {
    const m = new Map<number, PdfMark[]>();
    for (const x of visible) if (!hidden.has(x.by)) m.set(x.page, [...(m.get(x.page) ?? []), x]);
    return m;
  }, [visible, hidden]);
  const opened = openId ? marks[openId] : undefined;

  const marksApi: MarksApi = {
    me,
    members,
    canEdit: perm.edit,
    canModerate: perm.moderate,
    byPage: marksByPage,
    placing,
    place: (pg, x, y) => {
      setPlacing(false);
      const m = put(fresh({ type: 'note', page: pg, x, y, text: '' }));
      // primeiro o post-it cai e cola na página; depois abre para escrever
      window.setTimeout(() => setOpenId(m.id), 650);
    },
    open: (m) => setOpenId(m.id),
    move: (m, x, y) => void put({ ...m, x, y }),
  };

  // texto selecionado numa página: aparece a barrinha de grifar
  useEffect(() => {
    if (!perm.edit) return;
    const check = () =>
      window.setTimeout(() => {
        const s = window.getSelection();
        if (!s || s.isCollapsed || !s.rangeCount) return setSel(null);
        const range = s.getRangeAt(0);
        const node = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
        const pageEl = node?.closest('[data-page]');
        if (!pageEl || !root.current?.contains(pageEl)) return setSel(null);
        const rects = rectsOf(range, pageEl);
        const excerpt = s.toString().replace(/\s+/g, ' ').trim();
        if (!rects.length || !excerpt) return setSel(null);
        const b = range.getBoundingClientRect();
        const found = { at: { x: b.left + b.width / 2, y: b.top }, page: Number(pageEl.getAttribute('data-page')), rects, excerpt };
        if (markerRef.current) return addHighlight.current(found, markerRef.current, false);
        setSel(found);
      }, 10);
    document.addEventListener('mouseup', check);
    document.addEventListener('touchend', check);
    document.addEventListener('keyup', check);
    return () => {
      document.removeEventListener('mouseup', check);
      document.removeEventListener('touchend', check);
      document.removeEventListener('keyup', check);
    };
  }, [perm.edit]);

  const addHighlight = useRef((s: Selected, color: string, comment: boolean) => {});
  addHighlight.current = (s, color, comment) => {
    const m = put(fresh({ type: 'highlight', page: s.page, rects: s.rects, excerpt: s.excerpt.slice(0, 600), color, text: '' }));
    window.getSelection()?.removeAllRanges();
    setSel(null);
    if (comment) setOpenId(m.id);
  };
  const highlight = (color: string, comment: boolean) => sel && addHighlight.current(sel, color, comment);

  // Ctrl + roda (ou pinça no touchpad) dá zoom em volta do ponteiro; Ctrl + / Ctrl - / Ctrl 0 também. Fica com o
  // gesto só aqui dentro: não amplia o app inteiro.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      anchor.current = { x: e.clientX, y: e.clientY };
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setZoom((z) => clampZoom(z * Math.exp(-dy * 0.0012)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [doc]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+') setZoom((z) => clampZoom(z * 1.2));
      else if (e.key === '-') setZoom((z) => clampZoom(z / 1.2));
      else if (e.key === '0') setZoom(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const toggleBookmark = () => {
    const mine = visible.find((m) => m.type === 'bookmark' && m.page === page && m.by === me);
    if (mine) put({ ...mine, isDeleted: true });
    else put(fresh({ type: 'bookmark', page, color: MARK_COLORS[3] }));
  };

  const exportPdf = async () => {
    if (!fileUrl) return;
    setExporting(true);
    try {
      const { exportAnnotated } = await import('../../lib/pdfExport');
      const list = visible.filter((m) => !hidden.has(m.by));
      const blob = await exportAnnotated(fileUrl, list, (id) => {
        const who = members.find((m) => m.id === id);
        return who ? memberName(who) : 'Alguém';
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${title} (anotado).pdf`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch {
      toast.error('Não deu para gerar o PDF com as anotações');
    } finally {
      setExporting(false);
    }
  };

  // abre: entra na sala do PDF, pega o endereço do arquivo e quem já está lendo
  useEffect(() => {
    let dead = false;
    let loaded: PDFDocumentProxy | null = null;
    const socket = getSocket();
    void emitAck<OpenAck>('board:open', { itemId }).then(async (r) => {
      if (dead) return;
      if (!r.ok || !r.item?.fileUrl) {
        setError(r.error ?? 'Este PDF não abriu.');
        return;
      }
      cb.current.onItem(r.item);
      cb.current.onViewers(r.viewers ?? []);
      cb.current.onPages(r.pages ?? {});
      setFileUrl(r.item.fileUrl);
      setTitle(r.item.title);
      setPerm({ edit: !!r.canEdit, moderate: !!r.canModerate });
      setMarks(Object.fromEntries((r.elements ?? []).map((m) => [m.id, m])));
      try {
        loaded = await openPdf(r.item.fileUrl);
        if (dead) return void loaded.destroy();
        const first = (await loaded.getPage(1)).getViewport({ scale: 1 });
        setRatio(first.height / first.width);
        setDoc(loaded);
      } catch {
        if (!dead) setError('Não deu para abrir este PDF.');
      }
    });
    const onViewersEv = (d: { itemId: string; userIds: string[] }) => d.itemId === itemId && cb.current.onViewers(d.userIds);
    const onPagesEv = (d: { itemId: string; pages: Record<string, number> }) => d.itemId === itemId && cb.current.onPages(d.pages);
    const onUpdate = (d: { itemId: string; elements: PdfMark[] }) => d.itemId === itemId && merge(d.elements);
    const onGoneEv = (d: { itemId: string; message?: string }) => {
      if (d.itemId !== itemId) return;
      toast.info(d.message ?? 'Este PDF foi apagado.');
      cb.current.onGone();
    };
    const onReconnect = () => {
      void emitAck<OpenAck>('board:open', { itemId }).then((r) => {
        if (!r.ok) return;
        cb.current.onViewers(r.viewers ?? []);
        cb.current.onPages(r.pages ?? {});
        merge(r.elements ?? []);
        sent.current = 0;
      });
    };
    socket?.on('board:viewers', onViewersEv);
    socket?.on('pdf:pages', onPagesEv);
    socket?.on('board:update', onUpdate);
    socket?.on('board:gone', onGoneEv);
    socket?.io.on('reconnect', onReconnect);
    return () => {
      dead = true;
      socket?.off('board:viewers', onViewersEv);
      socket?.off('pdf:pages', onPagesEv);
      socket?.off('board:update', onUpdate);
      socket?.off('board:gone', onGoneEv);
      socket?.io.off('reconnect', onReconnect);
      socket?.emit('board:close', { itemId });
      void loaded?.destroy();
    };
  }, [itemId, merge]);

  // a minha página vai para a galera (quando para de mudar)
  const sent = useRef(0);
  useEffect(() => {
    if (!doc || page === sent.current) return;
    const t = window.setTimeout(() => {
      sent.current = page;
      getSocket()?.emit('pdf:page', { itemId, page });
    }, 250);
    return () => window.clearTimeout(t);
  }, [doc, page, itemId]);

  // seguindo alguém: vou para a página da pessoa sempre que ela muda
  const jump = useRef<(n: number) => void>(() => {});
  const target = following ? pages[following] : undefined;
  useEffect(() => {
    if (target && doc) jump.current(Math.min(Math.max(1, target), doc.numPages));
  }, [target, doc]);

  // outras pessoas, por página
  const byPage = useMemo(() => {
    const m = new Map<number, Member[]>();
    for (const [id, p] of Object.entries(pages)) {
      if (id === me) continue;
      const who = members.find((x) => x.id === id);
      if (who) m.set(p, [...(m.get(p) ?? []), who]);
    }
    return m;
  }, [pages, members, me]);

  const stopFollow = useCallback(() => following && onFollow(null), [following, onFollow]);

  if (error)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <div className="text-[17px] font-semibold">{error}</div>
        <button onClick={onGone} className="text-[15px] font-medium text-accent">
          Voltar para a Estante
        </button>
      </div>
    );
  if (!doc)
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner size={32} />
      </div>
    );

  const myBookmark = visible.some((m) => m.type === 'bookmark' && m.page === page && m.by === me);
  const view = { doc, ratio, page, onPage: setPage, jump, byPage, onManual: stopFollow, zoom, anchor, marker: !!marker };
  return (
    <MarksContext.Provider value={marksApi}>
    <div ref={root} className="flex h-full flex-col">
      <div ref={stage} className="relative min-h-0 flex-1" style={{ ['--marker' as string]: marker ?? undefined }}>
        {placing && (
          <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-fg px-4 py-2 text-[14px] font-semibold text-surface-1 shadow-lg">
            Toque na página para colar o post-it
          </div>
        )}
        {panel && (
          <NotesPanel
            marks={visible}
            hidden={hidden}
            setHidden={setHidden}
            exporting={exporting}
            onExport={() => void exportPdf()}
            onClose={() => setPanel(false)}
            onJump={(m) => {
              stopFollow();
              jump.current(m.page);
              if (window.innerWidth < 640) setPanel(false);
            }}
          />
        )}
        {mode === 'scroll' ? (
          <Cascade {...view} />
        ) : (
          <Book {...view} animate={animate} />
        )}
        {marker && (
          <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-surface-2/95 py-1.5 pr-1.5 pl-4 shadow-lg ring-1 ring-line backdrop-blur max-sm:bottom-16">
            <span className="text-[13px] font-medium whitespace-nowrap text-fg-muted max-sm:hidden">Passe sobre o texto para grifar</span>
            <div className="flex items-center gap-1">
              {MARK_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setMarker(c)}
                  aria-label="Cor do marca-texto"
                  aria-pressed={marker === c}
                  className={cx('h-7 w-7 rounded-full transition-transform active:scale-90', marker === c ? 'scale-110 ring-2 ring-fg ring-offset-2 ring-offset-surface-2' : 'hover:scale-110')}
                  style={{ background: c }}
                />
              ))}
            </div>
            <button onClick={() => setMarker(null)} className="rounded-full px-3 py-1 text-[13px] font-semibold text-accent hover:bg-surface-3">
              Pronto
            </button>
          </div>
        )}
        <div className="absolute right-3 bottom-3 z-10 flex items-center rounded-full bg-surface-2/90 shadow-md ring-1 ring-line backdrop-blur">
          <button onClick={() => setZoom((z) => clampZoom(z / 1.2))} disabled={zoom <= ZOOM_MIN} title="Diminuir (Ctrl -)" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-surface-3 disabled:opacity-40">
            <Minus size={16} />
          </button>
          <button onClick={() => setZoom(1)} title="Tamanho da tela (Ctrl 0) · Ctrl + roda do mouse amplia onde está o ponteiro" className="min-w-12 text-[13px] font-semibold tabular-nums">
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={() => setZoom((z) => clampZoom(z * 1.2))} disabled={zoom >= ZOOM_MAX} title="Aumentar (Ctrl +)" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-surface-3 disabled:opacity-40">
            <Plus size={16} />
          </button>
        </div>
      </div>
      <Progress
        page={page}
        total={total}
        byPage={byPage}
        onJump={(n) => {
          stopFollow();
          jump.current(n);
        }}
        onFollow={(id) => onFollow(following === id ? null : id)}
        bookmarks={visible.filter((m) => m.type === 'bookmark' && !hidden.has(m.by))}
        tools={
          <>
            {perm.edit && (
              <>
                <Tool
                  on={!!marker}
                  onClick={() => {
                    setPlacing(false);
                    setMarker((m) => (m ? null : MARK_COLORS[0]));
                  }}
                  label="Marca-texto (grifar)"
                >
                  <Highlighter size={18} />
                </Tool>
                <Tool
                  on={placing}
                  onClick={() => {
                    setMarker(null);
                    setPlacing((v) => !v);
                  }}
                  label="Post-it"
                >
                  <StickyNote size={18} />
                </Tool>
                <Tool on={myBookmark} onClick={toggleBookmark} label={myBookmark ? 'Tirar o marcador' : 'Marcar esta página'}>
                  <Bookmark size={18} fill={myBookmark ? 'currentColor' : 'none'} />
                </Tool>
              </>
            )}
            <Tool on={panel} onClick={() => setPanel((v) => !v)} label="Anotações" count={visible.length}>
              <ListTree size={18} />
            </Tool>
          </>
        }
      />
      {sel && (
        <SelectionBar
          at={sel.at}
          onPick={(c) => highlight(c, false)}
          onNote={() => highlight(MARK_COLORS[0], true)}
          onClose={() => {
            window.getSelection()?.removeAllRanges();
            setSel(null);
          }}
        />
      )}
      {opened && !opened.isDeleted && (
        <MarkSheet
          key={opened.id}
          mark={opened}
          onSave={(m) => put(m)}
          onDelete={() => {
            put({ ...opened, isDeleted: true });
            setOpenId(null);
          }}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
    </MarksContext.Provider>
  );
}

function Tool({ on, onClick, label, count, children }: { on: boolean; onClick: () => void; label: string; count?: number; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={on}
      className={cx(
        'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all active:scale-90',
        on ? 'bg-accent text-white' : 'text-fg-muted hover:bg-surface-3 hover:text-fg',
      )}
    >
      {children}
      {!!count && (
        <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-fg px-1 text-center text-[10px] leading-4 font-bold text-surface-1 tabular-nums">{count}</span>
      )}
    </button>
  );
}

// ------------------------------------------------------------------ página

/**
 * Uma página desenhada (do cache do pdf.js); enquanto desenha, fica o papel em branco. No zoom o desenho de antes
 * estica junto (é só CSS) e a página é redesenhada na largura nova quando o gesto para.
 */
function PageImage({ doc, n, width, className }: { doc: PDFDocumentProxy; n: number; width: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const settled = useSettled(width, 220);
  const drawW = Math.round(settled);
  useLayoutEffect(() => setReady(false), [doc, n]);
  useLayoutEffect(() => {
    let dead = false;
    const width = drawW;
    if (n < 1 || n > doc.numPages || width < 10) return;
    void renderPage(doc, n, width)
      .then((src) => {
        const c = ref.current;
        if (dead || !c) return;
        c.width = src.width;
        c.height = src.height;
        c.getContext('2d')!.drawImage(src, 0, 0);
        setReady(true);
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [doc, n, drawW]);
  return (
    <div className={cx('relative overflow-hidden bg-white', className)}>
      <canvas ref={ref} className={cx('block h-full w-full transition-opacity duration-200', ready ? 'opacity-100' : 'opacity-0')} />
      {!ready && n >= 1 && n <= doc.numPages && (
        <div className="absolute inset-0 flex items-center justify-center text-[13px] text-neutral-300 tabular-nums">{n}</div>
      )}
    </div>
  );
}

/** Fotinhas de quem está nesta página. */
function Here({ people, className }: { people: Member[] | undefined; className?: string }) {
  if (!people?.length) return null;
  return (
    <div className={cx('pointer-events-none flex -space-x-1.5', className)}>
      {people.slice(0, 4).map((m) => (
        <span key={m.id} title={memberName(m)} className="rounded-full ring-2 ring-white">
          <Avatar name={memberName(m)} color={m.avatarColor} src={m.avatarUrl} size={26} />
        </span>
      ))}
    </div>
  );
}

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

interface ViewProps {
  doc: PDFDocumentProxy;
  ratio: number;
  page: number;
  onPage: (n: number) => void;
  jump: React.MutableRefObject<(n: number) => void>;
  byPage: Map<number, Member[]>;
  onManual: () => void;
  zoom: number;
  /** onde estava o ponteiro no Ctrl+roda (o zoom cresce em volta dele); sem ponteiro, em volta do centro */
  anchor: React.MutableRefObject<{ x: number; y: number } | null>;
  /** com o marca-texto na mão, arrastar seleciona texto em vez de mover a página */
  marker: boolean;
}

/**
 * Mudou o tamanho do conteúdo (zoom): rola para que o ponto sob o ponteiro (ou o centro) continue no mesmo lugar
 * da tela.
 */
function useZoomAnchor(el: React.RefObject<HTMLElement | null>, size: number, anchor: ViewProps['anchor']) {
  const last = useRef<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const box = el.current;
    if (!box) return;
    const prev = last.current;
    last.current = { w: box.scrollWidth, h: box.scrollHeight };
    if (!prev || !prev.w || !prev.h) return;
    const r = box.getBoundingClientRect();
    const a = anchor.current;
    anchor.current = null;
    const cx = a ? a.x - r.left : box.clientWidth / 2;
    const cy = a ? a.y - r.top : box.clientHeight / 2;
    box.scrollLeft = ((box.scrollLeft + cx) * box.scrollWidth) / prev.w - cx;
    box.scrollTop = ((box.scrollTop + cy) * box.scrollHeight) / prev.h - cy;
  }, [size, el, anchor]);
}

/**
 * Página ampliada: segurar e arrastar move a página para os lados (como a mão da lousa). Com o botão do meio move
 * sempre, até com o marca-texto na mão. Quem arrastou não "clica" ao soltar (não abre grifo
 * nem cola post-it sem querer).
 */
function usePan(el: React.RefObject<HTMLElement | null>, on: boolean) {
  const [grabbing, setGrabbing] = useState(false);
  const moved = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    const box = el.current;
    if (!box || e.pointerType === 'touch') return; // no dedo a rolagem do navegador já arrasta
    const force = e.button === 1;
    if (!force && !(on && e.button === 0)) return;
    if ((e.target as HTMLElement).closest('button, a, input, textarea, [data-nopan]')) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const start = { x: e.clientX, y: e.clientY, l: box.scrollLeft, t: box.scrollTop };
    moved.current = false;
    setGrabbing(true);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved.current = true;
      box.scrollLeft = start.l - dx;
      box.scrollTop = start.t - dy;
    };
    const up = () => {
      setGrabbing(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const onClickCapture = (e: React.MouseEvent) => {
    if (moved.current) {
      moved.current = false;
      e.stopPropagation();
      e.preventDefault();
    }
  };
  return {
    props: { onPointerDown, onClickCapture, onMouseDown: (e: React.MouseEvent) => e.button === 1 && e.preventDefault() },
    className: cx(on && 'pdf-pan', grabbing ? 'cursor-grabbing' : on && 'cursor-grab'),
  };
}

// ------------------------------------------------------------------ cascata

function Cascade({ doc, ratio, page, onPage, jump, byPage, onManual, zoom, anchor, marker }: ViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const [scroll, setScroll] = useState(0);
  const total = doc.numPages;
  const pageW = Math.max(120, Math.min(w - 32, 920) * zoom);
  const slot = pageW * ratio + GAP;
  const pageRef = useRef(page);
  pageRef.current = page;

  // a página atual é a que passa pela linha a um terço da tela
  const onScroll = () => {
    const el = box.current!;
    setScroll(el.scrollTop);
    const n = Math.min(total, Math.max(1, Math.floor((el.scrollTop + el.clientHeight * 0.33 - GAP) / slot) + 1));
    if (n !== pageRef.current) onPage(n);
  };
  jump.current = (n) => {
    box.current?.scrollTo({ top: (n - 1) * slot, behavior: Math.abs(n - pageRef.current) > 6 ? 'auto' : 'smooth' });
  };
  // mudou o zoom: continua no mesmo ponto da página (o que está sob o ponteiro)
  useZoomAnchor(box, pageW, anchor);
  const pan = usePan(box, zoom > 1 && !marker);

  const first = Math.max(1, Math.floor(scroll / slot) + 1 - 1);
  const last = Math.min(total, Math.ceil((scroll + h) / slot) + 1);
  const shown: number[] = [];
  for (let n = first; n <= last; n++) shown.push(n);

  return (
    <div className="relative h-full">
      <div
        ref={box}
        onScroll={onScroll}
        onWheel={onManual}
        onTouchStart={onManual}
        {...pan.props}
        className={cx('h-full overflow-auto overscroll-contain', pan.className, marker && 'pdf-marker')}
        tabIndex={0}
        onKeyDown={(e) => ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' '].includes(e.key) && onManual()}
      >
        <div className="relative mx-auto" style={{ height: total * slot + GAP, width: pageW + 32 }}>
          {shown.map((n) => (
            <div key={n} className="absolute left-4" style={{ top: GAP + (n - 1) * slot, width: pageW, height: pageW * ratio }}>
              <PageImage doc={doc} n={n} width={pageW} className="h-full w-full rounded-[4px] shadow-[0_1px_4px_rgb(0_0_0/0.18)]" />
              <PageLayers doc={doc} n={n} width={pageW} />
              <Here people={byPage.get(n)} className="absolute top-2 -right-3" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ livro

/**
 * Duas páginas lado a lado (uma só em tela estreita). A virada animada é uma folha que gira em 3D sobre a lombada:
 * na frente a página que sai, no verso a que entra; por baixo, as páginas do destino já desenhadas.
 */
function Book({ doc, ratio, page, onPage, jump, byPage, animate, onManual, zoom, anchor, marker }: ViewProps & { animate: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const total = doc.numPages;
  const two = w >= 720;
  const per = two ? 2 : 1;
  const startOf = useCallback((n: number) => (two ? n - ((n - 1) % 2) : n), [two]);
  const [start, setStart] = useState(() => startOf(page));
  const [flip, setFlip] = useState<{ dir: 1 | -1; to: number } | null>(null);
  // do tamanho da tela; com zoom, maior que ela (aí rola e arrasta)
  const pageW = Math.max(100, Math.min((w - (two ? 96 : 24)) / per, (h - 40) / ratio)) * zoom;
  const pageH = pageW * ratio;
  const flipping = useRef(false);

  // virou de uma para duas páginas (ou o contrário): acerta o começo
  useEffect(() => setStart((s) => startOf(s)), [startOf]);
  useEffect(() => onPage(start), [start, onPage]);

  const go = useCallback(
    (to: number) => {
      to = Math.min(Math.max(1, startOf(to)), startOf(total));
      if (to === start || flipping.current) return;
      // desenha o destino antes de virar (a folha mostra a página já pronta)
      for (let n = to; n < to + per; n++) if (n <= total) void renderPage(doc, n, pageW);
      if (!animate || !two || Math.abs(to - start) > per) return setStart(to);
      flipping.current = true;
      setFlip({ dir: to > start ? 1 : -1, to });
      window.setTimeout(() => {
        setStart(to);
        setFlip(null);
        flipping.current = false;
      }, FLIP_MS);
    },
    [start, total, per, animate, two, doc, pageW, startOf],
  );
  jump.current = go;

  // as próximas já ficam desenhadas
  useEffect(() => {
    for (const n of [start + per, start + per + 1, start - per, start - per + 1]) if (n >= 1 && n <= total) void renderPage(doc, n, pageW);
  }, [start, per, total, doc, pageW]);

  const next = () => {
    onManual();
    go(start + per);
  };
  const prev = () => {
    onManual();
    go(start - per);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, [contenteditable]')) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) (e.preventDefault(), next());
      if (['ArrowLeft', 'PageUp'].includes(e.key)) (e.preventDefault(), prev());
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // deslizar o dedo vira a página
  const swipe = useRef<number | null>(null);
  useZoomAnchor(scroller, pageW, anchor);
  const pan = usePan(scroller, zoom > 1 && !marker);

  // `layers`: texto e anotações só nas páginas paradas (a folha que vira é só a imagem)
  const face = (n: number, side: 'l' | 'r', layers = true) => (
    <div className="relative" style={{ width: pageW, height: pageH }}>
      {n >= 1 && n <= total ? (
        <>
          <PageImage doc={doc} n={n} width={pageW} className="h-full w-full" />
          {layers && <PageLayers doc={doc} n={n} width={pageW} />}
          <div className={cx('pointer-events-none absolute inset-y-0 w-8', side === 'l' ? 'right-0 bg-gradient-to-l' : 'left-0 bg-gradient-to-r', 'from-black/10 to-transparent')} />
          <Here people={byPage.get(n)} className={cx('absolute top-2', side === 'l' ? 'left-2' : 'right-2')} />
        </>
      ) : (
        <div className="h-full w-full" />
      )}
    </div>
  );

  // durante a virada: por baixo, à esquerda e à direita, o que fica visível; a folha gira por cima
  const L = flip ? (flip.dir === 1 ? start : flip.to) : start;
  const R = flip ? (flip.dir === 1 ? flip.to + 1 : start + 1) : start + 1;

  return (
    <div
      ref={box}
      className="relative h-full"
      // deslizar só com o dedo e sem zoom (com o mouse, arrastar é selecionar texto para grifar; com zoom, rolar)
      onPointerDown={(e) => (swipe.current = e.pointerType === 'touch' && zoom <= 1 ? e.clientX : null)}
      onPointerUp={(e) => {
        if (swipe.current === null) return;
        const dx = e.clientX - swipe.current;
        swipe.current = null;
        if (Math.abs(dx) > 60 && window.getSelection()?.isCollapsed !== false) (dx < 0 ? next : prev)();
      }}
    >
      <div ref={scroller} {...pan.props} className={cx('h-full overflow-auto overscroll-contain', pan.className, marker && 'pdf-marker')}>
      <div className="flex min-h-full w-max min-w-full items-center justify-center py-5">
      <div className="relative flex shadow-[0_8px_30px_rgb(0_0_0/0.18)]" style={{ perspective: 2400 }}>
        {two ? (
          <>
            {face(L, 'l')}
            {face(R, 'r')}
            {flip && (
              <div
                className={cx('pdf-leaf absolute top-0', flip.dir === 1 ? 'pdf-leaf-next' : 'pdf-leaf-prev')}
                style={{ width: pageW, height: pageH, left: flip.dir === 1 ? pageW : 0, animationDuration: `${FLIP_MS}ms` }}
              >
                <div className="pdf-leaf-face">{face(flip.dir === 1 ? start + 1 : start, flip.dir === 1 ? 'r' : 'l', false)}</div>
                <div className="pdf-leaf-face pdf-leaf-back">{face(flip.dir === 1 ? flip.to : flip.to + 1, flip.dir === 1 ? 'l' : 'r', false)}</div>
              </div>
            )}
          </>
        ) : (
          <div key={start} className={animate ? 'pdf-fade' : undefined}>
            {face(start, 'r')}
          </div>
        )}
      </div>
      </div>
      </div>
      <NavButton side="left" disabled={start <= 1} onClick={prev}>
        <ChevronLeft size={22} />
      </NavButton>
      <NavButton side="right" disabled={start + per > total} onClick={next}>
        <ChevronRight size={22} />
      </NavButton>
    </div>
  );
}

function NavButton({ side, disabled, onClick, children }: { side: 'left' | 'right'; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      disabled={disabled}
      aria-label={side === 'left' ? 'Página anterior' : 'Próxima página'}
      className={cx(
        'absolute top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface-2/90 text-fg shadow-md ring-1 ring-line backdrop-blur transition-all hover:scale-105 active:scale-95 disabled:pointer-events-none disabled:opacity-0',
        side === 'left' ? 'left-3' : 'right-3',
      )}
    >
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ progresso

/** A barra de baixo: onde estou, e a galera em fotinhas no ponto em que cada um está (tocar segue a pessoa). */
function Progress({
  page,
  total,
  byPage,
  onJump,
  onFollow,
  bookmarks,
  tools,
}: {
  page: number;
  total: number;
  byPage: Map<number, Member[]>;
  onJump: (n: number) => void;
  onFollow: (id: string) => void;
  bookmarks: PdfMark[];
  tools: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const at = (n: number) => (total <= 1 ? 0 : ((n - 1) / (total - 1)) * 100);
  const pick = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    onJump(Math.round(f * (total - 1)) + 1);
  };
  return (
    <div className="flex h-14 shrink-0 items-center gap-3 border-t border-line bg-surface-2/85 px-4 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
      <div className="w-16 shrink-0 text-[13px] font-semibold text-fg-muted tabular-nums sm:w-20">
        {page} <span className="font-normal text-fg-subtle">de {total}</span>
      </div>
      <div ref={track} onPointerDown={(e) => pick(e.clientX)} className="relative h-8 flex-1 cursor-pointer" role="slider" aria-valuemin={1} aria-valuemax={total} aria-valuenow={page} aria-label="Página">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-surface-4">
          <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(1, at(page))}%` }} />
        </div>
        {[...new Map(bookmarks.map((b) => [b.page, b])).values()].map((b) => (
          <span
            key={`b${b.page}`}
            title={`Marcador na página ${b.page}`}
            className="pointer-events-none absolute top-0 h-2.5 w-1.5 -translate-x-1/2 [clip-path:polygon(0_0,100%_0,100%_100%,50%_70%,0_100%)]"
            style={{ left: `${at(b.page)}%`, background: b.color }}
          />
        ))}
        {[...byPage.entries()].map(([n, people]) =>
          people.map((m, i) => (
            <button
              key={m.id}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onFollow(m.id)}
              title={`${memberName(m)} · página ${n} (tocar para seguir)`}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface-2 transition-[left] duration-500 hover:z-10 hover:scale-110"
              style={{ left: `${at(n)}%`, marginTop: i * -6 }}
            >
              <Avatar name={memberName(m)} color={m.avatarColor} src={m.avatarUrl} size={22} />
            </button>
          )),
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">{tools}</div>
    </div>
  );
}
