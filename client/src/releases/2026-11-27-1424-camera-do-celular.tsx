import { Smartphone, SwitchCamera, Video } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

/** O celular em pé filmando, ligado ao quadro da pessoa na call do computador. */
function PhoneCamArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-5">
      <div className="relative flex h-[132px] w-[70px] flex-col justify-end overflow-hidden rounded-[16px] bg-surface-3 p-1.5 ring-2 ring-line">
        <div className="absolute inset-0 bg-gradient-to-b from-accent/30 to-accent-2/30" />
        <div className="relative flex items-center justify-center gap-1.5">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-surface-1/80">
            <SwitchCamera size={10} />
          </span>
          <span className="rounded-full bg-danger px-1.5 py-0.5 text-[7px] font-bold text-white">Desligar</span>
        </div>
      </div>
      <div className="flex flex-col items-center gap-1 text-fg-subtle">
        <Smartphone size={14} />
        <span className="h-px w-10 bg-current" />
        <Video size={14} />
      </div>
      <div className="flex aspect-video w-[120px] items-end rounded-xl bg-gradient-to-br from-accent/40 to-accent-2/40 p-1.5">
        <span className="rounded-md bg-surface-1/80 px-1.5 py-0.5 text-[8px] font-bold">Você</span>
      </div>
      <Tag className="right-3 bottom-3">O som continua no computador</Tag>
    </Frame>
  );
}

export default {
  id: '2026-11-27-1424',
  title: 'Câmera do celular na call',
  highlights: [
    {
      kicker: 'Voz',
      title: 'Use o celular como câmera da call',
      text: 'Na call pelo computador, toque no ícone de câmera no topo da sala e leia o QR code com o celular, na mesma conta. A imagem do celular aparece no seu quadro, com a câmera da frente ou a de trás, e o som continua no computador. No celular, também dá para abrir em Câmera, no topo do Controle.',
      art: PhoneCamArt,
    },
  ],
} satisfies Release;
