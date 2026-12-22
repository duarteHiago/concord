// A lousa por dentro: o Excalidraw (MIT) com várias pessoas ao mesmo tempo. Só carrega quando alguém abre uma lousa
// (React.lazy em BoardView). Cada mudança vai ao servidor só com os elementos que mudaram (versão maior vence, ver
// shared/study.ts newerElement); o que chega dos outros entra com o reconcileElements do próprio Excalidraw, que não
// atropela o que eu estou desenhando. Imagem colada sobe como arquivo (conta no espaço do servidor) e a chave dela é
// o id que o Excalidraw deu. Os cursores dos outros são desenhados aqui, com a fotinha de cada um.
import '@excalidraw/excalidraw/index.css';
import './board.css';
import { CaptureUpdateAction, Excalidraw, MainMenu, WelcomeScreen, exportToBlob, reconcileElements, restoreElements } from '@excalidraw/excalidraw';
import type { RemoteExcalidrawElement } from '@excalidraw/excalidraw/data/reconcile';
import type { ExcalidrawElement, OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, BinaryFileData, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { FileDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { BLOCKED_ELEMENT_TYPES, type BoardEditMode, type StudyItem } from '../../../../shared/study.ts';
import { getToken } from '../../lib/api';
import { getSocket } from '../../lib/socket';
import { memberName, type Member } from '../../lib/types';
import { toast } from '../../store/toast';
import { Avatar } from '../ui';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}
// fontes do próprio site (a CSP não deixa buscar no unpkg): no build, o vite.config.ts copia para /excalidraw/
window.EXCALIDRAW_ASSET_PATH = import.meta.env.DEV ? '/node_modules/@excalidraw/excalidraw/dist/prod/' : '/excalidraw/';


/** data:image/png;base64,... em Blob, sem passar pela rede. */
function dataURLToBlob(dataURL: string): Blob {
  const [head, body = ''] = dataURL.split(',', 2);
  const mime = /^data:([^;,]+)/.exec(head)?.[1] ?? 'application/octet-stream';
  if (!/;base64/.test(head)) return new Blob([decodeURIComponent(body)], { type: mime });
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export interface BoardController {
  exportPdf: () => Promise<void>;
}

export interface BoardInfo {
  item: StudyItem;
  canEdit: boolean;
}

interface OpenAck {
  ok: boolean;
  error?: string;
  item?: StudyItem;
  elements?: ExcalidrawElement[];
  files?: { key: string; url: string; mime: string }[];
  canEdit?: boolean;
  viewers?: string[];
}

interface Cursor {
  x: number;
  y: number;
  down: boolean;
  at: number;
}

const FLUSH_MS = 80;
const POINTER_MS = 50;
const THUMB_EVERY_MS = 45_000;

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

const blobToDataURL = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

/** Mostra tudo o que tem na lousa, sem ampliar além de 100% (um rabisco pequeno não abre gigante). */
function fitView(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[]) {
  api.scrollToContent(elements, { fitToContent: true, animate: false });
  if (api.getAppState().zoom.value > 1) {
    api.updateScene({ appState: { zoom: { value: 1 as AppState['zoom']['value'] } }, captureUpdate: CaptureUpdateAction.NEVER });
    api.scrollToContent(elements, { animate: false });
  }
}

/**
 * A lousa vira páginas A4 (deitada se ela for mais larga que alta): cabe na largura, e o que passa da altura de uma
 * página continua na próxima.
 */
async function toPdf(png: Blob, title: string) {
  const bmp = await createImageBitmap(png);
  const landscape = bmp.width > bmp.height;
  const [pw, ph] = landscape ? [842, 595] : [595, 842];
  const margin = 28;
  // px da imagem -> pt da página (a imagem já vem em 2x: no máximo 0,375 pt por px dela, o tamanho "real")
  const scale = Math.min(0.375, (pw - 2 * margin) / bmp.width);
  const sliceH = Math.floor((ph - 2 * margin) / scale);
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('Concord');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  for (let top = 0; top < bmp.height; top += sliceH) {
    const h = Math.min(sliceH, bmp.height - top);
    canvas.width = bmp.width;
    canvas.height = h;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, h);
    ctx.drawImage(bmp, 0, top, bmp.width, h, 0, 0, bmp.width, h);
    const slice = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png'));
    const img = await pdf.embedPng(await slice.arrayBuffer());
    const page = pdf.addPage([pw, ph]);
    page.drawImage(img, { x: (pw - bmp.width * scale) / 2, y: ph - margin - h * scale, width: bmp.width * scale, height: h * scale });
  }
  bmp.close();
  return pdf.save();
}

const isDark = () => document.documentElement.style.colorScheme !== 'light';

export default function BoardCanvas({
  itemId,
  members,
  controller,
  onInfo,
  onViewers,
  onGone,
}: {
  itemId: string;
  members: Member[];
  controller: MutableRefObject<BoardController | null>;
  onInfo: (info: BoardInfo) => void;
  onViewers: (userIds: string[]) => void;
  onGone: () => void;
}) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState({ scrollX: 0, scrollY: 0, zoom: 1 });
  const [cursors, setCursors] = useState<Record<string, Cursor>>({});
  const [dark] = useState(isDark);
  const title = useRef('Lousa');
  // versão de cada elemento que o servidor já tem (o que chega ou o que mandei): só vai o que passou disso
  const known = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, OrderedExcalidrawElement>());
  const flushTimer = useRef<number | null>(null);
  const uploaded = useRef(new Set<string>());
  const dirty = useRef(false);
  // a última cena (a miniatura sai daqui: ao fechar, o Excalidraw já limpou a dele antes do nosso cleanup rodar)
  const latest = useRef<{ elements: readonly OrderedExcalidrawElement[]; appState: AppState | null; files: BinaryFiles }>({ elements: [], appState: null, files: {} });
  const lastPointer = useRef(0);
  const readyRef = useRef(false);
  const editRef = useRef(false);
  const info = useRef<BoardInfo | null>(null);
  const callbacks = useRef({ onInfo, onViewers, onGone });
  callbacks.current = { onInfo, onViewers, onGone };

  const addRemoteFiles = useCallback(async (a: ExcalidrawImperativeAPI, files: { key: string; url: string; mime: string }[]) => {
    const have = a.getFiles();
    const fresh = files.filter((f) => !have[f.key]);
    for (const f of fresh) uploaded.current.add(f.key);
    const loadedFiles = await Promise.all(
      fresh.map(async (f): Promise<BinaryFileData | null> => {
        try {
          const blob = await (await fetch(f.url)).blob();
          return { id: f.key as BinaryFileData['id'], dataURL: (await blobToDataURL(blob)) as BinaryFileData['dataURL'], mimeType: f.mime as BinaryFileData['mimeType'], created: Date.now() };
        } catch {
          return null;
        }
      }),
    );
    const ok = loadedFiles.filter((f): f is BinaryFileData => !!f);
    if (ok.length) a.addFiles(ok);
  }, []);

  // abre a lousa no servidor quando o Excalidraw estiver pronto
  useEffect(() => {
    if (!api) return;
    let alive = true;
    const socket = getSocket();
    void emitAck<OpenAck>('board:open', { itemId }).then(async (r) => {
      if (!alive) return;
      if (!r.ok || !r.item) return setError(r.error ?? 'Não deu para abrir a lousa');
      title.current = r.item.title;
      editRef.current = !!r.canEdit;
      setCanEdit(!!r.canEdit);
      callbacks.current.onInfo((info.current = { item: r.item, canEdit: !!r.canEdit }));
      callbacks.current.onViewers(r.viewers ?? []);
      const elements = restoreElements((r.elements ?? []) as ExcalidrawElement[], null);
      for (const el of elements) known.current.set(el.id, el.version);
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
      if (elements.length) fitView(api, elements);
      readyRef.current = true;
      setLoaded(true);
      void addRemoteFiles(api, r.files ?? []);
    });

    const onUpdate = (d: { itemId: string; elements: ExcalidrawElement[] }) => {
      if (d.itemId !== itemId || !readyRef.current) return;
      for (const el of d.elements) known.current.set(el.id, Math.max(known.current.get(el.id) ?? 0, el.version));
      const remote = restoreElements(d.elements, null) as unknown as RemoteExcalidrawElement[];
      const merged = reconcileElements(api.getSceneElementsIncludingDeleted(), remote, api.getAppState());
      api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
    };
    const onPointer = (d: { itemId: string; userId: string; x: number; y: number; down: boolean }) => {
      if (d.itemId !== itemId) return;
      setCursors((c) => ({ ...c, [d.userId]: { x: d.x, y: d.y, down: d.down, at: Date.now() } }));
    };
    const onViewersEv = (d: { itemId: string; userIds: string[] }) => {
      if (d.itemId !== itemId) return;
      callbacks.current.onViewers(d.userIds);
      // quem saiu leva o cursor junto
      setCursors((c) => Object.fromEntries(Object.entries(c).filter(([id]) => d.userIds.includes(id))));
    };
    const onFile = (d: { itemId: string; file: { key: string; url: string; mime: string } }) => {
      if (d.itemId === itemId) void addRemoteFiles(api, [d.file]);
    };
    // quem criou mudou quem desenha: passa a ver só (ou volta a desenhar) sem precisar reabrir
    const onAccess = (d: { itemId: string; canEdit: boolean; editMode: BoardEditMode }) => {
      if (d.itemId !== itemId || !readyRef.current || d.canEdit === editRef.current) return;
      editRef.current = d.canEdit;
      setCanEdit(d.canEdit);
      if (info.current) callbacks.current.onInfo((info.current = { item: { ...info.current.item, editMode: d.editMode }, canEdit: d.canEdit }));
      toast.info(d.canEdit ? 'Agora você pode desenhar nesta lousa.' : 'Quem criou trancou esta lousa: agora dá só para ver.');
    };
    const onGoneEv = (d: { itemId: string; message?: string }) => {
      if (d.itemId !== itemId) return;
      toast.info(d.message ?? 'Esta lousa foi apagada.');
      callbacks.current.onGone();
    };
    // reconectou (queda de rede): abre de novo e pega o que perdeu
    const onReconnect = () => {
      void emitAck<OpenAck>('board:open', { itemId }).then((r) => {
        if (!r.ok || !r.elements) return;
        onUpdate({ itemId, elements: r.elements });
        void addRemoteFiles(api, r.files ?? []);
        callbacks.current.onViewers(r.viewers ?? []);
      });
    };
    socket?.on('board:update', onUpdate);
    socket?.on('board:pointer', onPointer);
    socket?.on('board:viewers', onViewersEv);
    socket?.on('board:file', onFile);
    socket?.on('board:gone', onGoneEv);
    socket?.on('board:access', onAccess);
    socket?.io.on('reconnect', onReconnect);

    // cursor parado some depois de um tempo
    const sweep = window.setInterval(() => {
      const old = Date.now() - 10_000;
      setCursors((c) => (Object.values(c).some((x) => x.at < old) ? Object.fromEntries(Object.entries(c).filter(([, x]) => x.at >= old)) : c));
    }, 2000);
    // miniatura da estante, de tempos em tempos enquanto alguém desenha
    const thumbs = window.setInterval(() => void sendThumb(), THUMB_EVERY_MS);

    return () => {
      alive = false;
      window.clearInterval(sweep);
      window.clearInterval(thumbs);
      socket?.off('board:update', onUpdate);
      socket?.off('board:pointer', onPointer);
      socket?.off('board:viewers', onViewersEv);
      socket?.off('board:file', onFile);
      socket?.off('board:gone', onGoneEv);
      socket?.off('board:access', onAccess);
      socket?.io.off('reconnect', onReconnect);
      flush();
      // a miniatura vai antes de fechar (o servidor só aceita de quem está com a lousa aberta)
      void sendThumb().finally(() => getSocket()?.emit('board:close', { itemId }));
      readyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, itemId]);

  function flush() {
    if (flushTimer.current) window.clearTimeout(flushTimer.current);
    flushTimer.current = null;
    const elements = [...pending.current.values()];
    pending.current.clear();
    if (!elements.length) return;
    for (const el of elements) known.current.set(el.id, el.version);
    // em pedaços: uma colagem grande não passa do limite por mensagem
    for (let i = 0; i < elements.length; i += 500) {
      void emitAck<{ ok: boolean; error?: string }>('board:update', { itemId, elements: elements.slice(i, i + 500) }).then((r) => {
        if (!r.ok) {
          toast.error(r.error ?? 'Uma mudança não chegou na lousa');
          // a próxima mudança manda de novo o que não foi
          for (const el of elements) known.current.delete(el.id);
          void resync();
        }
      });
    }
  }

  /** Uma mudança foi recusada (ex.: a lousa foi trancada, ou saí da mesa): pergunta de novo se posso desenhar e
   *  volta ao que o servidor tem. */
  async function resync() {
    const r = await emitAck<OpenAck>('board:open', { itemId });
    if (!r.ok || !api) return;
    editRef.current = !!r.canEdit;
    setCanEdit(!!r.canEdit);
    if (r.item) callbacks.current.onInfo((info.current = { item: r.item, canEdit: !!r.canEdit }));
    if (r.canEdit) return;
    const elements = restoreElements((r.elements ?? []) as ExcalidrawElement[], null);
    known.current.clear();
    for (const el of elements) known.current.set(el.id, el.version);
    pending.current.clear();
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
  }

  async function sendThumb() {
    if (!dirty.current || !editRef.current) return;
    dirty.current = false;
    const { elements: all, appState, files } = latest.current;
    const elements = all.filter((el) => !el.isDeleted);
    try {
      const blob = await exportToBlob({
        elements,
        appState: { ...appState, exportBackground: true, exportWithDarkMode: false, viewBackgroundColor: '#ffffff' },
        files,
        mimeType: 'image/webp',
        quality: 0.7,
        maxWidthOrHeight: 420,
        exportPadding: 24,
      });
      const url = elements.length ? await blobToDataURL(blob) : null;
      if (url && url.length < 110_000) getSocket()?.emit('board:thumb', { itemId, dataUrl: url });
    } catch {
      // sem miniatura desta vez
    }
  }

  async function uploadFile(f: BinaryFileData) {
    uploaded.current.add(f.id);
    try {
      // sem fetch(): a política de segurança do app (connect-src) bloqueia data: e a imagem nunca saía daqui
      const blob = dataURLToBlob(f.dataURL);
      const token = getToken();
      const res = await fetch(`/api/study/items/${itemId}/files?key=${encodeURIComponent(f.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: blob,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Erro ${res.status}`);
      }
    } catch (err) {
      toast.error(`A imagem não foi para a galera: ${(err as Error).message}`);
    }
  }

  const onChange = (elements: readonly OrderedExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
    if (!readyRef.current || !editRef.current) return;
    latest.current = { elements, appState, files };
    let changed = false;
    for (const el of elements) {
      if (BLOCKED_ELEMENT_TYPES.has(el.type)) continue;
      if ((known.current.get(el.id) ?? -1) >= el.version) continue;
      pending.current.set(el.id, el);
      changed = true;
    }
    for (const f of Object.values(files)) if (!uploaded.current.has(f.id)) void uploadFile(f);
    if (!changed) return;
    dirty.current = true;
    if (!flushTimer.current) flushTimer.current = window.setTimeout(flush, FLUSH_MS);
  };

  const onPointerUpdate = ({ pointer, button }: { pointer: { x: number; y: number }; button: 'down' | 'up' }) => {
    const now = Date.now();
    if (now - lastPointer.current < POINTER_MS || !readyRef.current) return;
    lastPointer.current = now;
    getSocket()?.emit('board:pointer', { itemId, x: Math.round(pointer.x), y: Math.round(pointer.y), down: button === 'down' });
  };

  controller.current = {
    exportPdf: async () => {
      if (!api) return;
      const elements = api.getSceneElements();
      if (!elements.length) return void toast.info('A lousa está vazia.');
      try {
        const blob = await exportToBlob({
          elements,
          appState: { ...api.getAppState(), exportBackground: true, exportWithDarkMode: false, viewBackgroundColor: '#ffffff' },
          files: api.getFiles(),
          exportPadding: 40,
          mimeType: 'image/png',
          // 2x para ficar nítido impresso, sem passar do que o navegador consegue desenhar
          getDimensions: (width: number, height: number) => {
            const scale = Math.min(2, 8000 / Math.max(width, height));
            return { width: width * scale, height: height * scale, scale };
          },
        });
        const bytes = await toPdf(blob, title.current);
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${title.current.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Lousa'}.pdf`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch {
        toast.error('Não deu para gerar o PDF desta lousa');
      }
    },
  };

  if (error) {
    return <div className="flex h-full items-center justify-center p-6 text-center text-[15px] text-fg-muted">{error}</div>;
  }

  return (
    <div className="concord-board absolute inset-0">
      <Excalidraw
        excalidrawAPI={setApi}
        autoFocus
        langCode="pt-BR"
        theme={dark ? 'dark' : 'light'}
        viewModeEnabled={loaded && !canEdit}
        validateEmbeddable={false}
        onChange={onChange}
        onPointerUpdate={onPointerUpdate}
        onScrollChange={(scrollX, scrollY, zoom) => setView({ scrollX, scrollY, zoom: zoom.value })}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false, export: false, saveAsImage: true } }}
      >
        <MainMenu>
          <MainMenu.Item icon={<FileDown size={16} />} onSelect={() => void controller.current?.exportPdf()}>
            Exportar em PDF
          </MainMenu.Item>
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.SearchMenu />
          {canEdit && <MainMenu.DefaultItems.ClearCanvas />}
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
        <WelcomeScreen>
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Heading>{canEdit ? 'Desenhe, escreva, cole uma imagem.' : 'Lousa só para ver.'}</WelcomeScreen.Center.Heading>
          </WelcomeScreen.Center>
          {canEdit && <WelcomeScreen.Hints.ToolbarHint />}
        </WelcomeScreen>
      </Excalidraw>
      {/* cursores da galera, com a fotinha */}
      <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
        {Object.entries(cursors).map(([userId, c]) => {
          const m = members.find((x) => x.id === userId);
          if (!m) return null;
          const left = (c.x + view.scrollX) * view.zoom;
          const top = (c.y + view.scrollY) * view.zoom;
          return (
            <div key={userId} className="absolute top-0 left-0 transition-transform duration-75 ease-linear" style={{ transform: `translate(${left}px, ${top}px)` }}>
              <svg width="18" height="18" viewBox="0 0 18 18" className={c.down ? 'scale-90' : ''} style={{ filter: 'drop-shadow(0 1px 2px rgb(0 0 0 / 0.35))' }}>
                <path d="M1 1 L16 7.5 L9 9 L7 16 Z" fill={m.avatarColor} stroke="white" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
              <div className="mt-0.5 ml-3 flex items-center gap-1.5 rounded-full py-0.5 pr-2.5 pl-0.5 text-[12px] font-semibold whitespace-nowrap text-white shadow-md" style={{ background: m.avatarColor }}>
                <Avatar name={memberName(m)} color={m.avatarColor} src={m.avatarUrl} size={20} />
                {memberName(m).split(' ')[0]}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
