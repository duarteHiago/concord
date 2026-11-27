// Antispam do servidor (configurações): ligar, sensibilidade, quanto dura a quarentena e cargos isentos, mais a
// lista de quem está na quarentena, com Liberar (falso positivo), Expulsar e Banir. As regras ficam no servidor
// (server/src/antispam.ts).
import { useEffect, useState } from 'react';
import { P, has } from '../../../shared/permissions.ts';
import { api } from '../lib/api';
import type { ServerDetail } from '../lib/types';
import { toast } from '../store/toast';
import { Avatar, Button, RoleDot, Toggle, cx } from './ui';

type Sensitivity = 'low' | 'normal' | 'high';
interface Settings {
  enabled: boolean;
  sensitivity: Sensitivity;
  quarantineMinutes: number;
  exemptRoleIds: string[];
}
interface Quarantined {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  reason: string;
  createdAt: number;
  until: number | null;
}

const SENSITIVITY: { id: Sensitivity; label: string; hint: string }[] = [
  { id: 'low', label: 'Baixa', hint: 'Só pega o disparo escancarado.' },
  { id: 'normal', label: 'Normal', hint: 'Mensagem repetida, rajada, muitas menções ou links, convites de outros lugares.' },
  { id: 'high', label: 'Alta', hint: 'Pega cedo. Um convite de outro lugar ou link encurtado já basta.' },
];
const DURATIONS = [
  { minutes: 0, label: 'Até a moderação liberar' },
  { minutes: 10, label: '10 minutos' },
  { minutes: 60, label: '1 hora' },
  { minutes: 1440, label: '24 horas' },
];

/** Pode ver a quarentena e decidir: quem apaga mensagens, expulsa ou bane. */
export const canModerateQuarantine = (perms: number) => has(perms, P.KICK_MEMBERS) || has(perms, P.BAN_MEMBERS) || has(perms, P.MANAGE_MESSAGES);

export function AntispamPanel({ detail }: { detail: ServerDetail }) {
  const perms = detail.permissions;
  return (
    <section className="space-y-8">
      <div>
        <h2 className="text-xl font-bold">Antispam</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Pega conta roubada ou gente disparando a mesma mensagem e links pelos canais. Quem é pego vai para a quarentena: continua lendo e ouvindo,
          mas não escreve, não fala nem transmite. As mensagens do disparo somem e a moderação recebe um aviso.
        </p>
      </div>
      {has(perms, P.MANAGE_SERVER) && <SettingsForm detail={detail} />}
      {canModerateQuarantine(perms) && <QuarantineList detail={detail} />}
    </section>
  );
}

function SettingsForm({ detail }: { detail: ServerDetail }) {
  const serverId = detail.server.id;
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api.get<Settings>(`/servers/${serverId}/antispam`).then(setS).catch(toast.error);
  }, [serverId]);
  if (!s) return null;
  const roles = detail.roles.filter((r) => !r.isDefault).sort((a, b) => b.position - a.position);

  async function save(next: Settings) {
    setS(next);
    setSaving(true);
    try {
      setS(await api.put<Settings>(`/servers/${serverId}/antispam`, next));
    } catch (err) {
      toast.error(err);
    }
    setSaving(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4 rounded-xl bg-surface-1 p-4">
        <div>
          <div className="font-semibold">Ligar o antispam</div>
          <div className="text-xs text-fg-muted">O dono, quem modera (apaga mensagens ou expulsa) e os bots ficam sempre de fora.</div>
        </div>
        <Toggle checked={s.enabled} disabled={saving} onChange={(enabled) => void save({ ...s, enabled })} />
      </div>

      <fieldset disabled={!s.enabled || saving} className={cx('space-y-4', !s.enabled && 'opacity-50')}>
        <div>
          <div className="mb-1.5 text-xs font-bold tracking-wide text-fg-muted uppercase">Sensibilidade</div>
          <div className="grid gap-2 sm:grid-cols-3">
            {SENSITIVITY.map((o) => (
              <button
                key={o.id}
                type="button"
                aria-pressed={s.sensitivity === o.id}
                onClick={() => void save({ ...s, sensitivity: o.id })}
                className={cx(
                  'rounded-xl p-3 text-left ring-1 transition-colors',
                  s.sensitivity === o.id ? 'bg-accent/10 ring-accent' : 'bg-surface-1 ring-line hover:ring-fg-subtle',
                )}
              >
                <div className="font-semibold">{o.label}</div>
                <div className="mt-0.5 text-xs text-fg-muted">{o.hint}</div>
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className="mb-1.5 block text-xs font-bold tracking-wide text-fg-muted uppercase">Quarentena dura</span>
          <select
            className="h-10 w-full rounded-xl bg-surface-1 px-3 text-sm font-medium text-fg outline-none focus:ring-1 focus:ring-accent"
            value={s.quarantineMinutes}
            onChange={(e) => void save({ ...s, quarantineMinutes: Number(e.target.value) })}
          >
            {DURATIONS.map((d) => (
              <option key={d.minutes} value={d.minutes}>
                {d.label}
              </option>
            ))}
          </select>
        </label>

        {roles.length > 0 && (
          <div>
            <div className="mb-1.5 text-xs font-bold tracking-wide text-fg-muted uppercase">Cargos isentos</div>
            <div className="flex flex-wrap gap-2">
              {roles.map((r) => {
                const on = s.exemptRoleIds.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => void save({ ...s, exemptRoleIds: on ? s.exemptRoleIds.filter((id) => id !== r.id) : [...s.exemptRoleIds, r.id] })}
                    className={cx(
                      'flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 transition-colors',
                      on ? 'bg-accent/10 text-fg ring-accent' : 'bg-surface-1 text-fg-muted ring-line hover:text-fg',
                    )}
                  >
                    <RoleDot color={r.color} /> {r.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </fieldset>
    </div>
  );
}

function QuarantineList({ detail }: { detail: ServerDetail }) {
  const serverId = detail.server.id;
  const [list, setList] = useState<Quarantined[] | null>(null);
  // a confirmação de expulsar ou banir fica no próprio botão (clicar de novo confirma)
  const [confirm, setConfirm] = useState<string | null>(null);
  const load = () => api.get<Quarantined[]>(`/servers/${serverId}/quarantine`).then(setList).catch(toast.error);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId]);
  const perms = detail.permissions;

  async function act(q: Quarantined, action: 'release' | 'kick' | 'ban') {
    const key = `${action}:${q.userId}`;
    if (action !== 'release' && confirm !== key) return setConfirm(key);
    setConfirm(null);
    try {
      if (action === 'release') await api.del(`/servers/${serverId}/quarantine/${q.userId}`);
      if (action === 'kick') await api.del(`/servers/${serverId}/members/${q.userId}`);
      if (action === 'ban') await api.post(`/servers/${serverId}/bans`, { userId: q.userId, reason: `Spam: ${q.reason}` });
      toast.success(action === 'release' ? `${q.displayName} saiu da quarentena` : action === 'kick' ? `${q.displayName} foi expulso` : `${q.displayName} foi banido`);
      void load();
    } catch (err) {
      toast.error(err);
    }
  }

  return (
    <div>
      <h3 className="mb-1 text-lg font-bold">Quarentena</h3>
      <p className="mb-3 text-sm text-fg-muted">Libere se foi engano. Se a conta foi roubada, peça para a pessoa trocar a senha antes.</p>
      <div className="divide-y divide-line rounded-xl bg-surface-1">
        {list?.length === 0 && <p className="p-4 text-sm text-fg-muted">Ninguém na quarentena.</p>}
        {list?.map((q) => (
          <div key={q.userId} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <Avatar name={q.displayName} color={q.avatarColor} src={q.avatarUrl} size={36} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">
                {q.displayName} <span className="text-xs font-normal text-fg-subtle">@{q.username}</span>
              </div>
              <div className="text-xs text-fg-muted">
                {q.reason} · {new Date(q.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                {q.until ? ` · sai sozinho às ${new Date(q.until).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}
              </div>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => void act(q, 'release')}>
                Liberar
              </Button>
              {has(perms, P.KICK_MEMBERS) && (
                <Button variant="secondary" onClick={() => void act(q, 'kick')}>
                  {confirm === `kick:${q.userId}` ? 'Confirmar' : 'Expulsar'}
                </Button>
              )}
              {has(perms, P.BAN_MEMBERS) && (
                <Button variant="danger" onClick={() => void act(q, 'ban')}>
                  {confirm === `ban:${q.userId}` ? 'Confirmar' : 'Banir'}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
