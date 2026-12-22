// Leitor de PDF da estante, para ler junto: em cascata (rolando, páginas desenhadas só perto da tela) ou como livro
// (duas páginas, virada animada ou não). Cada um vê em que página a galera está (fotos na barra de progresso e no
// canto de cada página) e pode "Seguir" alguém. A página de cada um vai pelo socket (pdf:page) e some quando sai.
import './pdf.css';
import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { StudyItem } from '../../../../shared/study.ts';
import { openPdf, renderPage, type PDFDocumentProxy } from '../../lib/pdf';
import { getSocket } from '../../lib/socket';
import { memberName, type Member } from '../../lib/types';
import { useApp } from '../../store/app';
import { toast } from '../../store/toast';
import { Avatar, Spinner, cx } from '../ui';
import type { ReadMode } from './PdfView';

interface OpenAck {
  ok: boolean;
  error?: string;
  item?: StudyItem;
  viewers?: string[];
  pages?: Record<string, number>;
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
        sent.current = 0;
      });
    };
    socket?.on('board:viewers', onViewersEv);
    socket?.on('pdf:pages', onPagesEv);
    socket?.on('board:gone', onGoneEv);
    socket?.io.on('reconnect', onReconnect);
    return () => {
      dead = true;
      socket?.off('board:viewers', onViewersEv);
      socket?.off('pdf:pages', onPagesEv);
      socket?.off('board:gone', onGoneEv);
      socket?.io.off('reconnect', onReconnect);
      socket?.emit('board:close', { itemId });
      void loaded?.destroy();
    };
  }, [itemId]);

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

  return (
    <div className="flex h-full flex-col">
      <div className="relative min-h-0 flex-1">
        {mode === 'scroll' ? (
          <Cascade doc={doc} ratio={ratio} page={page} onPage={setPage} jump={jump} byPage={byPage} onManual={stopFollow} />
        ) : (
          <Book doc={doc} ratio={ratio} page={page} onPage={setPage} jump={jump} byPage={byPage} animate={animate} onManual={stopFollow} />
        )}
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
      />
    </div>
  );
}

// ------------------------------------------------------------------ página

/** Uma página desenhada (do cache do pdf.js); enquanto desenha, fica o papel em branco. */
function PageImage({ doc, n, width, className }: { doc: PDFDocumentProxy; n: number; width: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    let dead = false;
    setReady(false);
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
  }, [doc, n, width]);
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
}

// ------------------------------------------------------------------ cascata

function Cascade({ doc, ratio, page, onPage, jump, byPage, onManual }: ViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const [zoom, setZoom] = useState(1);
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
  // mudou o zoom ou a largura: continua na mesma página
  const lastSlot = useRef(slot);
  useLayoutEffect(() => {
    if (!box.current || lastSlot.current === slot) return;
    const frac = box.current.scrollTop / lastSlot.current;
    box.current.scrollTop = frac * slot;
    lastSlot.current = slot;
  }, [slot]);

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
        className="h-full overflow-auto overscroll-contain"
        tabIndex={0}
        onKeyDown={(e) => ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' '].includes(e.key) && onManual()}
      >
        <div className="relative mx-auto" style={{ height: total * slot + GAP, width: pageW + 32 }}>
          {shown.map((n) => (
            <div key={n} className="absolute left-4" style={{ top: GAP + (n - 1) * slot, width: pageW, height: pageW * ratio }}>
              <PageImage doc={doc} n={n} width={pageW} className="h-full w-full rounded-[4px] shadow-[0_1px_4px_rgb(0_0_0/0.18)]" />
              <Here people={byPage.get(n)} className="absolute top-2 -right-3" />
            </div>
          ))}
        </div>
      </div>
      <div className="absolute right-3 bottom-3 flex items-center rounded-full bg-surface-2/90 shadow-md ring-1 ring-line backdrop-blur">
        <button onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))} title="Diminuir" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-surface-3">
          <Minus size={16} />
        </button>
        <button onClick={() => setZoom(1)} title="Tamanho da tela" className="min-w-11 text-[13px] font-semibold tabular-nums">
          {Math.round(zoom * 100)}%
        </button>
        <button onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.15).toFixed(2)))} title="Aumentar" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-surface-3">
          <Plus size={16} />
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ livro

/**
 * Duas páginas lado a lado (uma só em tela estreita). A virada animada é uma folha que gira em 3D sobre a lombada:
 * na frente a página que sai, no verso a que entra; por baixo, as páginas do destino já desenhadas.
 */
function Book({ doc, ratio, page, onPage, jump, byPage, animate, onManual }: ViewProps & { animate: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const total = doc.numPages;
  const two = w >= 720;
  const per = two ? 2 : 1;
  const startOf = useCallback((n: number) => (two ? n - ((n - 1) % 2) : n), [two]);
  const [start, setStart] = useState(() => startOf(page));
  const [flip, setFlip] = useState<{ dir: 1 | -1; to: number } | null>(null);
  const pageW = Math.max(100, Math.min((w - (two ? 96 : 24)) / per, (h - 40) / ratio));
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

  const face = (n: number, side: 'l' | 'r') => (
    <div className="relative" style={{ width: pageW, height: pageH }}>
      {n >= 1 && n <= total ? (
        <>
          <PageImage doc={doc} n={n} width={pageW} className="h-full w-full" />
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
      className="relative flex h-full items-center justify-center select-none"
      onPointerDown={(e) => (swipe.current = e.clientX)}
      onPointerUp={(e) => {
        if (swipe.current === null) return;
        const dx = e.clientX - swipe.current;
        swipe.current = null;
        if (Math.abs(dx) > 50) (dx < 0 ? next : prev)();
      }}
    >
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
                <div className="pdf-leaf-face">{face(flip.dir === 1 ? start + 1 : start, flip.dir === 1 ? 'r' : 'l')}</div>
                <div className="pdf-leaf-face pdf-leaf-back">{face(flip.dir === 1 ? flip.to : flip.to + 1, flip.dir === 1 ? 'l' : 'r')}</div>
              </div>
            )}
          </>
        ) : (
          <div key={start} className={animate ? 'pdf-fade' : undefined}>
            {face(start, 'r')}
          </div>
        )}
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
}: {
  page: number;
  total: number;
  byPage: Map<number, Member[]>;
  onJump: (n: number) => void;
  onFollow: (id: string) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const at = (n: number) => (total <= 1 ? 0 : ((n - 1) / (total - 1)) * 100);
  const pick = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    onJump(Math.round(f * (total - 1)) + 1);
  };
  return (
    <div className="flex h-14 shrink-0 items-center gap-4 border-t border-line bg-surface-2/85 px-4 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
      <div className="w-20 shrink-0 text-[13px] font-semibold text-fg-muted tabular-nums">
        {page} <span className="font-normal text-fg-subtle">de {total}</span>
      </div>
      <div ref={track} onPointerDown={(e) => pick(e.clientX)} className="relative h-8 flex-1 cursor-pointer" role="slider" aria-valuemin={1} aria-valuemax={total} aria-valuenow={page} aria-label="Página">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-surface-4">
          <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(1, at(page))}%` }} />
        </div>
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
    </div>
  );
}
