import { Check } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import type { Release } from './index';

function DiscordMark() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
      <path
        fill="#fff"
        d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"
      />
    </svg>
  );
}

/** A tela de cadastro já preenchida com o que veio do Discord. */
function SignupArt() {
  return (
    <Frame className="flex h-[170px] items-center justify-center">
      <div className="w-[240px] space-y-1.5 rounded-[14px] bg-surface-2 p-3 shadow-lg ring-1 ring-line">
        <div className="flex h-7 items-center justify-center gap-1.5 rounded-full bg-[#5865F2] text-[10px] font-bold text-white">
          <DiscordMark /> Entrar com Discord
        </div>
        <div className="rounded-[8px] bg-surface-0 px-2 py-1">
          <div className="text-[8px] text-fg-subtle">Nome de usuário</div>
          <div className="text-[11px] font-semibold">luna.dev</div>
        </div>
        <div className="rounded-[8px] bg-surface-0 px-2 py-1">
          <div className="text-[8px] text-fg-subtle">Nome de exibição</div>
          <div className="text-[11px] font-semibold">Luna</div>
        </div>
        <div className="flex items-center gap-2 rounded-[8px] bg-surface-3 px-2 py-1.5 text-[10px]">
          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-[4px] bg-accent text-white">
            <Check size={9} strokeWidth={3} />
          </span>
          <span className="h-5 w-5 rounded-full bg-gradient-to-br from-accent to-[#5865F2]" />
          <span className="font-semibold">Usar a foto e o banner do Discord</span>
        </div>
      </div>
      <Tag className="right-3 bottom-3">Já vem preenchido</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-23-2309',
  title: 'Entrar com Discord',
  highlights: [
    {
      kicker: 'Conta',
      title: 'Chegou do Discord? Sua conta já vem montada',
      text: 'Na tela de entrar, "Entrar com Discord" cria a sua conta com o nome e o @ que você usa lá. Se quiser, a foto e o banner vêm junto. Você confere tudo antes de criar, e entra sempre pelo Discord, sem senha.',
      art: SignupArt,
    },
  ],
  also: [
    'Já tem conta no Concord? Em Configurações > Conta, "Conta do Discord" conecta o Discord a ela, e daí em diante dá para entrar pelos dois.',
  ],
  fixes: [],
} satisfies Release;
