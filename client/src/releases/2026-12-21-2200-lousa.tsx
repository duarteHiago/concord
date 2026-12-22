import { FileDown } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import { SubjectIcon } from '../components/study/SubjectIcon';
import type { Release } from './index';

function Cursor({ name, color, className }: { name: string; color: string; className: string }) {
  return (
    <div className={`absolute ${className}`}>
      <svg width="11" height="11" viewBox="0 0 18 18">
        <path d="M1 1 L16 7.5 L9 9 L7 16 Z" fill={color} stroke="white" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      <span className="ml-2 flex items-center gap-1 rounded-full py-px pr-1.5 pl-px text-[8px] font-semibold text-white" style={{ background: color }}>
        <span className="h-3 w-3 rounded-full bg-white/40" />
        {name}
      </span>
    </div>
  );
}

function BoardArt() {
  return (
    <Frame className="flex h-[170px] gap-3 p-4">
      <div className="relative flex-1 overflow-hidden rounded-[14px] bg-white text-neutral-800 shadow-sm">
        <div className="flex h-6 items-center justify-between border-b border-black/5 px-2 text-[9px]">
          <span className="font-medium text-accent">‹ Estante</span>
          <b>Derivadas</b>
          <FileDown size={10} className="text-accent" />
        </div>
        <div className="absolute top-10 left-4 h-12 w-20 rounded-md border-[1.5px] border-neutral-800" />
        <div className="absolute top-[86px] left-5 font-serif text-[11px] italic">f'(x) = 2x</div>
        <div className="absolute top-9 right-4 flex h-11 w-16 items-center justify-center rounded-sm bg-gradient-to-br from-[#FF9500] to-[#AF52DE] text-[10px] font-bold text-white">
          y = x²
        </div>
        <div className="absolute right-8 bottom-4 h-8 w-12 rounded-[50%] border-[1.5px] border-neutral-800" />
        <Cursor name="Ana" color="#ed4245" className="top-[70px] left-[92px]" />
        <Cursor name="Bia" color="#9b59b6" className="right-[60px] bottom-9" />
      </div>
      <div className="flex w-[30%] flex-col gap-2">
        {(['#FF9500', '#34C759'] as const).map((c, i) => (
          <div key={c} className="flex-1 rounded-[12px] bg-surface-3 p-1.5">
            <div className="relative h-[70%] rounded-[8px] bg-white">
              <span className="absolute top-1 left-1">
                <SubjectIcon icon={i ? 'dna' : 'sigma'} color={c} size={12} />
              </span>
            </div>
            <div className="mt-1 h-1.5 w-3/4 rounded-full bg-fg/20" />
          </div>
        ))}
      </div>
      <Tag className="right-3 bottom-3">Biblioteca → Estante</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-21-2200',
  title: 'Lousa da sala de estudo',
  audience: 'study',
  highlights: [
    {
      kicker: 'Estudo',
      title: 'Uma lousa para desenhar junto',
      text: 'Na Estante da biblioteca, crie uma lousa para escrever, desenhar, fazer formas e colar imagens com a galera ao mesmo tempo, vendo o cursor de cada um com a foto. Numa mesa, o botão Lousa abre uma no meio da chamada para todo mundo de lá. As lousas ficam guardadas na estante e saem em PDF.',
      art: BoardArt,
    },
  ],
  also: [],
  fixes: [],
} satisfies Release;
