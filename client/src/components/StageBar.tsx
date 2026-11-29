// Palco (sala de voz em modo apresentação): a faixa acima do palco diz quem fala e quantos ouvem, e traz os
// controles de cada papel. A plateia levanta a mão, quem foi chamado pode descer, e a moderação vê as mãos
// levantadas, chama ao palco e silencia todos. Quem pode o quê é o servidor que decide (ver realtime.ts).
import { Hand, MicOff, Presentation, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { memberName, type Channel, type ServerDetail, type VoiceState } from '../lib/types';
import { useApp } from '../store/app';
import { useVoice } from '../store/voice';
import { Avatar, AvatarStack, Button, cx } from './ui';

/** Quem está no palco desta sala (moderação e convidados), para o palco mostrar só essas pessoas. */
export function stageSpeakers(inRoom: VoiceState[]) {
  return new Set(inRoom.filter((v) => v.stage === 'host' || v.stage === 'speaker').map((v) => v.userId));
}

export function StageBar({ detail, channel }: { detail: ServerDetail; channel: Channel }) {
  const states = useApp((s) => s.voiceStates[detail.server.id]) ?? [];
  const me = useApp((s) => s.me);
  const myStage = useVoice((s) => s.stage);
  const { raiseHand, setOnStage, muteAll } = useVoice();
  const [busy, setBusy] = useState(false);
  const inRoom = states.filter((v) => v.channelId === channel.id);
  const onStage = inRoom.filter((v) => v.stage === 'host' || v.stage === 'speaker');
  const audience = inRoom.filter((v) => v.stage === 'audience');
  const hands = audience.filter((v) => v.hand);
  const myHand = inRoom.find((v) => v.userId === me?.id)?.hand ?? false;
  const person = (id: string) => {
    const m = detail.members.find((x) => x.id === id);
    return { id, name: m ? memberName(m) : 'Alguém', color: m?.avatarColor ?? '#888', src: m?.avatarUrl ?? null, frame: m?.frame ?? null };
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };

  return (
    <div role="region" aria-label="Apresentação" className="mx-1.5 space-y-2 rounded-2xl bg-surface-2 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex items-center gap-2 font-display text-sm font-bold">
          <Presentation size={17} className="text-accent" /> Apresentação
        </span>
        <span className="text-sm text-fg-muted">
          {onStage.length} no palco · {audience.length} na plateia
        </span>
        {audience.length > 0 && <AvatarStack people={audience.slice(0, 8).map((v) => person(v.userId))} size={24} />}
        <div className="ml-auto flex items-center gap-2">
          {myStage === 'audience' && (
            <Button
              variant={myHand ? 'secondary' : 'primary'}
              loading={busy}
              aria-pressed={myHand}
              onClick={() => void run(() => raiseHand(!myHand))}
              className="h-9 px-4 text-sm"
            >
              <Hand size={16} /> {myHand ? 'Baixar a mão' : 'Levantar a mão'}
            </Button>
          )}
          {myStage === 'speaker' && me && (
            <Button variant="secondary" loading={busy} onClick={() => void run(() => setOnStage(me.id, false))} className="h-9 px-4 text-sm">
              <UserMinus size={16} /> Voltar para a plateia
            </Button>
          )}
          {myStage === 'host' && (
            <Button variant="secondary" loading={busy} onClick={() => void run(muteAll)} title="Desliga o microfone de todo mundo na sala, menos o seu" className="h-9 px-4 text-sm">
              <MicOff size={16} /> Silenciar todos
            </Button>
          )}
        </div>
      </div>

      {myStage === 'host' && hands.length > 0 && (
        <ul aria-label="Mãos levantadas" className="flex flex-wrap gap-2 border-t border-line pt-2">
          {hands.map((v) => {
            const p = person(v.userId);
            return (
              <li key={v.userId} className="flex items-center gap-2 rounded-full bg-surface-3 py-1 pr-1 pl-1.5">
                <Avatar name={p.name} color={p.color} src={p.src} size={24} />
                <Hand size={14} className="text-accent" aria-hidden />
                <span className="max-w-[10rem] truncate text-sm font-semibold">{p.name}</span>
                <button
                  onClick={() => void setOnStage(v.userId, true)}
                  className={cx('h-7 rounded-full bg-accent px-3 font-display text-xs font-bold text-on-accent transition-colors hover:bg-accent-hover')}
                >
                  Chamar ao palco
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
