// Estante da sala de estudo (ver server/src/studyBoard.ts): as lousas guardadas de cada biblioteca e a que está
// aberta agora em tela cheia. O que acontece dentro de uma lousa aberta fica em components/study/BoardCanvas.tsx.
import { create } from 'zustand';
import { PDF_MAX_BYTES, type BoardEditMode, type StudyItem, type StudyItemKind, type StudyTrashItem } from '../../../shared/study.ts';
import { api, getToken } from '../lib/api';
import { toast } from './toast';

export interface OpenBoard {
  itemId: string;
  channelId: string;
  kind: StudyItemKind;
  /** onde estava o cartão (a lousa abre crescendo a partir dele, como um app no iPhone) */
  origin: { x: number; y: number; w: number; h: number } | null;
  /** veio da troca rápida (QuickSwitch): aparece na hora, sem crescer */
  swap?: boolean;
}

interface ShelfStore {
  items: Record<string, StudyItem[]>;
  open: OpenBoard | null;
  load: (channelId: string) => Promise<void>;
  create: (channelId: string, title: string, subjectId: string | null) => Promise<StudyItem | null>;
  rename: (channelId: string, itemId: string, patch: { title?: string; subjectId?: string | null }) => Promise<boolean>;
  remove: (channelId: string, itemId: string) => Promise<boolean>;
  /** quem desenha numa lousa da estante */
  setEditMode: (channelId: string, itemId: string, editMode: BoardEditMode) => Promise<boolean>;
  /** lixeira de cada biblioteca (só quando alguém abriu) */
  trash: Record<string, StudyTrashItem[]>;
  loadTrash: (channelId: string) => Promise<void>;
  restore: (channelId: string, itemId: string) => Promise<boolean>;
  purge: (channelId: string, itemId: string) => Promise<boolean>;
  show: (channelId: string, itemId: string, from?: Element | null, swap?: boolean) => void;
  /** a minha lousa pessoal desta biblioteca (o servidor cria na primeira vez) */
  openMine: (channelId: string, from?: Element | null) => Promise<void>;
  setShared: (itemId: string, shared: boolean) => Promise<boolean>;
  /** envia um PDF para a estante (conta as páginas e faz a capa aqui mesmo, antes de subir) */
  uploadPdf: (channelId: string, file: File, subjectId: string | null) => Promise<StudyItem | null>;
  /** nome do PDF que está subindo agora (para o cartão de "enviando") */
  uploading: string | null;
  toShelf: (channelId: string, itemId: string) => Promise<boolean>;
  close: () => void;
}

export const useShelf = create<ShelfStore>((set, get) => ({
  items: {},
  trash: {},
  open: null,
  uploading: null,

  load: async (channelId) => {
    try {
      const list = await api.get<StudyItem[]>(`/channels/${channelId}/study/items`);
      set((s) => ({ items: { ...s.items, [channelId]: list } }));
    } catch {
      // sem acesso: a estante fica vazia
    }
  },

  create: async (channelId, title, subjectId) => {
    try {
      const item = await api.post<StudyItem>(`/channels/${channelId}/study/items`, { title, subjectId });
      set((s) => ({ items: { ...s.items, [channelId]: [item, ...(s.items[channelId] ?? []).filter((i) => i.id !== item.id)] } }));
      return item;
    } catch (err) {
      toast.error(err);
      return null;
    }
  },

  rename: async (channelId, itemId, patch) => {
    try {
      await api.patch(`/study/items/${itemId}`, patch);
      set((s) => ({ items: { ...s.items, [channelId]: (s.items[channelId] ?? []).map((i) => (i.id === itemId ? { ...i, ...patch } as StudyItem : i)) } }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  remove: async (channelId, itemId) => {
    try {
      const item = get().items[channelId]?.find((i) => i.id === itemId);
      await api.del(`/study/items/${itemId}`);
      set((s) => ({
        items: { ...s.items, [channelId]: (s.items[channelId] ?? []).filter((i) => i.id !== itemId) },
        open: s.open?.itemId === itemId ? null : s.open,
      }));
      // da estante vai para a lixeira (a lousa pessoal sai de vez)
      if (item && !item.personal) toast.action(`"${item.title}" foi para a lixeira`, 'Desfazer', () => void get().restore(channelId, itemId));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  setEditMode: async (channelId, itemId, editMode) => {
    try {
      await api.patch(`/study/items/${itemId}`, { editMode });
      set((s) => ({ items: { ...s.items, [channelId]: (s.items[channelId] ?? []).map((i) => (i.id === itemId ? { ...i, editMode } : i)) } }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  loadTrash: async (channelId) => {
    try {
      const list = await api.get<StudyTrashItem[]>(`/channels/${channelId}/study/trash`);
      set((s) => ({ trash: { ...s.trash, [channelId]: list } }));
    } catch {
      // sem permissão ou sem rede: a lixeira fica como estava
    }
  },

  restore: async (channelId, itemId) => {
    try {
      await api.post(`/study/trash/${itemId}/restore`, {});
      set((s) => ({ trash: { ...s.trash, [channelId]: (s.trash[channelId] ?? []).filter((t) => t.id !== itemId) } }));
      void get().load(channelId);
      toast.success('Voltou para a estante');
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  purge: async (channelId, itemId) => {
    try {
      await api.del(`/study/trash/${itemId}`);
      set((s) => ({ trash: { ...s.trash, [channelId]: (s.trash[channelId] ?? []).filter((t) => t.id !== itemId) } }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  show: (channelId, itemId, from, swap) => {
    const r = from?.getBoundingClientRect();
    const kind = get().items[channelId]?.find((i) => i.id === itemId)?.kind ?? 'board';
    set({ open: { itemId, channelId, kind, origin: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null, swap } });
  },

  openMine: async (channelId, from) => {
    try {
      const item = await api.post<StudyItem>(`/channels/${channelId}/study/my-board`, {});
      get().show(channelId, item.id, from);
    } catch (err) {
      toast.error(err);
    }
  },

  setShared: async (itemId, shared) => {
    try {
      await api.patch(`/study/items/${itemId}`, { shared });
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  uploadPdf: async (channelId, file, subjectId) => {
    if (get().uploading) return null;
    if (file.size > PDF_MAX_BYTES) {
      toast.error(`PDF muito grande (máx. ${PDF_MAX_BYTES / 1024 / 1024} MB)`);
      return null;
    }
    set({ uploading: file.name });
    try {
      const data = await file.arrayBuffer();
      const { inspectPdf } = await import('../lib/pdf');
      const info = await inspectPdf(data).catch(() => {
        throw new Error('Não deu para abrir este PDF (está protegido ou estragado?)');
      });
      const token = getToken();
      const q = new URLSearchParams({ name: file.name, pages: String(info.pages), ...(subjectId ? { subjectId } : {}) });
      const res = await fetch(`/api/channels/${channelId}/study/pdfs?${q}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: data,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `Erro ${res.status}`);
      const item = body as StudyItem;
      if (info.thumb) {
        await api.post(`/study/items/${item.id}/thumb`, { dataUrl: info.thumb }).catch(() => {});
        item.thumb = info.thumb;
      }
      set((s) => ({ items: { ...s.items, [channelId]: [item, ...(s.items[channelId] ?? []).filter((i) => i.id !== item.id)] } }));
      return item;
    } catch (err) {
      toast.error(err);
      return null;
    } finally {
      set({ uploading: null });
    }
  },

  toShelf: async (channelId, itemId) => {
    try {
      await api.patch(`/study/items/${itemId}`, { toShelf: true });
      void get().load(channelId);
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  close: () => {
    const open = get().open;
    if (open) void get().load(open.channelId);
    set({ open: null });
  },
}));

/** Alguém mexeu na estante (pelo socket): busca de novo, se eu já estava vendo esta biblioteca. */
export function receiveShelfChanged(d: { channelId: string }) {
  if (useShelf.getState().items[d.channelId]) void useShelf.getState().load(d.channelId);
  if (useShelf.getState().trash[d.channelId]) void useShelf.getState().loadTrash(d.channelId);
}
