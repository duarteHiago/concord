import { Bookmark, StickyNote } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function NotesArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center p-4">
      <div className="relative h-[128px] w-[150px] bg-white p-3 shadow-lg">
        <span className="absolute top-0 right-4 flex h-7 w-4 items-start justify-center bg-[#FF6482] pt-1 text-white [clip-path:polygon(0_0,100%_0,100%_100%,50%_75%,0_100%)]">
          <Bookmark size={8} fill="currentColor" />
        </span>
        <div className="h-2 w-2/3 rounded-full bg-neutral-300" />
        <div className="mt-2 h-2 w-[85%] rounded-[2px] bg-[#FFD60A]/80" />
        <div className="mt-2 h-2 w-[70%] rounded-[2px] bg-[#FFD60A]/80" />
        <div className="mt-2 h-2 w-[80%] rounded-full bg-neutral-200" />
        <div className="mt-2 h-2 w-[60%] rounded-[2px] bg-[#64D2FF]/80" />
        <div className="mt-2 h-2 w-[75%] rounded-full bg-neutral-200" />
        <div className="mt-2 h-2 w-[50%] rounded-full bg-neutral-200" />
      </div>
      <div className="absolute top-8 right-[18%] w-[92px] rotate-3 rounded-[6px] bg-[#FFD60A] p-2 text-[9px] leading-tight font-medium text-neutral-800 shadow-md">
        <StickyNote size={10} className="mb-0.5" />
        Cai na prova!
      </div>
      <Tag className="bottom-3 left-3">Selecione e grife</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-22-0230',
  title: 'Anotações no PDF',
  audience: 'study',
  highlights: [
    {
      kicker: 'Estudo',
      title: 'Grife, comente e cole post-its no PDF',
      text: 'Selecione um trecho do PDF da Estante para grifar numa das cores ou comentar. Na barra de baixo, cole um post-it em qualquer lugar da página ou marque a página. Todo mundo vê na hora, com a foto de quem fez. Em Anotações fica a lista, dá para filtrar por pessoa e baixar o PDF com tudo desenhado.',
      art: NotesArt,
    },
  ],
  also: [],
  fixes: [],
} satisfies Release;
