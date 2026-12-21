import { Phone, Timer } from 'lucide-react';
import { Frame, Tag } from '../components/modals/OnboardingArt';
import { SubjectIcon } from '../components/study/SubjectIcon';
import { P, has } from '../../../shared/permissions.ts';
import { useApp } from '../store/app';
import { toast } from '../store/toast';
import type { Release } from './index';

function LibraryArt() {
  const row = (name: string, line: string, color: string, icon: 'sigma' | 'dna' | 'scale') => (
    <div className="flex items-center gap-2 px-3 py-1.5">
      <span className="h-6 w-6 shrink-0 rounded-full" style={{ background: color }} />
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-semibold">{name}</div>
        <div className="flex items-center gap-1 text-[9px] text-fg-subtle">
          <SubjectIcon icon={icon} color={color} size={10} />
          {line}
        </div>
      </div>
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/12 text-accent">
        <Phone size={10} />
      </span>
    </div>
  );
  return (
    <Frame className="flex h-[170px] gap-3 p-4">
      <div className="flex w-[44%] flex-col gap-2">
        <div className="flex items-center gap-1.5 self-start rounded-full bg-black py-1 pr-2.5 pl-1.5 text-white">
          <Timer size={11} className="text-[#FF9500]" />
          <span className="text-[9px] text-white/70">Foco</span>
          <b className="text-[10px] tabular-nums">18:42</b>
        </div>
        <div className="flex flex-1 flex-col justify-between rounded-[14px] bg-surface-3 p-2.5">
          <div className="flex items-center gap-2">
            <SubjectIcon icon="sigma" color="#FF9500" size={26} />
            <div className="text-[10px] leading-tight font-semibold">Mesa de Cálculo</div>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex">
              {['#5856D6', '#34C759', '#FF2D55'].map((c, i) => (
                <span key={c} className="h-5 w-5 rounded-full ring-2 ring-surface-3" style={{ background: c, marginLeft: i ? -6 : 0 }} />
              ))}
            </div>
            <span className="rounded-full bg-accent px-2 py-0.5 text-[9px] font-bold text-on-accent">Sentar</span>
          </div>
        </div>
      </div>
      <div className="flex-1 divide-y divide-line overflow-hidden rounded-[14px] bg-surface-3">
        {row('Ana', 'Cálculo · integrais', '#FF9500', 'sigma')}
        {row('Caio', 'Anatomia', '#34C759', 'dna')}
        {row('Bia', 'Direito civil', '#AF52DE', 'scale')}
      </div>
      <Tag className="right-3 bottom-3">Canais → Sala de estudo</Tag>
    </Frame>
  );
}

export default {
  id: '2026-12-21-2015',
  title: 'Sala de estudo',
  audience: 'study',
  highlights: [
    {
      kicker: 'Estudo',
      title: 'Uma biblioteca dentro do servidor',
      text: 'Sente na sala de estudo e mostre o que está estudando, ou só "estudando", se preferir não contar. Para estudar junto, abra uma mesa: ela tem voz, câmera e tela, e some quando todo mundo sai. Dá para chamar quem está na biblioteca para uma mesa, e quem não quer ser chamado desliga isso. Tem ainda um pomodoro que vale para a sala toda.',
      art: LibraryArt,
      action: {
        label: 'Criar uma sala de estudo',
        run: () => {
          const s = useApp.getState();
          const detail = s.activeServerId ? s.details[s.activeServerId] : undefined;
          if (detail?.study && has(detail.permissions, P.MANAGE_CHANNELS)) s.openModal({ type: 'createChannel', serverId: detail.server.id, kind: 'study' });
          else toast.info('Quem gerencia os canais do servidor cria a sala de estudo pelo + ao lado dos canais.');
        },
      },
    },
  ],
  also: [
    'Quem gerencia os canais escolhe as matérias da sala, cada uma com ícone e cor.',
    'Na lista da biblioteca, o microfone verde mostra quem está em call numa mesa, e o cortado, quem está estudando em silêncio.',
  ],
  fixes: [],
} satisfies Release;
