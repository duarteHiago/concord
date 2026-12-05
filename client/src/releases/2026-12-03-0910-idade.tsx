import { Cake, Lock, ShieldCheck } from 'lucide-react';
import { Frame, Spot, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function AgeArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center gap-5 px-6">
      {/* o campo de data, só com a data */}
      <div className="w-40 space-y-2 rounded-2xl bg-surface-3 p-3 ring-1 ring-line">
        <div className="flex items-center gap-1.5 text-[10px] font-bold text-fg-muted">
          <Cake size={11} /> Data de nascimento
        </div>
        <div className="rounded-lg bg-surface-1 px-2 py-1.5 font-mono text-[11px]">14/03/2010</div>
        <div className="flex items-center gap-1 text-[8px] text-fg-subtle">
          <ShieldCheck size={9} className="text-ok" /> Sem documento, sem foto
        </div>
      </div>
      {/* a mensagem privada de um desconhecido, fechada */}
      <div className="w-36 space-y-1.5 rounded-2xl bg-surface-3 p-3 ring-1 ring-line">
        <div className="text-[9px] font-bold text-fg-subtle uppercase">Mensagem privada</div>
        <Spot className="rounded-lg">
          <div className="flex items-center gap-1.5 rounded-lg bg-surface-1 px-2 py-1.5 text-[9px] font-semibold">
            <Lock size={10} className="text-accent" /> Só amigos
          </div>
        </Spot>
      </div>
      <Tag className="right-3 bottom-3">Proteção para quem tem 13 a 17</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-03-0910',
  title: 'Idade da conta',
  highlights: [
    {
      kicker: 'Segurança',
      title: 'Mais proteção para adolescentes',
      text: 'O Concord agora pergunta a data de nascimento, só a data, e ninguém mais vê. Quem tem de 13 a 17 anos só recebe mensagem privada de amigos e de gente da mesma idade, e um adulto só consegue pedir amizade se estiver num servidor com a pessoa. Se a sua conta é de antes disso, um aviso pede a data quando você abrir o Concord.',
      art: AgeArt,
    },
  ],
  also: [
    'A data aparece em Configurações → Conta, só para você. Para corrigir uma data errada, fale com a equipe do Concord.',
    '"Chamar atenção" segue a mesma regra das mensagens privadas.',
  ],
  fixes: [],
} satisfies Release;
