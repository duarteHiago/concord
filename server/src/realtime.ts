import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { P, has } from '../../shared/permissions.ts';
import { phoneCamIdentity, phoneCamOwner } from '../../shared/phoneCamera.ts';
import { channelPermissions, getChannel, getVoiceChannel } from './access.ts';
import { config } from './config.ts';
import { all, get, type ChannelRow } from './db.ts';
import { botUserId, touchSession, verifySession } from './http.ts';
import { TrackSource, muteTracks, removeFromRoom, updateVoicePermission, voiceParticipants } from './livekit.ts';
import { socketEvents, timedSocket } from './metrics.ts';
import { recordingBlocked } from './kids.ts';
import { registerStudy, setupStudy, studyLeaveServer } from './study.ts';
import { registerBoards, setupBoards } from './studyBoard.ts';
import { inPlaza, isPeeking, lobbyServerOf, plazaLeaveServer, plazaMembersChanged, registerPlaza, setupPlaza } from './plaza.ts';
import { runAs, socketIp } from './requestContext.ts';

export interface VoiceState {
  userId: string;
  serverId: string;
  channelId: string;
  socketId: string;
  muted: boolean;
  deafened: boolean;
  streaming: boolean;
  camera: boolean;
  serverMuted: boolean;
  /** sem ouvir ninguém, por decisão do servidor (só o Mecenas faz isso, ver contracts.ts) */
  serverDeafened: boolean;
  /** gravando a sala no próprio aparelho (nada vem para o servidor; só o aviso, para todos verem o selo) */
  recording: boolean;
  /**
   * Replay ligado: o aparelho da pessoa guarda os últimos 2 min da sala para ela poder salvar um clipe (nada vem
   * para o servidor; só o aviso, para todos verem o selo, como na gravação)
   */
  replay: boolean;
  /**
   * Papel no palco (sala em modo apresentação): 'host' modera e sempre fala, 'speaker' foi chamado ao palco,
   * 'audience' só ouve. null numa sala comum.
   */
  stage: 'host' | 'speaker' | 'audience' | null;
  /** na plateia, pedindo a vez */
  hand: boolean;
  /** câmera do celular ligada no lugar da do PC (ver shared/phoneCamera.ts) */
  phoneCamera: boolean;
}

// ---- Câmera do celular
// O celular da conta entra na sala do PC como acompanhante, só com a câmera. Vale enquanto a conta está naquela
// sala e pode transmitir ali: saiu, trocou de sala ou perdeu a permissão (plateia do palco, quarentena), o
// celular sai junto.
const phoneCams = new Map<string, string>(); // userId -> sala onde o celular-câmera entrou

/** O celular da conta pediu para entrar na sala dela como câmera. */
export function phoneCamJoined(userId: string, channelId: string) {
  phoneCams.set(userId, channelId);
}

function endPhoneCam(userId: string, channelId: string, reason: string) {
  phoneCams.delete(userId);
  const v = voice.get(userId);
  if (v) v.phoneCamera = false;
  void removeFromRoom(channelId, phoneCamIdentity(userId));
  io.to(`user:${userId}`).emit('voice:phone-camera-stop', { reason });
}

/** Pode usar a câmera nesta sala agora (com o palco e as exigências de confiança contando). */
function canStreamHere(v: VoiceState) {
  try {
    const channel = getVoiceChannel(v.channelId);
    return has(stagePerms(channel, channelPermissions(channel, v.userId), v.stage === 'speaker'), P.STREAM);
  } catch {
    return false;
  }
}

/** Confere os celulares-câmera depois de qualquer mudança nas salas. */
function checkPhoneCams() {
  for (const [userId, channelId] of phoneCams) {
    const v = voice.get(userId);
    if (!v || v.channelId !== channelId) endPhoneCam(userId, channelId, 'A call no computador acabou, então a câmera do celular desligou.');
    else if (!canStreamHere(v)) endPhoneCam(userId, channelId, 'Você não pode mais ligar a câmera nesta sala.');
  }
}

// ---- Palco (modo apresentação)
// Numa sala com palco, só quem modera (quem pode "Silenciar membros" ali, o que dá para liberar por cargo nas
// permissões da sala) e quem a moderação chamou ao palco falam, ligam a câmera ou transmitem. A trava vale no
// LiveKit (por onde passa o áudio): a plateia recebe um token sem microfone, câmera e tela, então nem um app
// modificado fura. Quem está na plateia pode levantar a mão; a moderação chama, tira do palco e silencia todos.

/** Papel de alguém numa sala: quem modera é 'host'; os outros, 'speaker' se foram chamados ao palco. */
export function stageRole(channel: ChannelRow, perms: number, onStage: boolean): VoiceState['stage'] {
  if (!channel.stage) return null;
  if (has(perms, P.MUTE_MEMBERS)) return 'host';
  return onStage ? 'speaker' : 'audience';
}

/** Permissões que valem na sala: a plateia do palco não fala nem transmite. */
export function stagePerms(channel: ChannelRow, perms: number, onStage: boolean) {
  return stageRole(channel, perms, onStage) === 'audience' ? perms & ~(P.SPEAK | P.STREAM) : perms;
}

let io: Server;

/** Emojis aceitos nas reações da sala (o cliente mostra os mesmos). */
export const REACTIONS = ['❤️', '😂', '🔥', '👏', '😮', '🎉', '💀', '👀', '💯', '😍', '🤣', '😭'];
const online = new Map<string, number>(); // userId -> nº de sockets
const voice = new Map<string, VoiceState>(); // userId -> estado
const serverMutes = new Set<string>(); // `${serverId}:${userId}`
const serverDeafens = new Set<string>(); // `${serverId}:${userId}`

// Jams do Spotify fixadas nas salas de voz: cada pessoa da sala pode ter a sua (o link que ela colou), e quem
// está na sala escolhe em qual entrar. O Spotify não deixa criar Jam por API, então a pessoa cria no app dele
// e cola aqui. Fica só na memória; só quem fixou tira, e ela some quando a pessoa sai da sala (broadcastVoice).
export interface Jam {
  channelId: string;
  /** link completo da Jam (open.spotify.com/socialsession/...) */
  url: string;
  /** o link como a pessoa colou (o curto do celular, spotify.link/...), para o chat reconhecer a mensagem */
  sourceUrl: string;
  hostId: string;
  startedAt: number;
}
const jams = new Map<string, Jam & { serverId: string }>(); // `${channelId}:${hostId}` -> Jam

export function jamsFor(serverId: string): Jam[] {
  return [...jams.values()].filter((j) => j.serverId === serverId).map(({ serverId: _s, ...j }) => j);
}

function broadcastJams(serverId: string) {
  io.to(`server:${serverId}`).emit('voice:jams', { serverId, jams: jamsFor(serverId) });
}

/** Fixa (ou tira, com url null) a Jam de uma pessoa numa sala. */
export function setJam(serverId: string, channelId: string, hostId: string, jam: { url: string; sourceUrl: string } | null) {
  const key = `${channelId}:${hostId}`;
  if (jam) jams.set(key, { serverId, channelId, hostId, ...jam, startedAt: Date.now() });
  else jams.delete(key);
  broadcastJams(serverId);
}

export const getJam = (channelId: string, hostId: string) => jams.get(`${channelId}:${hostId}`);

const publicState = ({ socketId: _s, ...rest }: VoiceState) => rest;

export function voiceStatesFor(serverId: string) {
  return [...voice.values()].filter((v) => v.serverId === serverId).map(publicState);
}

export function getVoiceState(userId: string) {
  return voice.get(userId);
}

export function isServerMuted(serverId: string, userId: string) {
  return serverMutes.has(`${serverId}:${userId}`);
}

export function isServerDeafened(serverId: string, userId: string) {
  return serverDeafens.has(`${serverId}:${userId}`);
}

/** Quem precisa saber que a voz de um servidor mudou (entrou, saiu, trocou de sala): ver director.ts. */
const voiceHooks = new Set<(serverId: string) => void>();
export function onVoiceChange(fn: (serverId: string) => void) {
  voiceHooks.add(fn);
}

function broadcastVoice(serverId: string) {
  checkPhoneCams();
  io.to(`server:${serverId}`).emit('voice:states', { serverId, states: voiceStatesFor(serverId) });
  for (const fn of voiceHooks) fn(serverId);
  // quem colou a Jam saiu da sala (ou foi para outra): a Jam sai junto
  let changed = false;
  for (const j of jams.values()) {
    if (j.serverId === serverId && voice.get(j.hostId)?.channelId !== j.channelId) {
      jams.delete(`${j.channelId}:${j.hostId}`);
      changed = true;
    }
  }
  if (changed) broadcastJams(serverId);
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  io.to(`user:${userId}`).emit(event, payload);
}

/** Senha trocada: derruba as conexões em tempo real da pessoa (menos a do aparelho que trocou). */
/** Sessão encerrada: as conexões abertas por ela caem na hora. */
export function endSessionSockets(sid: string) {
  io?.in(`session:${sid}`).disconnectSockets(true);
}

export async function revokeSockets(userId: string, keepSocketId?: string) {
  if (!io) return;
  for (const s of await io.in(`user:${userId}`).fetchSockets()) if (s.id !== keepSocketId) s.disconnect(true);
}

export function emitToServer(serverId: string, event: string, payload: unknown) {
  io.to(`server:${serverId}`).emit(event, payload);
}

/** Avisa os membros que a estrutura do servidor mudou (canais, cargos, membros). */
export function serverChanged(serverId: string) {
  emitToServer(serverId, 'server:changed', { serverId });
}

/** Envia somente para quem pode ver o canal. */
export async function emitToChannel(channel: ChannelRow, event: string, payload: unknown) {
  const sockets = await io.in(`server:${channel.server_id}`).fetchSockets();
  const allowed = new Map<string, boolean>();
  for (const s of sockets) {
    const userId = s.data.userId as string;
    if (!allowed.has(userId)) allowed.set(userId, has(channelPermissions(channel, userId), P.VIEW_CHANNEL));
    if (allowed.get(userId)) s.emit(event, payload);
  }
}

export function joinServerRoom(userId: string, serverId: string) {
  io.in(`user:${userId}`).socketsJoin(`server:${serverId}`);
  // a porta nova no corredor dos quartos da Praça
  plazaMembersChanged(serverId);
  socketsOf(userId).forEach((s) => {
    s.emit('voice:states', { serverId, states: voiceStatesFor(serverId) });
    s.emit('voice:jams', { serverId, jams: jamsFor(serverId) });
  });
  // entrou num servidor: passa a ver quem está online nele, e eles passam a ver a pessoa
  refreshPresence(userId);
  if (isVisiblyOnline(userId)) io.to(`server:${serverId}`).emit('presence', presenceOf(userId));
}

export function leaveServerRoom(userId: string, serverId: string) {
  io.in(`user:${userId}`).socketsLeave(`server:${serverId}`);
  plazaLeaveServer(userId, serverId);
  studyLeaveServer(serverId, userId);
  const v = voice.get(userId);
  if (v?.serverId === serverId) {
    voice.delete(userId);
    broadcastVoice(serverId);
  }
  // saiu: deixa de ver a presença de quem só conhecia por esse servidor
  refreshPresence(userId);
}

/** O Concord está à vista (aba/app na tela) em algum aparelho da pessoa? Aí o push não vai (aparece o aviso do app). */
export function userVisible(userId: string): boolean {
  return socketsOf(userId).some((s) => s.data.visible === true);
}

function socketsOf(userId: string): Socket[] {
  return [...io.sockets.sockets.values()].filter((s) => s.data.userId === userId);
}

export function dropVoice(userId: string, reason: string) {
  const v = voice.get(userId);
  if (!v) return;
  voice.delete(userId);
  io.to(v.socketId).emit('voice:force-disconnect', { reason });
  broadcastVoice(v.serverId);
}

/**
 * Silenciado/ensurdecido pelo servidor: o LiveKit (por onde passa o áudio) passa a recusar o microfone ou o
 * som. Só avisar o app não basta: um app modificado ignoraria o aviso e continuaria falando.
 */
function syncVoicePermission(v: VoiceState) {
  let perms = 0;
  try {
    const channel = getVoiceChannel(v.channelId);
    const all = channelPermissions(channel, v.userId);
    // o papel no palco acompanha as permissões (um cargo de moderação dado ou tirado no meio da apresentação)
    v.stage = stageRole(channel, all, v.stage === 'speaker');
    perms = stagePerms(channel, all, v.stage === 'speaker');
  } catch {
    // sala apagada: sem permissão nenhuma
  }
  return updateVoicePermission(v.channelId, v.userId, { perms, serverMuted: v.serverMuted, serverDeafened: v.serverDeafened }).then(() => perms);
}

/** Troca o papel no palco e avisa o app da pessoa (que liga ou desliga o microfone, a câmera e a tela). */
async function syncStage(v: VoiceState, before = v.stage) {
  const permissions = await syncVoicePermission(v);
  if (v.stage === 'audience') {
    v.muted = true;
    v.camera = false;
    v.streaming = false;
  } else {
    v.hand = false;
  }
  io.to(v.socketId).emit('voice:stage', { stage: v.stage, permissions, promoted: before === 'audience' && v.stage === 'speaker' });
}

/** As permissões de quem está nas salas do servidor mudaram (exigências de confiança): o LiveKit acompanha. */
export function resyncServerVoice(serverId: string) {
  const here = [...voice.values()].filter((v) => v.serverId === serverId);
  void Promise.all(
    here.map(async (v) => {
      const before = v.stage;
      if (v.stage) await syncStage(v);
      else await syncVoicePermission(v);
      return before !== v.stage;
    }),
  // celular-câmera de quem perdeu a permissão de transmitir sai junto (o broadcastVoice confere)
  ).then((changed) => (changed.some(Boolean) || here.some((v) => phoneCams.has(v.userId))) && broadcastVoice(serverId));
}

/** O modo apresentação da sala foi ligado ou desligado: todo mundo nela volta ao começo (plateia ou sala comum). */
export async function stageChanged(channelId: string) {
  const inRoom = [...voice.values()].filter((v) => v.channelId === channelId);
  for (const v of inRoom) {
    // 'audience' aqui faz o syncStage recalcular sem manter ninguém no palco; quem modera continua 'host'
    v.stage = 'audience';
    v.hand = false;
    const was = v.muted;
    await syncStage(v);
    // sala voltou a ser comum: o microfone continua como a pessoa deixou (o app liga de novo se ela falava)
    if (!v.stage) v.muted = was;
  }
  if (inRoom.length) broadcastVoice(inRoom[0].serverId);
}

export async function setServerMute(serverId: string, userId: string, muted: boolean) {
  const key = `${serverId}:${userId}`;
  if (muted) serverMutes.add(key);
  else serverMutes.delete(key);
  const v = voice.get(userId);
  if (v && v.serverId === serverId) {
    v.serverMuted = muted;
    if (muted) v.muted = true;
    // o app só fica sabendo depois que o LiveKit já trocou a permissão: ao tirar o silêncio, ele religa o
    // microfone na hora, e antes disso o LiveKit ainda recusaria a faixa
    await syncVoicePermission(v);
    io.to(v.socketId).emit('voice:server-mute', { muted });
    broadcastVoice(serverId);
  }
}

export function setServerDeafen(serverId: string, userId: string, deafened: boolean) {
  const key = `${serverId}:${userId}`;
  if (deafened) serverDeafens.add(key);
  else serverDeafens.delete(key);
  const v = voice.get(userId);
  if (v && v.serverId === serverId) {
    v.serverDeafened = deafened;
    if (deafened) v.deafened = true;
    void syncVoicePermission(v);
    io.to(v.socketId).emit('voice:server-deafen', { deafened });
    broadcastVoice(serverId);
  }
}

/**
 * Status escolhido pela pessoa (fica nas preferências do perfil). "Ocupado" é só a cor e o texto; "Não perturbe"
 * bloqueia chamadas de atenção e notificações; "Invisível" mostra a pessoa como offline para todo mundo (ela continua
 * usando o app normalmente e vê o próprio status).
 */
export type PresenceStatus = 'online' | 'busy' | 'dnd' | 'invisible';
const STATUSES: PresenceStatus[] = ['online', 'busy', 'dnd', 'invisible'];
export const asStatus = (raw: unknown): PresenceStatus => (STATUSES.includes(raw as PresenceStatus) ? (raw as PresenceStatus) : 'online');

export function statusOf(userId: string): PresenceStatus {
  const row = get<{ settings: string }>('SELECT settings FROM users WHERE id = ?', userId);
  try {
    return asStatus(JSON.parse(row?.settings || '{}').status);
  } catch {
    return 'online';
  }
}

/** Está online e aparece como online para os outros (quem está invisível conta como offline). */
export function isVisiblyOnline(userId: string) {
  return online.has(userId) && statusOf(userId) !== 'invisible';
}

/** Quem está online do ponto de vista dos outros (sem os invisíveis). A equipe (/admin) usa onlineUserIds. */
export function visibleOnlineIds(): string[] {
  return onlineUserIds().filter((id) => statusOf(id) !== 'invisible');
}

// ---- atividades ("Jogando…", "Ouvindo…"): só em memória, enviadas pelo app desktop ----

export interface Activity {
  type: 'playing' | 'listening';
  name: string;
  details?: string;
  since: number;
}

// até 2 por pessoa ao mesmo tempo (ex.: jogando e ouvindo Spotify) — ver desktop/main.cjs: pollActivity
const activities = new Map<string, Activity[]>();

function sanitizeActivity(raw: unknown): Activity | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  if (a.type !== 'playing' && a.type !== 'listening') return null;
  const name = typeof a.name === 'string' ? a.name.trim().slice(0, 80) : '';
  if (!name) return null;
  const details = typeof a.details === 'string' ? a.details.trim().slice(0, 120) : undefined;
  const since = typeof a.since === 'number' && a.since <= Date.now() ? a.since : Date.now();
  return { type: a.type, name, details: details || undefined, since };
}

function sanitizeActivities(raw: unknown): Activity[] {
  // compat: app desktop antigo mandava um objeto só, não uma lista
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: Activity[] = [];
  for (const item of list) {
    const a = sanitizeActivity(item);
    if (a) out.push(a);
    if (out.length === 2) break;
  }
  return out;
}

/** Status, frase personalizada e atividades (até 2) de um usuário online. */
export function presenceOf(userId: string) {
  const row = get<{ settings: string }>('SELECT settings FROM users WHERE id = ?', userId);
  let settings: { status?: string; customStatus?: unknown } = {};
  try {
    settings = JSON.parse(row?.settings || '{}');
  } catch {
    // ignorado
  }
  return {
    userId,
    online: true,
    status: asStatus(settings.status),
    customStatus: typeof settings.customStatus === 'string' ? settings.customStatus.slice(0, 80) : '',
    activities: activities.get(userId) ?? [],
  };
}

export function isOnline(userId: string) {
  return online.has(userId);
}

/**
 * Quem um usuário enxerga online (e quem enxerga ele): quem divide um servidor com ele, os amigos e as pessoas
 * com quem ele tem conversa privada. A presença (status, frase, "Jogando…") não vai para a instância inteira:
 * uma conta qualquer não fica sabendo quem está online nem o que os outros estão fazendo.
 */
function presenceContacts(userId: string): { servers: string[]; people: Set<string> } {
  const people = new Set<string>();
  for (const r of all<{ id: string }>("SELECT other_id AS id FROM relationships WHERE user_id = ? AND type = 'friend'", userId)) people.add(r.id);
  for (const r of all<{ user_a: string; user_b: string }>('SELECT user_a, user_b FROM dm_channels WHERE user_a = ? OR user_b = ?', userId, userId)) {
    people.add(r.user_a === userId ? r.user_b : r.user_a);
  }
  // bloqueio (de qualquer lado): a amizade já caiu, e a conversa privada antiga não mostra mais a presença
  for (const r of all<{ user_id: string; other_id: string }>(
    "SELECT user_id, other_id FROM relationships WHERE type = 'blocked' AND (user_id = ? OR other_id = ?)",
    userId,
    userId,
  )) {
    people.delete(r.user_id === userId ? r.other_id : r.user_id);
  }
  const servers = all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = ?', userId).map((r) => r.server_id);
  return { servers, people };
}

/**
 * Manda um evento de presença de `userId` só para quem pode vê-lo (e para os outros aparelhos dele). Invisível: os
 * outros recebem "offline"; só os aparelhos da própria pessoa recebem o status de verdade.
 */
function emitPresence(userId: string, payload: { userId: string; online: boolean }) {
  const { servers, people } = presenceContacts(userId);
  const hidden = payload.online && statusOf(userId) === 'invisible';
  io.to(`user:${userId}`).emit('presence', payload);
  let target = io.except(`user:${userId}`);
  let any = false;
  for (const id of servers) {
    target = target.to(`server:${id}`);
    any = true;
  }
  for (const id of people) {
    if (!online.has(id)) continue;
    target = target.to(`user:${id}`);
    any = true;
  }
  if (any) target.emit('presence', hidden ? { userId, online: false } : payload);
}

/** A lista de quem está online, do ponto de vista de `userId`. */
function presenceListFor(userId: string) {
  const { people } = presenceContacts(userId);
  people.add(userId);
  for (const r of all<{ id: string }>(
    'SELECT DISTINCT o.user_id AS id FROM members m JOIN members o ON o.server_id = m.server_id WHERE m.user_id = ?',
    userId,
  )) {
    people.add(r.id);
  }
  return onlineUserIds()
    .filter((id) => people.has(id) && (id === userId || statusOf(id) !== 'invisible'))
    .map((id) => presenceOf(id));
}

/**
 * Reenvia a lista de presença para cada pessoa (se estiver conectada). Chamado quando muda quem ela enxerga:
 * entrou ou saiu de um servidor, fez ou desfez uma amizade.
 */
export function refreshPresence(...userIds: string[]) {
  if (!io) return;
  for (const id of userIds) if (online.has(id)) io.to(`user:${id}`).emit('presence:list', presenceListFor(id));
}

/** Reenvia a presença quando o usuário troca de status (online, ocupado, não perturbe, invisível). */
export function broadcastStatus(userId: string) {
  if (online.has(userId)) emitPresence(userId, presenceOf(userId));
}

// "Jogando…" muda sozinho (o app desktop detecta), mas um app modificado poderia mandar centenas de trocas por
// segundo, e cada uma vira um aviso para todo mundo que vê a pessoa. O estado guardado é sempre o último; o aviso
// sai no máximo uma vez a cada ACTIVITY_NOTICE_MS (o que chegar no intervalo sai junto, no fim dele).
const ACTIVITY_NOTICE_MS = 3000;
const activityNotice = new Map<string, { last: number; timer: NodeJS.Timeout | null }>();
function announceActivity(userId: string) {
  const state = activityNotice.get(userId) ?? { last: 0, timer: null };
  activityNotice.set(userId, state);
  if (state.timer) return;
  const send = () => {
    state.timer = null;
    state.last = Date.now();
    if (online.has(userId)) emitPresence(userId, presenceOf(userId));
  };
  const wait = state.last + ACTIVITY_NOTICE_MS - Date.now();
  if (wait <= 0) send();
  else state.timer = setTimeout(send, wait);
}

export function onlineUserIds() {
  return [...online.keys()];
}

/** Números ao vivo para o monitoramento. */
export function liveStats() {
  let streams = 0;
  let cameras = 0;
  let muted = 0;
  const rooms = new Set<string>();
  for (const v of voice.values()) {
    rooms.add(v.channelId);
    if (v.streaming) streams++;
    if (v.camera) cameras++;
    if (v.muted) muted++;
  }
  return {
    sockets: io ? io.engine.clientsCount : 0,
    online: online.size,
    voice: { participants: voice.size, rooms: rooms.size, streams, cameras, muted },
  };
}

const KNOWN_SOCKET_EVENTS = new Set(['voice:join', 'voice:update', 'voice:leave', 'voice:recording', 'voice:replay', 'voice:codec-fail', 'voice:codec-request', 'stage:hand', 'stage:set', 'stage:mute-all', 'reaction', 'activity:set', 'typing', 'dev:ping', 'study:enter', 'study:leave', 'study:status', 'study:call', 'study:answer', 'study:pomodoro', 'board:open', 'board:close', 'board:update', 'board:pointer', 'board:thumb', 'plaza:enter', 'plaza:leave', 'plaza:move', 'plaza:say', 'plaza:emote', 'plaza:avatar', 'plaza:avatars', 'plaza:door', 'plaza:floor',
  'plaza:hall',
  'plaza:stairs',
  'plaza:room', 'plaza:table', 'plaza:drink', 'plaza:peek', 'plaza:peek-renew', 'plaza:peek-stop', 'plaza:close-table', 'app:visible']);

// Faxina das salas de voz. O LiveKit aceita qualquer um com token válido, mas só vale estar numa sala quem entrou
// pelo app (aparece na lista dela) e ainda pode conectar nela. Sai quem foi expulso do servidor, perdeu a
// permissão, teve a sala apagada ou entrou "invisível" (direto no LiveKit, sem avisar o app). Uma volta de
// folga antes de tirar: quem acabou de entrar, ou teve a conexão do app caindo por um instante, ainda não aparece.
// ---- sala AFK ----
// Quem fica parado numa call pelo tempo que o servidor escolheu (10 min a 2 h) vai para a sala AFK, onde ninguém
// fala (ver access.ts#channelPermissions). "Parado" = sem falar, sem mexer no microfone/fone, sem transmitir e sem
// usar o app; o app avisa a atividade (voice:activity, no máximo 1 vez a cada 30 s). Quem transmite ou está com a
// câmera ligada nunca é movido. Um app modificado pode se manter "ativo": não é segurança, é conveniência.
const lastActive = new Map<string, number>(); // userId -> última atividade numa call
const AFK_GRACE_MS = 45_000; // o app tem esse tempo para trocar de sala sozinho; depois, a sala antiga é fechada para ele

const afkPending = new Map<string, { channelId: string; at: number }>(); // quem foi mandado para a AFK e ainda não chegou

function sweepAfk() {
  const now = Date.now();
  const configs = new Map<string, { channel: string | null; timeoutMs: number }>();
  for (const v of voice.values()) {
    let cfg = configs.get(v.serverId);
    if (!cfg) {
      const s = get<{ afk_channel_id: string | null; afk_timeout: number }>('SELECT afk_channel_id, afk_timeout FROM servers WHERE id = ?', v.serverId);
      cfg = { channel: s?.afk_channel_id ?? null, timeoutMs: Math.max(10, s?.afk_timeout ?? 15) * 60_000 };
      configs.set(v.serverId, cfg);
    }
    const pending = afkPending.get(v.userId);
    if (!cfg.channel || v.channelId === cfg.channel) {
      afkPending.delete(v.userId);
      continue;
    }
    if (v.streaming || v.camera || v.phoneCamera) continue;
    if (pending && pending.channelId === v.channelId) {
      // mandado para a AFK e não foi (app antigo ou travado): sai da sala onde estava
      if (now - pending.at > AFK_GRACE_MS) {
        afkPending.delete(v.userId);
        voice.delete(v.userId);
        lastActive.delete(v.userId);
        io.to(v.socketId).emit('voice:force-disconnect', { reason: 'Você ficou um tempo parado e saiu da sala.' });
        void removeFromRoom(v.channelId, v.userId);
        broadcastVoice(v.serverId);
      }
      continue;
    }
    const since = lastActive.get(v.userId) ?? now;
    if (!lastActive.has(v.userId)) lastActive.set(v.userId, now);
    if (now - since < cfg.timeoutMs) continue;
    afkPending.set(v.userId, { channelId: v.channelId, at: now });
    io.to(v.socketId).emit('voice:afk', { serverId: v.serverId, channelId: cfg.channel, minutes: Math.round(cfg.timeoutMs / 60_000) });
  }
  for (const id of [...lastActive.keys()]) if (!voice.has(id)) lastActive.delete(id);
  for (const id of [...afkPending.keys()]) if (!voice.has(id)) afkPending.delete(id);
}

let voiceStrikes = new Set<string>();
async function sweepVoiceRooms() {
  let list: { room: string; identity: string }[];
  try {
    list = await voiceParticipants();
  } catch {
    return; // LiveKit fora do ar (ou não configurado nos testes)
  }
  const next = new Set<string>();
  for (const p of list) {
    // sala de voz da Praça: vale para quem está andando pela Praça daquele servidor (lobby ou dentro)
    const lobbyOf = lobbyServerOf(p.room);
    // quem está espiando uma mesa fica na sala dela até a espiada acabar (sem estar na lista da call)
    const peeking = !lobbyOf && isPeeking(p.room, p.identity);
    // celular-câmera: vale enquanto a conta dona está nesta sala e pode transmitir aqui
    const camOwner = phoneCamOwner(p.identity);
    if (camOwner) {
      const owner = voice.get(camOwner);
      if (owner && owner.channelId === p.room && canStreamHere(owner)) continue;
    }
    let ok = !camOwner && (lobbyOf ? inPlaza(lobbyOf, p.identity) : peeking || voice.get(p.identity)?.channelId === p.room);
    if (ok && !lobbyOf) {
      try {
        ok = has(channelPermissions(getVoiceChannel(p.room), p.identity), P.CONNECT);
      } catch {
        ok = false; // sala apagada
      }
    }
    if (ok) continue;
    const key = `${p.room}:${p.identity}`;
    if (voiceStrikes.has(key)) await removeFromRoom(p.room, p.identity);
    else next.add(key);
  }
  voiceStrikes = next;
}

export function setupRealtime(httpServer: HttpServer) {
  setInterval(() => void sweepVoiceRooms(), 30_000).unref();
  setInterval(sweepAfk, 30_000).unref();

  io = new Server(httpServer, { path: '/socket.io', serveClient: false });
  setupPlaza(io);
  setupStudy();
  setupBoards(io);

  io.use((socket, next) => {
    const session = verifySession(socket.handshake.auth?.token);
    if (session) touchSession(session, socket.handshake.headers['user-agent']);
    const userId = session?.userId ?? botUserId(socket.handshake.auth?.token);
    if (!userId || !get('SELECT 1 FROM users WHERE id = ?', userId)) return next(new Error('unauthorized'));
    socket.data.userId = userId;
    socket.data.sessionId = session?.sid ?? null;
    next();
  });

  // "connection" também é medido: num teste de carga, muita gente entrando junto pesa (consultas + presença para todos)
  io.on('connection', timedSocket('connection', (socket: Socket) => {
    const userId = socket.data.userId as string;
    socket.join(`user:${userId}`);
    // "Sair deste aparelho" derruba só as conexões desta sessão (ver endSessionSockets)
    if (socket.data.sessionId) socket.join(`session:${socket.data.sessionId}`);
    socket.onAny((event: string) => socketEvents.inc({ event: KNOWN_SOCKET_EVENTS.has(event) ? event : 'outro' }));
    // todo handler registrado abaixo passa a medir quanto segura o servidor (painel de gargalos)
    // e roda como um pedido deste IP e desta conta (o registro de bloqueios dos limites sabe quem foi barrado)
    const ip = socketIp(socket.handshake.address, socket.handshake.headers['x-forwarded-for']);
    const on = socket.on.bind(socket);
    socket.on = ((event: string, fn: (...args: unknown[]) => void) =>
      on(event, timedSocket(event, (...args: unknown[]) => runAs(ip, userId, () => fn(...args))))) as typeof socket.on;

    const servers = all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = ?', userId);
    for (const { server_id } of servers) {
      socket.join(`server:${server_id}`);
      socket.emit('voice:states', { serverId: server_id, states: voiceStatesFor(server_id) });
    }

    const count = (online.get(userId) ?? 0) + 1;
    online.set(userId, count);
    socket.emit('presence:list', presenceListFor(userId));
    if (count === 1) emitPresence(userId, presenceOf(userId));

    registerPlaza(socket, userId);
    registerStudy(socket, userId);
    registerBoards(socket, userId);

    socket.on('voice:join', (data: { channelId: string }, ack?: (r: unknown) => void) => {
      try {
        const channel = getVoiceChannel(data.channelId);
        const perms = channelPermissions(channel, userId);
        if (channel.type !== 'voice' || !has(perms, P.CONNECT)) throw new Error('Sem permissão');
        const prev = voice.get(userId);
        if (prev && prev.socketId !== socket.id) {
          io.to(prev.socketId).emit('voice:force-disconnect', { reason: 'Você entrou em uma sala em outro dispositivo.' });
        }
        const serverMuted = isServerMuted(channel.server_id, userId);
        const serverDeafened = isServerDeafened(channel.server_id, userId);
        // voltou para a mesma sala (a conexão caiu e voltou): continua no palco se estava
        const keepStage = prev?.channelId === channel.id && prev.stage === 'speaker';
        const stage = stageRole(channel, perms, keepStage);
        voice.set(userId, {
          userId,
          serverId: channel.server_id,
          channelId: channel.id,
          socketId: socket.id,
          muted: serverMuted || !has(stagePerms(channel, perms, keepStage), P.SPEAK),
          deafened: serverDeafened,
          streaming: false,
          camera: false,
          serverMuted,
          serverDeafened,
          // trocar de sala para a gravação: o consentimento é por sala, quem grava liga de novo
          recording: false,
          replay: false,
          stage,
          hand: false,
          phoneCamera: false,
        });
        // entrou numa sala: conta como atividade (a sala AFK começa a contar daqui)
        lastActive.set(userId, Date.now());
        if (prev && prev.serverId !== channel.server_id) broadcastVoice(prev.serverId);
        broadcastVoice(channel.server_id);
        // já entra silenciado: o app não tenta ligar o microfone (o LiveKit recusaria) e mostra o aviso certo
        ack?.({ ok: true, serverDeafened, serverMuted, stage });
        // sala com palco: o LiveKit fica igual ao papel de agora (quem voltou de uma queda pode ter ficado com
        // a permissão de antes)
        if (stage) void syncStage(voice.get(userId)!);
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message });
      }
    });

    socket.on('voice:update', (data: Partial<Pick<VoiceState, 'muted' | 'deafened' | 'streaming' | 'camera'>>) => {
      const v = voice.get(userId);
      if (!v || v.socketId !== socket.id) return;
      // a plateia do palco não fala nem transmite (o LiveKit já recusa; aqui a sala também não mostra)
      const audience = v.stage === 'audience';
      if (typeof data.muted === 'boolean') v.muted = data.muted || v.serverMuted || audience;
      if (typeof data.deafened === 'boolean') v.deafened = data.deafened || v.serverDeafened;
      if (typeof data.streaming === 'boolean') v.streaming = data.streaming && !audience;
      if (typeof data.camera === 'boolean') v.camera = data.camera && !audience;
      // mexer no microfone, no fone ou transmitir é atividade (sala AFK)
      lastActive.set(userId, Date.now());
      broadcastVoice(v.serverId);
    });

    // o app avisa que a pessoa está ativa na call (falou ou usou o app), no máximo 1 vez a cada 30 s
    let activityAt = 0;
    socket.on('voice:activity', () => {
      const v = voice.get(userId);
      if (!v || v.socketId !== socket.id) return;
      const now = Date.now();
      if (now - activityAt < 30_000) return;
      activityAt = now;
      lastActive.set(userId, now);
    });

    // Gravação da sala: o áudio fica no aparelho de quem grava. O servidor só guarda o aviso (o selo
    // "Gravando" que todos na sala veem) e confere a permissão de gravar naquele canal.
    let recordToggles: number[] = [];
    socket.on('voice:recording', (data: { recording?: unknown }, ack?: (r: unknown) => void) => {
      const v = voice.get(userId);
      if (!v || v.socketId !== socket.id || typeof data?.recording !== 'boolean') return ack?.({ ok: false, error: 'Você não está numa sala' });
      const now = Date.now();
      recordToggles = recordToggles.filter((t) => now - t < 60_000);
      if (recordToggles.length >= 10) return ack?.({ ok: false, error: 'Calma: muitas gravações em pouco tempo.' });
      recordToggles.push(now);
      if (data.recording && ((config.recordingServers && !config.recordingServers.has(v.serverId)) || recordingBlocked(v.serverId))) {
        return ack?.({ ok: false, error: 'A gravação ainda não está liberada neste servidor.' });
      }
      if (data.recording && !has(channelPermissions(getVoiceChannel(v.channelId), userId), P.RECORD_CALLS)) {
        return ack?.({ ok: false, error: 'Você não tem permissão para gravar esta sala.' });
      }
      v.recording = data.recording;
      broadcastVoice(v.serverId);
      ack?.({ ok: true });
    });

    // Replay (clipes): o aparelho guarda os últimos minutos da sala. Mesmo consentimento da gravação: liberado por
    // servidor, com a permissão RECORD_CALLS no canal, e o selo para todos na sala.
    let replayToggles: number[] = [];
    socket.on('voice:replay', (data: { on?: unknown }, ack?: (r: unknown) => void) => {
      const v = voice.get(userId);
      if (!v || v.socketId !== socket.id || typeof data?.on !== 'boolean') return ack?.({ ok: false, error: 'Você não está numa sala' });
      const now = Date.now();
      replayToggles = replayToggles.filter((t) => now - t < 60_000);
      if (replayToggles.length >= 10) return ack?.({ ok: false, error: 'Calma: liga e desliga demais em pouco tempo.' });
      replayToggles.push(now);
      if (data.on && ((config.recordingServers && !config.recordingServers.has(v.serverId)) || recordingBlocked(v.serverId))) {
        return ack?.({ ok: false, error: 'Os clipes ainda não estão liberados neste servidor.' });
      }
      if (data.on && !has(channelPermissions(getVoiceChannel(v.channelId), userId), P.RECORD_CALLS)) {
        return ack?.({ ok: false, error: 'Você não tem permissão para gravar esta sala.' });
      }
      v.replay = data.on;
      broadcastVoice(v.serverId);
      ack?.({ ok: true });
    });

    // ---- Palco: levantar a mão, chamar ao palco, tirar do palco e silenciar todos
    const stageOf = () => {
      const v = voice.get(userId);
      if (!v || v.socketId !== socket.id || !v.stage) return null;
      try {
        const channel = getVoiceChannel(v.channelId);
        return channel.stage ? { v, channel } : null;
      } catch {
        return null;
      }
    };
    let handToggles: number[] = [];
    socket.on('stage:hand', (data: { raised?: unknown }, ack?: (r: unknown) => void) => {
      const ctx = stageOf();
      if (!ctx || typeof data?.raised !== 'boolean') return ack?.({ ok: false, error: 'Você não está numa sala com palco' });
      if (ctx.v.stage !== 'audience') return ack?.({ ok: false, error: 'Você já está no palco' });
      const now = Date.now();
      handToggles = handToggles.filter((t) => now - t < 60_000);
      if (handToggles.length >= 10) return ack?.({ ok: false, error: 'Calma: espere um pouco para levantar a mão de novo.' });
      handToggles.push(now);
      if (ctx.v.hand === data.raised) return ack?.({ ok: true });
      ctx.v.hand = data.raised;
      broadcastVoice(ctx.v.serverId);
      if (data.raised) {
        for (const other of voice.values()) {
          if (other.channelId === ctx.v.channelId && other.stage === 'host') io.to(other.socketId).emit('stage:hand-raised', { userId });
        }
      }
      ack?.({ ok: true });
    });

    // chamar ao palco (onStage true) ou tirar (false); qualquer um pode sair do palco por conta própria
    socket.on('stage:set', async (data: { userId?: unknown; onStage?: unknown }, ack?: (r: unknown) => void) => {
      const ctx = stageOf();
      if (!ctx || typeof data?.userId !== 'string' || typeof data.onStage !== 'boolean') return ack?.({ ok: false, error: 'Você não está numa sala com palco' });
      const self = data.userId === userId;
      if (!(self && !data.onStage) && ctx.v.stage !== 'host') return ack?.({ ok: false, error: 'Só a moderação da sala chama ou tira gente do palco' });
      const target = voice.get(data.userId);
      if (!target || target.channelId !== ctx.v.channelId) return ack?.({ ok: false, error: 'Essa pessoa não está nesta sala' });
      if (target.stage === 'host') return ack?.({ ok: false, error: 'Quem modera a sala já fala no palco' });
      if ((target.stage === 'speaker') === data.onStage) return ack?.({ ok: true });
      const was = target.stage;
      target.stage = data.onStage ? 'speaker' : 'audience';
      await syncStage(target, was);
      broadcastVoice(target.serverId);
      ack?.({ ok: true });
    });

    // silencia o microfone de todo mundo na sala, menos o de quem pediu (quem está no palco pode religar o seu)
    socket.on('stage:mute-all', async (_data: unknown, ack?: (r: unknown) => void) => {
      const ctx = stageOf();
      if (!ctx || ctx.v.stage !== 'host') return ack?.({ ok: false, error: 'Só a moderação da sala silencia todos' });
      let count = 0;
      for (const other of [...voice.values()]) {
        if (other.channelId !== ctx.v.channelId || other.userId === userId || other.muted) continue;
        other.muted = true;
        count++;
        io.to(other.socketId).emit('stage:muted', { by: userId });
        await muteTracks(other.channelId, other.userId, [TrackSource.MICROPHONE]);
      }
      broadcastVoice(ctx.v.serverId);
      ack?.({ ok: true, count });
    });

    // o celular-câmera avisa que ligou ou desligou (de qualquer aparelho da conta; vale só na sala em que entrou)
    socket.on('voice:phone-camera', (data: { on?: unknown }) => {
      const v = voice.get(userId);
      if (!v || typeof data?.on !== 'boolean' || phoneCams.get(userId) !== v.channelId) return;
      if (!data.on) phoneCams.delete(userId);
      if (v.phoneCamera === data.on) return;
      v.phoneCamera = data.on;
      lastActive.set(userId, Date.now());
      broadcastVoice(v.serverId);
    });

    socket.on('voice:leave', () => {
      const v = voice.get(userId);
      if (!v || v.socketId !== socket.id) return;
      voice.delete(userId);
      broadcastVoice(v.serverId);
    });

    // H.265 na transmissão de tela: quem assiste avisa o host que não conseguiu decodificar
    // ("codec-fail": o app do host troca para H.264 sozinho, se ele permitiu) ou pede a troca
    // ("codec-request": o host recusou a troca automática e decide). Só entre pessoas da mesma sala.
    let codecNotices = 0;
    let codecNoticesAt = 0;
    for (const event of ['voice:codec-fail', 'voice:codec-request'] as const) {
      socket.on(event, (raw: { streamerId?: unknown }) => {
        const v = voice.get(userId);
        if (!v || v.socketId !== socket.id || typeof raw?.streamerId !== 'string' || raw.streamerId === userId) return;
        const streamer = voice.get(raw.streamerId);
        if (!streamer || streamer.channelId !== v.channelId || !streamer.streaming) return;
        const nowMs = Date.now();
        if (nowMs - codecNoticesAt > 10_000) {
          codecNoticesAt = nowMs;
          codecNotices = 0;
        }
        if (++codecNotices > 5) return; // no máximo 5 a cada 10 s
        io.to(streamer.socketId).emit(event, { viewerId: userId });
      });
    }

    // reações flutuantes (estilo TikTok): só para quem está na mesma sala de voz
    const reactionTimes: number[] = [];
    // reação vale de qualquer aparelho da conta que está na sala (ex.: o deck do celular com a call no PC)
    socket.on('reaction', (raw: { emoji?: unknown; x?: unknown; y?: unknown }) => {
      const v = voice.get(userId);
      if (!v) return;
      const emoji = typeof raw?.emoji === 'string' ? raw.emoji : '';
      if (!REACTIONS.includes(emoji)) return;
      const nowMs = Date.now();
      while (reactionTimes.length && nowMs - reactionTimes[0] > 2000) reactionTimes.shift();
      if (reactionTimes.length >= 10) return; // no máximo 10 a cada 2 s
      reactionTimes.push(nowMs);
      const clamp = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : Math.random());
      const payload = { userId, emoji, x: clamp(raw.x), y: clamp(raw.y), at: nowMs };
      for (const other of voice.values()) {
        if (other.channelId === v.channelId) io.to(other.socketId).emit('reaction', payload);
      }
    });

    socket.on('activity:set', (raw: unknown) => {
      const next = sanitizeActivities(raw);
      const current = activities.get(userId) ?? [];
      const strip = (list: Activity[]) => list.map(({ type, name, details }) => ({ type, name, details }));
      if (JSON.stringify(strip(next)) === JSON.stringify(strip(current))) return;
      if (next.length) {
        activities.set(
          userId,
          next.map((a) => {
            const prev = current.find((p) => p.type === a.type && p.name === a.name);
            return prev ? { ...a, since: prev.since } : a;
          }),
        );
      } else {
        activities.delete(userId);
      }
      announceActivity(userId);
    });

    // janela de diagnóstico: mede a latência da conexão em tempo real (ida e volta pelo próprio socket)
    socket.on('dev:ping', (ack: unknown) => {
      if (typeof ack === 'function') ack();
    });

    // "digitando…": o app manda um aviso a cada poucos segundos; mais que isso é descartado
    const typingTimes: number[] = [];
    socket.on('typing', (data: { channelId: string }) => {
      const nowMs = Date.now();
      while (typingTimes.length && nowMs - typingTimes[0] > 10_000) typingTimes.shift();
      if (typingTimes.length >= 10) return; // no máximo 10 a cada 10 s
      typingTimes.push(nowMs);
      try {
        const channel = getChannel(data.channelId);
        if (!has(channelPermissions(channel, userId), P.SEND_MESSAGES)) return;
        void emitToChannel(channel, 'typing', { channelId: channel.id, userId });
      } catch {
        // canal inexistente
      }
    });

    // o app conta quando fica à vista ou vai para segundo plano (o push só vai sem o Concord na tela, ver push.ts)
    socket.on('app:visible', (visible: unknown) => {
      socket.data.visible = visible === true;
    });

    socket.on('disconnect', () => {
      const v = voice.get(userId);
      if (v && v.socketId === socket.id) {
        voice.delete(userId);
        broadcastVoice(v.serverId);
      }
      const left = (online.get(userId) ?? 1) - 1;
      if (left <= 0) {
        online.delete(userId);
        activities.delete(userId);
        const notice = activityNotice.get(userId);
        if (notice?.timer) clearTimeout(notice.timer);
        activityNotice.delete(userId);
        emitPresence(userId, { userId, online: false });
      } else {
        online.set(userId, left);
      }
    });
  }));
}
