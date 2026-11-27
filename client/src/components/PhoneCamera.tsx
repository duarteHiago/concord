// Câmera do celular na call do PC (ver shared/phoneCamera.ts). No celular, a tela cheia mostra a prévia, vira
// entre a câmera da frente e a de trás e desliga. O celular entra na sala como acompanhante da conta, só com a
// câmera: o som da call continua no PC. No PC, o QR code do topo da sala abre esta tela direto.
import { Room, RoomEvent, Track, VideoPresets, createLocalVideoTrack, type LocalVideoTrack } from 'livekit-client';
import QRCode from 'qrcode';
import { SwitchCamera, Video, VideoOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { api } from '../lib/api';
import { desktop } from '../lib/desktop';
import { getSocket } from '../lib/socket';
import { toast } from '../store/toast';
import { Spinner, cx } from './ui';

/** Celular ou tablet (tela de toque, fora do app desktop): onde a câmera vira a da call. */
const phoneCamAvailable = () => !desktop && typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

/** Tela da câmera aberta. Abre pelo botão do Deck ou pelo link /?camera=1 (QR code da sala no PC). */
export const usePhoneCam = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: typeof location !== 'undefined' && new URLSearchParams(location.search).has('camera') && phoneCamAvailable(),
  set: (open) => set({ open }),
}));

export const phoneCamUrl = () => `${location.origin}/?camera=1`;

export function PhoneCameraScreen() {
  const open = usePhoneCam((s) => s.open);
  // o link aberto no PC: só tira o parâmetro do endereço
  useEffect(() => {
    if (phoneCamAvailable()) return;
    const q = new URLSearchParams(location.search);
    if (!q.has('camera')) return;
    q.delete('camera');
    history.replaceState(null, '', location.pathname + (q.size ? `?${q}` : '') + location.hash);
  }, []);
  if (!open || !phoneCamAvailable()) return null;
  return <PhoneCameraInner />;
}

type Status = { kind: 'connecting' } | { kind: 'live'; channelName: string } | { kind: 'error'; message: string };

function PhoneCameraInner() {
  const close = () => usePhoneCam.getState().set(false);
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>({ kind: 'connecting' });
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const session = useRef<{ room: Room; track: LocalVideoTrack } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let wake: { release: () => Promise<void> } | null = null;
    const socket = getSocket();
    const stop = async () => {
      const s = session.current;
      session.current = null;
      socket?.emit('voice:phone-camera', { on: false });
      s?.track.stop();
      await s?.room.disconnect();
      await wake?.release().catch(() => {});
    };
    // a call no PC acabou ou a câmera deixou de valer ali: o servidor avisa e o celular sai
    const onStop = ({ reason }: { reason: string }) => {
      void stop();
      toast.info(reason);
      close();
    };
    socket?.on('voice:phone-camera-stop', onStop);

    void (async () => {
      setStatus({ kind: 'connecting' });
      try {
        const { token, url, channelName } = await api.post<{ token: string; url: string | null; channelName: string }>('/me/voice/phone-camera');
        const room = new Room({ adaptiveStream: false, dynacast: true });
        const wsUrl = url ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/livekit`;
        await room.connect(wsUrl, token, { autoSubscribe: false });
        const track = await createLocalVideoTrack({ facingMode: 'user', resolution: VideoPresets.h720.resolution });
        if (cancelled) {
          track.stop();
          await room.disconnect();
          return;
        }
        await room.localParticipant.publishTrack(track, { source: Track.Source.Camera, simulcast: true, videoEncoding: { maxBitrate: 1_800_000, maxFramerate: 30 } });
        session.current = { room, track };
        if (video.current) track.attach(video.current);
        room.on(RoomEvent.Disconnected, () => {
          if (session.current?.room !== room) return;
          session.current = null;
          setStatus({ kind: 'error', message: 'A conexão da câmera caiu.' });
        });
        socket?.emit('voice:phone-camera', { on: true });
        // tela apagada mataria a câmera: pede para o celular ficar aceso enquanto transmite
        wake = (await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
          ?.request('screen')
          .catch(() => null)) ?? null;
        setStatus({ kind: 'live', channelName });
      } catch (err) {
        if (!cancelled) setStatus({ kind: 'error', message: (err as Error).message || 'Não deu para ligar a câmera.' });
      }
    })();

    return () => {
      cancelled = true;
      socket?.off('voice:phone-camera-stop', onStop);
      void stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  async function flip() {
    const s = session.current;
    if (!s) return;
    const next = facing === 'user' ? 'environment' : 'user';
    try {
      await s.track.restartTrack({ facingMode: next, resolution: VideoPresets.h720.resolution });
      setFacing(next);
    } catch {
      toast.error('Este celular não deixou trocar de câmera.');
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white">
      <video ref={video} playsInline muted autoPlay className={cx('absolute inset-0 h-full w-full object-cover', facing === 'user' && '-scale-x-100')} />

      <div className="relative flex items-center gap-3 bg-gradient-to-b from-black/70 to-transparent px-4 pt-[max(14px,env(safe-area-inset-top))] pb-6">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[15px] font-bold">
            {status.kind === 'live' && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />}
            {status.kind === 'live' ? 'Câmera na call' : status.kind === 'connecting' ? 'Ligando a câmera…' : 'Câmera desligada'}
          </div>
          <div className="truncate text-xs text-white/70">{status.kind === 'live' ? `${status.channelName} · o som continua no computador` : 'Câmera do celular'}</div>
        </div>
        <button type="button" onClick={close} aria-label="Fechar a câmera" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 backdrop-blur">
          <X size={20} />
        </button>
      </div>

      <div className="relative flex flex-1 items-center justify-center px-6 text-center">
        {status.kind === 'connecting' && <Spinner size={40} />}
        {status.kind === 'error' && (
          <div className="max-w-xs space-y-4 rounded-3xl bg-black/60 p-5 backdrop-blur">
            <VideoOff size={36} className="mx-auto text-white/70" />
            <p className="text-sm">{status.message}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="h-11 w-full rounded-full bg-white font-display font-bold text-black">
              Tentar de novo
            </button>
          </div>
        )}
      </div>

      {status.kind === 'live' && (
        <div className="relative flex items-center justify-center gap-5 bg-gradient-to-t from-black/70 to-transparent px-4 pt-8 pb-[max(22px,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => void flip()} aria-label="Virar a câmera" className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 backdrop-blur">
            <SwitchCamera size={22} />
          </button>
          <button type="button" onClick={close} className="flex h-14 items-center gap-2 rounded-full bg-danger px-6 font-display font-bold">
            <VideoOff size={20} /> Desligar
          </button>
        </div>
      )}
    </div>
  );
}

/** No PC, no topo da sala: QR code que abre a câmera no celular (na mesma conta). */
export function PhoneCameraQrButton() {
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    void QRCode.toDataURL(phoneCamUrl(), { margin: 1, width: 220 }).then(setQr, () => setQr(''));
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);
  if (phoneCamAvailable()) return null;
  return (
    <div ref={ref} className="relative hidden md:block">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        title="Usar a câmera do celular"
        aria-label="Usar a câmera do celular"
        aria-expanded={open}
        className={cx('flex h-9 w-9 items-center justify-center rounded-full transition-colors', open ? 'bg-fg text-surface-1' : 'text-fg-muted hover:bg-surface-3 hover:text-fg')}
      >
        <Video size={17} />
      </button>
      {open && (
        <div className="absolute top-full right-0 z-40 mt-2 w-[260px] animate-pop-in space-y-2 rounded-[22px] border border-line-strong bg-surface-2 p-4 text-center shadow-2xl">
          <div className="text-sm font-bold">Câmera do celular</div>
          {qr ? <img src={qr} alt="QR code da câmera do celular" className="mx-auto h-44 w-44 rounded-lg bg-white p-1" /> : <div className="mx-auto h-44 w-44" />}
          <p className="text-xs text-fg-muted">Abra com a câmera do celular, na mesma conta. A imagem dele aparece no seu quadro da call; o som continua aqui.</p>
        </div>
      )}
    </div>
  );
}
