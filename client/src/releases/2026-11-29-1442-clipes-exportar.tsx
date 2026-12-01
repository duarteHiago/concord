import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

/** O clipe em pé, com o vídeo no meio, o fundo borrado e um texto com emoji por cima. */
function ExportArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-4">
      <div className="relative h-[140px] w-[80px] overflow-hidden rounded-xl bg-accent/30 shadow-lg ring-1 ring-line">
        <div className="absolute inset-0 bg-gradient-to-b from-accent/40 to-surface-3 blur-[6px]" />
        <div className="absolute inset-x-0 top-1/2 h-[45px] -translate-y-1/2 bg-surface-1 ring-1 ring-line" />
        <span className="absolute inset-x-0 top-5 text-center text-[11px] font-black text-white [-webkit-text-stroke:2px_black] [paint-order:stroke_fill]">GG 🔥</span>
      </div>
      <div className="flex flex-col gap-1.5 text-[9px] font-bold">
        <span className="rounded-full bg-accent px-2 py-0.5 text-on-accent">9:16</span>
        <span className="rounded-full bg-surface-3 px-2 py-0.5">4:5</span>
        <span className="rounded-full bg-surface-3 px-2 py-0.5">1:1</span>
      </div>
      <Tag className="right-3 bottom-3">Pronto para Reels, Shorts e TikTok</Tag>
    </Frame>
  );
}

export default {
  id: '2026-11-29-1442',
  title: 'Exporte clipes e ponha texto',
  audience: 'highlights',
  highlights: [
    {
      kicker: 'Clipes',
      title: 'Leve o lance para Reels, Shorts e TikTok',
      text: 'No feed de clipes, o botão Exportar baixa o clipe em pé (9:16), no formato do feed do Instagram (4:5) ou quadrado. O vídeo fica inteiro com o fundo borrado, ou cortado na parte que você escolher.',
      art: ExportArt,
    },
  ],
  also: ['Dá para pôr texto por cima do clipe, ao recortar ou ao exportar: seis fontes, cores, tamanho, contorno ou caixa, e emojis.'],
} satisfies Release;
