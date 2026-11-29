import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

/** O campo de comentário com "@be" e a lista de quem marcar aberta em cima. */
function MentionArt() {
  return (
    <Frame className="flex h-[170px] flex-col justify-center gap-2 px-8">
      <div className="rounded-2xl bg-surface-1 p-1.5 shadow-lg ring-1 ring-line">
        <div className="px-2 pb-1 text-[8px] font-bold text-fg-subtle">Marcar</div>
        <div className="flex items-center gap-2 rounded-xl bg-surface-3 px-2 py-1">
          <span className="h-4 w-4 rounded-full bg-accent" />
          <span className="text-[10px] font-bold">Beto</span>
          <span className="text-[9px] text-fg-muted">@beto</span>
        </div>
      </div>
      <div className="flex items-center gap-2 rounded-full bg-surface-3 px-3 py-1.5 text-[10px]">
        boa <span className="rounded bg-accent/15 px-0.5 font-semibold text-accent">@be</span>
      </div>
      <Tag className="right-3 bottom-3">Quem foi marcado recebe aviso</Tag>
    </Frame>
  );
}

export default {
  id: '2026-11-28-0734',
  title: 'Marque a galera nos clipes',
  audience: 'highlights',
  highlights: [
    {
      kicker: 'Clipes',
      title: 'Marque alguém no título ou nos comentários',
      text: 'Digite @ no título do clipe ou num comentário e escolha quem é do servidor. A pessoa recebe um aviso, e o toque abre o clipe direto no feed.',
      art: MentionArt,
    },
  ],
  also: [
    'O balão do replay e os botões de telas e câmeras do editor ficaram mais enxutos.',
    'No perfil de alguém, o botão "Denunciar" é só da conta. Para denunciar uma transmissão, use a bandeira em cima da live.',
  ],
} satisfies Release;
