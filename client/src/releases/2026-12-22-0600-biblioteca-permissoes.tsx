import { Lock, LockOpen, RotateCcw, Trash2, Users } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function LockArt() {
  const rows = [
    { Icon: LockOpen, label: 'Todo mundo da biblioteca', on: false },
    { Icon: Users, label: 'Só quem está na mesa', on: true },
    { Icon: Lock, label: 'Só eu', on: false },
  ];
  return (
    <Frame className="flex h-[170px] items-center justify-center">
      <div className="w-[230px] overflow-hidden rounded-[14px] bg-surface-2 py-1 shadow-lg ring-1 ring-line">
        <div className="px-3 pt-1.5 pb-1 text-[9px] font-semibold tracking-wide text-fg-subtle uppercase">Quem desenha</div>
        {rows.map(({ Icon, label, on }) => (
          <div key={label} className="flex items-center gap-2 px-3 py-1.5 text-[11px]">
            <Icon size={12} className="text-fg-muted" />
            <span className="flex-1">{label}</span>
            {on && <span className="h-2 w-2 rounded-full bg-accent" />}
          </div>
        ))}
      </div>
      <Tag className="right-3 bottom-3">Escolha de quem criou</Tag>
    </Frame>
  );
}

function TrashArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center">
      <div className="flex w-[250px] items-center gap-2.5 rounded-[14px] bg-surface-2 p-2.5 shadow-lg ring-1 ring-line">
        <span className="flex h-9 w-12 items-center justify-center rounded-[8px] bg-white ring-1 ring-line">
          <span className="h-4 w-6 rounded-[3px] border border-neutral-600" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[11px] font-semibold">Sub-redes · 21 dez</span>
          <span className="block truncate text-[9px] text-fg-subtle">sai em 7 dias</span>
        </span>
        <Trash2 size={12} className="text-danger" />
        <span className="flex h-6 items-center gap-1 rounded-full bg-surface-3 px-2 text-[10px] font-semibold">
          <RotateCcw size={10} /> Devolver
        </span>
      </div>
      <Tag className="right-3 bottom-3">Lixeira da biblioteca</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-22-0600',
  title: 'Quem mexe na biblioteca',
  audience: 'study',
  highlights: [
    {
      kicker: 'Estudo',
      title: 'Você escolhe quem desenha na sua lousa',
      text: 'Na lousa que você criou, o cadeado lá em cima escolhe quem desenha: todo mundo da biblioteca, só quem está numa mesa com ela aberta, ou só você. Quem não pode desenhar continua vendo tudo ao vivo.',
      art: LockArt,
    },
    {
      kicker: 'Estudo',
      title: 'Apagou sem querer? Está na lixeira',
      text: 'Lousa ou PDF apagado da Estante fica 7 dias na lixeira da biblioteca, com desenho, imagens e o lugar nos cadernos. Quem criou, quem apagou ou a moderação devolve com um toque.',
      art: TrashArt,
    },
  ],
  also: [
    'Caderno pode ser fechado: na capa, em "Quem cola lousas", escolha "Só eu" e os outros só folheiam e baixam.',
    'Nos cargos do servidor, a biblioteca ganhou permissões próprias: "Usar a biblioteca" e "Moderar a biblioteca". Quem já tinha acesso continua com o mesmo.',
  ],
  fixes: [],
} satisfies Release;
