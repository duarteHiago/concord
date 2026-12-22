// Chamado para uma mesa de estudo: um cartão no topo, como uma ligação chegando no iPhone (foto, nome, onde é, e os
// botões redondos de recusar e aceitar), nas cores do Concord: marinho, cobalto e o coral chamando atenção na foto.
// Some sozinho em 30 s.
import { Phone, X } from 'lucide-react';
import { memberName } from '../../lib/types';
import { useApp } from '../../store/app';
import { useStudy, type IncomingCall } from '../../store/study';
import { Avatar } from '../ui';

export function StudyCallHost() {
  const calls = useStudy((s) => s.calls);
  if (!calls.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[160] flex flex-col items-center gap-2 px-3">
      {calls.map((c) => (
        <CallCard key={c.id} call={c} />
      ))}
    </div>
  );
}

function CallCard({ call }: { call: IncomingCall }) {
  const detail = useApp((s) => s.details[call.serverId]);
  const member = detail?.members.find((m) => m.id === call.fromId);
  const room = detail?.channels.find((c) => c.id === call.channelId);
  const name = member ? memberName(member) : 'Alguém';
  const answer = (accept: boolean) => useStudy.getState().answer(call, accept);
  return (
    <div
      role="alertdialog"
      aria-label={`${name} chamou você para conversar`}
      className="pointer-events-auto flex w-[min(400px,100%)] animate-slide-up items-center gap-3 rounded-[26px] bg-[#0f1b3d]/95 p-3 pr-3.5 text-white shadow-[0_12px_40px_rgb(15_27_61/0.45)] ring-1 ring-white/10 backdrop-blur-2xl"
    >
      <span className="relative shrink-0">
        <span className="absolute -inset-1 animate-ping rounded-full bg-[#ff7a6a]/35 [animation-duration:1.6s]" />
        <span className="relative block rounded-full ring-2 ring-[#ff7a6a]">
          <Avatar name={name} color={member?.avatarColor ?? '#888'} src={member?.avatarUrl} size={48} />
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[16px] font-semibold">{name}</div>
        <div className="text-[13px] leading-snug text-[#c9d3ee]">
          Chamou você para conversar
          {room && (
            <span className="block truncate">
              {room.name} · {call.tableName}
            </span>
          )}
        </div>
      </div>
      <button
        onClick={() => answer(false)}
        aria-label="Recusar"
        title="Recusar"
        className="flex h-11 w-11 items-center justify-center rounded-full bg-white/12 text-white/85 transition-all hover:bg-white/20 active:scale-90"
      >
        <X size={20} strokeWidth={2.6} />
      </button>
      <button
        onClick={() => answer(true)}
        aria-label="Aceitar e sentar na mesa"
        title="Aceitar"
        className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1f4fd1] shadow-[0_0_0_4px_rgb(31_79_209/0.25)] transition-all hover:bg-[#2a5ce6] active:scale-90"
      >
        <Phone size={19} strokeWidth={2.4} />
      </button>
    </div>
  );
}
