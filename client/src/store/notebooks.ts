// Cadernos de lousas da biblioteca (ver server/src/studyNotebooks.ts): a lista de cada sala e o caderno aberto em
// tela cheia (components/study/NotebookView.tsx). Mudou alguma coisa (inclusive a foto de uma lousa colada): o
// servidor avisa com o mesmo "study:shelf" da estante e a lista é buscada de novo.
import { create } from 'zustand';
import type { NotebookCover, StudyNotebook } from '../../../shared/study.ts';
import { api } from '../lib/api';
import { toast } from './toast';

export interface OpenNotebook {
  id: string;
  channelId: string;
  origin: { x: number; y: number; w: number; h: number } | null;
}

interface NotebookStore {
  lists: Record<string, StudyNotebook[]>;
  open: OpenNotebook | null;
  /** a lousa que acabou de ser colada (entra com a animação de colar) */
  justPasted: string | null;
  load: (channelId: string) => Promise<void>;
  create: (channelId: string, title: string, cover: NotebookCover, locked?: boolean) => Promise<StudyNotebook | null>;
  update: (channelId: string, id: string, patch: { title?: string; cover?: NotebookCover; locked?: boolean }) => Promise<boolean>;
  remove: (channelId: string, id: string) => Promise<boolean>;
  paste: (channelId: string, id: string, itemId: string) => Promise<boolean>;
  caption: (channelId: string, id: string, itemId: string, caption: string) => Promise<boolean>;
  unpaste: (channelId: string, id: string, itemId: string) => Promise<boolean>;
  show: (channelId: string, id: string, from?: Element | null) => void;
  close: () => void;
}

const put = (list: StudyNotebook[] | undefined, nb: StudyNotebook) => [nb, ...(list ?? []).filter((n) => n.id !== nb.id)];

export const useNotebooks = create<NotebookStore>((set) => ({
  lists: {},
  open: null,
  justPasted: null,

  load: async (channelId) => {
    try {
      const list = await api.get<StudyNotebook[]>(`/channels/${channelId}/study/notebooks`);
      set((s) => ({ lists: { ...s.lists, [channelId]: list } }));
    } catch {
      // sem acesso: sem cadernos
    }
  },

  create: async (channelId, title, cover, locked = false) => {
    try {
      const nb = await api.post<StudyNotebook>(`/channels/${channelId}/study/notebooks`, { title, cover, locked });
      set((s) => ({ lists: { ...s.lists, [channelId]: put(s.lists[channelId], nb) } }));
      return nb;
    } catch (err) {
      toast.error(err);
      return null;
    }
  },

  update: async (channelId, id, patch) => {
    try {
      const nb = await api.patch<StudyNotebook>(`/study/notebooks/${id}`, patch);
      set((s) => ({ lists: { ...s.lists, [channelId]: (s.lists[channelId] ?? []).map((n) => (n.id === id ? nb : n)) } }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  remove: async (channelId, id) => {
    try {
      await api.del(`/study/notebooks/${id}`);
      set((s) => ({ lists: { ...s.lists, [channelId]: (s.lists[channelId] ?? []).filter((n) => n.id !== id) }, open: s.open?.id === id ? null : s.open }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  paste: async (channelId, id, itemId) => {
    try {
      const nb = await api.post<StudyNotebook>(`/study/notebooks/${id}/slots`, { itemId });
      set((s) => ({ justPasted: itemId, lists: { ...s.lists, [channelId]: (s.lists[channelId] ?? []).map((n) => (n.id === id ? nb : n)) } }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  caption: async (channelId, id, itemId, caption) => {
    try {
      const nb = await api.patch<StudyNotebook>(`/study/notebooks/${id}/slots/${itemId}`, { caption });
      set((s) => ({ lists: { ...s.lists, [channelId]: (s.lists[channelId] ?? []).map((n) => (n.id === id ? nb : n)) } }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  unpaste: async (channelId, id, itemId) => {
    try {
      await api.del(`/study/notebooks/${id}/slots/${itemId}`);
      set((s) => ({
        lists: { ...s.lists, [channelId]: (s.lists[channelId] ?? []).map((n) => (n.id === id ? { ...n, slots: n.slots.filter((x) => x.itemId !== itemId) } : n)) },
      }));
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },

  show: (channelId, id, from) => {
    const r = from?.getBoundingClientRect();
    set({ open: { id, channelId, origin: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null } });
  },

  close: () => set({ open: null }),
}));

export function receiveNotebooksChanged(d: { channelId: string }) {
  if (useNotebooks.getState().lists[d.channelId]) void useNotebooks.getState().load(d.channelId);
}

export const useNotebook = (channelId: string, id: string | undefined) => useNotebooks((s) => (id ? s.lists[channelId]?.find((n) => n.id === id) : undefined));
