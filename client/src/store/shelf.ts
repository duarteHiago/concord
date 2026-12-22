// Estante da sala de estudo (ver server/src/studyBoard.ts): as lousas guardadas de cada biblioteca e a que está
// aberta agora em tela cheia. O que acontece dentro de uma lousa aberta fica em components/study/BoardCanvas.tsx.
import { create } from 'zustand';
import type { StudyItem } from '../../../shared/study.ts';
import { api } from '../lib/api';
import { toast } from './toast';

export interface OpenBoard {
  itemId: string;
  channelId: string;
  /** onde estava o cartão (a lousa abre crescendo a partir dele, como um app no iPhone) */
  origin: { x: number; y: number; w: number; h: number } | null;
}

interface ShelfStore {
  items: Record<string, StudyItem[]>;
  open: OpenBoard | null;
  load: (channelId: string) => Promise<void>;
  create: (channelId: string, title: string, subjectId: string | null) => Promise<StudyItem | null>;
  rename: (channelId: string, itemId: string, patch: { title?: string; subjectId?: string | null }) => Promise<boolean>;
  remove: (channelId: string, itemId: string) => Promise<boolean>;
  show: (channelId: string, itemId: string, from?: Element | null) => void;
  /** a minha lousa pessoal desta biblioteca (o servidor cria na primeira vez) */
  openMine: (channelId: string, from?: Element | null) => Promise<void>;
  setShared: (itemId: string, shared: boolean) => Promise<boolean>;
  toShelf: (channelId: string, itemId: string) => Promise<boolean>;
  close: () => void;
}

export const useShelf = create<ShelfStore>((set, get) => ({
  items: {},
  open: null,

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
      await api.del(`/study/items/${itemId}`);
      set((s) => ({
        items: { ...s.items, [channelId]: (s.items[channelId] ?? []).filter((i) => i.id !== itemId) },
        open: s.open?.itemId === itemId ? null : s.open,
      }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  show: (channelId, itemId, from) => {
    const r = from?.getBoundingClientRect();
    set({ open: { itemId, channelId, origin: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null } });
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
}
