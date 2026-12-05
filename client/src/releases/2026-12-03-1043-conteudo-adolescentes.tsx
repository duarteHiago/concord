import { Ban } from 'lucide-react';
import { avatarPresetUrl } from '../../../shared/cosmetics.ts';
import { Frame, Spot, Tag } from '../components/modals/OnboardingArt';
import { presetStickerUrl } from '../lib/stickerArt';
import type { Release } from './index';

function ChatArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-4 px-6">
      {/* uma figurinha do Concord e uma mensagem barrada */}
      <div className="w-48 space-y-2">
        <div className="flex items-end gap-2">
          <img src={avatarPresetUrl('dragon')} alt="" className="h-7 w-7 rounded-full" />
          <img src={presetStickerUrl('gg')!} alt="" className="h-14 w-14" />
        </div>
        <Spot className="rounded-2xl">
          <div className="flex items-center gap-1.5 rounded-2xl bg-danger/15 px-3 py-2 text-[9px] font-semibold text-danger">
            <Ban size={11} /> Link e contato de outro app não passam
          </div>
        </Spot>
      </div>
      <Tag className="right-3 bottom-3">Servidor só para adolescentes</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-03-1043',
  title: 'Chat mais seguro para adolescentes',
  highlights: [
    {
      kicker: 'Segurança',
      title: 'O papo continua livre, o resto fica de fora',
      text: 'Nos servidores só para adolescentes dá para escrever à vontade, mas links, telefones, e-mails, convites para conversar em outros apps e palavrões não passam. Imagens, arquivos, sons e stickers enviados pelas pessoas também ficam de fora: valem as figurinhas do Concord, que agora todo mundo tem no chat.',
      art: ChatArt,
    },
  ],
  also: [
    'Figurinhas do Concord: a primeira aba das figurinhas, em qualquer conversa.',
    'Fotos prontas para o perfil, em Configurações → Meu perfil. Quem tem menos de 18 anos escolhe a foto por elas, sem enviar imagem.',
  ],
  fixes: [],
} satisfies Release;
