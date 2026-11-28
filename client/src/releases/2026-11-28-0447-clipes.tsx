import { Heart, History, MessageCircle } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import { useApp } from '../store/app';
import type { Release } from './index';

/** A barra da call com o replay ligado e a linha do tempo do recorte, com 20 s marcados no fim. */
function ReplayArt() {
  return (
    <Frame className="flex h-[170px] flex-col justify-center gap-3 px-5">
      <div className="flex items-center gap-2 rounded-2xl bg-surface-3 p-2.5">
        <span className="h-2 w-2 rounded-full bg-ok" />
        <span className="flex-1 text-[11px] font-bold">Na sala</span>
        <span className="h-7 w-7 rounded-full bg-surface-4" />
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#ff7a6a] text-white">
          <History size={13} />
        </span>
        <span className="h-7 w-7 rounded-full bg-danger" />
      </div>
      <div className="relative h-9 overflow-hidden rounded-xl bg-gradient-to-r from-accent/25 to-accent-2/30">
        <div className="absolute inset-y-0 left-0 w-[72%] bg-surface-1/70" />
        <div className="absolute inset-y-0 right-[4%] w-[24%] rounded-lg ring-[3px] ring-[#ff7a6a] ring-inset" />
      </div>
      <Tag className="right-3 bottom-3">Os últimos 20 s já vêm marcados</Tag>
    </Frame>
  );
}

/** Um clipe em pé no feed, com o coração e os comentários do lado. */
function FeedArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-3 bg-[#060914]">
      <div className="relative flex aspect-video w-[190px] items-end rounded-xl bg-gradient-to-br from-accent/50 to-accent-2/50 p-2">
        <span className="rounded-md bg-black/50 px-1.5 py-0.5 text-[8px] font-bold text-white">a virada no último round</span>
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
          <span className="block h-full w-[60%] bg-[#ff7a6a]" />
        </span>
      </div>
      <div className="flex flex-col items-center gap-2 text-white">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10">
          <Heart size={15} className="fill-[#ff7a6a] text-[#ff7a6a]" />
        </span>
        <span className="text-[9px] font-bold">12</span>
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10">
          <MessageCircle size={15} />
        </span>
        <span className="text-[9px] font-bold">4</span>
      </div>
      <Tag className="right-3 bottom-3">Role para ver o próximo</Tag>
    </Frame>
  );
}

/** Abre o feed do primeiro servidor com clipes. */
function openClips() {
  const s = useApp.getState();
  const id = s.servers.find((x) => x.highlights)?.id ?? Object.values(s.details).find((d) => d.highlights)?.server.id;
  // import na hora: as notas carregam junto da store do app, e o replay depende dela
  if (id) void import('../store/replay').then((m) => m.useReplay.getState().openFeed(id));
}

export default {
  id: '2026-11-28-0447',
  title: 'Clipes do servidor',
  audience: 'highlights',
  highlights: [
    {
      kicker: 'Voz',
      title: 'Salve o lance que acabou de acontecer',
      text: 'Na call, ligue o Replay (o botão com o relógio, ao lado de gravar). Ele guarda os últimos 2 minutos da sala só no seu computador. Rolou um lance? Aperte Ctrl+Shift+F10, mesmo dentro do jogo, e recorte até 20 segundos.',
      art: ReplayArt,
    },
    {
      kicker: 'Clipes',
      title: 'Um feed com os melhores momentos da galera',
      text: 'Os recortes publicados ficam em Clipes, logo abaixo do nome do servidor. É um por tela, rolando para cima: dois toques no vídeo curtem, e o balão abre os comentários.',
      art: FeedArt,
      action: { label: 'Ver os clipes', run: openClips },
    },
  ],
  also: ['Todo mundo na sala vê o selo REPLAY no nome de quem está com ele ligado, como o REC da gravação.'],
} satisfies Release;

