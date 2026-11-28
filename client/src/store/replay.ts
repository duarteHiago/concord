// Replay da sala (clipes): com ele ligado, o aparelho guarda sempre os últimos 2 min da sala (vídeo da sala com as
// vozes, o mesmo da gravação), só na memória. "Salvar replay" (botão ou atalho) grava esses 2 min no disco do
// aparelho; dali a pessoa recorta até 20 s no editor e publica no feed de clipes do servidor.
//
// Como a gravação, é consentimento da sala: o servidor confere a permissão e todos veem o selo REPLAY.
import { create } from 'zustand';
import { REPLAY_SECONDS } from '../../../shared/highlights.ts';
import { CallRecorder } from '../lib/callRecorder';
import { canRecordVideoFast, type VideoQuality } from '../lib/callVideo';
import { listReplays, saveReplay, type ReplayMeta } from '../lib/replayLibrary';
import { getSocket } from '../lib/socket';
import { playSound } from '../lib/sounds';
import { memberName } from '../lib/types';
import { useApp } from './app';
import { toast } from './toast';
import { useVoice } from './voice';

/** Dá para ligar o replay neste navegador? (precisa do caminho leve: worker + placa de vídeo) */
export const canReplay = () => typeof window !== 'undefined' && 'AudioContext' in window && canRecordVideoFast();

export type ReplayQuality = Extract<VideoQuality, '720p30' | '1080p30'>;
const QUALITY_KEY = 'concord.replayQuality';
export const replayQuality = (): ReplayQuality => {
  try {
    return localStorage.getItem(QUALITY_KEY) === '1080p30' ? '1080p30' : '720p30';
  } catch {
    return '720p30';
  }
};
export const setReplayQuality = (q: ReplayQuality) => {
  try {
    localStorage.setItem(QUALITY_KEY, q);
  } catch {
    // sem armazenamento: vale só agora
  }
};

interface ReplayStore {
  status: 'idle' | 'starting' | 'on';
  saving: boolean;
  /** quando ligou (o anel só fica cheio depois de 2 min) */
  startedAt: number | null;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  save: () => Promise<void>;

  /** replays guardados no aparelho */
  library: ReplayMeta[];
  refreshLibrary: () => Promise<void>;
  /** replay aberto no editor */
  editing: ReplayMeta | null;
  openEditor: (meta: ReplayMeta) => void;
  closeEditor: () => void;

  /** feed de clipes aberto (servidor) */
  feedServerId: string | null;
  /** abrir o feed já na lista "Meus replays" */
  feedTab: 'feed' | 'mine';
  openFeed: (serverId: string, tab?: 'feed' | 'mine') => void;
  closeFeed: () => void;
}

let recorder: CallRecorder | null = null;

function announce(on: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = getSocket();
    if (!socket) return reject(new Error('Sem conexão com o Concord'));
    const timeout = setTimeout(() => reject(new Error('O Concord não respondeu. Tente de novo.')), 5000);
    socket.emit('voice:replay', { on }, (r: { ok: boolean; error?: string }) => {
      clearTimeout(timeout);
      if (r?.ok) resolve();
      else reject(new Error(r?.error ?? 'Não foi possível ligar o replay'));
    });
  });
}

export const useReplay = create<ReplayStore>((set, get) => ({
  status: 'idle',
  saving: false,
  startedAt: null,

  start: async () => {
    const voice = useVoice.getState();
    const room = voice.room;
    if (!room || !voice.serverId || !voice.channelId || get().status !== 'idle') return;
    const app = useApp.getState();
    const detail = app.details[voice.serverId];
    const channel = detail?.channels.find((c) => c.id === voice.channelId);
    // ainda dentro do clique: o navegador só libera áudio com um gesto da pessoa
    const ctx = new AudioContext();
    void ctx.resume();
    set({ status: 'starting' });
    try {
      await announce(true);
      recorder = await CallRecorder.start(
        room,
        {
          mode: 'mixed',
          // o som do jogo ou do vídeo transmitido é metade do lance
          streamAudio: true,
          dir: null,
          temp: false,
          roomName: channel?.name ?? 'sala',
          myIdentity: app.me?.id ?? '',
          nameOf: (id) => {
            const m = detail?.members.find((x) => x.id === id);
            return m ? memberName(m) : (room.remoteParticipants.get(id)?.name ?? id);
          },
          infoOf: (id) => {
            const m = detail?.members.find((x) => x.id === id);
            return { name: m ? memberName(m) : (room.remoteParticipants.get(id)?.name ?? 'Alguém'), color: m?.avatarColor ?? '#5865f2', avatarUrl: m?.avatarUrl ?? null };
          },
          video: replayQuality(),
          sources: null,
          replay: REPLAY_SECONDS,
        },
        ctx,
      );
      useVoice.getState().setReplayScreens(true);
      set({ status: 'on', startedAt: Date.now() });
      playSound('recordStart');
    } catch (err) {
      recorder = null;
      if (ctx.state !== 'closed') void ctx.close();
      set({ status: 'idle', startedAt: null });
      void announce(false).catch(() => {});
      toast.error(err);
    }
  },

  stop: async () => {
    const r = recorder;
    recorder = null;
    if (get().status === 'idle') return;
    set({ status: 'idle', startedAt: null, saving: false });
    useVoice.getState().setReplayScreens(false);
    void announce(false).catch(() => {});
    playSound('recordStop');
    await r?.stop().catch(() => {});
  },

  save: async () => {
    if (!recorder || get().status !== 'on' || get().saving) {
      if (get().status === 'idle') toast.info('Ligue o replay na sala de voz para salvar os últimos 2 minutos.');
      return;
    }
    set({ saving: true });
    try {
      const shot = await recorder.snapshot();
      const voice = useVoice.getState();
      const app = useApp.getState();
      const detail = voice.serverId ? app.details[voice.serverId] : undefined;
      const room = detail?.channels.find((c) => c.id === voice.channelId);
      const meta = await saveReplay(new Blob([shot.data], { type: 'video/mp4' }), {
        serverId: voice.serverId ?? '',
        serverName: detail?.server.name ?? '',
        roomName: room?.name ?? 'sala',
        createdAt: Date.now(),
        seconds: Math.round(shot.seconds),
      });
      playSound('replaySaved');
      void get().refreshLibrary();
      const s = Math.round(shot.seconds);
      toast.action(`Replay salvo: ${s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`} no seu aparelho.`, 'Recortar', () => get().openEditor(meta));
    } catch (err) {
      toast.error(err);
    } finally {
      set({ saving: false });
    }
  },

  library: [],
  refreshLibrary: async () => set({ library: await listReplays().catch(() => []) }),
  editing: null,
  openEditor: (meta) => set({ editing: meta }),
  closeEditor: () => set({ editing: null }),

  feedServerId: null,
  feedTab: 'feed',
  openFeed: (serverId, tab = 'feed') => set({ feedServerId: serverId, feedTab: tab }),
  closeFeed: () => set({ feedServerId: null }),
}));

// ---------------------------------------------------------------- vigias

// saiu da sala, trocou de sala ou caiu a conexão: o replay desliga (o consentimento é por sala)
useVoice.subscribe((s, prev) => {
  const left = s.status === 'idle' || s.channelId !== prev.channelId;
  if (left && useReplay.getState().status !== 'idle') void useReplay.getState().stop();
});

// alguém da sua sala ligou ou desligou o replay: aviso (o selo aparece no nome da pessoa)
useApp.subscribe((s, prev) => {
  const { serverId, channelId } = useVoice.getState();
  if (!serverId || !channelId || s.voiceStates === prev.voiceStates) return;
  const me = s.me?.id;
  const now = (s.voiceStates[serverId] ?? []).filter((v) => v.channelId === channelId);
  const before = new Map((prev.voiceStates[serverId] ?? []).filter((v) => v.channelId === channelId).map((v) => [v.userId, v]));
  for (const v of now) {
    if (v.userId === me) continue;
    const was = before.get(v.userId);
    if (!!v.replay === !!was?.replay) continue;
    const m = s.details[serverId]?.members.find((x) => x.id === v.userId);
    const name = m ? memberName(m) : 'Alguém';
    // quem já estava com o replay ligado quando você entrou também avisa (o "was" não existe)
    if (v.replay) toast.info(`${name} ${was ? 'ligou' : 'está com'} o replay: os últimos 2 min da sala ficam guardados no aparelho de quem ligou, para salvar clipes.`);
    else if (was) toast.info(`${name} desligou o replay.`);
  }
});

// fechar a aba com o replay ligado: avisa o servidor
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (useReplay.getState().status !== 'idle') void announce(false).catch(() => {});
  });
}
