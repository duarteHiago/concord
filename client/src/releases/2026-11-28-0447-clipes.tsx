import { Clapperboard, Hash, Heart, History, MessageCircle, Volume2 } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import { useApp } from '../store/app';
import type { Release } from './index';

/** A barra da call com o replay ligado (azul) e a linha do tempo do recorte, com 20 s marcados no fim. */
function ReplayArt() {
  return (
    <Frame className="flex h-[170px] flex-col justify-center gap-3 px-5">
      <div className="mx-auto flex items-center gap-2 rounded-full bg-surface-2 p-2">
        <span className="h-8 w-8 rounded-full bg-surface-3" />
        <span className="h-8 w-8 rounded-full bg-surface-3" />
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-on-accent">
          <History size={15} />
        </span>
        <span className="h-8 w-20 rounded-full bg-accent/70" />
        <span className="h-8 w-8 rounded-full bg-danger" />
      </div>
      <div className="relative h-9 overflow-hidden rounded-xl bg-gradient-to-r from-accent/25 to-accent-2/30">
        <div className="absolute inset-y-0 left-0 w-[72%] bg-surface-1/70" />
        <div className="absolute inset-y-0 right-[4%] w-[24%] rounded-lg ring-[3px] ring-accent ring-inset" />
      </div>
      <Tag className="right-3 bottom-3">Os últimos 20 s já vêm marcados</Tag>
    </Frame>
  );
}

/** "Clipes" na lista de canais e um clipe aberto no meio da tela, com o coração e os comentários do lado. */
function FeedArt() {
  return (
    <Frame className="flex h-[170px] items-center gap-3 px-4">
      <div className="flex w-[92px] shrink-0 flex-col gap-1.5 text-[10px] font-semibold text-fg-muted">
        <span className="flex items-center gap-1.5 rounded-lg bg-surface-3 px-2 py-1.5 text-fg">
          <Clapperboard size={11} /> Clipes
        </span>
        <span className="flex items-center gap-1.5 px-2">
          <Volume2 size={11} /> Lounge
        </span>
        <span className="flex items-center gap-1.5 px-2">
          <Hash size={11} /> geral
        </span>
      </div>
      <div className="relative flex aspect-video min-w-0 flex-1 items-end rounded-xl bg-gradient-to-br from-accent/50 to-accent-2/50 p-2">
        <span className="rounded-md bg-black/50 px-1.5 py-0.5 text-[8px] font-bold text-white">a virada no último round</span>
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black/20">
          <span className="block h-full w-[60%] bg-accent" />
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-1.5">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-3">
          <Heart size={13} className="fill-danger text-danger" />
        </span>
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-3">
          <MessageCircle size={13} />
        </span>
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
      text: 'Na call, ligue o Replay (o botão com o relógio, na barra de baixo). Ele guarda sempre os últimos 2 minutos da sala, só no seu computador. Rolou um lance? Aperte Ctrl+Shift+F10, mesmo dentro do jogo. Marque "Deixar ligado" e ele liga sozinho em toda sala.',
      art: ReplayArt,
    },
    {
      kicker: 'Clipes',
      title: 'Recorte e mostre para a galera',
      text: 'Em Clipes, no topo da lista de canais, ficam os seus replays salvos: recorte até 20 segundos e publique. Eles aparecem no meio da sala, sem fechar o papo: um clipe por vez, com as curtidas e os comentários ao lado. Dois toques no vídeo curtem.',
      art: FeedArt,
      action: { label: 'Ver os clipes', run: openClips },
    },
  ],
  also: ['Quem está na sala vê um ícone pequeno de replay ao lado do nome de quem está com ele ligado.'],
} satisfies Release;
