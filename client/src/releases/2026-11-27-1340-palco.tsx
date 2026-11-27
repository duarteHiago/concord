import { Hand, MicOff, Presentation } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

/** A sala em modo apresentação: a faixa com quem fala e quem ouve, duas pessoas no palco e uma mão levantada. */
function StageArt() {
  const speaker = (letter: string, color: string, talking?: boolean) => (
    <div className="flex aspect-video flex-1 items-center justify-center rounded-xl bg-surface-2">
      <div className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-extrabold text-white ${talking ? 'ring-2 ring-ok ring-offset-2 ring-offset-surface-2' : ''}`} style={{ background: color }}>
        {letter}
      </div>
    </div>
  );
  return (
    <Frame className="h-[170px] space-y-2 p-3">
      <div className="flex items-center gap-2 rounded-xl bg-surface-2 px-2.5 py-1.5 text-[10px]">
        <Presentation size={12} className="text-accent" />
        <b>Apresentação</b>
        <span className="text-fg-muted">2 no palco · 38 na plateia</span>
        <span className="ml-auto flex items-center gap-1 rounded-full bg-surface-3 py-0.5 pr-1 pl-1.5 font-semibold">
          <Hand size={10} className="text-accent" /> Bia
          <span className="rounded-full bg-accent px-1.5 py-px text-[8px] font-bold text-on-accent">Chamar ao palco</span>
        </span>
      </div>
      <div className="flex gap-2">
        {speaker('L', '#e0644f', true)}
        {speaker('R', '#3b82c4')}
      </div>
      <Tag className="right-3 bottom-3">
        <MicOff size={9} className="mr-1 inline" />
        A plateia só ouve
      </Tag>
    </Frame>
  );
}

export default {
  id: '2026-11-27-1340',
  title: 'Modo apresentação',
  highlights: [
    {
      kicker: 'Voz',
      title: 'Apresente para muita gente sem ninguém atropelar',
      text: 'Ligue o modo apresentação nas configurações de uma sala de voz. Quem entra fica na plateia, só ouvindo, e levanta a mão para perguntar. Quem modera fala, chama gente ao palco, tira de volta e silencia todos de uma vez.',
      art: StageArt,
    },
  ],
} satisfies Release;
