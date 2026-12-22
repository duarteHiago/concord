// Sala de estudo (ver shared/study.ts): quem está sentado em cada biblioteca, as mesas e o pomodoro (vêm do servidor
// pelo socket), onde eu estou sentado, o meu status e os chamados que chegaram. A voz das mesas é a de sempre
// (store/voice.ts): entrar numa mesa é entrar numa "sala" cujo id é o da mesa.
import { create } from 'zustand';
import { isTableId, type Pomodoro, type StudyState, type StudyStatus, type StudySubject } from '../../../shared/study.ts';
import { api } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { Channel, ServerDetail } from '../lib/types';
import { useApp } from './app';
import { toast } from './toast';
import { useVoice } from './voice';

export interface IncomingCall {
  id: string;
  serverId: string;
  channelId: string;
  tableId: string;
  tableName: string;
  fromId: string;
  at: number;
}

interface Ack {
  ok: boolean;
  error?: string;
  state?: StudyState & { now: number };
  tableId?: string;
  joinNow?: boolean;
}

interface StudyStore {
  /** estado de cada biblioteca já vista; `offset` = relógio do servidor − o daqui (para o pomodoro bater) */
  states: Record<string, StudyState & { offset: number }>;
  /** biblioteca onde estou sentado (uma por vez) */
  seated: { serverId: string; channelId: string } | null;
  calls: IncomingCall[];
  load: (channelId: string) => Promise<void>;
  apply: (state: StudyState & { now: number }) => void;
  enter: (serverId: string, channelId: string) => Promise<boolean>;
  leave: () => void;
  setStatus: (channelId: string, patch: Partial<StudyStatus>) => void;
  createTable: (serverId: string, channelId: string, subjectId: string | null, name: string) => Promise<void>;
  joinTable: (serverId: string, tableId: string) => Promise<void>;
  call: (serverId: string, channelId: string, userId: string) => Promise<void>;
  answer: (call: IncomingCall, accept: boolean) => void;
  pomodoro: (channelId: string, action: 'start' | 'stop' | 'skip', focusMin?: number, breakMin?: number) => void;
  saveSubjects: (channelId: string, subjects: StudySubject[]) => Promise<boolean>;
}

const STATUS_KEY = (channelId: string) => `concord.study.${channelId}`;

/** O meu status nesta biblioteca (fica neste aparelho, para a próxima vez que eu sentar). */
export function readStatus(channelId: string): StudyStatus {
  try {
    const raw = JSON.parse(localStorage.getItem(STATUS_KEY(channelId)) ?? '{}') as Partial<StudyStatus>;
    return {
      subjectId: raw.subjectId ?? null,
      topic: raw.topic ?? '',
      hidden: raw.hidden === true,
      dnd: raw.dnd === true,
    };
  } catch {
    return { subjectId: null, topic: '', hidden: false, dnd: false };
  }
}

function writeStatus(channelId: string, status: StudyStatus) {
  try {
    localStorage.setItem(STATUS_KEY(channelId), JSON.stringify(status));
  } catch {
    // sem armazenamento: vale só até recarregar
  }
}

function emit(event: string, data: unknown): Promise<Ack> {
  const socket = getSocket();
  if (!socket?.connected)
    return Promise.resolve({
      ok: false,
      error: 'Sem conexão. Tente de novo em instantes.',
    });
  return new Promise((resolve) => {
    const timer = setTimeout(
      () =>
        resolve({
          ok: false,
          error: 'O servidor não respondeu. Tente de novo.',
        }),
      8000,
    );
    socket.emit(event, data, (r: Ack) => {
      clearTimeout(timer);
      resolve(r ?? { ok: true });
    });
  });
}

/** Sininho curto do pomodoro (dois tons, baixinho), feito na hora: sem arquivo de som. */
function chime(up: boolean) {
  try {
    const ctx = new AudioContext();
    const notes = up ? [660, 880] : [880, 660];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.65);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    // sem áudio (aba sem interação etc.): só o aviso
  }
}

const callTimers = new Map<string, number>();
const CALL_MS = 30_000;

export const useStudy = create<StudyStore>((set, get) => ({
  states: {},
  seated: null,
  calls: [],

  load: async (channelId) => {
    try {
      get().apply(await api.get<StudyState & { now: number }>(`/channels/${channelId}/study`));
    } catch {
      // sem acesso ou desligada: a tela mostra o aviso
    }
  },

  apply: (state) => {
    const prev = get().states[state.channelId];
    const seated = get().seated;
    set((s) => ({
      states: {
        ...s.states,
        [state.channelId]: { ...state, offset: state.now - Date.now() },
      },
    }));
    // pomodoro trocou de fase: quem está sentado ouve o sininho
    const a: Pomodoro | null | undefined = prev?.pomodoro;
    const b = state.pomodoro;
    if (seated?.channelId === state.channelId && a && b && a.phase !== b.phase && useVoice.getState().deafened !== true) {
      chime(b.phase === 'focus');
      toast.info(b.phase === 'break' ? `Pausa de ${b.breakMin} minutos. Levanta, alonga, bebe água.` : 'De volta ao foco.');
    }
    // fui tirado da biblioteca (outra aba sentou em outro lugar, a sala foi apagada): o app acompanha
    const me = useApp.getState().me?.id;
    if (seated?.channelId === state.channelId && me && !state.people.some((p) => p.userId === me) && prev?.people.some((p) => p.userId === me)) {
      set({ seated: null });
    }
  },

  enter: async (serverId, channelId) => {
    const r = await emit('study:enter', {
      channelId,
      status: readStatus(channelId),
    });
    if (!r.ok) {
      toast.error(r.error ?? 'Não deu para sentar agora');
      return false;
    }
    set({ seated: { serverId, channelId } });
    if (r.state) get().apply(r.state);
    return true;
  },

  leave: () => {
    const seated = get().seated;
    if (!seated) return;
    getSocket()?.emit('study:leave', { channelId: seated.channelId });
    set({ seated: null });
  },

  setStatus: (channelId, patch) => {
    const next = { ...readStatus(channelId), ...patch };
    writeStatus(channelId, next);
    if (get().seated?.channelId !== channelId) return;
    void emit('study:status', { channelId, status: next }).then((r) => {
      if (!r.ok) toast.error(r.error ?? 'Não deu para mudar o status');
    });
  },

  createTable: async (serverId, channelId, subjectId, name) => {
    try {
      const t = await api.post<{ id: string }>(`/channels/${channelId}/study/tables`, { subjectId, name });
      await get().joinTable(serverId, t.id);
    } catch (err) {
      toast.error(err);
    }
  },

  joinTable: async (serverId, tableId) => {
    await useVoice.getState().join(serverId, tableId);
  },

  call: async (serverId, channelId, userId) => {
    const r = await emit('study:call', { channelId, userId });
    if (!r.ok) return void toast.error(r.error ?? 'Não deu para chamar agora');
    if (r.joinNow && r.tableId) await get().joinTable(serverId, r.tableId);
    toast.success('Chamado enviado. Se aceitar, a pessoa senta com você.');
  },

  answer: (call, accept) => {
    window.clearTimeout(callTimers.get(call.id));
    callTimers.delete(call.id);
    set((s) => ({ calls: s.calls.filter((c) => c.id !== call.id) }));
    getSocket()?.emit('study:answer', {
      channelId: call.channelId,
      fromId: call.fromId,
      accept,
    });
    if (!accept) return;
    const app = useApp.getState();
    app.openServer(call.serverId);
    app.openChannel(call.serverId, call.channelId);
    void get().joinTable(call.serverId, call.tableId);
  },

  pomodoro: (channelId, action, focusMin, breakMin) => {
    void emit('study:pomodoro', { channelId, action, focusMin, breakMin }).then((r) => {
      if (!r.ok) toast.error(r.error ?? 'Não deu para mexer no pomodoro');
    });
  },

  saveSubjects: async (channelId, subjects) => {
    try {
      await api.put(`/channels/${channelId}/study`, { subjects });
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    }
  },
}));

/** Chegou um chamado: fica na tela por CALL_MS (depois some sozinho, como recusado sem aviso). */
export function receiveStudyCall(d: Omit<IncomingCall, 'id' | 'at'>) {
  const id = `${d.fromId}:${d.tableId}`;
  if (useStudy.getState().calls.some((c) => c.id === id)) return;
  useStudy.setState((s) => ({
    calls: [...s.calls.slice(-2), { ...d, id, at: Date.now() }],
  }));
  callTimers.set(
    id,
    window.setTimeout(() => {
      callTimers.delete(id);
      useStudy.setState((s) => ({ calls: s.calls.filter((c) => c.id !== id) }));
    }, CALL_MS),
  );
  chime(true);
}

export function receiveStudyDeclined(d: { userId: string }) {
  const detail = Object.values(useApp.getState().details).find((x) => x.members.some((m) => m.id === d.userId));
  const m = detail?.members.find((x) => x.id === d.userId);
  toast.info(`${m ? m.nickname || m.displayName : 'A pessoa'} não pode agora.`);
}

/** Voltou a conexão: senta de novo onde estava (o servidor esquece quem caiu). */
export function rejoinStudy() {
  const seated = useStudy.getState().seated;
  if (!seated) return;
  void emit('study:enter', {
    channelId: seated.channelId,
    status: readStatus(seated.channelId),
  }).then((r) => {
    if (r.ok && r.state) useStudy.getState().apply(r.state);
    else useStudy.setState({ seated: null });
  });
}

/**
 * Canal de voz de uma conexão: a sala de verdade ou, se for uma mesa, uma "sala" montada com o nome da mesa e as
 * permissões da biblioteca (é o que a VoiceView e o painel de voz precisam).
 */
export function voiceChannelOf(detail: ServerDetail | undefined, channelId: string | null | undefined): Channel | undefined {
  if (!detail || !channelId) return undefined;
  if (!isTableId(channelId)) return detail.channels.find((c) => c.id === channelId);
  for (const st of Object.values(useStudy.getState().states)) {
    const t = st.tables.find((x) => x.id === channelId);
    if (!t) continue;
    const parent = detail.channels.find((c) => c.id === st.channelId);
    if (!parent) return undefined;
    return {
      ...parent,
      id: t.id,
      name: t.name,
      type: 'voice',
      topic: '',
      userLimit: 8,
      stage: false,
      recording: null,
    };
  }
  return undefined;
}

/** Biblioteca de uma mesa (pelo estado já carregado). */
export function studyIdOf(tableId: string): string | null {
  for (const st of Object.values(useStudy.getState().states)) if (st.tables.some((t) => t.id === tableId)) return st.channelId;
  return null;
}

/** A mesa em que estou agora e a biblioteca dela, se estou numa (seletores que devolvem valores estáveis). */
export function useMyTable() {
  const channelId = useVoice((s) => (s.status !== 'idle' ? s.channelId : null));
  const table = useStudy((s) => {
    if (!isTableId(channelId)) return null;
    for (const st of Object.values(s.states)) {
      const t = st.tables.find((x) => x.id === channelId);
      if (t) return t;
    }
    return null;
  });
  const studyId = useStudy((s) => {
    if (!table) return null;
    for (const st of Object.values(s.states)) if (st.tables.some((x) => x.id === table.id)) return st.channelId;
    return null;
  });
  return table && studyId ? { table, studyId } : null;
}

// entrou numa mesa: já senta na biblioteca dela como "Estudando" (com o status guardado neste aparelho), sem
// precisar voltar à biblioteca e tocar em "Sentar". Vale para todo jeito de entrar: card, chamado aceito, mesa nova.
useVoice.subscribe((s, prev) => {
  if (s.status !== 'connected' || !s.channelId || !s.serverId) return;
  if (prev.status === 'connected' && prev.channelId === s.channelId) return;
  const library = studyIdOf(s.channelId);
  if (!library || useStudy.getState().seated?.channelId === library) return;
  void useStudy.getState().enter(s.serverId, library);
});
