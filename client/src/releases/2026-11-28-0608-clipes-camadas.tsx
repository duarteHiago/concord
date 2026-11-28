import { Circle, X } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

/** O editor com a tela de fundo e duas câmeras soltas: uma redonda no canto, outra sendo arrastada. */
function CamLayersArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center px-5">
      <div className="relative aspect-video h-[132px] rounded-xl bg-gradient-to-br from-accent/45 to-accent-2/45">
        <span className="absolute top-2 left-2 rounded-md bg-black/45 px-1.5 py-0.5 text-[8px] font-bold text-white">Tela de Bea</span>
        <span className="absolute right-2.5 bottom-2.5 h-11 w-11 rounded-full bg-surface-1 shadow-lg ring-2 ring-white/70" />
        <span className="absolute top-7 left-9 h-[42px] w-[74px] rotate-[-4deg] rounded-lg bg-surface-1 shadow-xl ring-2 ring-accent">
          <span className="absolute -top-5 left-1/2 flex -translate-x-1/2 gap-0.5">
            <span className="grid h-4 w-4 place-items-center rounded-full bg-black/70 text-white">
              <Circle size={8} />
            </span>
            <span className="grid h-4 w-4 place-items-center rounded-full bg-black/70 text-white">
              <X size={8} />
            </span>
          </span>
          <span className="absolute -right-1 -bottom-1 h-2.5 w-2.5 rounded-full border border-white bg-accent" />
        </span>
      </div>
      <Tag className="right-3 bottom-3">Arraste, aumente, tire</Tag>
    </Frame>
  );
}

export default {
  id: '2026-11-28-0608',
  title: 'Câmeras no lugar que você quiser',
  audience: 'highlights',
  highlights: [
    {
      kicker: 'Clipes',
      title: 'Arrume as câmeras antes de publicar o clipe',
      text: 'No editor de clipes, as câmeras da galera ficam soltas por cima do vídeo: arraste para mover (elas grudam nas bordas e nos cantos), puxe o canto para aumentar ou diminuir, deixe redonda ou tire quem você quiser. Vale para replays salvos a partir de agora.',
      art: CamLayersArt,
    },
  ],
} satisfies Release;
