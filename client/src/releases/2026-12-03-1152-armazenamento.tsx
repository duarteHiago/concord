import { File, Trash2 } from 'lucide-react';
import { Frame, Spot, Tag } from '../components/modals/OnboardingArt';
import { useApp } from '../store/app';
import type { Release } from './index';

function StorageArt() {
  return (
    <Frame className="flex h-[170px] flex-col justify-center gap-3 px-8">
      {/* a barra de espaço e o próximo arquivo a sair */}
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between text-[11px]">
          <b className="font-display text-base">640 MB</b>
          <span className="text-fg-muted">de 1 GB</span>
        </div>
        <Spot className="rounded-full">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-surface-3">
            <span className="w-[48%] bg-accent" />
            <span className="w-[14%] bg-[#f4a261]" />
          </div>
        </Spot>
      </div>
      <div className="flex items-center gap-2 rounded-2xl bg-surface-3 px-3 py-2 text-[10px]">
        <File size={13} className="text-accent" />
        <span className="min-w-0 flex-1 truncate font-semibold">gameplay-ontem.mp4 · sai em 12 dias</span>
        <Trash2 size={12} className="text-fg-muted" />
      </div>
      <Tag className="right-3 bottom-3">Configurações do servidor → Armazenamento</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-03-1152',
  title: 'Espaço do servidor',
  highlights: [
    {
      kicker: 'Servidor',
      title: 'Veja o que ocupa espaço e o que vai sair',
      text: 'Cada servidor tem 1 GB. Anexos e clipes ficam 90 dias (quem administra pode escolher 30 ou 60) e, se o espaço encher, os mais antigos saem primeiro para caber os novos. A mensagem continua lá, com o aviso de que o arquivo expirou. Na aba Armazenamento dá para ver o que mais ocupa e apagar algo na hora.',
      art: StorageArt,
      action: {
        label: 'Abrir o armazenamento',
        run: () => {
          const s = useApp.getState();
          if (s.activeServerId) s.openModal({ type: 'serverSettings', serverId: s.activeServerId, tab: 'storage' });
        },
      },
    },
  ],
  also: ['Arquivos que já estavam no Concord só começam a sair daqui a 14 dias.'],
  fixes: [],
} satisfies Release;
