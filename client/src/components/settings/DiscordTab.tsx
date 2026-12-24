import { ChevronRight, Crown, Hash, UserRound } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { ArrivedBar, type DiscordRolesInfo } from '../DiscordRolesPanel';
import { Arrow } from '../modals/DiscordImportSheet';
import { useApp } from '../../store/app';
import { DiscordLogo, ExternalAccountSection, useDiscordImportEnabled, useExternalEnabled } from '../ExternalLogin';
import { Avatar } from '../ui';

/**
 * Configurações → Discord: tudo que liga o Concord ao Discord num lugar só. Também serve de vitrine pra quem pulou
 * as Novidades: entrar com o Discord (perfil) e trazer o servidor (com os cargos de cada um).
 */
export function DiscordTab() {
  const me = useApp((s) => s.me)!;
  const servers = useApp((s) => s.servers);
  const loginOn = useExternalEnabled().discord;
  const importOn = useDiscordImportEnabled();
  const mine = servers.filter((s) => s.fromDiscord && s.ownerId === me.id);

  if (!loginOn && !importOn && !me.discordLinked) {
    return <p className="rounded-2xl bg-surface-1 p-4 text-sm text-fg-muted">O Discord não está ligado nesta instalação do Concord.</p>;
  }

  return (
    <div className="space-y-6">
      {/* topo: Discord → Concord, com a seta animada */}
      <div className="flex items-center gap-4 rounded-[24px] bg-[#5865F2]/8 p-5 ring-1 ring-[#5865F2]/20">
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#5865F2]">
            <DiscordLogo color="#fff" size={26} />
          </span>
          <Arrow width={32} />
          <img src="/brand/concord-simbolo.svg" alt="" className="h-12 w-12" />
        </div>
        <div className="min-w-0">
          <div className="font-display text-lg leading-tight font-bold">Vindo do Discord?</div>
          <p className="mt-0.5 text-sm text-fg-muted">Traga seu perfil e seu servidor. A turma chega com os cargos de lá.</p>
        </div>
      </div>

      {(loginOn || me.discordLinked) && (
        <Block icon={<UserRound size={16} />} title="Seu perfil" text='Conectado, "Entrar com Discord" abre esta conta, sem senha.'>
          <ExternalAccountSection provider="discord" />
        </Block>
      )}

      {importOn && (
        <Block
          icon={<Hash size={16} />}
          title="Seu servidor"
          text="Canais, cargos e emojis chegam montados. Você confere tudo antes."
        >
          <button
            type="button"
            onClick={() => useApp.setState({ modal: { type: 'discordImport' } })}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#5865F2] font-display text-sm font-bold text-white transition-colors hover:bg-[#4752c4]"
          >
            <DiscordLogo color="#fff" /> Trazer um servidor do Discord
          </button>
          <p className="mt-2 text-center text-xs text-fg-subtle">Precisa ser dono ou ter "Gerenciar servidor" lá.</p>
        </Block>
      )}

      {mine.length > 0 && (
        <Block icon={<Crown size={16} />} title="Servidores que você trouxe" text="Quem já chegou e os cargos que esperam você.">
          <div className="divide-y divide-line overflow-hidden rounded-2xl bg-surface-0">
            {mine.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => useApp.getState().openModal({ type: 'serverSettings', serverId: s.id, tab: 'discord' })}
                className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-surface-3"
              >
                <Avatar name={s.name} color={s.iconColor} src={s.iconUrl} size={36} className="[&>*]:rounded-xl" />
                <span className="min-w-0 flex-1 truncate font-semibold">{s.name}</span>
                <ServerArrivals serverId={s.id} />
                <ChevronRight size={16} className="text-fg-subtle" />
              </button>
            ))}
          </div>
        </Block>
      )}
    </div>
  );
}

function Block({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="flex items-center gap-2 font-display text-base font-bold">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent/10 text-accent">{icon}</span>
        {title}
      </h3>
      <p className="mt-1 mb-3 text-sm text-fg-muted">{text}</p>
      {children}
    </section>
  );
}

/** "X de Y" de um servidor trazido (quantos do Discord já chegaram). */
function ServerArrivals({ serverId }: { serverId: string }) {
  const [info, setInfo] = useState<DiscordRolesInfo | null>(null);
  useEffect(() => {
    api.get<DiscordRolesInfo | null>(`/servers/${serverId}/discord-roles`).then(setInfo, () => {});
  }, [serverId]);
  if (!info) return <span className="text-xs text-fg-subtle">Cargos do Discord</span>;
  return <ArrivedBar arrived={info.arrived} memberCount={info.memberCount} compact />;
}
