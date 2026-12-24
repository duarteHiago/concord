// Faixa dentro de um servidor trazido do Discord, para quem já está nele e não trouxe os cargos de lá
// (entrou antes, ou por um convite sem o Discord). Some quando a pessoa traz, ou quando dispensa.
import { X } from 'lucide-react';
import { useState } from 'react';
import type { ServerDetail } from '../lib/types';
import { useApp } from '../store/app';
import { toast } from '../store/toast';
import { claimDiscordRoles, DiscordLogo } from './ExternalLogin';

const dismissKey = (serverId: string) => `concord.claimDismissed.${serverId}`;

export function DiscordClaimBanner({ detail }: { detail: ServerDetail }) {
  const serverId = detail.server.id;
  const isOwner = useApp((s) => s.me?.id === detail.server.ownerId);
  const [hidden, setHidden] = useState(() => localStorage.getItem(dismissKey(serverId)) === '1');
  const [going, setGoing] = useState(false);
  if (!detail.discordClaim || isOwner || hidden) return null;

  return (
    <div className="mx-3 mb-3 flex items-start gap-2.5 rounded-2xl bg-[#5865F2]/12 p-3 ring-1 ring-[#5865F2]/25">
      <span className="mt-0.5 shrink-0 text-[#8b93ff]">
        <DiscordLogo color="currentColor" size={16} />
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-snug">
        <div className="font-semibold">Você tinha cargos no Discord?</div>
        <div className="text-fg-muted">Este servidor veio de lá: eles podem vir junto.</div>
        <button
          disabled={going}
          onClick={() => {
            setGoing(true);
            // no app desktop a janela do Discord pode ser fechada sem terminar: o botão volta
            claimDiscordRoles(serverId).then(
              () => setGoing(false),
              (e: Error) => {
                setGoing(false);
                toast.error(e.message);
              },
            );
          }}
          className="mt-2 rounded-full bg-[#5865F2] px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-[#4752c4] disabled:opacity-60"
        >
          {going ? 'Abrindo o Discord…' : 'Trazer meus cargos'}
        </button>
      </div>
      <button
        aria-label="Dispensar"
        title="Agora não"
        onClick={() => {
          localStorage.setItem(dismissKey(serverId), '1');
          setHidden(true);
        }}
        className="shrink-0 rounded-full p-0.5 text-fg-subtle hover:bg-surface-3 hover:text-fg"
      >
        <X size={14} />
      </button>
    </div>
  );
}
