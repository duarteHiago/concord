import { BookOpen } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function Face({ letter, color, className }: { letter: string; color: string; className: string }) {
  return (
    <span className={`absolute flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-bold text-white ring-2 ring-white ${className}`} style={{ background: color }}>
      {letter}
    </span>
  );
}

function Lines() {
  return (
    <div className="mt-2 space-y-1.5">
      {[90, 75, 82, 60, 88, 70].map((w, i) => (
        <div key={i} className="h-1 rounded-full bg-neutral-200" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

function PdfArt() {
  return (
    <Frame className="flex h-[170px] flex-col items-center justify-center gap-3 p-4">
      <div className="relative flex shadow-lg" style={{ perspective: 600 }}>
        <div className="relative h-[96px] w-[78px] bg-white p-2 text-neutral-800">
          <div className="h-3 w-3/4 rounded-sm bg-[#FF9500]" />
          <Lines />
          <Face letter="A" color="#ed4245" className="-top-2 -left-2" />
        </div>
        <div className="relative h-[96px] w-[78px] bg-white p-2">
          <div className="h-3 w-2/3 rounded-sm bg-[#34C759]" />
          <Lines />
        </div>
        <div className="absolute top-0 left-[78px] h-[96px] w-[78px] origin-left bg-white p-2 shadow-md" style={{ transform: 'rotateY(-50deg)' }}>
          <div className="h-3 w-1/2 rounded-sm bg-[#007AFF]" />
          <Lines />
          <Face letter="B" color="#9b59b6" className="-top-2 -right-2" />
        </div>
      </div>
      <div className="relative h-1.5 w-[70%] rounded-full bg-surface-4">
        <div className="h-full w-[40%] rounded-full bg-accent" />
        <Face letter="B" color="#9b59b6" className="top-1/2 left-[55%] -translate-y-1/2" />
      </div>
      <Tag className="right-3 bottom-3">
        <BookOpen size={10} className="mr-1 inline" />
        Livro ou cascata
      </Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-22-0130',
  title: 'PDF para ler junto',
  audience: 'study',
  highlights: [
    {
      kicker: 'Estudo',
      title: 'Leia o mesmo PDF com a galera',
      text: 'Na Estante da biblioteca, toque em "Enviar PDF". Dá para ler rolando ou como livro, com as páginas virando. A barra de baixo mostra a foto de cada um na página em que está, e "Seguir" faz a sua página acompanhar a de alguém.',
      art: PdfArt,
    },
  ],
  also: [],
  fixes: [],
} satisfies Release;
