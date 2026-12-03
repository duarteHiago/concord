import { MonitorUp, ShieldCheck, VideoOff } from 'lucide-react';
import { Frame, Spot, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function KidsArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-5 px-6">
      {/* o nome do servidor com o selo 13–17 */}
      <div className="w-44 space-y-2 rounded-2xl bg-surface-3 p-3 ring-1 ring-line">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-display text-sm font-bold">Galera do 9º</span>
          <Spot className="rounded-full">
            <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-bold text-accent">13–17</span>
          </Spot>
        </div>
        <div className="flex items-center gap-1.5 text-[9px] text-fg-muted">
          <ShieldCheck size={10} className="text-ok" /> Nenhum adulto entra
        </div>
        <div className="flex items-center gap-1.5 text-[9px] text-fg-muted">
          <VideoOff size={10} /> Sem câmera
        </div>
        <div className="flex items-center gap-1.5 text-[9px] text-fg-muted">
          <MonitorUp size={10} className="text-accent" /> Transmissão de tela liberada
        </div>
      </div>
      <Tag className="right-3 bottom-3">Só para adolescentes</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-03-1012',
  title: 'Servidores só para adolescentes',
  highlights: [
    {
      kicker: 'Segurança',
      title: 'Um espaço só da galera de 13 a 17',
      text: 'Quem tem de 13 a 17 anos pode criar um servidor só para adolescentes: marque a opção ao criar o servidor. Nenhum adulto entra, nem por convite, ninguém liga câmera (a transmissão de tela continua) e nada é gravado. Quem tem menos de 16 precisa da autorização de um responsável, pedida em Configurações → Conta.',
      art: KidsArt,
    },
  ],
  also: ['Se você fechou o aviso da data de nascimento, dá para informar em Configurações → Conta.'],
  fixes: [],
} satisfies Release;
