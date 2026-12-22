import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function Photo({ rotate, caption }: { rotate: number; caption: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative bg-white p-1 shadow-[0_3px_8px_rgb(0_0_0/0.25)]" style={{ transform: `rotate(${rotate}deg)` }}>
        <div className="flex h-[38px] w-[58px] items-center justify-center gap-1.5 bg-white">
          <span className="h-4 w-6 rounded-[3px] border border-neutral-700" />
          <span className="h-4 w-4 rounded-full border border-neutral-700" />
        </div>
        {['-left-1 -top-1 rotate-0', '-right-1 -top-1 rotate-90', '-left-1 -bottom-1 -rotate-90', '-right-1 -bottom-1 rotate-180'].map((p) => (
          <span key={p} className={`absolute h-0 w-0 border-t-[7px] border-r-[7px] border-t-neutral-800 border-r-transparent ${p}`} />
        ))}
      </div>
      <span className="text-[9px] font-semibold text-[#22409a] italic">{caption}</span>
    </div>
  );
}

function NotebookArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-4">
      {/* a capa de caderno de redação */}
      <div
        className="relative h-[120px] w-[88px] rounded-r-[4px] shadow-[3px_4px_10px_rgb(0_0_0/0.35)]"
        style={{
          background:
            'radial-gradient(circle at 30% 20%, #fff 0 6%, transparent 7%), radial-gradient(circle at 70% 60%, #fff 0 5%, transparent 6%), radial-gradient(circle at 40% 80%, #ddd 0 7%, transparent 8%), repeating-radial-gradient(circle at 60% 40%, #1b1b1f 0 3px, #5a5a62 4px 5px)',
        }}
      >
        <span className="absolute inset-y-0 left-0 w-3 bg-[#111]" />
        <div className="absolute top-5 right-2.5 left-5 rounded-[2px] bg-[#fdfcf7] px-1.5 py-1 text-center">
          <div className="text-[6px] text-neutral-500">caderno de lousas</div>
          <div className="text-[11px] font-bold text-[#22409a] italic">CCNA</div>
        </div>
      </div>
      {/* uma página aberta, com as fotos coladas */}
      <div
        className="flex h-[132px] w-[110px] flex-col items-center justify-around rounded-[3px] bg-[#fbf8ef] py-1 shadow-[0_4px_12px_rgb(0_0_0/0.3)]"
        style={{
          backgroundImage: 'repeating-linear-gradient(#fbf8ef 0 11px, #c9d6ee 11px 12px)',
        }}
      >
        <Photo rotate={-2} caption="Sub-redes" />
        <Photo rotate={1.5} caption="OSPF" />
      </div>
      <Tag className="right-3 bottom-3">Cada sessão, uma foto</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-22-0500',
  title: 'Caderno de lousas',
  audience: 'study',
  highlights: [
    {
      kicker: 'Estudo',
      title: 'Um álbum com as lousas de cada sessão',
      text: 'Na Biblioteca, crie um caderno (escolha a cor e a estampa da capa) e cole nele as lousas de cada dia de estudo, como fotos num álbum, com legenda embaixo. Se vocês continuam numa lousa, a foto se atualiza sozinha. Toque numa foto para abrir a lousa, e baixe o caderno inteiro em PDF.',
      art: NotebookArt,
    },
  ],
  also: ['Na lousa em tela cheia, o botão "Caderno" cola a lousa num caderno da Biblioteca.'],
  fixes: [],
} satisfies Release;
