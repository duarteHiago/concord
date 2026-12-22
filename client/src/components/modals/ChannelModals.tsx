import { ArrowDown, ArrowUp, BookOpen, Check, Hash, MessagesSquare, Slash, Trash2, Volume2, X } from 'lucide-react';
import { CHANNEL_NAME_MAX } from '../../../../shared/channels.ts';
import { useState, type FormEvent } from 'react';
import { P, PERMISSION_INFO, has } from '../../../../shared/permissions.ts';
import { api } from '../../lib/api';
import { useApp } from '../../store/app';
import { toast } from '../../store/toast';
import { Button, Input, Modal, RoleDot, Toggle, cx } from '../ui';
import { TrustRulesEditor } from '../TrustRules';
import { WebhooksTab } from './WebhooksTab';

const TYPE_INFO = {
  text: { icon: <Hash size={22} />, label: 'Texto', hint: 'Mensagens, links e imagens' },
  forum: { icon: <MessagesSquare size={22} />, label: 'Fórum', hint: 'Posts com votos e respostas: ideias, bugs, ajuda' },
  voice: { icon: <Volume2 size={22} />, label: 'Sala de voz', hint: 'Voz, câmera e transmissão de tela a 60 fps' },
  study: { icon: <BookOpen size={22} />, label: 'Sala de estudo', hint: 'Uma biblioteca: cada um no seu canto, mesas para estudar junto e pomodoro' },
} as const;

/** Escolha de categoria (só aparece quando o servidor tem alguma). */
function CategorySelect({ serverId, value, onChange }: { serverId: string; value: string | null; onChange: (v: string | null) => void }) {
  const categories = useApp((s) => s.details[serverId]?.categories) ?? [];
  if (categories.length === 0) return null;
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold tracking-wide text-fg-muted uppercase">Categoria</span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="h-11 w-full rounded-xl bg-surface-0 px-3 text-sm outline-none focus:ring-2 focus:ring-accent"
      >
        <option value="">Sem categoria</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const tooLong = (name: string) => name.trim().length > CHANNEL_NAME_MAX;

/**
 * Nome de canal, sala ou categoria com contador ("58/100"). Sem o maxLength do navegador, que cortava o que
 * passava do limite em silêncio (inclusive ao colar): passou, o contador fica vermelho e o botão não envia.
 */
function NameField({ label, value, onChange, placeholder, autoFocus }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const len = value.trim().length;
  const over = len > CHANNEL_NAME_MAX;
  return (
    <div>
      <Input label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} required aria-invalid={over || undefined} />
      <p className={cx('mt-1 flex justify-between gap-2 text-xs', over ? 'font-semibold text-danger' : 'text-fg-subtle')}>
        <span>{over ? `Passou do limite: tire ${len - CHANNEL_NAME_MAX} ${len - CHANNEL_NAME_MAX === 1 ? 'caractere' : 'caracteres'}.` : ''}</span>
        <span className="tabular-nums">
          {len}/{CHANNEL_NAME_MAX}
        </span>
      </p>
    </div>
  );
}

export function CreateChannelModal({ serverId, kind, categoryId: initialCategory }: { serverId: string; kind: 'text' | 'voice' | 'forum' | 'study'; categoryId?: string | null }) {
  const close = useApp((s) => s.closeModal);
  const [type, setType] = useState(kind);
  // sala de estudo: só nos servidores onde ela já abriu
  const studyOn = useApp((s) => !!s.details[serverId]?.study);
  const types = studyOn ? (['text', 'forum', 'voice', 'study'] as const) : (['text', 'forum', 'voice'] as const);
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState(initialCategory ?? null);
  const [isPrivate, setPrivate] = useState(false);
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const { id } = await api.post<{ id: string }>(`/servers/${serverId}/channels`, { name, type, private: isPrivate, categoryId });
      await useApp.getState().loadDetail(serverId);
      useApp.getState().openChannel(serverId, id);
      close();
    } catch (err) {
      toast.error(err);
      setLoading(false);
    }
  }

  return (
    <Modal title="Criar canal" onClose={close}>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <span className="block text-xs font-bold tracking-wide text-fg-muted uppercase">Tipo de canal</span>
          {types.map((t) => (
            <button
              type="button"
              key={t}
              onClick={() => setType(t)}
              className={cx(
                'flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                type === t ? 'border-accent bg-accent/10' : 'border-line bg-surface-0 hover:bg-surface-3',
              )}
            >
              {TYPE_INFO[t].icon}
              <div>
                <div className="font-semibold">{TYPE_INFO[t].label}</div>
                <div className="text-xs text-fg-muted">{TYPE_INFO[t].hint}</div>
              </div>
            </button>
          ))}
        </div>
        <NameField label="Nome do canal" value={name} onChange={setName} placeholder={type === 'voice' ? 'Nova sala' : type === 'study' ? 'Biblioteca' : type === 'forum' ? 'ideias' : 'novo-canal'} autoFocus />
        <CategorySelect serverId={serverId} value={categoryId} onChange={setCategoryId} />
        <div className="flex items-center justify-between rounded-xl bg-surface-0 p-3">
          <div>
            <div className="text-sm font-semibold">Canal privado</div>
            <div className="text-xs text-fg-muted">Apenas cargos liberados nas permissões do canal poderão vê-lo.</div>
          </div>
          <Toggle checked={isPrivate} onChange={setPrivate} />
        </div>
        <Button type="submit" loading={loading} className="w-full" disabled={!name.trim() || tooLong(name)}>
          Criar canal
        </Button>
      </form>
    </Modal>
  );
}

export function ChannelSettingsModal({ serverId, channelId }: { serverId: string; channelId: string }) {
  const close = useApp((s) => s.closeModal);
  const openModal = useApp((s) => s.openModal);
  const detail = useApp((s) => s.details[serverId]);
  const channel = detail?.channels.find((c) => c.id === channelId);
  const [tab, setTab] = useState<'overview' | 'perms' | 'trust' | 'hooks'>('overview');
  const [name, setName] = useState(channel?.name ?? '');
  const [topic, setTopic] = useState(channel?.topic ?? '');
  const [userLimit, setUserLimit] = useState(channel?.userLimit ?? 0);
  const [stage, setStage] = useState(!!channel?.stage);
  const [categoryId, setCategoryId] = useState(channel?.categoryId ?? null);
  const [saving, setSaving] = useState(false);
  if (!detail || !channel) return null;

  async function save() {
    setSaving(true);
    try {
      await api.patch(`/channels/${channelId}`, { name, topic, userLimit, categoryId, ...(channel?.type === 'voice' ? { stage } : {}) });
      toast.success('Canal atualizado');
    } catch (err) {
      toast.error(err);
    }
    setSaving(false);
  }

  return (
    <Modal title={<span className="flex items-center gap-2">{channel.type === 'voice' ? <Volume2 size={20} /> : channel.type === 'forum' ? <MessagesSquare size={20} /> : channel.type === 'study' ? <BookOpen size={20} /> : <Hash size={20} />} {channel.name}</span>} onClose={close} width={720}>
      <div className="mb-5 flex gap-1 border-b border-line">
        {(channel.type === 'forum' ? (['overview', 'perms', 'trust'] as const) : (['overview', 'perms', 'trust', 'hooks'] as const)).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cx('-mb-px border-b-2 px-3 pb-2 text-sm font-semibold', tab === t ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg')}
          >
            {t === 'overview' ? 'Visão geral' : t === 'perms' ? 'Permissões' : t === 'trust' ? 'Segurança' : 'Integrações'}
          </button>
        ))}
      </div>

      {tab === 'overview' ? (
        <div className="space-y-4">
          <NameField label="Nome" value={name} onChange={setName} />
          {channel.type !== 'voice' ? (
            <Input label="Tópico" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} placeholder="Do que se trata este canal?" />
          ) : (
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold tracking-wide text-fg-muted uppercase">
                Limite de pessoas: {userLimit === 0 ? 'sem limite' : userLimit}
              </span>
              <input type="range" min={0} max={99} value={userLimit} onChange={(e) => setUserLimit(Number(e.target.value))} className="w-full" />
            </label>
          )}
          {channel.type === 'voice' && (
            <div className="flex items-center justify-between gap-4 rounded-xl bg-surface-0 p-3">
              <div>
                <div className="text-sm font-semibold">Modo apresentação</div>
                <div className="text-xs text-fg-muted">
                  Quem entra fica na plateia, só ouvindo, e pode levantar a mão. Quem tem "Silenciar membros" nesta sala modera: fala, chama gente ao
                  palco e silencia todos. Dá para liberar isso por cargo em Permissões.
                </div>
              </div>
              <Toggle checked={stage} onChange={setStage} />
            </div>
          )}
          {channel.type === 'voice' && has(detail.permissions, P.MANAGE_SERVER) && (
            <AfkRoomToggle serverId={serverId} channelId={channelId} afkChannelId={detail.server.afkChannelId ?? null} timeout={detail.server.afkTimeout ?? 15} />
          )}
          <CategorySelect serverId={serverId} value={categoryId} onChange={setCategoryId} />
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={save} loading={saving} disabled={!name.trim() || tooLong(name)}>
              Salvar alterações
            </Button>
            <Button variant="secondary" onClick={() => void api.patch(`/channels/${channelId}`, { move: 'up' }).catch(toast.error)}>
              <ArrowUp size={16} /> Subir
            </Button>
            <Button variant="secondary" onClick={() => void api.patch(`/channels/${channelId}`, { move: 'down' }).catch(toast.error)}>
              <ArrowDown size={16} /> Descer
            </Button>
            <div className="flex-1" />
            <Button
              variant="danger"
              onClick={() =>
                openModal({
                  type: 'confirm',
                  title: `Apagar ${channel.type !== 'voice' ? '#' : ''}${channel.name}`,
                  message: 'Este canal e todo o seu conteúdo serão apagados permanentemente.',
                  confirmLabel: 'Apagar canal',
                  danger: true,
                  onConfirm: async () => {
                    await api.del(`/channels/${channelId}`);
                  },
                })
              }
            >
              <Trash2 size={16} /> Apagar
            </Button>
          </div>
        </div>
      ) : tab === 'perms' ? (
        <ChannelPermissions serverId={serverId} channelId={channelId} />
      ) : tab === 'trust' ? (
        <TrustRulesEditor serverId={serverId} channelId={channelId} />
      ) : (
        <WebhooksTab channelId={channelId} />
      )}
    </Modal>
  );
}

function ChannelPermissions({ serverId, channelId }: { serverId: string; channelId: string }) {
  const detail = useApp((s) => s.details[serverId])!;
  const channel = detail.channels.find((c) => c.id === channelId)!;
  const [roleId, setRoleId] = useState(detail.roles.find((r) => r.isDefault)!.id);
  const canEdit = has(detail.permissions, P.MANAGE_ROLES);
  const ow = channel.overwrites.find((o) => o.roleId === roleId) ?? { roleId, allow: 0, deny: 0 };
  const perms = PERMISSION_INFO.filter((p) => p.channel && (channel.type === 'voice' || !['CONNECT', 'SPEAK', 'STREAM', 'MUTE_MEMBERS', 'MOVE_MEMBERS'].includes(p.key)))
    .filter((p) => channel.type !== 'voice' || !['SEND_MESSAGES', 'MANAGE_MESSAGES'].includes(p.key))
    // as da biblioteca só fazem sentido na sala de estudo
    .filter((p) => channel.type === 'study' || !['USE_STUDY', 'MODERATE_STUDY'].includes(p.key));

  async function set(flag: number, state: 'allow' | 'inherit' | 'deny') {
    let { allow, deny } = ow;
    allow &= ~flag;
    deny &= ~flag;
    if (state === 'allow') allow |= flag;
    if (state === 'deny') deny |= flag;
    await api.put(`/channels/${channelId}/overwrites/${roleId}`, { allow, deny }).catch(toast.error);
  }

  return (
    <div className="flex gap-4">
      <div className="w-48 shrink-0 space-y-0.5">
        <div className="mb-2 text-xs font-bold tracking-wide text-fg-muted uppercase">Cargos</div>
        {detail.roles.map((r) => (
          <button
            key={r.id}
            onClick={() => setRoleId(r.id)}
            className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm', roleId === r.id ? 'bg-white/10' : 'hover:bg-white/5')}
          >
            <RoleDot color={r.color} />
            <span className="flex-1 truncate">{r.name}</span>
            {channel.overwrites.some((o) => o.roleId === r.id) && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
          </button>
        ))}
      </div>
      <div className="flex-1 space-y-1">
        {!canEdit && <p className="mb-2 text-sm text-warn">Você precisa de "Gerenciar cargos" para editar permissões.</p>}
        {perms.map((p) => {
          const flag = P[p.key];
          const state = ow.allow & flag ? 'allow' : ow.deny & flag ? 'deny' : 'inherit';
          return (
            <div key={p.key} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/3">
              <div className="flex-1">
                <div className="text-sm font-semibold">{p.label}</div>
                <div className="text-xs text-fg-muted">{p.description}</div>
              </div>
              <div className="flex overflow-hidden rounded-md border border-line">
                {(
                  [
                    ['deny', <X size={14} />, 'bg-danger text-white'],
                    ['inherit', <Slash size={14} />, 'bg-surface-4 text-fg'],
                    ['allow', <Check size={14} />, 'bg-ok text-white'],
                  ] as const
                ).map(([s, icon, activeCls]) => (
                  <button
                    key={s}
                    disabled={!canEdit}
                    title={s === 'deny' ? 'Negar' : s === 'allow' ? 'Permitir' : 'Herdar do cargo'}
                    onClick={() => void set(flag, s)}
                    className={cx('flex h-7 w-8 items-center justify-center transition-colors', state === s ? activeCls : 'text-fg-subtle hover:bg-white/5')}
                  >
                    {icon}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Criar (sem categoryId) ou editar uma categoria: nome, subir/descer e apagar (os canais ficam). */
export function CategoryModal({ serverId, categoryId }: { serverId: string; categoryId?: string }) {
  const close = useApp((s) => s.closeModal);
  const openModal = useApp((s) => s.openModal);
  const category = useApp((s) => s.details[serverId]?.categories?.find((c) => c.id === categoryId));
  const [name, setName] = useState(category?.name ?? '');
  const [loading, setLoading] = useState(false);
  if (categoryId && !category) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (categoryId) {
        await api.patch(`/categories/${categoryId}`, { name });
        toast.success('Categoria atualizada');
      } else {
        await api.post(`/servers/${serverId}/categories`, { name });
        await useApp.getState().loadDetail(serverId);
        close();
        return;
      }
    } catch (err) {
      toast.error(err);
    }
    setLoading(false);
  }

  const move = (dir: 'up' | 'down') => void api.patch(`/categories/${categoryId}`, { move: dir }).catch(toast.error);

  return (
    <Modal title={categoryId ? 'Editar categoria' : 'Criar categoria'} subtitle="Agrupa canais e salas na barra lateral. As permissões continuam em cada canal." onClose={close}>
      <form onSubmit={submit} className="space-y-4">
        <NameField label="Nome da categoria" value={name} onChange={setName} placeholder="Incidentes" autoFocus />
        {categoryId ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" loading={loading} disabled={!name.trim() || tooLong(name)}>
              Salvar
            </Button>
            <Button type="button" variant="secondary" onClick={() => move('up')}>
              <ArrowUp size={16} /> Subir
            </Button>
            <Button type="button" variant="secondary" onClick={() => move('down')}>
              <ArrowDown size={16} /> Descer
            </Button>
            <div className="flex-1" />
            <Button
              type="button"
              variant="danger"
              onClick={() =>
                openModal({
                  type: 'confirm',
                  title: `Apagar a categoria "${category!.name}"`,
                  message: 'Os canais e salas dela não são apagados: ficam fora de categoria, no topo da lista.',
                  confirmLabel: 'Apagar categoria',
                  danger: true,
                  onConfirm: async () => {
                    await api.del(`/categories/${categoryId}`);
                  },
                })
              }
            >
              <Trash2 size={16} /> Apagar
            </Button>
          </div>
        ) : (
          <Button type="submit" loading={loading} className="w-full" disabled={!name.trim() || tooLong(name)}>
            Criar categoria
          </Button>
        )}
      </form>
    </Modal>
  );
}

const AFK_TIMES = [10, 15, 30, 60, 120];

/**
 * Usar esta sala de voz como a sala AFK do servidor (a mesma opção de Configurações do servidor → Visão geral). Só
 * uma por servidor: ligar aqui troca a sala AFK anterior por esta.
 */
function AfkRoomToggle({ serverId, channelId, afkChannelId, timeout }: { serverId: string; channelId: string; afkChannelId: string | null; timeout: number }) {
  const isAfk = afkChannelId === channelId;
  const save = (patch: { afkChannelId?: string | null; afkTimeout?: number }) =>
    void api.patch(`/servers/${serverId}`, patch).then(() => toast.success('Sala AFK atualizada'), toast.error);
  return (
    <div className="space-y-3 rounded-xl bg-surface-0 p-3">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-semibold">Sala AFK</div>
          <div className="text-xs text-fg-muted">
            Quem fica parado numa call vem sozinho para esta sala, e aqui o microfone fica desligado.
            {afkChannelId && !isAfk && ' Ligar aqui troca a sala AFK atual por esta.'}
          </div>
        </div>
        <Toggle checked={isAfk} onChange={(on) => save({ afkChannelId: on ? channelId : null })} />
      </div>
      {isAfk && (
        <label className="block">
          <span className="mb-1 block text-xs font-bold tracking-wide text-fg-muted uppercase">Depois de parado por</span>
          <select
            className="h-10 w-full rounded-xl bg-surface-2 px-3 text-sm font-medium text-fg outline-none focus:ring-1 focus:ring-accent"
            value={timeout}
            onChange={(e) => save({ afkTimeout: Number(e.target.value) })}
          >
            {AFK_TIMES.map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutos` : m === 60 ? '1 hora' : `${m / 60} horas`}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
