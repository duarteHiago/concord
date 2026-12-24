import { Hash, Volume2 } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import { useApp } from '../store/app';
import type { Release } from './index';

/** A lista de canais e cargos do servidor que veio do Discord, já montada no Concord. */
function ImportArt() {
  const channels: [typeof Hash, string][] = [
    [Hash, 'anúncios'],
    [Hash, 'geral'],
    [Hash, 'memes'],
    [Volume2, 'Sala 1'],
  ];
  const roles: [string, string][] = [
    ['Moderador', '#22a35a'],
    ['Veterano', '#d99a00'],
    ['Membro', '#5b8def'],
  ];
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-3">
      <div className="w-[130px] space-y-1 rounded-[14px] bg-surface-2 p-2.5 shadow-lg ring-1 ring-line">
        <div className="mb-1 text-[8px] font-extrabold tracking-wide text-fg-subtle uppercase">Bate-papo</div>
        {channels.map(([Icon, name]) => (
          <div key={name} className="flex items-center gap-1.5 rounded-[6px] px-1 py-0.5 text-[10px] font-semibold text-fg-muted">
            <Icon size={10} /> {name}
          </div>
        ))}
      </div>
      <div className="w-[110px] space-y-1.5 rounded-[14px] bg-surface-2 p-2.5 shadow-lg ring-1 ring-line">
        <div className="mb-1 text-[8px] font-extrabold tracking-wide text-fg-subtle uppercase">Cargos</div>
        {roles.map(([name, color]) => (
          <div key={name} className="flex items-center gap-1.5 text-[10px] font-bold">
            <span className="h-2 w-2 rounded-full" style={{ background: color }} /> {name}
          </div>
        ))}
      </div>
      <Tag className="right-3 bottom-3">Veio do Discord</Tag>
    </Frame>
  );
}

/** O aviso que o bot posta no Discord e quem chegou por ele, com o cargo e o selo. */
function ArrivalArt() {
  return (
    <Frame className="flex h-[170px] flex-col items-center justify-center gap-2.5">
      <div className="w-[230px] rounded-[14px] bg-surface-2 p-2.5 shadow-lg ring-1 ring-line">
        <div className="text-[10px] leading-snug font-semibold">
          <span className="rounded bg-accent/20 px-1 text-accent">@everyone</span> A Toca agora também está no Concord!
        </div>
        <div className="mt-1.5 inline-block rounded-[6px] bg-accent px-2 py-0.5 text-[9px] font-bold text-white">Entrar no Concord</div>
      </div>
      <div className="flex w-[230px] items-center gap-2 rounded-[14px] bg-surface-2 p-2 shadow-lg ring-1 ring-line">
        <span className="h-6 w-6 rounded-full bg-[#d99a00]" />
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold" style={{ color: '#22a35a' }}>
            Luna
          </div>
          <div className="text-[8px] font-semibold text-fg-subtle">Moderador · veio do Discord</div>
        </div>
      </div>
      <Tag className="right-3 bottom-3">Mesmo cargo de lá</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-24-0010',
  title: 'Trazer do Discord',
  highlights: [
    {
      kicker: 'Servidores',
      title: 'Traga seu servidor do Discord montado',
      text: 'Canais, categorias, cargos com as cores e as permissões chegam do jeito que vocês conhecem, e os emojis viram stickers. Você confere tudo antes. As conversas ficam no Discord.',
      art: ImportArt,
      action: { label: 'Trazer meu servidor', run: () => useApp.getState().openModal({ type: 'discordImport' }) },
    },
    {
      kicker: 'Servidores',
      title: 'Cada um chega com o cargo que tinha',
      text: 'Quem entra pelo convite com o Discord chega com o cargo e o apelido de lá, e ganha o selo "veio do Discord". Cargos de moderação esperam você confirmar.',
      art: ArrivalArt,
    },
  ],
  also: [
    'O bot avisa a turma no Discord com o convite e sai do servidor.',
    'Quem já estava no servidor traz os cargos por uma faixa, e você acompanha quantos já chegaram.',
    'Nova página Discord em Configurações.',
    'Ao conectar o Discord, dá para trazer a foto e o banner de lá.',
  ],
  fixes: [],
} satisfies Release;
