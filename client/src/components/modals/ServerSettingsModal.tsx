import { memberName } from '../../lib/types';
import { ArrowDown, ArrowUp, Ban, Crown, HardDrive, ImagePlus, Link2, Plus, ScrollText, Search, Shield, ShieldAlert, ShieldCheck, Shirt, Trash2, UserX, Users, Wrench, X } from 'lucide-react';
import { ServerPatchesPanel } from '../ServerPatches';
import { TrustRulesEditor } from '../TrustRules';
import { AuditLog } from '../AuditLog';
import { StoragePanel } from '../StoragePanel';
import { DiscordRolesPanel } from '../DiscordRolesPanel';
import { DiscordLogo } from '../ExternalLogin';
import { AntispamPanel, canModerateQuarantine } from '../Antispam';
import { pickImage, prepareImage, uploadImage } from '../../lib/upload';
import { useEffect, useState } from 'react';
import { P, PERMISSION_INFO, has, type PermissionInfo } from '../../../../shared/permissions.ts';
import { api } from '../../lib/api';
import type { Invite, Role, ServerBan, ServerDetail } from '../../lib/types';
import { memberPosition, useApp } from '../../store/app';
import { toast } from '../../store/toast';
import { Avatar, Button, IconButton, ImageHint, Input, RoleDot, Toggle, VerifiedBadge, cx } from '../ui';

const COLORS = ['#ed4245', '#f47b67', '#faa61a', '#fee75c', '#3ba55c', '#1abc9c', '#00b0f4', '#5865f2', '#7c5cff', '#9b59b6', '#eb459e', '#99aab5'];

export function ServerSettingsModal({ serverId, initialTab }: { serverId: string; initialTab?: string }) {
  const close = useApp((s) => s.closeModal);
  const detail = useApp((s) => s.details[serverId]);
  const [tab, setTab] = useState(initialTab ?? 'overview');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const me = useApp((s) => s.me);
  if (!detail) return null;
  const perms = detail.permissions;
  const tabs = [
    { id: 'overview', label: 'Visão geral', icon: <Wrench size={16} />, show: has(perms, P.MANAGE_SERVER) || !!me?.isAuthority },
    { id: 'roles', label: 'Cargos', icon: <Shield size={16} />, show: has(perms, P.MANAGE_ROLES) },
    { id: 'members', label: 'Membros', icon: <Users size={16} />, show: true },
    { id: 'discord', label: 'Do Discord', icon: <DiscordLogo size={16} color="currentColor" />, show: has(perms, P.MANAGE_ROLES) && !!detail.server.fromDiscord },
    { id: 'invites', label: 'Convites', icon: <Link2 size={16} />, show: has(perms, P.CREATE_INVITE) },
    { id: 'bans', label: 'Banidos', icon: <Ban size={16} />, show: has(perms, P.BAN_MEMBERS) },
    { id: 'trust', label: 'Segurança', icon: <ShieldCheck size={16} />, show: has(perms, P.MANAGE_SERVER) },
    { id: 'antispam', label: 'Antispam', icon: <ShieldAlert size={16} />, show: has(perms, P.MANAGE_SERVER) || canModerateQuarantine(perms) },
    { id: 'audit', label: 'Auditoria', icon: <ScrollText size={16} />, show: has(perms, P.VIEW_AUDIT_LOG) },
    { id: 'storage', label: 'Armazenamento', icon: <HardDrive size={16} />, show: has(perms, P.MANAGE_SERVER) },
    { id: 'patches', label: 'Patches', icon: <Shirt size={16} />, show: true },
  ].filter((t) => t.show);
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  return (
    // celular: cabeçalho com o nome e o fechar, abas numa fileira que rola de lado e o conteúdo na largura toda
    <div className="fixed inset-0 z-50 flex animate-fade-in flex-col bg-surface-2 pt-[env(safe-area-inset-top)] md:flex-row md:pt-0">
      <div className="flex shrink-0 items-center gap-2 pt-3 pr-3 pl-5 md:hidden">
        <h1 className="min-w-0 flex-1 truncate text-lg font-bold">{detail.server.name}</h1>
        <IconButton label="Fechar" className="h-10 w-10" onClick={close}>
          <X size={20} />
        </IconButton>
      </div>
      <nav className="flex shrink-0 border-b border-line bg-surface-2 md:w-[30%] md:min-w-56 md:justify-end md:border-0 md:bg-surface-1 md:py-14 md:pr-2">
        <div className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto px-4 py-3 md:block md:w-52 md:space-y-0.5 md:overflow-visible md:p-0">
          <div className="mb-2 hidden truncate px-2.5 text-[11px] font-bold tracking-wider text-fg-subtle uppercase md:block">{detail.server.name}</div>
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              aria-current={current === t.id ? 'page' : undefined}
              className={cx(
                'flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-medium whitespace-nowrap md:h-auto md:w-full md:rounded-md md:px-2.5 md:py-2',
                current === t.id
                  ? 'bg-accent text-on-accent md:bg-white/10 md:text-fg'
                  : 'bg-surface-3 text-fg-muted hover:text-fg md:bg-transparent md:hover:bg-white/5',
              )}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </nav>
      <div className="relative flex-1 overflow-y-auto px-5 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:py-14 md:pr-6 md:pl-10">
        <div className="max-w-3xl">
          {current === 'overview' && <Overview detail={detail} />}
          {current === 'roles' && <Roles detail={detail} />}
          {current === 'members' && <Members detail={detail} />}
          {current === 'invites' && <Invites detail={detail} />}
          {current === 'discord' && <DiscordRolesPanel detail={detail} />}
          {current === 'bans' && <Bans detail={detail} />}
          {current === 'audit' && <AuditLog serverId={detail.server.id} />}
          {current === 'storage' && <StoragePanel detail={detail} />}
          {current === 'antispam' && <AntispamPanel detail={detail} />}
          {current === 'trust' && (
            <section>
              <h2 className="text-xl font-bold">Segurança</h2>
              <p className="mt-1 mb-5 text-sm text-fg-muted">Exigências mínimas de conta e de confiança.</p>
              <TrustRulesEditor serverId={detail.server.id} />
            </section>
          )}
          {current === 'patches' && (
            <section>
              <h2 className="text-xl font-bold">Patches do servidor</h2>
              <p className="mt-1 mb-5 text-sm text-fg-muted">
                Bordados criados pela galera daqui. Qualquer membro pode criar e todo mundo pode costurar no próprio perfil.
              </p>
              <ServerPatchesPanel serverId={detail.server.id} />
            </section>
          )}
        </div>
        <button
          onClick={close}
          className="fixed top-14 right-10 hidden flex-col items-center gap-1 text-xs font-semibold text-fg-muted hover:text-fg md:flex"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-current">
            <X size={18} />
          </span>
          ESC
        </button>
      </div>
    </div>
  );
}

function Overview({ detail }: { detail: ServerDetail }) {
  const [name, setName] = useState(detail.server.name);
  const [color, setColor] = useState(detail.server.iconColor);
  const [isPublic, setIsPublic] = useState(!!detail.server.public);
  const [description, setDescription] = useState(detail.server.description ?? '');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const isAuthority = useApp((s) => s.me?.isAuthority);
  const canManage = has(detail.permissions, P.MANAGE_SERVER);

  async function changeIcon() {
    const file = await pickImage();
    if (!file) return;
    setUploading(true);
    try {
      await uploadImage(`/servers/${detail.server.id}/icon`, await prepareImage(file, 512, true));
      toast.success('Ícone atualizado');
    } catch (err) {
      toast.error(err);
    }
    setUploading(false);
  }
  return (
    <section className="space-y-5">
      <h2 className="text-xl font-bold">Visão geral do servidor</h2>
      {canManage && (
        <>
          <div className="flex items-center gap-5">
            <div className="flex flex-col items-center gap-2">
              <Avatar name={name} color={color} src={detail.server.iconUrl} size={88} className="[&>*]:rounded-3xl" />
              <div className="flex gap-1">
                <Button variant="secondary" className="h-7 px-2 text-xs" loading={uploading} onClick={changeIcon}>
                  <ImagePlus size={14} /> Ícone
                </Button>
                {detail.server.iconUrl && (
                  <Button variant="ghost" className="h-7 px-2" title="Remover ícone" onClick={() => void api.del(`/servers/${detail.server.id}/icon`).catch(toast.error)}>
                    <Trash2 size={14} />
                  </Button>
                )}
              </div>
            </div>
            <div className="flex-1">
              <Input label="Nome do servidor" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} />
              <ImageHint spec="serverIcon" className="mt-3" />
            </div>
          </div>
          <div>
            <span className="mb-2 block text-xs font-bold tracking-wide text-fg-muted uppercase">Cor do ícone</span>
            <ColorPicker value={color} onChange={(c) => c && setColor(c)} />
          </div>
          <div className="space-y-3 rounded-2xl bg-surface-3 p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold">Servidor público</div>
                <div className="text-xs text-fg-muted">Aparece em "Descobrir" e qualquer pessoa entra sem convite. Quem foi banido continua de fora.</div>
              </div>
              <Toggle checked={isPublic} onChange={setIsPublic} />
            </div>
            {isPublic && (
              <Input label="Descrição (aparece em Descobrir)" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="Do que é o servidor?" />
            )}
          </div>
          <Button
            loading={saving}
            onClick={async () => {
              setSaving(true);
              await api.patch(`/servers/${detail.server.id}`, { name, iconColor: color, public: isPublic, description }).then(() => toast.success('Servidor atualizado'), toast.error);
              setSaving(false);
            }}
          >
            Salvar alterações
          </Button>
          <AfkSettings detail={detail} />
        </>
      )}
      {isAuthority && (
        <div className="flex items-center justify-between gap-4 rounded-xl bg-surface-0 p-3">
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              Servidor verificado <VerifiedBadge size={14} />
            </div>
            <div className="text-xs text-fg-muted">Selo de confiança da instalação, concedido pela autoridade — não pelo dono do servidor.</div>
          </div>
          <Toggle
            checked={!!detail.server.verified}
            onChange={(v) => void api.put(`/servers/${detail.server.id}/verified`, { verified: v }).catch(toast.error)}
          />
        </div>
      )}
    </section>
  );
}

const AFK_TIMES = [10, 15, 30, 60, 120];

/** Sala AFK (opcional): quem fica parado numa call por um tempo vai para ela, e lá o microfone fica desligado. */
function AfkSettings({ detail }: { detail: ServerDetail }) {
  const voiceRooms = detail.channels.filter((c) => c.type === 'voice');
  const channelId = detail.server.afkChannelId ?? '';
  const timeout = detail.server.afkTimeout ?? 15;
  const save = (patch: { afkChannelId?: string | null; afkTimeout?: number }) =>
    void api.patch(`/servers/${detail.server.id}`, patch).then(() => toast.success('Sala AFK atualizada'), toast.error);
  const select = 'h-10 w-full rounded-xl bg-surface-0 px-3 text-sm font-medium text-fg outline-none focus:ring-1 focus:ring-accent disabled:opacity-50';
  return (
    <div className="space-y-3 rounded-xl bg-surface-0/60 p-4 ring-1 ring-line">
      <div>
        <div className="text-sm font-semibold">Sala AFK</div>
        <div className="text-xs text-fg-muted">
          Quem fica parado numa call (sem falar nem usar o app) vai sozinho para esta sala, e lá o microfone fica desligado. Quem está transmitindo
          ou com a câmera ligada não é movido.
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-bold tracking-wide text-fg-muted uppercase">Sala</span>
          <select className={select} value={channelId} onChange={(e) => save({ afkChannelId: e.target.value || null })}>
            <option value="">Nenhuma (desligado)</option>
            {voiceRooms.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-bold tracking-wide text-fg-muted uppercase">Depois de parado por</span>
          <select className={select} value={timeout} disabled={!channelId} onChange={(e) => save({ afkTimeout: Number(e.target.value) })}>
            {AFK_TIMES.map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutos` : m === 60 ? '1 hora' : `${m / 60} horas`}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function ColorPicker({ value, onChange, allowNone }: { value: string | null; onChange: (c: string | null) => void; allowNone?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {allowNone && (
        <button
          title="Sem cor"
          onClick={() => onChange(null)}
          className={cx('h-8 w-8 rounded-lg border-2 bg-[#99aab5]', value === null ? 'border-white' : 'border-transparent')}
        />
      )}
      {COLORS.map((c) => (
        <button
          key={c}
          onClick={() => onChange(c)}
          className={cx('h-8 w-8 rounded-lg border-2 transition-transform hover:scale-110', value === c ? 'border-white' : 'border-transparent')}
          style={{ background: c }}
        />
      ))}
      {/* cor personalizada: do mesmo tamanho dos quadradinhos (o seletor nativo vinha como um retângulo largo) */}
      <input
        type="color"
        title="Cor personalizada"
        value={value ?? '#99aab5'}
        onChange={(e) => onChange(e.target.value)}
        className="color-swatch h-8 w-8 cursor-pointer rounded-lg border-2 border-line-strong bg-transparent p-0"
      />
    </div>
  );
}

// ------------------------------------------------------------------ Cargos

function Roles({ detail }: { detail: ServerDetail }) {
  const [selected, setSelected] = useState<string>(detail.roles[0]?.id);
  const role = detail.roles.find((r) => r.id === selected) ?? detail.roles[0];
  const myPos = memberPosition(detail, useApp.getState().me!.id);

  async function create() {
    try {
      const r = await api.post<Role>(`/servers/${detail.server.id}/roles`, { name: 'novo cargo', color: '#99aab5' });
      setSelected(r.id);
    } catch (err) {
      toast.error(err);
    }
  }

  return (
    <section>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-xl font-bold">Cargos</h2>
          <p className="text-sm text-fg-muted">Use cargos para organizar membros e definir o que cada um pode fazer. Cargos mais acima têm prioridade.</p>
        </div>
        <Button onClick={create}>
          <Plus size={16} /> Criar cargo
        </Button>
      </div>
      {/* celular: a lista em cima e o cargo escolhido embaixo, na largura toda */}
      <div className="flex flex-col gap-6 md:flex-row">
        <div className="w-full shrink-0 space-y-0.5 md:w-52">
          {detail.roles.map((r) => {
            const count = r.isDefault ? detail.members.length : detail.members.filter((m) => m.roleIds.includes(r.id)).length;
            return (
              <button
                key={r.id}
                onClick={() => setSelected(r.id)}
                className={cx('flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-left text-sm md:rounded-md md:py-2', role?.id === r.id ? 'bg-surface-3' : 'hover:bg-surface-3/60')}
              >
                <RoleDot color={r.color} />
                <span className="flex-1 truncate font-medium">{r.name}</span>
                <span className="text-xs text-fg-subtle">{count}</span>
              </button>
            );
          })}
        </div>
        {role && <RoleEditor key={role.id} detail={detail} role={role} editable={role.isDefault || role.position < myPos} />}
      </div>
    </section>
  );
}

function RoleEditor({ detail, role, editable }: { detail: ServerDetail; role: Role; editable: boolean }) {
  const [name, setName] = useState(role.name);
  const [color, setColor] = useState(role.color);
  const [hoist, setHoist] = useState(role.hoist);
  const [perms, setPerms] = useState(role.permissions);
  const [saving, setSaving] = useState(false);
  const dirty = name !== role.name || color !== role.color || hoist !== role.hoist || perms !== role.permissions;
  const myPerms = detail.permissions;
  const openModal = useApp((s) => s.openModal);

  // a biblioteca só aparece onde a sala de estudo está liberada
  const categories = [...new Set(PERMISSION_INFO.map((p) => p.category))].filter((c) => c !== 'Biblioteca' || detail.study);

  async function save() {
    setSaving(true);
    try {
      await api.patch(`/roles/${role.id}`, role.isDefault ? { permissions: perms } : { name, color, hoist, permissions: perms });
      toast.success('Cargo salvo');
    } catch (err) {
      toast.error(err);
    }
    setSaving(false);
  }

  const toggle = (p: PermissionInfo, on: boolean) => setPerms(on ? perms | P[p.key] : perms & ~P[p.key]);

  return (
    <div className="min-w-0 flex-1 space-y-5 pb-24">
      {!editable && (
        <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn">Este cargo está igual ou acima do seu cargo mais alto, então você não pode editá-lo.</p>
      )}
      {!role.isDefault && (
        <>
          <Input label="Nome do cargo" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} disabled={!editable} />
          <div>
            <span className="mb-2 block text-xs font-bold tracking-wide text-fg-muted uppercase">Cor</span>
            <ColorPicker value={color} onChange={setColor} allowNone />
          </div>
          <div className="flex items-center justify-between rounded-xl bg-surface-1 p-3">
            <div>
              <div className="text-sm font-semibold">Exibir separadamente</div>
              <div className="text-xs text-fg-muted">Mostra membros deste cargo em um grupo próprio na lista de membros.</div>
            </div>
            <Toggle checked={hoist} onChange={setHoist} disabled={!editable} />
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={!editable} onClick={() => void api.patch(`/roles/${role.id}`, { move: 'up' }).catch(toast.error)}>
              <ArrowUp size={16} /> Subir
            </Button>
            <Button variant="secondary" disabled={!editable} onClick={() => void api.patch(`/roles/${role.id}`, { move: 'down' }).catch(toast.error)}>
              <ArrowDown size={16} /> Descer
            </Button>
            <div className="flex-1" />
            <Button
              variant="danger"
              disabled={!editable}
              onClick={() =>
                openModal({
                  type: 'confirm',
                  title: `Apagar o cargo "${role.name}"`,
                  message: 'Os membros com este cargo vão perdê-lo. Isso não pode ser desfeito.',
                  confirmLabel: 'Apagar cargo',
                  danger: true,
                  onConfirm: async () => {
                    await api.del(`/roles/${role.id}`);
                    useApp.getState().openModal({ type: 'serverSettings', serverId: detail.server.id, tab: 'roles' });
                  },
                })
              }
            >
              <Trash2 size={16} /> Apagar
            </Button>
          </div>
        </>
      )}
      {role.isDefault && <p className="text-sm text-fg-muted">Permissões padrão que todos os membros do servidor recebem.</p>}

      {categories.map((cat) => (
        <div key={cat}>
          <h3 className="mb-2 text-xs font-bold tracking-wider text-fg-subtle uppercase">{cat}</h3>
          <div className="divide-y divide-line rounded-xl bg-surface-1">
            {PERMISSION_INFO.filter((p) => p.category === cat).map((p) => {
              const on = (perms & P[p.key]) !== 0;
              const allowed = editable && has(myPerms, P[p.key]);
              return (
                <div key={p.key} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex-1">
                    <div className="text-sm font-semibold">{p.label}</div>
                    <div className="text-xs text-fg-muted">{p.description}</div>
                  </div>
                  <Toggle checked={on} onChange={(v) => toggle(p, v)} disabled={!allowed} />
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {dirty && editable && (
        <div className="fixed bottom-6 left-1/2 z-10 flex w-[min(640px,90vw)] -translate-x-1/2 animate-slide-up items-center gap-3 rounded-xl border border-line bg-surface-0 p-3 shadow-2xl">
          <span className="flex-1 text-sm font-medium">Cuidado — você tem alterações não salvas!</span>
          <Button
            variant="ghost"
            onClick={() => {
              setName(role.name);
              setColor(role.color);
              setHoist(role.hoist);
              setPerms(role.permissions);
            }}
          >
            Redefinir
          </Button>
          <Button variant="primary" className="bg-ok hover:bg-green-600" loading={saving} onClick={save}>
            Salvar alterações
          </Button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Membros

function Members({ detail }: { detail: ServerDetail }) {
  const me = useApp((s) => s.me)!;
  const openModal = useApp((s) => s.openModal);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const myPos = memberPosition(detail, me.id);
  const canRoles = has(detail.permissions, P.MANAGE_ROLES);
  const canKick = has(detail.permissions, P.KICK_MEMBERS);
  const canBan = has(detail.permissions, P.BAN_MEMBERS);
  const assignable = detail.roles.filter((r) => !r.isDefault && r.position < myPos);
  const list = detail.members.filter((m) => `${m.displayName} ${m.nickname ?? ""} ${m.username}`.toLowerCase().includes(query.toLowerCase()));

  async function toggleRole(memberId: string, roleIds: string[], roleId: string) {
    const next = roleIds.includes(roleId) ? roleIds.filter((r) => r !== roleId) : [...roleIds, roleId];
    await api.put(`/servers/${detail.server.id}/members/${memberId}/roles`, { roleIds: next }).catch(toast.error);
  }

  return (
    <section>
      <h2 className="mb-1 text-xl font-bold">Membros</h2>
      <p className="mb-4 text-sm text-fg-muted">{detail.members.length} membro(s) no servidor.</p>
      <div className="relative mb-4">
        <Search size={16} className="absolute top-3 left-3 text-fg-subtle" />
        <Input placeholder="Buscar membros" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
      </div>
      <div className="divide-y divide-line rounded-xl bg-surface-1">
        {list.map((m) => {
          const owner = detail.server.ownerId === m.id;
          const manageable = m.id === me.id || (!owner && myPos > memberPosition(detail, m.id));
          const roles = detail.roles.filter((r) => m.roleIds.includes(r.id));
          return (
            <div key={m.id} className="px-4 py-3">
              <div className="flex items-center gap-3">
                <Avatar name={memberName(m)} color={m.avatarColor} src={m.avatarUrl} frame={m.frame} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-semibold">
                    {memberName(m)} {m.nickname && <span className="text-xs font-normal text-fg-subtle">({m.displayName})</span>} {owner && <Crown size={14} className="text-warn" />}
                  </div>
                  <div className="text-xs text-fg-muted">@{m.username}</div>
                </div>
                <div className="flex max-w-[45%] flex-wrap justify-end gap-1">
                  {roles.map((r) => (
                    <span key={r.id} className="flex items-center gap-1 rounded-md bg-surface-3 px-1.5 py-0.5 text-xs">
                      <RoleDot color={r.color} /> {r.name}
                    </span>
                  ))}
                </div>
                {canRoles && manageable && assignable.length > 0 && (
                  <IconButton label="Gerenciar cargos" className="h-8 w-8" active={editing === m.id} onClick={() => setEditing(editing === m.id ? null : m.id)}>
                    <Shield size={16} />
                  </IconButton>
                )}
                {canKick && manageable && m.id !== me.id && (
                  <IconButton
                    label="Expulsar"
                    danger
                    className="h-8 w-8"
                    onClick={() =>
                      openModal({
                        type: 'confirm',
                        title: `Expulsar ${memberName(m)}`,
                        message: `${memberName(m)} será removido do servidor.`,
                        confirmLabel: 'Expulsar',
                        danger: true,
                        onConfirm: async () => {
                          await api.del(`/servers/${detail.server.id}/members/${m.id}`);
                          useApp.getState().openModal({ type: 'serverSettings', serverId: detail.server.id, tab: 'members' });
                        },
                      })
                    }
                  >
                    <UserX size={16} />
                  </IconButton>
                )}
                {canBan && manageable && m.id !== me.id && (
                  <IconButton
                    label="Banir"
                    danger
                    className="h-8 w-8"
                    onClick={() =>
                      openModal({
                        type: 'ban',
                        serverId: detail.server.id,
                        userId: m.id,
                        name: memberName(m),
                        then: () => useApp.getState().openModal({ type: 'serverSettings', serverId: detail.server.id, tab: 'members' }),
                      })
                    }
                  >
                    <Ban size={16} />
                  </IconButton>
                )}
              </div>
              {editing === m.id && (
                <div className="mt-3 flex flex-wrap gap-2 pl-12">
                  {assignable.map((r) => {
                    const on = m.roleIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        onClick={() => void toggleRole(m.id, m.roleIds, r.id)}
                        className={cx(
                          'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                          on ? 'border-accent bg-accent/15 text-fg' : 'border-line text-fg-muted hover:border-line-strong',
                        )}
                      >
                        <RoleDot color={r.color} /> {r.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ Convites

function Bans({ detail }: { detail: ServerDetail }) {
  const [bans, setBans] = useState<ServerBan[] | null>(null);
  const load = () => api.get<ServerBan[]>(`/servers/${detail.server.id}/bans`).then(setBans).catch(toast.error);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.server.id]);

  async function unban(b: ServerBan) {
    try {
      await api.del(`/servers/${detail.server.id}/bans/${b.userId}`);
      toast.success(`${b.displayName} foi desbanido e pode voltar com um convite`);
      void load();
    } catch (err) {
      toast.error(err);
    }
  }

  return (
    <section>
      <h2 className="mb-1 text-xl font-bold">Banidos</h2>
      <p className="mb-4 text-sm text-fg-muted">Quem está aqui não consegue voltar ao servidor, nem com convite.</p>
      <div className="divide-y divide-line rounded-xl bg-surface-1">
        {bans?.length === 0 && <p className="p-4 text-sm text-fg-muted">Ninguém banido.</p>}
        {bans?.map((b) => (
          <div key={b.userId} className="flex items-center gap-3 px-4 py-3">
            <Avatar name={b.displayName} color={b.avatarColor} src={b.avatarUrl} size={36} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">
                {b.displayName} <span className="text-xs font-normal text-fg-subtle">@{b.username}</span>
              </div>
              <div className="truncate text-xs text-fg-muted">
                {b.reason ? `Motivo: ${b.reason}` : 'Sem motivo informado'}
                {' · '}
                {b.bannedBy ? `por ${b.bannedBy}, ` : ''}
                {new Date(b.createdAt).toLocaleDateString('pt-BR')}
              </div>
            </div>
            <Button variant="secondary" onClick={() => void unban(b)}>
              Desbanir
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

function Invites({ detail }: { detail: ServerDetail }) {
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const load = () => api.get<Invite[]>(`/servers/${detail.server.id}/invites`).then(setInvites).catch(toast.error);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.server.id]);

  return (
    <section>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-bold">Convites ativos</h2>
        <Button onClick={() => useApp.getState().openModal({ type: 'invite', serverId: detail.server.id })}>
          <Plus size={16} /> Novo convite
        </Button>
      </div>
      <div className="divide-y divide-line rounded-xl bg-surface-1">
        {invites?.length === 0 && <p className="p-4 text-sm text-fg-muted">Nenhum convite ativo.</p>}
        {invites?.map((i) => (
          <div key={i.code} className="flex items-center gap-4 px-4 py-3 text-sm">
            <code className="rounded bg-surface-0 px-2 py-1 font-mono">{i.code}</code>
            <span className="flex-1 text-fg-muted">por {i.creatorName}</span>
            <span className="text-fg-muted">
              {i.uses}
              {i.maxUses ? `/${i.maxUses}` : ''} usos
            </span>
            <span className="w-36 text-right text-fg-muted">{i.expiresAt ? `expira ${new Date(i.expiresAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : 'nunca expira'}</span>
            <IconButton label="Revogar" danger className="h-8 w-8" onClick={() => void api.del(`/invites/${i.code}`).then(load, toast.error)}>
              <Trash2 size={16} />
            </IconButton>
          </div>
        ))}
      </div>
    </section>
  );
}
