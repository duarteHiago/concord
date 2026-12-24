import type { SupporterTier } from '../../../shared/supporter.ts';
import type { Overwrite } from '../../../shared/permissions.ts';
import type { Patch, StickerFinish } from '../../../shared/cosmetics.ts';
import type { PlazaAvatar } from '../../../shared/plaza.ts';
import type { TrustRequirement } from '../../../shared/trust.ts';

export type { Patch, StickerFinish };

export interface User {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  bannerColor: string | null;
  bannerUrl?: string | null;
  bio: string;
  bot?: boolean;
  /** conta que assina as mensagens de um webhook: não tem perfil nem DM */
  webhook?: true;
  /** selo de verificado: concedido pela autoridade da instalação, não pela pessoa nem pelo servidor */
  verified?: boolean;
  /** moldura animada da foto */
  frame?: string | null;
  /** fundo do mini perfil (imagem/GIF) */
  cardBgUrl?: string | null;
  /** patches costurados no cartão (não vêm junto das mensagens) */
  patches?: Patch[];
  /** patch de apoiador: o acabamento que a pessoa escolheu mostrar (só o servidor grava) */
  supporter?: { tier: SupporterTier } | null;
  /** é o Mecenas de um contrato agora (ver server/src/contracts.ts) */
  mecenas?: true;
  /** tem um Mecenas: o @usuário dele */
  mecenasBy?: string;
}

/** Patch compartilhado num servidor. */
export interface ServerPatch {
  id: string;
  serverId: string;
  creatorId: string | null;
  createdAt: number;
  patch: Patch;
}

/** Sticker enviado pela galera do servidor. */
export interface CustomSticker {
  id: string;
  serverId: string;
  name: string;
  url: string;
  uploaderId: string | null;
}

/** Sticker colado no palco de uma sala de voz. x/y vão de 0 a 1. */
export interface PlacedSticker {
  id: string;
  sticker: string; // "preset:<id>" ou "custom:<id>"
  finish: StickerFinish;
  x: number;
  y: number;
  rot: number;
  scale: number;
  authorId: string | null;
}

export interface Activity {
  type: 'playing' | 'listening';
  name: string;
  details?: string;
  since: number;
}

/** Presença de quem está online. */
export interface Presence {
  status: PresenceStatus;
  customStatus: string;
  /** até 2 ao mesmo tempo, ex.: jogando e ouvindo Spotify (ver desktop/main.cjs: pollActivity) */
  activities: Activity[];
}

export interface Sound {
  id: string;
  serverId: string;
  name: string;
  url: string;
  uploaderId: string | null;
  createdAt: number;
}

export interface Bot extends User {
  ownerId: string;
  createdAt: number;
  servers: { id: string; name: string }[];
}

/** online, ocupado (amarelo), não perturbe (vermelho) e invisível (aparece offline para os outros) */
export type PresenceStatus = 'online' | 'busy' | 'dnd' | 'invisible';

/** Preferências de "Chamar atenção" e notificações. */
export interface NotifySettings {
  nudges: boolean; // receber chamadas de atenção
  shake: boolean; // tremer a tela/janela
  sound: boolean;
  // notificação do sistema: separada por tipo (antes era um "desktop" só, que sem querer também
  // controlava a de menção — ver client/src/lib/nudge.ts)
  nudgeDesktop: boolean;
  mentions: boolean; // avisar quando alguém mencionar você
  mentionDesktop: boolean;
  /** som de mensagem (Gota) e de menção (Acorde) */
  chatSound: boolean;
  /** volume desses dois sons, de 0 a 100 */
  volume: number;
  /** app do Windows: com o Concord minimizado/atrás, o aviso aparece por cima de tudo (senão, notificação do Windows) */
  overlay: boolean;
}

export const DEFAULT_NOTIFY: NotifySettings = {
  nudges: true,
  shake: true,
  sound: true,
  nudgeDesktop: true,
  mentions: true,
  mentionDesktop: true,
  chatSound: true,
  volume: 60,
  overlay: true,
};

/** Nível de aviso de um servidor ou canal (ver server/src/unreads.ts). null = herda (canal → servidor → "só menções"). */
export type NotifyLevel = 'all' | 'mentions' | 'none';

export interface UserSettings {
  theme?: Partial<ThemeSettings>;
  status?: PresenceStatus;
  customStatus?: string;
  /** mostrar o jogo/música detectados pelo app desktop */
  shareActivity?: boolean;
  /** atalhos personalizados (ação → "Ctrl+Shift+M") */
  shortcuts?: Record<string, string>;
  /** no app desktop, silenciar/ensurdecer funcionam com o app em segundo plano */
  globalShortcuts?: boolean;
  notifications?: Partial<NotifySettings>;
  mutedNudges?: string[];
  /** animações: sempre ligadas (padrão), seguir o sistema ou reduzidas */
  motion?: 'full' | 'system' | 'reduce';
  /** código compartilhado da sala */
  clips?: { receive?: boolean; autoCopy?: boolean };
  /** já viu o tutorial de boas-vindas (ele reaparece em "Configurações → Conta" a qualquer momento) */
  onboarded?: boolean;
  /** última edição de Novidades vista (id AAAA-MM-DD, ver releases/) */
  lastSeenRelease?: string;
  /** clicou "Depois eu vejo" no aviso do e-mail de recuperação: não mostra mais */
  emailPromptDismissed?: boolean;
  /** já viu o aviso de que virou Mecenas */
  mecenasSeen?: boolean;
  /** servidores fixados no topo, na ordem escolhida (os outros ficam na gaveta) */
  pinnedServers?: string[];
  /** botões favoritos do deck do celular (sons, reações, Mecenato) */
  deckFavorites?: string[];
  /** como o boneco aparece na Praça do servidor (ver shared/plaza.ts) */
  plazaAvatar?: PlazaAvatar;
}

export interface Me extends User {
  settings: UserSettings & Record<string, unknown>;
  hasRecoveryCode?: boolean;
  googleLinked?: boolean;
  discordLinked?: boolean;
  hasPassword?: boolean;
  /** verificação em duas etapas (app autenticador) ligada */
  twoFactor?: boolean;
  /** códigos de backup do 2FA que ainda não foram usados */
  backupCodesLeft?: number;
  /** e-mail de recuperação confirmado */
  email?: string | null;
  /** e-mail esperando o clique no link de confirmação */
  emailPending?: string | null;
  /** pode conceder/revogar o selo de verificado em qualquer servidor ou pessoa */
  isAuthority?: boolean;
  /** está em ADMIN_USERS: entra no portal da equipe (/admin) */
  isAdmin?: boolean;
  /** conta com senha nesta instalação, que exige e-mail: sem `email` confirmado, o app pede antes de liberar o resto */
  emailRequired?: boolean;
  /** página do perfil: contas conectadas e o que esta instalação oferece */
  steamLinked?: boolean;
  integrations?: { steam: boolean };
  /** é o Mecenas de um contrato agora: o cargo e sobre quem tem os poderes (o selo público é `mecenas`) */
  mecenasPowers?: { title: string; contractId: string; target: { id: string; username: string; displayName: string } } | null;
  /** data de nascimento informada ("AAAA-MM-DD"); só a própria pessoa recebe */
  birthDate?: string | null;
  /** faixa de idade (ver shared/age.ts); null = ainda não informou */
  ageBand?: 'adult' | 'minor' | null;
  /** conta de antes da regra de idade: o app pede a data toda vez que abre */
  birthDateRequired?: boolean;
  /** responsável (quem tem menos de 16, para os servidores baixinho): e-mail mascarado e se já autorizou */
  guardian?: { email: string; confirmed: boolean } | null;
  /** total já apoiado (centavos): decide os acabamentos liberados */
  supportTotal?: number;
  /** acabamento escolhido para o perfil (null = escondido ou ainda não apoiou) */
  supportTier?: SupporterTier | null;
}

export interface NudgeEvent {
  from: User & { nickname: string | null };
  serverId: string;
  serverName: string;
  channelId: string | null;
  at: number;
  /** mensagem opcional digitada por quem chamou a atenção, junto da tremida (sem opção de copiar) */
  message?: string;
}

export interface ThemeSettings {
  preset: string;
  accent: string | null;
  background: { url: string | null; blur: number; dim: number };
  scale: number;
  customCss: string;
}

export interface ServerSummary {
  id: string;
  name: string;
  ownerId: string;
  iconColor: string;
  iconUrl: string | null;
  verified?: boolean;
  /** o servidor tem a Praça (só vem na lista de servidores da pessoa) */
  plaza?: boolean;
  /** o servidor tem os clipes (para as notas de Novidades dos clipes) */
  highlights?: boolean;
  /** o servidor tem a sala de estudo (para as notas de Novidades dela) */
  study?: boolean;
  /** público: aparece em "Descobrir" e qualquer um entra sem convite */
  public?: boolean;
  /** trazido do Discord (quem chega entrando com o Discord recebe os cargos de lá) */
  fromDiscord?: boolean;
  /** servidor baixinho: só adolescentes de 13 a 17, sem câmera (ver server/src/kids.ts) */
  kids?: boolean;
  /** descrição curta (mostrada em "Descobrir") */
  description?: string;
  /** sala AFK: para onde vai quem fica parado numa call (null = desligado) e depois de quantos minutos */
  afkChannelId?: string | null;
  afkTimeout?: number;
}

export interface Role {
  id: string;
  name: string;
  color: string | null;
  permissions: number;
  position: number;
  isDefault: boolean;
  hoist: boolean;
}

export interface Channel {
  id: string;
  name: string;
  type: 'text' | 'voice' | 'forum' | 'study';
  topic: string;
  position: number;
  /** categoria da barra lateral (null = fora de qualquer categoria) */
  categoryId: string | null;
  userLimit: number;
  /** sala de voz em modo apresentação (palco) */
  stage?: boolean;
  overwrites: Overwrite[];
  permissions: number;
  /** modo gravação ligado (salas de voz do servidor da equipe) */
  recording?: { until: number; effects?: Record<string, { effect: string; until: number | null }> } | null;
  /** quem vê pode ligar o modo gravação e usar o painel de direção */
  canRecord?: boolean;
  /** exigências de confiança do servidor/canal que a pessoa não alcança aqui (ver shared/trust.ts) */
  trustBlock?: Partial<Record<'speak' | 'stream', TrustRequirement>>;
}

/** Categoria de canais: só organiza a barra lateral (as permissões ficam em cada canal). */
export interface Category {
  id: string;
  name: string;
  position: number;
}

export interface Member extends User {
  nickname: string | null;
  joinedAt: number;
  roleIds: string[];
  /** chegou do servidor do Discord de onde este foi trazido (selo "veio do Discord") */
  fromDiscord?: boolean;
}

/** Nome exibido no servidor: apelido, se houver. */
export const memberName = (m: { nickname?: string | null; displayName: string }) => m.nickname || m.displayName;

export interface VoiceState {
  userId: string;
  serverId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
  streaming: boolean;
  camera: boolean;
  serverMuted: boolean;
  /** ensurdecido pelo Mecenas (não ouve ninguém) */
  serverDeafened?: boolean;
  /** gravando a sala no próprio aparelho (selo "Gravando" para todos) */
  recording?: boolean;
  /** replay ligado: guarda os últimos 2 min da sala no aparelho para salvar clipes (selo para todos) */
  replay?: boolean;
  /** papel no palco: 'host' modera, 'speaker' foi chamado, 'audience' só ouve; null numa sala comum */
  stage?: 'host' | 'speaker' | 'audience' | null;
  /** na plateia, pedindo a vez */
  hand?: boolean;
  /** câmera do celular ligada no lugar da do computador */
  phoneCamera?: boolean;
}

// ---- Contratos de Mecenato (ver server/src/contracts.ts e shared/contracts.ts)

export interface ContractUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  avatarColor: string;
}

export interface ShieldView {
  active: boolean;
  /** saldo agora (desconta o tempo ligado) */
  balanceMs: number;
  maxMs: number;
  activeSince: number | null;
  /** com ele ligado, quando o saldo acaba */
  runsOutAt: number | null;
  /** até quando não dá para ligar de novo (null: liberado) */
  cooldownUntil: number | null;
  depletedAt: number | null;
  /** zerou: quando as 3 h voltam */
  restoresAt: number | null;
}

export interface ContractEvent {
  id: number;
  type: string;
  userId: string | null;
  actorId: string | null;
  data: Record<string, unknown> | null;
  at: number;
}

export type ContractStatus = 'pending' | 'active' | 'ended';

export interface ContractBrief {
  id: string;
  status: ContractStatus;
  /** renovação do contrato antigo (o par fixo de antes) */
  renewal: boolean;
  creator: ContractUser;
  invitee: ContractUser;
  durationMs: number;
  cooldownMs: number;
  tieClause: boolean;
  createdAt: number;
  inviteExpiresAt: number;
  startedAt: number | null;
  endsAt: number | null;
  endedAt: number | null;
  endReason: string | null;
  endedBy: string | null;
  leaderId: string | null;
}

export interface Contract extends ContractBrief {
  tie: boolean;
  /** quem tem os poderes agora (os dois no empate com a cláusula) */
  holders: string[];
  /** apoio confirmado de cada um desde que o contrato começou (decide o Mecenas) */
  totals: Record<string, number>;
  accepted: Record<string, number | null>;
  shields: Record<string, ShieldView> | null;
  /** apoio dos dois desde que o contrato começou (base da multa) */
  contributedCents: number;
  fineEstimateCents: number | null;
  /** contrato de cortesia (liberado pela equipe): empate ligado e sem multa */
  courtesy?: boolean;
  /** quem está com a foto escolhida pelo Mecenas */
  avatarOverrides: string[];
  /** efeito surpresa agendado (só para quem agendou) */
  pendingFx: { effect: string; durationMs: number } | null;
  /** onde a outra pessoa está em chamada (se for num servidor seu) */
  otherVoice: { serverId: string; channelId: string; muted: boolean; deafened: boolean; serverMuted: boolean; serverDeafened: boolean } | null;
  /** onde os poderes podem acontecer: servidores do contrato em que os dois estão */
  mutualServers: { id: string; name: string }[];
  /** servidores escolhidos por quem propôs (null = contrato antigo: todos em comum, menos o oficial) */
  servers: ContractServer[] | null;
  endNote: string | null;
  events: ContractEvent[];
}

export interface ContractServer {
  id: string;
  name: string;
  iconUrl: string | null;
  iconColor: string | null;
}

export interface ContractFine {
  id: string;
  contractId: string;
  userId: string;
  amountCents: number;
  baseCents: number;
  status: 'open' | 'paid' | 'waived' | 'cancelled';
  createdAt: number;
  resolvedAt: number | null;
  note: string | null;
}

export interface ContractsMe {
  current: Contract | null;
  history: ContractBrief[];
  shield: ShieldView;
  fines: ContractFine[];
  supportTotalCents: number;
  /** servidores da pessoa onde um contrato pode valer (o oficial nunca entra) */
  eligibleServers: ContractServer[];
  /** liberado pela equipe para o Mecenato sem apoio */
  courtesy?: boolean;
}

/** Jam do Spotify fixada numa sala de voz (ver server/src/realtime.ts). */
export interface Jam {
  channelId: string;
  /** link completo da Jam (open.spotify.com/socialsession/...) */
  url: string;
  /** o link como a pessoa colou (pode ser o curto do celular, spotify.link/...) */
  sourceUrl: string;
  hostId: string;
  startedAt: number;
}

export interface ServerDetail {
  server: ServerSummary;
  permissions: number;
  highestPosition: number;
  roles: Role[];
  categories?: Category[];
  channels: Channel[];
  members: Member[];
  voiceStates: VoiceState[];
  jams?: Jam[];
  /** gravar a sala está liberado neste servidor (enquanto a gravação está em teste na produção) */
  recording?: boolean;
  /** clipes do servidor (replay + feed) liberados aqui */
  highlights?: boolean;
  /** Praça do servidor liberada aqui (null = não), com quantas pessoas estão nela agora */
  plaza?: { count: number } | null;
  /** sala de estudo liberada aqui (dá para criar canais do tipo 'study') */
  study?: boolean;
  /** servidor trazido do Discord e a pessoa ainda não trouxe os cargos de lá (faixa "Trazer meus cargos") */
  discordClaim?: boolean;
  online: string[];
}

export type GameData =
  | { type: 'roulette'; items: string[]; result: number; turns: number }
  | { type: 'dice'; sides: number; count: number; rolls: number[] }
  | { type: 'coin'; result: 'cara' | 'coroa' };

/** Figurinha mandada no chat: guarda o endereço, então continua aparecendo mesmo se o pack for apagado. */
export interface StickerMessageData {
  /** figurinha do Concord (a arte dos stickers prontos): sem pack nem arquivo */
  preset?: string;
  stickerId?: string;
  packId?: string;
  packName: string;
  url?: string;
}

/** Pack de figurinhas do chat, na biblioteca da pessoa. */
export interface StickerPack {
  id: string;
  name: string;
  author: string;
  /** foi a pessoa que importou (só ela edita) */
  mine: boolean;
  stickers: { id: string; url: string }[];
}

/** Arquivo anexado a uma mensagem. */
export interface Attachment {
  id: string;
  name: string;
  size: number;
  url: string;
  image: boolean;
  /** saiu pelo prazo ou pela cota do servidor: a mensagem fica, sem o arquivo */
  expired?: boolean;
}

export interface Message {
  id: string;
  /** id do canal, ou da conversa privada nas DMs */
  channelId: string;
  content: string;
  kind?: 'text' | 'game' | 'clip' | 'sticker';
  /** jogo (kind "game"), figurinha (kind "sticker") ou cartões de webhook (texto vindo de outro app) */
  data?: GameData | StickerMessageData | WebhookMessageData | null;
  attachments?: Attachment[];
  createdAt: number;
  editedAt: number | null;
  author: User;
  /** mensagem que esta responde (prévia), ou null */
  replyTo?: ReplyPreview | null;
  /** resposta numa thread: a mensagem que abriu a thread */
  threadId?: string | null;
  /** resposta de thread que também apareceu no canal ("também enviar para o canal") */
  alsoChannel?: boolean;
  /** na mensagem que abriu uma thread: o resumo dela */
  thread?: ThreadMeta | null;
}

/** Resumo de uma thread (ver server/src/threads.ts). */
export interface ThreadMeta {
  id: string;
  replyCount: number;
  lastReplyAt: number | null;
  status: 'open' | 'resolved';
  resolvedBy: string | null;
  resolvedAt: number | null;
  /** fotos do resumo: até 3 pessoas que responderam, a mais recente primeiro */
  participants?: { id: string; displayName: string; avatarUrl: string | null; avatarColor: string }[];
}

/** Cartão de uma mensagem de webhook (o "embed" do Discord). Ver server/src/webhooks.ts. */
export interface WebhookEmbed {
  title?: string;
  url?: string;
  description?: string;
  /** cor da faixa lateral, 0xRRGGBB */
  color?: number;
  author?: string;
  fields?: { name: string; value: string; inline: boolean }[];
  footer?: string;
  timestamp?: number;
}

export interface WebhookMessageData {
  /** nome que o app mandou para esta mensagem (troca o nome do webhook só nela) */
  webhook: { name?: string };
  embeds?: WebhookEmbed[];
}

/** Webhook de um canal, como aparece nas configurações (o token só vem ao criar ou trocar). */
export interface Webhook {
  id: string;
  channelId: string;
  name: string;
  avatarUrl: string | null;
  avatarColor: string;
  createdAt: number;
  lastUsedAt: number | null;
  creator: { id: string; displayName: string } | null;
}

/** Como eu vejo a pessoa: amigo, pedido que eu mandei, pedido que recebi, ou bloqueada por mim. */
export type RelationType = 'friend' | 'outgoing' | 'incoming' | 'blocked';

export interface Relationship {
  user: User;
  type: RelationType;
  since: number;
}

/** Prévia da mensagem respondida. `deleted`: a original foi apagada. */
export type ReplyPreview =
  | { id: string; deleted: true }
  | { id: string; deleted?: undefined; authorId: string; authorName: string; content: string; kind: string; hasAttachments: boolean };

/** Conversa privada (DM). */
export interface DirectChannel {
  id: string;
  user: User;
  lastMessage: Message | null;
  lastMessageAt: number;
  unread: number;
}

export interface Invite {
  code: string;
  serverId: string;
  creatorId: string;
  creatorName?: string;
  uses: number;
  maxUses: number;
  expiresAt: number | null;
  createdAt: number;
}

/** Quem está banido de um servidor (aba Banidos das configurações). */
export interface ServerBan {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  reason: string | null;
  bannedBy: string | null;
  createdAt: number;
}

export interface InvitePreview {
  code: string;
  server: ServerSummary;
  memberCount: number;
  alreadyMember: boolean;
  /** servidor trazido do Discord: entrar com o Discord traz os cargos de lá */
  discordRoles?: boolean;
}

/** Cargos que a pessoa trouxe do Discord ao entrar (os que mandam no servidor esperam o dono). */
export interface CarriedRoles {
  granted: string[];
  pending: string[];
}

/** Post de um canal de fórum. Na lista vem `excerpt`; aberto, vem `content` e as respostas. */
export interface ForumPost {
  id: string;
  channelId: string;
  title: string;
  excerpt?: string;
  content?: string;
  tag: string;
  status: string;
  pinned: boolean;
  locked: boolean;
  voteCount: number;
  replyCount: number;
  voted: boolean;
  createdAt: number;
  editedAt: number | null;
  lastActivityAt: number;
  author: User;
  replies?: ForumReply[];
}

export interface ForumReply {
  id: string;
  postId: string;
  content: string;
  createdAt: number;
  editedAt: number | null;
  author: User;
}

// ---- Clipes do servidor (ver server/src/highlights.ts)

export interface Highlight {
  id: string;
  serverId: string;
  title: string;
  url: string;
  durationMs: number;
  width: number;
  height: number;
  likeCount: number;
  commentCount: number;
  liked: boolean;
  createdAt: number;
  author: User;
}

export interface HighlightComment {
  id: string;
  clipId: string;
  content: string;
  createdAt: number;
  author: User;
}
