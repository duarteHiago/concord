import { X } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

/** Duas telas lado a lado no editor; a da direita com o X, prestes a sair. */
function ScreensArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center px-5">
      <div className="flex aspect-video h-[124px] gap-1.5 rounded-xl bg-surface-3 p-1.5">
        <div className="relative flex-1 rounded-lg bg-gradient-to-br from-accent/55 to-accent-2/45">
          <span className="absolute top-1.5 left-1.5 rounded bg-black/50 px-1 py-px text-[7px] font-bold text-white">Tela de você</span>
        </div>
        <div className="relative flex-1 scale-[0.96] rounded-lg bg-surface-4 opacity-70">
          <span className="absolute top-1.5 left-1.5 rounded bg-black/50 px-1 py-px text-[7px] font-bold text-white">Tela do Leo</span>
          <span className="absolute top-1 right-1 grid h-4 w-4 place-items-center rounded-full bg-danger text-white">
            <X size={9} />
          </span>
        </div>
      </div>
      <Tag className="right-3 bottom-3">Fica só a sua tela</Tag>
    </Frame>
  );
}

export default {
  id: '2026-11-28-0658',
  title: 'Escolha as telas do clipe',
  audience: 'highlights',
  highlights: [
    {
      kicker: 'Clipes',
      title: 'Tire do clipe a tela de quem você quiser',
      text: 'No editor de clipes, cada tela transmitida na sala tem um X: tire a dos outros e a sua cresce para ocupar o quadro. Dá para trazer de volta nos botões embaixo do vídeo. Vale para replays salvos a partir de agora.',
      art: ScreensArt,
    },
  ],
  also: ['No feed de clipes, o botão no canto do vídeo abre o clipe em tela cheia, com o resto do app desfocado atrás.'],
} satisfies Release;
