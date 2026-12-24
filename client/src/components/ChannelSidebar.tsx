import {
  BookOpen,
  Bell,
  Hand,
  Presentation,
  BellOff,
  ChevronDown,
  FolderPlus,
  Hash,
  HeadphoneOff,
  Headphones,
  HelpCircle,
  Lock,
  LogOut,
  MessagesSquare,
  Mic,
  MicOff,
  MonitorUp,
  Pencil,
  PhoneOff,
  Plus,
  Settings,
  Shirt,
  Trash2,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  Circle,
  Square,
} from 'lucide-react';
import { PlazaButton } from './plaza/PlazaButton';
import { ClipsRow, ReplayBadge } from './clips/ReplayControls';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { P, has } from '../../../shared/permissions.ts';
import { api } from '../lib/api';
import { memberName, type Category, type Channel, type PresenceStatus, type ServerDetail, type VoiceState } from '../lib/types';
import { STATUSES, STATUS_INFO, asStatus } from '../lib/status';
import { HOME, memberColor, useActiveDetail, useApp } from '../store/app';
import { DiscordClaimBanner } from './DiscordClaimBanner';
import { effectiveLevel, isUnread, useUnreads } from '../store/unreads';
import { DmSidebar } from './DirectMessages';
import { armPopoverToggle, toggleOrOpenPopover } from '../store/popover';
import { toast } from '../store/toast';
import { useVoice } from '../store/voice';
import { RecordingPill } from './Director';
import { ServerStrip } from './ServerRail';
import { DeviceSplitButton } from './DeviceMenu';
import { useMobile } from '../lib/mobile';
import { canRecord } from '../lib/callRecorder';
import { useRecording } from '../store/recording';
import { SourcePicker } from './RecordSources';
import { Avatar, IconButton, LivePill, VerifiedBadge, cx } from './ui';
import { RoomChatButton } from './RoomChatDock';
import { studyIdOf, useStudy, voiceChannelOf } from '../store/study';
import { isTableId } from '../../../shared/study.ts';

export function ChannelSidebar() {
  const detail = useActiveDetail();
  const home = useApp((s) => s.activeServerId === HOME);
  const mobile = useMobile();
  return (
    <aside className={cx(
      'panel flex shrink-0 flex-col overflow-hidden',
      mobile ? 'w-full' : 'w-[250px] lg:w-[290px]',
    )}>
      <ServerStrip />
      {home ? (
        <DmSidebar />
      ) : detail ? (
        <>
          <ServerHeader detail={detail} />
          <DiscordClaimBanner detail={detail} />
          <div className="flex-1 space-y-5 overflow-y-auto px-3 pb-3">
            {/* clipes do servidor (replay + feed), onde estão liberados: abre no meio, como um canal */}
            {detail.highlights && <ClipsRow serverId={detail.server.id} />}
            <ChannelGroup detail={detail} kind="voice" />
            <ChannelGroup detail={detail} kind="study" />
            <ChannelGroup detail={detail} kind="forum" />
            <ChannelGroup detail={detail} kind="text" />
            {[...(detail.categories ?? [])]
              .sort((a, b) => a.position - b.position)
              .map((cat) => (
                <CategorySection key={cat.id} detail={detail} category={cat} />
              ))}
          </div>
        </>
      ) : (
        <div className="flex-1 px-5 py-6 text-sm text-fg-muted">Escolha um servidor acima ou crie um novo no +.</div>
      )}
      <VoicePanel />
      <UserCard />
    </aside>
  );
}

// ------------------------------------------------------------------ cabeçalho do servidor

function ServerHeader({ detail }: { detail: ServerDetail }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const me = useApp((s) => s.me)!;
  const online = useApp((s) => s.online);
  const openModal = useApp((s) => s.openModal);
  const perms = detail.permissions;
  const isOwner = detail.server.ownerId === me.id;
  const onlineCount = detail.members.filter((m) => online[m.id]).length;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const item = (label: string, icon: ReactNode, onClick: () => void, danger = false) => (
    <button
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      className={cx(
        'flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-sm font-semibold',
        danger ? 'text-danger hover:bg-danger hover:text-white' : 'text-fg-muted hover:bg-surface-4 hover:text-fg',
      )}
    >
      {label}
      {icon}
    </button>
  );

  return (
    <div ref={ref} className="relative px-5 pt-5 pb-3">
      <button onClick={() => setOpen(!open)} className="group flex w-full items-center gap-2 text-left" aria-expanded={open}>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="truncate font-display text-[22px] leading-tight font-bold">{detail.server.name}</div>
          {detail.server.verified && <VerifiedBadge size={17} className="shrink-0" />}
          {detail.server.kids && (
            <span title="Só adolescentes de 13 a 17 anos, sem câmera" className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-bold text-accent">
              13–17
            </span>
          )}
        </div>
        <ChevronDown size={20} className={cx('shrink-0 text-fg-muted transition-transform group-hover:text-fg', open && 'rotate-180')} />
      </button>
      {/* quem está online agora: abre a lista de membros só com quem está conectado */}
      <button
        onClick={() => useApp.getState().showOnlineMembers()}
        title="Ver quem está online"
        className="flex items-center gap-1.5 rounded-full text-[13px] text-fg-muted transition-colors hover:text-fg"
      >
        <span className="h-2 w-2 rounded-full bg-ok" />
        <span className="underline-offset-2 hover:underline">
          {onlineCount} {onlineCount === 1 ? 'pessoa online' : 'pessoas online'}
        </span>
      </button>
      {/* a Praça do servidor (quando ele tem): sempre à vista, logo abaixo do nome */}
      {detail.plaza && <PlazaButton serverId={detail.server.id} initialCount={detail.plaza.count} />}
      {open && (
        <div className="absolute top-full right-3 left-3 z-30 animate-pop-in space-y-0.5 rounded-3xl bg-popover p-2 shadow-2xl ring-1 ring-line">
          {has(perms, P.CREATE_INVITE) && item('Convidar amigos', <UserPlus size={16} />, () => openModal({ type: 'invite', serverId: detail.server.id }))}
          {(has(perms, P.CHANGE_NICKNAME) || has(perms, P.MANAGE_NICKNAMES)) &&
            item('Meu apelido aqui', <Pencil size={16} />, () => openModal({ type: 'nickname', serverId: detail.server.id, userId: me.id }))}
          {(has(perms, P.MANAGE_SERVER) || has(perms, P.MANAGE_ROLES) || has(perms, P.KICK_MEMBERS) || has(perms, P.BAN_MEMBERS) || me.isAuthority) &&
            item('Configurações do servidor', <Settings size={16} />, () => openModal({ type: 'serverSettings', serverId: detail.server.id }))}
          {item('Notificações', <Bell size={16} />, () => openModal({ type: 'notifyLevel', serverId: detail.server.id }))}
          {item('Patches do servidor', <Shirt size={16} />, () => openModal({ type: 'serverSettings', serverId: detail.server.id, tab: 'patches' }))}
          {has(perms, P.MANAGE_CHANNELS) && item('Criar sala ou canal', <Plus size={16} />, () => openModal({ type: 'createChannel', serverId: detail.server.id, kind: 'voice' }))}
          {has(perms, P.MANAGE_CHANNELS) && item('Criar categoria', <FolderPlus size={16} />, () => openModal({ type: 'category', serverId: detail.server.id }))}
          <div className="mx-2 my-1 h-px bg-line" />
          {isOwner
            ? item(
                'Apagar servidor',
                <Trash2 size={16} />,
                () =>
                  openModal({
                    type: 'confirm',
                    title: `Apagar "${detail.server.name}"`,
                    message: 'Todos os canais, mensagens e cargos serão apagados para sempre. Esta ação não pode ser desfeita.',
                    confirmLabel: 'Apagar servidor',
                    danger: true,
                    onConfirm: async () => {
                      await api.del(`/servers/${detail.server.id}`);
                    },
                  }),
                true,
              )
            : item(
                'Sair do servidor',
                <LogOut size={16} />,
                () =>
                  openModal({
                    type: 'confirm',
                    title: `Sair de "${detail.server.name}"`,
                    message: 'Você só poderá voltar com um novo convite.',
                    confirmLabel: 'Sair',
                    danger: true,
                    onConfirm: async () => {
                      await api.post(`/servers/${detail.server.id}/leave`);
                      void useApp.getState().loadServers();
                    },
                  }),
                true,
              )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ salas e canais

const GROUP_LABEL = { voice: 'Salas', study: 'Estudo', forum: 'Fóruns', text: 'Conversas' } as const;
const CREATE_LABEL = { voice: 'Criar sala', study: 'Criar sala de estudo', forum: 'Criar fórum', text: 'Criar canal de texto' } as const;

const KIND_ORDER = { voice: 0, study: 1, forum: 2, text: 3 } as const;

/** Canal fora de categoria (ou numa que a pessoa não recebeu: aí ele fica no topo, em vez de sumir). */
const uncategorized = (detail: ServerDetail, c: Channel) => !c.categoryId || !detail.categories?.some((cat) => cat.id === c.categoryId);

function ChannelGroup({ detail, kind }: { detail: ServerDetail; kind: Channel['type'] }) {
  const channels = detail.channels.filter((c) => c.type === kind && uncategorized(detail, c)).sort((a, b) => a.position - b.position);
  const openModal = useApp((s) => s.openModal);
  const canManage = has(detail.permissions, P.MANAGE_CHANNELS);
  // servidor sem fóruns não mostra o grupo vazio; com categorias, nenhum grupo vazio aparece
  // (o "+" de criar fica no cabeçalho de cada categoria e no menu do servidor)
  if (channels.length === 0 && (kind === 'forum' || kind === 'study' || detail.categories?.length)) return null;

  return (
    <section>
      <div className="group mb-1.5 flex items-center justify-between px-2">
        <h2 className="font-sans text-xs font-bold text-fg-subtle">{GROUP_LABEL[kind]}</h2>
        {canManage && (
          <IconButton
            label={CREATE_LABEL[kind]}
            className="touch-show h-6 w-6 opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:h-8 [@media(hover:none)]:w-8"
            onClick={() => openModal({ type: 'createChannel', serverId: detail.server.id, kind })}
          >
            <Plus size={15} />
          </IconButton>
        )}
      </div>
      <div className="space-y-0.5">
        {channels.map((c) => (kind === 'voice' ? <RoomCard key={c.id} detail={detail} channel={c} /> : <TextChannelRow key={c.id} detail={detail} channel={c} />))}
      </div>
    </section>
  );
}

// categorias recolhidas: preferência de cada pessoa, neste navegador
const COLLAPSED_KEY = 'concord:categorias-recolhidas';

function readCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function useCollapsed(categoryId: string) {
  const [collapsed, setCollapsed] = useState(() => readCollapsed().has(categoryId));
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      const all = readCollapsed();
      if (next) all.add(categoryId);
      else all.delete(categoryId);
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...all]));
    } catch {
      // sem armazenamento (aba anônima etc.): recolhe só até recarregar
    }
  };
  return [collapsed, toggle] as const;
}

function CategorySection({ detail, category }: { detail: ServerDetail; category: Category }) {
  const serverId = detail.server.id;
  const [collapsed, toggle] = useCollapsed(category.id);
  const openModal = useApp((s) => s.openModal);
  const activeId = useApp((s) => s.activeChannels[serverId]);
  const states = useApp((s) => s.voiceStates[serverId]) ?? [];
  const myRoom = useVoice((s) => (s.status !== 'idle' ? s.channelId : null));
  const canManage = has(detail.permissions, P.MANAGE_CHANNELS);
  const all = detail.channels
    .filter((c) => c.categoryId === category.id)
    .sort((a, b) => KIND_ORDER[a.type] - KIND_ORDER[b.type] || a.position - b.position);
  // recolhida, continua à vista o canal aberto e as salas com gente (como quem está na call sabe onde está)
  const mentionIn = useUnreads((s) => s.channels);
  const shown = collapsed
    ? all.filter(
        (c) => c.id === activeId || c.id === myRoom || (c.type === 'voice' && states.some((v) => v.channelId === c.id)) || (mentionIn[c.id]?.mentions ?? 0) > 0,
      )
    : all;

  return (
    <section>
      <div className="group mb-1.5 flex items-center gap-1 px-1">
        <button
          onClick={toggle}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-1 rounded-lg px-1 py-0.5 text-left text-fg-subtle hover:text-fg"
        >
          <ChevronDown size={14} className={cx('shrink-0 transition-transform', collapsed && '-rotate-90')} />
          <h2 className="truncate font-sans text-xs font-bold">{category.name}</h2>
        </button>
        {canManage && (
          <>
            <IconButton
              label="Editar categoria"
              className="touch-show h-6 w-6 opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:h-8 [@media(hover:none)]:w-8"
              onClick={() => openModal({ type: 'category', serverId, categoryId: category.id })}
            >
              <Settings size={13} />
            </IconButton>
            <IconButton
              label={`Criar canal em ${category.name}`}
              className="touch-show h-6 w-6 opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:h-8 [@media(hover:none)]:w-8"
              onClick={() => openModal({ type: 'createChannel', serverId, kind: 'text', categoryId: category.id })}
            >
              <Plus size={15} />
            </IconButton>
          </>
        )}
      </div>
      {shown.length > 0 ? (
        <div className="space-y-0.5">
          {shown.map((c) =>
            c.type === 'voice' ? (
              <div key={c.id} className="py-1">
                <RoomCard detail={detail} channel={c} />
              </div>
            ) : (
              <TextChannelRow key={c.id} detail={detail} channel={c} />
            ),
          )}
        </div>
      ) : (
        !collapsed && canManage && <p className="px-3 py-1 text-xs text-fg-subtle">Sem canais ainda. Use o + para criar.</p>
      )}
    </section>
  );
}

function useChannelBasics(detail: ServerDetail, channel: Channel) {
  const serverId = detail.server.id;
  const active = useApp((s) => s.activeChannels[serverId] === channel.id);
  const openChannel = useApp((s) => s.openChannel);
  const openModal = useApp((s) => s.openModal);
  const everyoneId = detail.roles.find((r) => r.isDefault)?.id;
  const isPrivate = channel.overwrites.some((o) => o.roleId === everyoneId && o.deny & P.VIEW_CHANNEL);
  const settingsButton = has(channel.permissions, P.MANAGE_CHANNELS) && (
    <IconButton
      label="Editar"
      className={cx('h-7 w-7 shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100', active ? 'touch-show [@media(hover:none)]:h-9 [@media(hover:none)]:w-9' : 'touch-hide')}
      onClick={(e) => {
        e.stopPropagation();
        openModal({ type: 'channelSettings', channelId: channel.id, serverId });
      }}
    >
      <Settings size={14} />
    </IconButton>
  );
  return { serverId, active, openChannel, isPrivate, settingsButton };
}

function TextChannelRow({ detail, channel }: { detail: ServerDetail; channel: Channel }) {
  const { serverId, active, openChannel, isPrivate, settingsButton } = useChannelBasics(detail, channel);
  const unread = useUnreads((s) => s.channels[channel.id]);
  const levels = useUnreads((s) => s.levels);
  // silenciado: fica mais apagado e sem negrito (o contador de menção continua)
  const muted = effectiveLevel(levels, serverId, channel.id).muted;
  const bold = !active && !muted && isUnread(unread);
  const mentions = unread?.mentions ?? 0;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openChannel(serverId, channel.id)}
      onKeyDown={(e) => e.key === 'Enter' && openChannel(serverId, channel.id)}
      className={cx(
        'group flex h-11 cursor-pointer items-center gap-2 rounded-2xl px-3 text-[15px] transition-colors',
        active ? 'bg-surface-3 text-fg' : bold ? 'text-fg hover:bg-surface-3/60' : 'text-fg-muted hover:bg-surface-3/60 hover:text-fg',
        muted && !active && 'opacity-60',
      )}
    >
      {channel.type === 'forum' ? (
        <MessagesSquare size={17} className="shrink-0 opacity-70" />
      ) : channel.type === 'study' ? (
        <BookOpen size={17} className="shrink-0 opacity-70" />
      ) : (
        <Hash size={17} className="shrink-0 opacity-70" />
      )}
      <span className={cx('flex-1 truncate', bold ? 'font-extrabold' : 'font-semibold')}>{channel.name}</span>
      {channel.type === 'study' && <StudyCount channelId={channel.id} />}
      {muted && <BellOff size={13} aria-label="Silenciado" className="shrink-0 opacity-60" />}
      {isPrivate && <Lock size={13} className="shrink-0 opacity-60" />}
      {mentions > 0 && !active && (
        <span
          aria-label={`${mentions} ${mentions === 1 ? 'menção' : 'menções'}`}
          className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-white"
        >
          {mentions > 99 ? '99+' : mentions}
        </span>
      )}
      {settingsButton}
    </div>
  );
}

/** Quantas pessoas estão sentadas na sala de estudo (o estado chega pelo socket; na primeira vez, busca). */
function StudyCount({ channelId }: { channelId: string }) {
  const count = useStudy((s) => s.states[channelId]?.people.length);
  useEffect(() => {
    if (count === undefined) void useStudy.getState().load(channelId);
  }, [channelId, count]);
  if (!count) return null;
  return (
    <span aria-label={`${count} estudando`} className="flex shrink-0 items-center gap-1 text-xs font-bold text-fg-subtle">
      <span className="h-1.5 w-1.5 rounded-full bg-ok" />
      {count}
    </span>
  );
}

function RoomCard({ detail, channel }: { detail: ServerDetail; channel: Channel }) {
  const { serverId, active, openChannel, isPrivate, settingsButton } = useChannelBasics(detail, channel);
  const states = useApp((s) => s.voiceStates[serverId]) ?? [];
  const join = useVoice((s) => s.join);
  const connectedHere = useVoice((s) => s.channelId === channel.id && s.status !== 'idle');
  const speaking = useVoice((s) => (s.channelId === channel.id ? s.speaking : null));
  const participants = states.filter((v) => v.channelId === channel.id);
  const streamer = participants.find((v) => v.streaming);
  const expanded = active || connectedHere;

  function onClick() {
    openChannel(serverId, channel.id);
    if (!connectedHere) {
      if (!has(channel.permissions, P.CONNECT)) return toast.info('Você não tem permissão para entrar nesta sala.');
      void join(serverId, channel.id);
    }
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick()}
      // mesma altura e espaçamento de um canal de texto; quem está na sala aparece embaixo só quando tem alguém
      className={cx(
        'group cursor-pointer rounded-2xl transition-colors',
        expanded ? 'bg-surface-3' : 'hover:bg-surface-3/60',
        connectedHere && 'ring-1 ring-accent/40',
        participants.length > 0 && 'pb-1.5',
      )}
    >
      <div className="flex h-11 items-center gap-2 px-3 text-[15px]">
        {channel.stage ? (
          <Presentation size={17} aria-label="sala em modo apresentação" className={cx('shrink-0', participants.length ? 'text-fg' : 'opacity-70')} />
        ) : (
          <Volume2 size={17} className={cx('shrink-0', participants.length ? 'text-fg' : 'opacity-70')} />
        )}
        <span className={cx('flex-1 truncate font-semibold', expanded || participants.length ? 'text-fg' : 'text-fg-muted')}>{channel.name}</span>
        {channel.recording && <RecordingPill className="shrink-0" />}
        {isPrivate && <Lock size={13} className="shrink-0 text-fg-subtle" />}
        {streamer ? (
          <LivePill />
        ) : participants.length ? (
          <span className="text-[13px] text-fg-muted">{participants.length}{channel.userLimit ? `/${channel.userLimit}` : ''}</span>
        ) : channel.userLimit ? (
          <span className="text-[13px] text-fg-subtle">0/{channel.userLimit}</span>
        ) : null}
        <RoomChatButton serverId={serverId} channelId={channel.id} name={channel.name} />
        {settingsButton}
      </div>

      {/* quem está na sala aparece sempre, uma pessoa por linha (como no Discord), mesmo sem você estar nela */}
      {participants.length > 0 && (
        <div className="space-y-0.5 pr-1.5 pl-6">
          {participants.map((v) => (
            <VoiceParticipant key={v.userId} detail={detail} state={v} speaking={!!speaking?.[v.userId]} />
          ))}
        </div>
      )}
    </div>
  );
}

function VoiceParticipant({ detail, state, speaking }: { detail: ServerDetail; state: VoiceState; speaking: boolean }) {
  const member = detail.members.find((m) => m.id === state.userId);
  if (!member) return null;
  return (
    <button
      onMouseDown={() => armPopoverToggle(member.id)}
      onClick={(e) => {
        e.stopPropagation();
        toggleOrOpenPopover(member.id, detail.server.id, e.currentTarget.getBoundingClientRect());
      }}
      className="flex h-9 w-full items-center gap-2.5 rounded-xl px-1.5 text-left text-sm text-fg-muted hover:bg-surface-4 hover:text-fg"
    >
      <Avatar name={memberName(member)} color={member.avatarColor} src={member.avatarUrl} frame={member.frame} size={26} speaking={speaking && !state.muted} />
      <span className="flex-1 truncate font-semibold" style={{ color: memberColor(detail, member.id) }}>
        {memberName(member)}
      </span>
      {state.recording && (
        <span title="Gravando esta sala" className="flex shrink-0 items-center gap-1 rounded-full bg-danger px-1.5 py-px text-[9px] font-black tracking-wide text-white">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
          REC
        </span>
      )}
      {state.replay && <ReplayBadge />}
      {state.streaming && <MonitorUp size={14} className="text-accent" aria-label="transmitindo" />}
      {(state.camera || state.phoneCamera) && <Video size={14} className="text-fg-subtle" aria-label={state.phoneCamera && !state.camera ? 'câmera do celular ligada' : 'câmera ligada'} />}
      {/* mutado e ensurdecido são independentes: quem está com os dois mostra os dois ícones */}
      {state.hand && <Hand size={14} className="text-accent" aria-label="levantou a mão" />}
      {state.muted && state.stage !== 'audience' && <MicOff size={14} className={state.serverMuted ? 'text-danger' : 'text-fg-subtle'} aria-label="microfone desligado" />}
      {state.deafened && <HeadphoneOff size={14} className="text-danger" aria-label="ensurdecido" />}
    </button>
  );
}

// ------------------------------------------------------------------ rodapé: conexão de voz e usuário

function VoicePanel() {
  const { status, channelId, serverId, cameraOn, sharing, leave, toggleCamera, stopShare } = useVoice();
  const details = useApp((s) => s.details);
  const openChannel = useApp((s) => s.openChannel);
  const openServer = useApp((s) => s.openServer);
  const openModal = useApp((s) => s.openModal);
  const recStatus = useRecording((s) => s.status);
  const mobile = useMobile();
  if (status === 'idle' || !serverId || !channelId) return null;
  const detail = details[serverId];
  // sala de voz ou mesa de uma sala de estudo
  const channel = voiceChannelOf(detail, channelId);
  const studyHome = isTableId(channelId) ? studyIdOf(channelId) : null;
  const recording = recStatus === 'recording';
  // gravar: com permissão no canal e num navegador que grava áudio (o celular fica de fora por enquanto)
  const canRec = !mobile && canRecord() && !!channel && detail?.recording !== false && has(channel.permissions, P.RECORD_CALLS);

  const round = 'flex h-9 w-9 items-center justify-center rounded-full transition-colors';
  return (
    <div className="mx-3 mb-2 rounded-[20px] bg-surface-3 p-3">
      <div className="flex items-center gap-2">
        <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', status === 'connected' ? 'bg-ok' : 'animate-pulse bg-warn')} />
        <button
          className="min-w-0 flex-1 text-left"
          onClick={() => {
            openServer(serverId);
            openChannel(serverId, studyHome ?? channelId);
          }}
        >
          <div className="text-[13px] font-bold">{status === 'connected' ? 'Na sala' : status === 'connecting' ? 'Conectando…' : 'Reconectando…'}</div>
          <div className="truncate text-xs text-fg-muted">
            {channel?.name ?? 'Sala'} · {detail?.server.name}
          </div>
        </button>
        <DeviceSplitButton kind="videoinput" label={cameraOn ? 'Desligar câmera' : 'Ligar câmera'} onClick={() => void toggleCamera()}>
          {cameraOn ? <VideoOff size={16} className="text-accent" /> : <Video size={16} />}
        </DeviceSplitButton>
        <button
          title={sharing ? 'Parar transmissão' : 'Transmitir tela'}
          onClick={() => (sharing ? void stopShare() : openModal({ type: 'shareScreen' }))}
          className={cx(round, sharing ? 'bg-accent text-on-accent' : 'bg-surface-4 text-fg-muted hover:text-fg')}
        >
          <MonitorUp size={16} />
        </button>
        {canRec && (
          <button
            title={recording ? 'Parar a gravação' : 'Gravar a sala'}
            aria-label={recording ? 'Parar a gravação' : 'Gravar a sala'}
            disabled={recStatus === 'starting' || recStatus === 'saving'}
            onClick={() => (recording ? void useRecording.getState().stop() : useRecording.getState().openDialog())}
            className={cx(round, recording ? 'bg-danger text-white' : 'bg-surface-4 text-fg-muted hover:text-danger', 'disabled:opacity-50')}
          >
            {recording ? <Square size={13} fill="currentColor" /> : <Circle size={14} fill="currentColor" className="text-danger" />}
          </button>
        )}
        <button title="Sair da sala" onClick={() => void leave()} className={cx(round, 'bg-danger text-white hover:brightness-110')}>
          <PhoneOff size={16} />
        </button>
      </div>
      {(recording || recStatus === 'saving') && <RecordingLine />}
    </div>
  );
}

/** Enquanto grava: cronômetro e quantas faixas (o selo REC aparece para todo mundo no seu nome). */
function RecordingLine() {
  const startedAt = useRecording((s) => s.startedAt);
  const tracks = useRecording((s) => s.tracks);
  const status = useRecording((s) => s.status);
  const bySource = useRecording((s) => s.bySource);
  const sources = useRecording((s) => s.sources);
  const toggleSource = useRecording((s) => s.toggleSource);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const s = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
  const time = `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  return (
    <div className="mt-2.5 rounded-xl bg-danger/12 px-2.5 py-1.5">
      <div className="flex items-center gap-2 text-xs font-semibold text-danger">
        <span className="h-2 w-2 animate-pulse rounded-full bg-danger" />
        {status === 'saving' ? 'Salvando a gravação…' : `Gravando ${time}`}
        {status !== 'saving' && <span className="ml-auto font-normal text-fg-muted">{tracks} {tracks === 1 ? 'arquivo' : 'arquivos'}</span>}
      </div>
      {/* por fonte: marcar e desmarcar telas e câmeras sem parar a gravação */}
      {bySource && status === 'recording' && (
        <div className="mt-1.5">
          <div className="mb-1 text-[10px] font-extrabold tracking-wider text-fg-subtle uppercase">Fontes</div>
          <SourcePicker selected={sources} onToggle={toggleSource} compact />
        </div>
      )}
    </div>
  );
}

function UserCard() {
  const me = useApp((s) => s.me)!;
  const openModal = useApp((s) => s.openModal);
  const { status, micOn, deafened, serverMuted, toggleMic, toggleDeafen } = useVoice();
  const saveSettings = useApp((s) => s.saveSettings);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const inCall = status !== 'idle';
  const micOff = (inCall && !micOn) || serverMuted;
  const presence = asStatus(me.settings.status);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  const option = (value: PresenceStatus) => (
    <button
      onClick={() => {
        setMenu(false);
        void saveSettings({ status: value });
      }}
      className={cx('flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-surface-4', presence === value && 'bg-surface-4')}
    >
      <span className={cx('mt-1 h-3 w-3 shrink-0 rounded-full', STATUS_INFO[value].dot)} />
      <span>
        <span className="block text-sm font-bold">{STATUS_INFO[value].label}</span>
        <span className="block text-xs text-fg-muted">{STATUS_INFO[value].hint}</span>
      </span>
    </button>
  );

  return (
    <div ref={menuRef} className="relative mx-3 mb-3 flex items-center gap-1 rounded-[20px] bg-surface-3 p-2.5">
      {menu && (
        <div className="absolute right-0 bottom-full left-0 z-30 mb-2 animate-pop-in space-y-0.5 rounded-3xl bg-popover p-2 shadow-2xl ring-1 ring-line">
          {STATUSES.map((s) => (
            <Fragment key={s}>{option(s)}</Fragment>
          ))}
          <div className="mx-2 my-1 h-px bg-line" />
          <button
            onClick={() => {
              setMenu(false);
              openModal({ type: 'userSettings' });
            }}
            className="w-full rounded-2xl px-3 py-2.5 text-left text-sm font-semibold text-fg-muted hover:bg-surface-4 hover:text-fg"
          >
            Editar perfil e notificações
          </button>
          {me.isAdmin && (
            <a
              href="/admin"
              target="_blank"
              rel="noopener"
              onClick={() => setMenu(false)}
              className="block w-full rounded-2xl px-3 py-2.5 text-left text-sm font-semibold text-fg-muted hover:bg-surface-4 hover:text-fg"
            >
              Portal da equipe
            </a>
          )}
        </div>
      )}
      {/* a foto abre o seu perfil; o nome abre o menu de status */}
      <button
        onClick={() => {
          setMenu(false);
          useApp.getState().openProfile(me.id);
        }}
        className="shrink-0 rounded-full transition-transform hover:scale-105"
        title="Ver meu perfil"
        aria-label="Ver meu perfil"
      >
        <Avatar name={me.displayName} color={me.avatarColor} src={me.avatarUrl} frame={me.frame} size={40} status={presence} />
      </button>
      <button onClick={() => setMenu(!menu)} className="flex min-w-0 flex-1 items-center gap-2.5 pl-1.5 text-left" title="Status e perfil" aria-expanded={menu}>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-bold">{me.displayName}</div>
          <div className={cx('truncate text-xs', STATUS_INFO[presence].text)}>
            {presence === 'online' ? me.bio || `@${me.username}` : STATUS_INFO[presence].label}
          </div>
        </div>
      </button>
      <DeviceSplitButton
        kind="audioinput"
        label={serverMuted ? 'Silenciado por um moderador' : micOn ? 'Silenciar' : 'Ativar microfone'}
        danger={micOff}
        onClick={() => (inCall ? void toggleMic() : toast.info('Entre em uma sala para usar o microfone.'))}
      >
        {micOff ? <MicOff size={18} /> : <Mic size={18} />}
      </DeviceSplitButton>
      <DeviceSplitButton kind="audiooutput" label={deafened ? 'Ativar áudio' : 'Ensurdecer'} danger={deafened} onClick={() => void toggleDeafen()}>
        {deafened ? <HeadphoneOff size={18} /> : <Headphones size={18} />}
      </DeviceSplitButton>
      <IconButton label="Como o Concord funciona" className="h-9 w-8 shrink-0 max-md:h-10 max-md:w-10" onClick={() => openModal({ type: 'onboarding' })}>
        <HelpCircle size={18} />
      </IconButton>
      {/* no celular as configurações já são uma aba da barra de baixo */}
      <IconButton label="Configurações" className="h-9 w-8 shrink-0 max-md:hidden" onClick={() => openModal({ type: 'userSettings' })}>
        <Settings size={18} />
      </IconButton>
    </div>
  );
}
