import { ShieldAlert } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

/** O aviso que a moderação recebe e a fileira da quarentena com os três botões. */
function AntispamArt() {
  return (
    <Frame className="h-[170px] space-y-2 p-3">
      <div className="flex items-start gap-2 rounded-xl bg-surface-2 px-2.5 py-2 text-[10px] ring-1 ring-line">
        <ShieldAlert size={13} className="mt-px shrink-0 text-accent" />
        <span>
          O antispam pôs <b>conta_roubada</b> na quarentena: a mesma mensagem em 3 canais, 3 mensagens apagadas.
        </span>
      </div>
      <div className="flex items-center gap-2 rounded-xl bg-surface-2 px-2.5 py-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#8a6fd1] text-[11px] font-extrabold text-white">C</div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold">conta_roubada</div>
          <div className="text-[9px] text-fg-muted">a mesma mensagem em 3 canais</div>
        </div>
        <span className="rounded-full bg-surface-3 px-2 py-1 text-[9px] font-bold">Liberar</span>
        <span className="rounded-full bg-surface-3 px-2 py-1 text-[9px] font-bold">Expulsar</span>
        <span className="rounded-full bg-danger px-2 py-1 text-[9px] font-bold text-white">Banir</span>
      </div>
      <Tag className="right-3 bottom-3">Configurações do servidor → Antispam</Tag>
    </Frame>
  );
}

export default {
  id: '2026-11-27-1354',
  title: 'Antispam no servidor',
  highlights: [
    {
      kicker: 'Moderação',
      title: 'Spam some antes do estrago',
      text: 'Todo servidor agora vem com antispam. Quem dispara a mesma mensagem pelos canais, manda rajadas ou espalha convites de outros lugares vai para a quarentena: continua lendo, mas não escreve. As mensagens somem, a moderação recebe um aviso e decide se libera, expulsa ou bane. Dá para ajustar ou desligar nas configurações do servidor.',
      art: AntispamArt,
    },
  ],
} satisfies Release;
