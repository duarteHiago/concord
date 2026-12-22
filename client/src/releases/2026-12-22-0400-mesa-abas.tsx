import { FileText, PenLine, Plus, Users } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function TabsArt() {
  return (
    <Frame className="flex h-[170px] flex-col gap-2 p-3">
      <div className="flex items-center gap-1 text-[9px] font-semibold">
        <span className="flex h-5 items-center gap-1 rounded-full bg-surface-3/80 px-2 text-fg-muted">
          <Users size={9} /> Galera
        </span>
        <span className="flex h-5 items-center gap-1 rounded-full bg-surface-2 px-1.5 shadow-sm">
          <span className="flex h-3 w-3 items-center justify-center rounded-[3px] bg-[#ff6a55] text-white">
            <FileText size={7} />
          </span>
          Apostila
        </span>
        <span className="flex h-5 items-center gap-1 rounded-full bg-surface-3/80 px-1.5 text-fg-muted">
          <span className="flex h-3 w-3 items-center justify-center rounded-[3px] bg-accent text-white">
            <PenLine size={7} />
          </span>
          Lousa
        </span>
        <span className="flex h-5 items-center gap-0.5 px-1 text-accent">
          <Plus size={9} /> Abrir
        </span>
      </div>
      <div className="flex min-h-0 flex-1 gap-2">
        <div className="flex flex-1 gap-1 rounded-[10px] bg-surface-3/60 p-2">
          <div className="flex-1 bg-white p-1.5 shadow-sm">
            <div className="h-2 w-2/3 rounded-full bg-neutral-300" />
            <div className="mt-1.5 h-1.5 w-[85%] rounded-[2px] bg-[#FFD60A]/80" />
            <div className="mt-1.5 h-1.5 w-[70%] rounded-full bg-neutral-200" />
            <div className="mt-1.5 h-1.5 w-[80%] rounded-full bg-neutral-200" />
          </div>
          <div className="flex-1 bg-white p-1.5 shadow-sm">
            <div className="h-1.5 w-[75%] rounded-full bg-neutral-200" />
            <div className="mt-1.5 h-1.5 w-[60%] rounded-full bg-neutral-200" />
            <div className="mt-1.5 h-1.5 w-[80%] rounded-[2px] bg-[#64D2FF]/80" />
          </div>
        </div>
        <div className="flex w-9 flex-col items-center gap-1.5 pt-1">
          <span className="h-7 w-7 rounded-full bg-[#ff7a6a] ring-2 ring-accent" />
          <span className="h-7 w-7 rounded-full bg-[#a974d6]" />
        </div>
      </div>
      <Tag className="right-14 bottom-3">Lendo junto na mesa</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-22-0400',
  title: 'Lousa e PDF dentro da mesa',
  audience: 'study',
  highlights: [
    {
      kicker: 'Estudo',
      title: 'Tudo da mesa sem sair da call',
      text: 'Na mesa de estudo, o "+ Abrir" cria uma lousa, envia um PDF ou pega algo da Estante, e abre para todo mundo que está lá. O que a mesa está usando fica em abas no alto: troque com um toque (ou Alt + número) enquanto a galera continua do lado. "Trazer a mesa" leva todo mundo para a aba em que você está.',
      art: TabsArt,
    },
  ],
  also: ['Na lousa ou no PDF em tela cheia, toque no nome lá em cima para trocar direto para outra lousa ou PDF da Estante.'],
  fixes: [],
} satisfies Release;
