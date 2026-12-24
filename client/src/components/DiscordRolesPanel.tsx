import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { ServerDetail } from '../lib/types';
import { toast } from '../store/toast';
import { DiscordLogo } from './ExternalLogin';
import { Avatar, Button, RoleDot } from './ui';

interface RoleRequest {
  userId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  avatarColor: string;
  roleId: string;
  roleName: string;
  roleColor: string | null;
  at: number;
}

export interface DiscordRolesInfo {
  rolesUntil: number;
  memberCount: number | null;
  arrived: number;
  arrivals: { userId: string; displayName: string; avatarUrl: string | null; avatarColor: string; at: number }[];
  requests: RoleRequest[];
}

/** "X de Y já chegaram": quem era do servidor no Discord e já está aqui. */
export function ArrivedBar({ arrived, memberCount, compact }: { arrived: number; memberCount: number | null; compact?: boolean }) {
  const total = memberCount && memberCount >= arrived ? memberCount : null;
  const pct = total ? Math.max(2, Math.round((arrived / total) * 100)) : 0;
  return (
    <div className={compact ? 'w-24' : ''}>
      <div className={compact ? 'text-right text-xs font-semibold text-fg-muted' : 'text-sm'}>
        {compact ? (
          total ? `${arrived} de ${total}` : `${arrived} chegaram`
        ) : (
          <>
            <b className="font-display text-2xl">{arrived}</b>
            {total ? <span className="text-fg-muted"> de {total} já chegaram do Discord</span> : <span className="text-fg-muted"> já chegaram do Discord</span>}
          </>
        )}
      </div>
      {total && (
        <div className={`${compact ? 'mt-1 h-1' : 'mt-2 h-2'} overflow-hidden rounded-full bg-surface-3`}>
          <div className="h-full rounded-full bg-[#5865F2] transition-[width] duration-700" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * Servidor trazido do Discord: até quando quem chega recebe os cargos de lá, e os cargos que mandam no servidor
 * (administrador, moderação) que esperam alguém confirmar.
 */
export function DiscordRolesPanel({ detail }: { detail: ServerDetail }) {
  const serverId = detail.server.id;
  const [data, setData] = useState<DiscordRolesInfo | null>(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    api.get<DiscordRolesInfo | null>(`/servers/${serverId}/discord-roles`).then(setData, toast.error);
  }, [serverId]);

  async function answer(q: RoleRequest, give: boolean) {
    setBusy(`${q.userId}:${q.roleId}`);
    try {
      await api.post(`/servers/${serverId}/discord-roles/${q.userId}/${q.roleId}`, { give });
      setData((d) => d && { ...d, requests: d.requests.filter((r) => r !== q) });
      toast.success(give ? `${q.displayName} agora tem o cargo ${q.roleName}.` : 'Pedido recusado.');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy('');
    }
  }

  const until = data ? new Date(data.rolesUntil) : null;
  const active = !!until && until.getTime() > Date.now();

  return (
    <section>
      <h2 className="flex items-center gap-2 text-xl font-bold">
        <DiscordLogo size={20} /> Do Discord
      </h2>
      <p className="mt-1 mb-5 text-sm text-fg-muted">
        Quem entra pelo convite com a conta do Discord chega com os mesmos cargos de lá.
        {until && (active ? ` Isso vale até ${until.toLocaleDateString('pt-BR')}.` : ` Isso parou em ${until.toLocaleDateString('pt-BR')}.`)}
      </p>
      {data && (
        <div className="mb-6 rounded-xl bg-surface-1 p-4">
          <ArrivedBar arrived={data.arrived} memberCount={data.memberCount} />
          {data.arrivals.length > 0 && (
            <div className="mt-3 flex items-center">
              <div className="flex -space-x-2">
                {data.arrivals.slice(0, 8).map((a) => (
                  <Avatar key={a.userId} name={a.displayName} color={a.avatarColor} src={a.avatarUrl} size={28} className="rounded-full ring-2 ring-surface-1" />
                ))}
              </div>
              {data.arrivals.length > 1 && <span className="ml-3 truncate text-xs text-fg-subtle">{data.arrivals[0].displayName} chegou por último</span>}
            </div>
          )}
        </div>
      )}
      <h3 className="mb-2 text-xs font-bold tracking-wide text-fg-subtle uppercase">Esperando você confirmar</h3>
      {!data ? null : data.requests.length === 0 ? (
        <p className="rounded-xl bg-surface-1 p-4 text-sm text-fg-muted">
          Ninguém esperando. Quem chegar com cargo de moderação aparece aqui.
        </p>
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-xl bg-surface-1">
          {data.requests.map((q) => (
            <div key={`${q.userId}:${q.roleId}`} className="flex items-center gap-3 p-3">
              <Avatar name={q.displayName} color={q.avatarColor} src={q.avatarUrl} size={36} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">
                  {q.displayName} <span className="font-normal text-fg-subtle">@{q.username}</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                  tinha <RoleDot color={q.roleColor} /> <b className="font-semibold text-fg">{q.roleName}</b> no Discord
                </div>
              </div>
              <Button variant="secondary" disabled={!!busy} onClick={() => void answer(q, false)}>
                Recusar
              </Button>
              <Button disabled={!!busy} onClick={() => void answer(q, true)}>
                Dar o cargo
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
