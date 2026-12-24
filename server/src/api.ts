import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import express, { Router } from 'express';
import { ALL_PERMISSIONS, DEFAULT_EVERYONE, DEFAULT_MODERATOR, P, has } from '../../shared/permissions.ts';
import { CHANNEL_NAME_MAX } from '../../shared/channels.ts';
import {
  channelOverwrites,
  channelPermissions,
  everyoneRole,
  getChannel,
  getVoiceChannel,
  getRole,
  getServer,
  highestPosition,
  isInstanceAuthority,
  isMember,
  memberRoles,
  outranks,
  requireChannelPerm,
  requireMember,
  requireServerPerm,
  serverPermissions,
} from './access.ts';
import {
  QUARANTINE_MINUTES,
  SENSITIVITIES,
  antispamSettings,
  checkMessage,
  expiredQuarantines,
  forgetRecent,
  isQuarantined,
  quarantine,
  quarantineList,
  release,
  saveAntispamSettings,
  type Sensitivity,
} from './antispam.ts';
import { config } from './config.ts';
import {
  all,
  foldText,
  get,
  run,
  tx,
  type CategoryRow,
  type ChannelRow,
  type CustomStickerRow,
  type AttachmentRow,
  type DmChannelRow,
  type EmailTokenRow,
  type PlacedStickerRow,
  type PatchDropRow,
  type ServerPatchRow,
  type InviteRow,
  type MessageRow,
  type RoleRow,
  type ServerRow,
  type SoundRow,
  type UserRow,
} from './db.ts';
import { HttpError, SESSION_DAYS, color, fail, hashBotToken, humansOnly, int, optStr, requireAuth, sessionToken, signToken, str, uid, verifyToken } from './http.ts';
import { TrackSource, createPhoneCamToken, createVoiceToken, muteTracks, removeFromRoom } from './livekit.ts';
import { phoneCamIdentity } from '../../shared/phoneCamera.ts';
import { cleanFileName, detectImage, removeUpload, saveAttachment, saveImage, saveSound } from './uploads.ts';
import { allowAttempt, clientIp, limiter, loginWaitMinutes, normalize as normalizeCode, recordLoginFailure, rotateRecoveryCode } from './recovery.ts';
import { isEmail, mailEnabled, maskEmail, sendEmailChanged, sendPasswordChanged, sendResetEmail, sendSignupCode, sendVerifyEmail } from './mail.ts';
import { EMAIL_PROVIDER_NAMES, emailDomainAllowed, emailKey } from '../../shared/email.ts';
import { SIGNUP_LIMITED, SIGNUP_TRIES, captchaSiteKey, emailRequired, requireCaptcha, signupAllowed, signupCreated, signupTryAllowed } from './signupGuard.ts';
import { playGame } from './games.ts';
import { isAdmin, kickEverywhere, registerAdminRoutes } from './admin.ts';
import { recordingOf, registerDirectorRoutes } from './director.ts';
import { integrationsStatus, registerIntegrationRoutes, registerPublicIntegrationRoutes } from './integrations.ts';
import {
  contractAvatarsIn,
  mecenasBadge,
  mecenasDeafen,
  mecenasDisconnect,
  mecenasMute,
  mecenasNickname,
  mecenasOfMe,
  mecenasPower,
  registerContractRoutes,
  setContractHooks,
  type MecenasPower,
} from './contracts.ts';
import { registerClientErrorRoutes } from './clientErrors.ts';
import { registerCspReportRoutes } from './security.ts';
import { registerDiagnosticRoutes } from './diagnostics.ts';
import { registerFeedbackRoutes } from './feedback.ts';
import { registerServiceApiRoutes } from './serviceApi.ts';
import { registerOAuthAppRoutes } from './oauth.ts';
import { signFileUrl } from './fileLinks.ts';
import { registerForumRoutes } from './forum.ts';
import { dropStudyChannel, registerStudyRoutes, studyEnabled } from './study.ts';
import { dropStudyShelf, registerBoardRoutes } from './studyBoard.ts';
import { registerNotebookRoutes } from './studyNotebooks.ts';
import { highlightsEnabled, registerHighlightRoutes, removeClipComment } from './highlights.ts';
import { allLevelUsers, effectiveLevel, markRead, recordMentions, registerUnreadRoutes } from './unreads.ts';
import { absoluteUrl, pushPreview, pushTo, registerPushRoutes } from './push.ts';
import { onReply, recount, registerThreadRoutes, threadJson, threadRoot } from './threads.ts';
import { registerPublicWebhookRoutes, registerWebhookRoutes, type WebhookFile } from './webhooks.ts';
import { areFriends, blockedBetween, mutualFriends, registerFriendRoutes, relationOf } from './friends.ts';
import { isProtected, strangersMayTalk } from './age.ts';
import { guardianJson, isKidsServer, kidsProblem, notifyGuardianJoin, recordingBlocked, registerGuardianPublicRoutes, registerKidsRoutes, requireAdultForProfileImage, requireKidsJoin, requireKidsText, requireKidsTextAlways, requireMinorDmText, requireNoUploadsInKids } from './kids.ts';
import { AVATAR_PRESETS, KIDS_STICKERS, avatarPresetUrl } from '../../shared/cosmetics.ts';
import { RETENTION_CHOICES, bytesOf, leavingOrder, makeRoom, removeStoredFile, serverFiles, setAttachmentGoneHandler, startStorageCycle, summarize, type StoredFile } from './storage.ts';
import { MIN_AGE, UNDERAGE_MESSAGE, ageBand, ageOn, parseBirthDate } from '../../shared/age.ts';
import { STICKER_MESSAGE_TEXT, registerStickerPackRoutes, stickerMessageData } from './stickerPacks.ts';
import { registerSupportRoutes, registerSupportWebhook, setSupportHooks, supportPublicConfig, supporterJson } from './support.ts';
import * as discord from './discord.ts';
import * as discordImport from './discordImport.ts';
import * as discordRoles from './discordRoles.ts';
import * as google from './google.ts';
import * as oauth from './oauthLogin.ts';
import * as twoFactor from './twoFactor.ts';
import { registerReportRoutes } from './reports.ts';
import { forgetChannelRules, invalidateTrust, requireJoinTrust, trustMask, unmetRequirements } from './trust.ts';
import { registerTrustRoutes } from './trustRoutes.ts';
import { audit, change, listChange, permChange, registerAuditRoutes, userName, userTarget } from './audit.ts';
import { STAGING_BLOCKED, stagingAllows } from './staging.ts';
import { inPlaza, plazaCount, plazaEnabled, saveFloors, savePlace, saveRoom } from './plaza.ts';
import { isPlaceScene, lobbyRoom } from '../../shared/plaza.ts';
import {
  ART_OFFSET,
  ART_SCALE,
  FRAMES,
  MAX_CUSTOM_STICKERS,
  MAX_PATCHES,
  MAX_PLACED_STICKERS,
  PATCH_SHAPES,
  PRESET_STICKERS,
  STICKER_FINISHES,
  type FrameId,
  type Patch,
} from '../../shared/cosmetics.ts';
import {
  dropVoice,
  emitToChannel,
  emitToServer,
  emitToUser,
  getVoiceState,
  isServerMuted,
  isServerDeafened,
  joinServerRoom,
  leaveServerRoom,
  onlineUserIds,
  revokeSockets,
  endSessionSockets,
  serverChanged,
  setServerMute,
  voiceStatesFor,
  getJam,
  jamsFor,
  setJam,
  broadcastStatus,
  isVisiblyOnline,
  visibleOnlineIds,
  resyncServerVoice,
  stageChanged,
  stagePerms,
  phoneCamJoined,
} from './realtime.ts';

export const api = Router();

/** Nome fixo do instalador publicado pelo CI em <dados>/downloads. */
const DESKTOP_INSTALLER = 'Concord-Setup.exe';

const PALETTE = ['#5865f2', '#3ba55c', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#e67e22', '#00b0f4'];
const pickColor = () => PALETTE[Math.floor(Math.random() * PALETTE.length)];
const now = () => Date.now();

type PublicUser = Pick<
  UserRow,
  | 'id'
  | 'username'
  | 'display_name'
  | 'avatar_color'
  | 'avatar_url'
  | 'banner_color'
  | 'bio'
  | 'banner_url'
  | 'is_bot'
  | 'is_webhook'
  | 'profile_style'
  | 'verified'
>;

interface ProfileStyle {
  frame?: FrameId | null;
  cardBg?: string | null;
  patches?: Patch[];
  /** página do perfil (aberta ao clicar em alguém): fundo, escurecimento, cor, colunas e vitrines */
  page?: ProfilePage;
}

const SHOWCASES = ['playing', 'steam', 'patches', 'servers'] as const;
type Showcase = (typeof SHOWCASES)[number];
interface ProfilePage {
  bg?: string | null;
  /** quanto o fundo escurece para ler o texto, 0 a 80 (%) */
  dim?: number;
  accent?: string | null;
  /** seções ligadas (as que não estão aqui ficam escondidas) */
  showcases?: Showcase[];
  /** jogos em destaque, pelo appid da Steam, na ordem: o primeiro é o favorito (até 5) */
  featured?: number[];
  /** sem fundo próprio, usa a arte larga de um jogo como capa da página */
  favoriteAsBg?: boolean;
  /** qual jogo (appid): sem escolher, usa o primeiro dos jogos em destaque */
  coverGame?: number | null;
}
const MAX_FEATURED = 5;

const pageJson = (p: ProfilePage | undefined) => ({
  bgUrl: p?.bg ?? null,
  dim: typeof p?.dim === 'number' ? p.dim : 25,
  accent: p?.accent ?? null,
  showcases: Array.isArray(p?.showcases) ? p.showcases.filter((s) => (SHOWCASES as readonly string[]).includes(s)) : [...SHOWCASES],
  featured: Array.isArray(p?.featured) ? p.featured.slice(0, MAX_FEATURED) : [],
  favoriteAsBg: p?.favoriteAsBg !== false,
  coverGame: typeof p?.coverGame === 'number' ? p.coverGame : null,
});

function parseStyle(raw: string | null | undefined): ProfileStyle {
  try {
    const v = JSON.parse(raw || '{}') as ProfileStyle;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

const styleJson = (st: ProfileStyle) => ({
  frame: st.frame && (FRAMES as readonly string[]).includes(st.frame) ? st.frame : null,
  cardBgUrl: st.cardBg ?? null,
  patches: Array.isArray(st.patches) ? st.patches : [],
});

const userJson = (u: PublicUser) => ({
  ...styleJson(parseStyle(u.profile_style)),
  // patch de apoiador (só o servidor grava; ver support.ts)
  supporter: supporterJson(u.profile_style),
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  avatarColor: u.avatar_color,
  avatarUrl: u.avatar_url,
  bannerColor: u.banner_color,
  bio: u.bio,
  bannerUrl: u.banner_url,
  bot: !!u.is_bot,
  // mensagem de webhook: o app não abre perfil nem oferece DM (a conta não é de ninguém)
  ...(u.is_webhook ? { webhook: true } : {}),
  verified: !!u.verified,
  // cargo de Mecenas: quem é, e quem tem um (ver contracts.ts)
  ...mecenasBadge(u.id),
});

/** Autor de mensagem: sem os patches (só aparecem no cartão do perfil). */
const authorJson = (u: PublicUser) => {
  const { patches: _patches, ...rest } = userJson(u);
  return rest;
};

/** Dados do próprio usuário: inclui as preferências (tema etc.), que só ele vê. */
const meJson = (u: UserRow) => {
  let settings: unknown = {};
  try {
    settings = JSON.parse(u.settings || '{}');
  } catch {
    // ignorado
  }
  return {
    ...userJson(u),
    settings,
    hasRecoveryCode: !!u.recovery_hash,
    // idade (ver shared/age.ts): a data só a própria pessoa vê; sem ela, o app pede toda vez que abre
    birthDate: u.birth_date ?? null,
    ageBand: u.is_bot ? null : ageBand(u.birth_date),
    birthDateRequired: !u.is_bot && !u.birth_date,
    // responsável de quem tem menos de 16 (ver kids.ts): o e-mail mascarado e se já autorizou
    guardian: guardianJson(u),
    googleLinked: !!u.google_sub,
    discordLinked: !!u.discord_id,
    hasPassword: !!u.password_hash,
    twoFactor: !!u.totp_enabled,
    backupCodesLeft: twoFactor.backupCodesLeft(u),
    // e-mail de recuperação: só o confirmado fica na conta; o pendente espera o clique no link
    email: u.email ?? null,
    emailPending:
      get<{ email: string }>("SELECT email FROM email_tokens WHERE user_id = ? AND kind = 'verify' AND expires_at > ?", u.id, now())?.email ?? null,
    // pode conceder o selo de verificado em qualquer servidor/pessoa (ver access.ts#isInstanceAuthority)
    isAuthority: isInstanceAuthority(u.id),
    // entra no portal da equipe (/admin, ver admin.ts)
    isAdmin: isAdmin(u.id),
    // conta com senha sem e-mail confirmado (de antes da regra): o app pede o e-mail antes de liberar o resto
    emailRequired: emailRequired() && !hasExternalLogin(u) && !u.is_bot,
    // é o Mecenas de um contrato agora: o cargo e sobre quem tem os poderes
    mecenasPowers: mecenasOfMe(u.id),
    // página do perfil: contas conectadas e o que esta instalação oferece
    steamLinked: !!u.steam_id,
    integrations: integrationsStatus(),
    // apoio: o total decide quais acabamentos estão liberados; supportTier é o escolhido (null = escondido)
    supportTotal: u.support_total_cents ?? 0,
    supportTier: (() => {
      try {
        return (JSON.parse(u.profile_style || '{}') as { supporter?: { tier?: string | null } }).supporter?.tier ?? null;
      } catch {
        return null;
      }
    })(),
  };
};

/** Sala AFK: o tempo parado mínimo e máximo que o dono pode escolher (em minutos). */
const AFK_MIN_MINUTES = 10;
const AFK_MAX_MINUTES = 120;

const serverJson = (s: ServerRow) => ({
  id: s.id,
  name: s.name,
  ownerId: s.owner_id,
  iconColor: s.icon_color,
  iconUrl: s.icon_url,
  verified: !!s.verified,
  public: !!s.public,
  description: s.description ?? '',
  // sala AFK: para onde vai quem fica parado numa call, e depois de quantos minutos (null = desligado)
  afkChannelId: s.afk_channel_id ?? null,
  afkTimeout: s.afk_timeout ?? 15,
  // servidor baixinho: só adolescentes de 13 a 17, sem câmera (ver kids.ts)
  ...(s.kids ? { kids: true } : {}),
  // trazido do Discord: os ajustes mostram os cargos que esperam o dono confirmar
  ...(discordRoles.importInfo(s.id) ? { fromDiscord: true } : {}),
});

const roleJson = (r: RoleRow) => ({
  id: r.id,
  name: r.name,
  color: r.color,
  permissions: r.permissions,
  position: r.position,
  isDefault: !!r.is_default,
  hoist: !!r.hoist,
});

/** A mensagem respondida vem junto (LEFT JOIN): r_* são dela e do autor dela; null = foi apagada. */
interface ReplyColumns {
  r_id?: string | null;
  r_content?: string | null;
  r_kind?: string | null;
  r_attachments?: string | null;
  r_author_id?: string | null;
  r_author_name?: string | null;
}
type ThreadColumns = { t_count: number | null; t_last: number | null; t_status: 'open' | 'resolved' | null; t_by: string | null; t_at: number | null };
type MessageWithAuthor = MessageRow & Omit<PublicUser, 'id'> & ReplyColumns & Partial<ThreadColumns>;
const parseData = (raw: string | null) => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

const messageJson = (m: MessageWithAuthor) => ({
  id: m.id,
  channelId: m.channel_id,
  content: m.content,
  kind: m.kind ?? 'text',
  data: parseData(m.data),
  attachments: ((parseData(m.attachments ?? null) as AttachmentJson[] | null) ?? []).map(attachmentOut),
  createdAt: m.created_at,
  editedAt: m.edited_at,
  author: authorJson({ ...m, id: m.author_id }),
  replyTo: replyJson(m),
  // resposta numa thread (a mensagem que abriu a thread) e, na mensagem que abriu, o resumo da thread
  threadId: m.thread_id ?? null,
  alsoChannel: !!m.also_channel,
  thread:
    m.t_count !== undefined && m.t_count !== null
      ? threadJson({ id: m.id, reply_count: m.t_count, last_reply_at: m.t_last ?? null, status: m.t_status ?? 'open', resolved_by: m.t_by ?? null, resolved_at: m.t_at ?? null })
      : null,
});

/** Prévia da mensagem respondida (só o começo do texto). */
function replyJson(m: MessageWithAuthor) {
  if (!m.reply_to) return null;
  if (!m.r_id) return { id: m.reply_to, deleted: true as const };
  return {
    id: m.r_id,
    authorId: m.r_author_id!,
    authorName: m.r_author_name!,
    content: (m.r_content ?? '').slice(0, 200),
    kind: m.r_kind ?? 'text',
    hasAttachments: !!m.r_attachments && m.r_attachments !== '[]',
  };
}

const REPLY_COLUMNS = `r.id AS r_id, r.content AS r_content, r.kind AS r_kind, r.attachments AS r_attachments,
  ru.id AS r_author_id, ru.display_name AS r_author_name`;

const MESSAGE_SELECT = `SELECT m.*, u.username, u.display_name, u.avatar_color, u.avatar_url, u.banner_color, u.bio, u.banner_url, u.is_bot, u.is_webhook, u.profile_style,
  ${REPLY_COLUMNS}
  , t.reply_count AS t_count, t.last_reply_at AS t_last, t.status AS t_status, t.resolved_by AS t_by, t.resolved_at AS t_at
  FROM messages m JOIN users u ON u.id = m.author_id
  LEFT JOIN messages r ON r.id = m.reply_to LEFT JOIN users ru ON ru.id = r.author_id
  LEFT JOIN threads t ON t.id = m.id`;

/** Id da mensagem respondida, conferindo que ela é da mesma conversa (senão, 400). */
function replyTarget(raw: unknown, table: 'messages' | 'dm_messages', column: 'channel_id' | 'dm_id', parentId: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = str(raw, 'resposta', 1, 64);
  if (!get(`SELECT 1 FROM ${table} WHERE id = ? AND ${column} = ?`, id, parentId)) fail(400, 'A mensagem que você está respondendo não existe mais');
  return id;
}

// ============================================================ Auth

api.get('/config', (_req, res) => {
  const installer = join(config.downloadsDir, DESKTOP_INSTALLER);
  res.json({
    allowRegistration: config.allowRegistration,
    desktopDownload: existsSync(installer) ? `/downloads/${DESKTOP_INSTALLER}` : null,
    communityInvite: config.communityInvite || null,
    googleLogin: google.googleEnabled(),
    discordLogin: discord.discordEnabled(),
    discordImport: discordImport.importEnabled(),
    emailRecovery: mailEnabled(),
    // cadastro com senha pede e-mail (com código) e, se configurado, o captcha da Cloudflare
    emailRequired: emailRequired(),
    captchaSiteKey: captchaSiteKey(),
    // seção "apoie" da landing page
    support: supportPublicConfig(),
  });
});

// ---- E-mail de recuperação (links de uso único) ----

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const mailError = (err: unknown) => console.error('[e-mail]', (err as Error).message);

/** Cria o link (guarda só o hash). Só o último link de cada tipo vale. */
function newEmailToken(userId: string, kind: EmailTokenRow['kind'], email: string, ttl: number) {
  run('DELETE FROM email_tokens WHERE expires_at < ? OR (user_id = ? AND kind = ?)', now(), userId, kind);
  const token = randomBytes(32).toString('base64url');
  run('INSERT INTO email_tokens (token_hash, user_id, kind, email, expires_at) VALUES (?, ?, ?, ?, ?)', hashToken(token), userId, kind, email, now() + ttl);
  return token;
}

/** Usa o link: vale uma vez só. */
function takeEmailToken(token: string, kind: EmailTokenRow['kind']): EmailTokenRow | null {
  const row = get<EmailTokenRow>('SELECT * FROM email_tokens WHERE token_hash = ? AND kind = ?', hashToken(token), kind);
  if (!row) return null;
  run('DELETE FROM email_tokens WHERE token_hash = ?', row.token_hash);
  return row.expires_at > now() ? row : null;
}

/** Troca a senha: sobe a versão do token (os outros aparelhos saem da conta) e avisa por e-mail. */
async function setPassword(user: UserRow, password: string, keepSocketId?: string) {
  run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', await bcrypt.hash(password, 10), user.id);
  void revokeSockets(user.id, keepSocketId);
  if (user.email && mailEnabled()) sendPasswordChanged(user.email, user.username).catch(mailError);
}

/**
 * Conta sem senha (criada pelo Google) não tem o que digitar para provar que quem pede é a dona. Sem isto, quem
 * pegasse uma sessão aberta dela criava uma senha, desconectava o Google e ficava com a conta. O que vale então
 * é a sessão ter acabado de nascer de um login: nessas contas só se entra pelo Google, então sessão nova quer
 * dizer que o Google conferiu a pessoa agora há pouco.
 */
const FRESH_LOGIN_MS = 10 * 60_000;
function requireFreshLogin(res: express.Response) {
  const sid = (res.locals.sessionId as string | null) ?? null;
  const authAt = sid ? get<{ auth_at: number | null }>('SELECT auth_at FROM sessions WHERE id = ?', sid)?.auth_at : null;
  if (!authAt || now() - authAt > FRESH_LOGIN_MS) {
    fail(403, 'Para a sua segurança, saia da conta e entre de novo com o Google antes de fazer isso. Depois de entrar, você tem 10 minutos.');
  }
}

/** Confere que é a dona da conta: a senha atual, ou, em conta sem senha, um login feito agora há pouco. */
async function requireOwner(res: express.Response, user: UserRow, password: unknown, wrong: string) {
  if (!user.password_hash) return requireFreshLogin(res);
  if (!(await bcrypt.compare(String(password ?? ''), user.password_hash))) fail(400, wrong);
}

// por conta: 3 links por hora; no total, um teto para ninguém usar o Concord para mandar e-mail em massa
const forgotPerAccount = limiter(3, 60 * 60_000, 'forgot-account');
const forgotTotal = limiter(200, 60 * 60_000, 'forgot-total');
const verifyPerUser = limiter(5, 60 * 60_000, 'verify-email');

/** Esqueci a senha (por e-mail): manda o link se a conta tiver e-mail confirmado. */
api.post('/auth/forgot', async (req, res) => {
  if (!mailEnabled()) fail(404, 'Recuperação por e-mail não está configurada neste servidor');
  const login = str(req.body?.login, 'usuário ou e-mail', 1, 254);
  await requireCaptcha(req, req.body?.captchaToken);
  const user = login.includes('@')
    ? get<UserRow>('SELECT * FROM users WHERE email_key = ?', emailKey(login))
    : get<UserRow>('SELECT * FROM users WHERE username = ?', login);
  // a resposta é sempre a mesma: não dá para descobrir quem tem conta ou e-mail cadastrado
  if (user?.email && !user.is_bot && forgotPerAccount(user.id) && forgotTotal('all')) {
    const token = newEmailToken(user.id, 'reset', user.email, 30 * 60_000);
    sendResetEmail(user.email, user.username, `${config.publicUrl}/#reset-email=${token}`).catch(mailError);
  }
  res.json({ ok: true });
});

/** Link do e-mail: escolhe a senha nova e já entra na conta. */
const resetEmailPerIp = limiter(20, 15 * 60_000, { name: 'reset-email-ip' });

api.post('/auth/reset-email', async (req, res) => {
  if (!resetEmailPerIp(clientIp(req))) fail(429, 'Muitas tentativas. Espere 15 minutos e tente de novo.');
  const password = str(req.body?.newPassword, 'nova senha', 6, 128);
  const expired = 'Esse link expirou ou já foi usado. Peça outro em "Esqueci minha senha".';
  const row = takeEmailToken(String(req.body?.token ?? ''), 'reset') ?? fail(400, expired);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', row.user_id) ?? fail(400, expired);
  // o link só vale enquanto esse ainda for o e-mail da conta
  if (user.email !== row.email) fail(400, expired);
  await setPassword(user, password);
  sendLogin(res, get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!);
});

/** Link de confirmação: o e-mail passa a valer para recuperar a senha. Não precisa estar logado. */
api.post('/auth/email/verify', (req, res) => {
  const expired = 'Esse link de confirmação expirou ou já foi usado. Cadastre o e-mail de novo em Configurações > Conta.';
  const row = takeEmailToken(String(req.body?.token ?? ''), 'verify') ?? fail(400, expired);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', row.user_id) ?? fail(400, expired);
  const key = emailKey(row.email);
  if (get('SELECT 1 FROM users WHERE email_key = ? AND id != ?', key, user.id)) fail(409, 'Esse e-mail já está confirmado em outra conta do Concord.');
  run('UPDATE users SET email = ?, email_key = ? WHERE id = ?', row.email, key, user.id);
  if (user.email && user.email !== row.email) sendEmailChanged(user.email, user.username, row.email).catch(mailError);
  emitToUser(user.id, 'me:updated', meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!));
  res.json({ email: row.email });
});

/** Nome da equipe (ADMIN_USERS) que ainda não tem conta: quem o criasse primeiro entraria no portal /admin. */
function requireUnreservedName(username: string) {
  // nomes da equipe e do Mecenato de cortesia sem conta ficam reservados: ninguém pega o nome de quem foi liberado
  if (config.adminUsers.has(username.toLowerCase()) || config.mecenatoCourtesy.has(username.toLowerCase())) fail(409, 'Esse nome de usuário está reservado');
}

/** Campos do cadastro com senha (os dois jeitos de cadastrar usam). */
function signupFields(body: Record<string, unknown> | undefined) {
  const username = str(body?.username, 'usuário', 3, 32);
  if (!/^[a-zA-Z0-9_.]+$/.test(username)) fail(400, 'Usuário deve conter apenas letras, números, "_" e "."');
  const password = str(body?.password, 'senha', 6, 128);
  // nome de exibição é opcional no cadastro: vazio vira o próprio usuário
  const dn = body?.displayName;
  const displayName = optStr((typeof dn === 'string' ? dn.trim() : '') || undefined, 'nome', 1, 32) || username;
  if (get('SELECT 1 FROM users WHERE username = ?', username)) fail(409, 'Esse nome de usuário já está em uso');
  requireUnreservedName(username);
  return { username, password, displayName, birthDate: signupBirthDate(body?.birthDate) };
}

/**
 * Data de nascimento do cadastro. Abaixo de 13 anos a conta não nasce. Sem a data (app antigo em cache), a conta
 * nasce e o app pede a data toda vez que abre (BirthDatePrompt).
 */
function signupBirthDate(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const birthDate = parseBirthDate(raw) ?? fail(400, 'Data de nascimento inválida');
  if (ageOn(birthDate) < MIN_AGE) fail(400, UNDERAGE_MESSAGE);
  return birthDate;
}

/** E-mail da conta: formato, provedor aceito e um por conta (contando os apelidos da mesma caixa, ver shared/email.ts). */
function accountEmail(raw: unknown, exceptUserId = '') {
  const email = str(raw, 'e-mail', 3, 254).toLowerCase();
  if (!isEmail(email)) fail(400, 'E-mail inválido');
  // com o e-mail obrigatório, só dos provedores grandes (fora disso, quem hospeda o Concord aceita qualquer um)
  if (emailRequired() && !emailDomainAllowed(email)) fail(400, `Use um e-mail do ${EMAIL_PROVIDER_NAMES}.`);
  const key = emailKey(email);
  if (get('SELECT 1 FROM users WHERE email_key = ? AND id != ?', key, exceptUserId)) fail(409, 'Esse e-mail já está em uma conta do Concord.');
  return { email, key };
}

function createPasswordUser(f: { username: string; displayName: string; passwordHash: string; email?: string; emailKey?: string; birthDate: string | null }) {
  const id = randomUUID();
  run(
    'INSERT INTO users (id, username, display_name, password_hash, avatar_color, email, email_key, birth_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    f.username,
    f.displayName,
    f.passwordHash,
    pickColor(),
    f.email ?? null,
    f.emailKey ?? null,
    f.birthDate,
    now(),
  );
  return id;
}

/**
 * Conta nova entra no servidor da comunidade do Concord (o do convite COMMUNITY_INVITE): quem chega não cai num app
 * vazio, e o app já abre esse servidor (é o único da lista). Sem o convite configurado, ou se ele sumiu, não faz nada.
 */
function joinCommunity(userId: string) {
  if (!config.communityInvite) return;
  const invite = get<InviteRow>('SELECT * FROM invites WHERE code = ?', config.communityInvite);
  if (!invite || isMember(invite.server_id, userId) || isBanned(invite.server_id, userId) || isKidsServer(invite.server_id)) return;
  tx(() => {
    run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', invite.server_id, userId, now());
    run('UPDATE invites SET uses = uses + 1 WHERE code = ?', invite.code);
  });
  joinServerRoom(userId, invite.server_id);
  serverChanged(invite.server_id);
}

async function sendNewAccount(res: express.Response, userId: string) {
  joinCommunity(userId);
  const recoveryCode = await rotateRecoveryCode(userId);
  res.json({ token: signToken(userId), user: meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', userId)!), recoveryCode });
}

/** Cadastro direto, sem e-mail: só em instalações sem e-mail configurado (ou com REQUIRE_EMAIL=false). */
api.post('/auth/register', async (req, res) => {
  if (!config.allowRegistration) fail(403, 'Cadastro desativado neste servidor');
  if (emailRequired()) fail(400, 'Para criar uma conta agora é preciso confirmar um e-mail. Recarregue a página e tente de novo.');
  const f = signupFields(req.body);
  if (!stagingAllows(f.username)) fail(403, STAGING_BLOCKED);
  await requireCaptcha(req, req.body?.captchaToken);
  if (!signupAllowed(req)) fail(429, SIGNUP_LIMITED);
  const id = createPasswordUser({ username: f.username, displayName: f.displayName, passwordHash: await bcrypt.hash(f.password, 10), birthDate: f.birthDate });
  signupCreated(req);
  await sendNewAccount(res, id);
});

// ---- Cadastro com e-mail: a conta só nasce quando a pessoa digita o código que chegou na caixa de entrada.
// Script sem caixa de e-mail de verdade não cria conta nenhuma (e não sobra conta vazia no banco).

const SIGNUP_CODE_TTL = 15 * 60_000;
const SIGNUP_MAX_ATTEMPTS = 5;
const SIGNUP_MAX_SENDS = 3;
const SIGNUP_RESEND_GAP = 60_000;
// por caixa de e-mail e no total: ninguém usa o Concord para encher a caixa de alguém nem para mandar e-mail em massa
const signupMailPerKey = limiter(5, 60 * 60_000, 'signup-mail-key');
const signupMailTotal = limiter(300, 60 * 60_000, 'signup-mail-total');

interface PendingSignupRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  email: string;
  email_key: string;
  code_hash: string;
  birth_date: string | null;
  attempts: number;
  sends: number;
  last_sent_at: number;
  expires_at: number;
}

const newSignupCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
const signupCodeHash = (id: string, code: string) => hashToken(`${id}:${code}`);

/** Primeira etapa: confere tudo, guarda o pedido (com a senha já em hash) e manda o código. */
api.post('/auth/register/start', async (req, res) => {
  if (!config.allowRegistration) fail(403, 'Cadastro desativado neste servidor');
  if (!emailRequired()) fail(404, 'Rota não encontrada');
  const f = signupFields(req.body);
  // antes de mandar o código: o Concord de testes não manda e-mail para quem não está na lista
  if (!stagingAllows(f.username)) fail(403, STAGING_BLOCKED);
  const { email, key } = accountEmail(req.body?.email);
  await requireCaptcha(req, req.body?.captchaToken);
  // antes de mandar o código: se a rede ou o aparelho já não pode criar conta, avisa agora (e não depois do código)
  if (!signupAllowed(req)) fail(429, SIGNUP_LIMITED);
  if (!signupTryAllowed(req)) fail(429, SIGNUP_TRIES);
  if (!signupMailPerKey(key) || !signupMailTotal('all')) fail(429, 'Muitos códigos enviados agora. Espere alguns minutos e tente de novo.');

  run('DELETE FROM pending_signups WHERE expires_at < ? OR email_key = ?', now(), key);
  const id = randomUUID();
  const code = newSignupCode();
  const t = now();
  run(
    `INSERT INTO pending_signups (id, username, display_name, password_hash, email, email_key, code_hash, birth_date, last_sent_at, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    f.username,
    f.displayName,
    await bcrypt.hash(f.password, 10),
    email,
    key,
    signupCodeHash(id, code),
    f.birthDate,
    t,
    t + SIGNUP_CODE_TTL,
    t,
  );
  try {
    await sendSignupCode(email, f.username, code);
  } catch (err) {
    mailError(err);
    run('DELETE FROM pending_signups WHERE id = ?', id);
    fail(500, 'Não foi possível enviar o e-mail agora. Tente de novo em instantes.');
  }
  res.json({ signupId: id, email: maskEmail(email), expiresAt: t + SIGNUP_CODE_TTL });
});

const pendingSignup = (id: unknown) => {
  const p = typeof id === 'string' ? get<PendingSignupRow>('SELECT * FROM pending_signups WHERE id = ?', id) : undefined;
  if (!p || p.expires_at < now()) fail(400, 'Esse código expirou. Comece o cadastro de novo.');
  return p!;
};

/** Segunda etapa: o código certo cria a conta, já com o e-mail confirmado. */
api.post('/auth/register/confirm', async (req, res) => {
  const p = pendingSignup(req.body?.signupId);
  const code = String(req.body?.code ?? '').replace(/\D/g, '');
  const a = Buffer.from(signupCodeHash(p.id, code));
  const b = Buffer.from(p.code_hash);
  if (code.length !== 6 || a.length !== b.length || !timingSafeEqual(a, b)) {
    const left = SIGNUP_MAX_ATTEMPTS - p.attempts - 1;
    if (left <= 0) {
      run('DELETE FROM pending_signups WHERE id = ?', p.id);
      fail(400, 'Código errado muitas vezes. Comece o cadastro de novo.');
    }
    run('UPDATE pending_signups SET attempts = attempts + 1 WHERE id = ?', p.id);
    fail(400, `Código incorreto. Mais ${left} tentativa(s).`);
  }
  // vários cadastros começados de uma vez só, da mesma rede ou aparelho: o limite vale na hora de a conta nascer
  if (!signupAllowed(req)) fail(429, SIGNUP_LIMITED);
  // entre o código e agora, alguém pode ter pegado o nome ou o e-mail
  const id = tx(() => {
    run('DELETE FROM pending_signups WHERE id = ?', p.id);
    if (get('SELECT 1 FROM users WHERE username = ?', p.username)) fail(409, 'Esse nome de usuário acabou de ser usado. Comece de novo com outro nome.');
    if (get('SELECT 1 FROM users WHERE email_key = ?', p.email_key)) fail(409, 'Esse e-mail já está em uma conta do Concord.');
    return createPasswordUser({
      username: p.username,
      displayName: p.display_name,
      passwordHash: p.password_hash,
      email: p.email,
      emailKey: p.email_key,
      birthDate: p.birth_date,
    });
  });
  signupCreated(req);
  await sendNewAccount(res, id);
});

/** Não chegou: manda outro código (no máximo 3 por cadastro, com 1 minuto entre eles). */
api.post('/auth/register/resend', async (req, res) => {
  const p = pendingSignup(req.body?.signupId);
  const wait = p.last_sent_at + SIGNUP_RESEND_GAP - now();
  if (wait > 0) fail(429, `Espere ${Math.ceil(wait / 1000)} s para pedir outro código.`);
  if (p.sends >= SIGNUP_MAX_SENDS) fail(429, 'Já mandamos vários códigos. Confira o spam ou comece o cadastro de novo.');
  if (!signupMailPerKey(p.email_key) || !signupMailTotal('all')) fail(429, 'Muitos códigos enviados agora. Espere alguns minutos e tente de novo.');
  const code = newSignupCode();
  const t = now();
  run(
    'UPDATE pending_signups SET code_hash = ?, attempts = 0, sends = sends + 1, last_sent_at = ?, expires_at = ? WHERE id = ?',
    signupCodeHash(p.id, code),
    t,
    t + SIGNUP_CODE_TTL,
    p.id,
  );
  try {
    await sendSignupCode(p.email, p.username, code);
  } catch (err) {
    mailError(err);
    fail(500, 'Não foi possível enviar o e-mail agora. Tente de novo em instantes.');
  }
  res.json({ ok: true, expiresAt: t + SIGNUP_CODE_TTL });
});

/** Esqueci a senha: usuário + código de recuperação + nova senha. O código é trocado após o uso. */
api.post('/auth/reset', async (req, res) => {
  const username = str(req.body?.username, 'usuário', 1, 32);
  const code = str(req.body?.code, 'código de recuperação', 8, 40);
  const password = str(req.body?.newPassword, 'nova senha', 6, 128);
  if (!allowAttempt(username, clientIp(req))) fail(429, 'Muitas tentativas. Espere 15 minutos e tente de novo.');
  const user = get<UserRow>('SELECT * FROM users WHERE username = ?', username);
  const ok = !!user?.recovery_hash && (await bcrypt.compare(normalizeCode(code), user.recovery_hash));
  if (!ok) fail(400, 'Usuário ou código de recuperação incorretos');
  await setPassword(user!, password);
  const updated = get<UserRow>('SELECT * FROM users WHERE id = ?', user!.id)!;
  // com 2FA, o código de recuperação novo só sai depois da segunda etapa (POST /auth/2fa)
  if (updated.totp_enabled) return sendLogin(res, updated, { recovery: true });
  const recoveryCode = await rotateRecoveryCode(updated.id);
  res.json({ token: signToken(updated.id), user: meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', updated.id)!), recoveryCode });
});

/** Confere usuário e senha (com limite de tentativas). Usado no login e ao conectar o Google a uma conta. */
async function checkPassword(login: string, password: string, ip: string): Promise<UserRow> {
  // entra pelo nome de usuário ou pelo e-mail da conta (o mesmo jeito de achar do "Esqueci minha senha")
  const user = login.includes('@')
    ? get<UserRow>('SELECT * FROM users WHERE email_key = ? AND email IS NOT NULL', emailKey(login))
    : get<UserRow>('SELECT * FROM users WHERE username = ?', login);
  // o limite de senhas erradas conta pela conta, não pelo que foi digitado: alternar entre usuário e
  // e-mail não dá tentativas a mais
  const limitKey = user?.username ?? login;
  const wait = loginWaitMinutes(limitKey, ip);
  if (wait) fail(429, `Muitas senhas erradas. Espere ${wait} min e tente de novo, ou use "Esqueci minha senha".`);
  // conta criada pelo Google não tem senha (password_hash vazio): não é chute, então não conta tentativa
  if (user && !user.password_hash) {
    fail(401, 'Essa conta foi criada pelo Google e não tem senha. Use "Entrar com Google" (dá para criar uma senha depois, em Configurações > Conta).');
  }
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    const left = recordLoginFailure(limitKey, ip);
    fail(
      401,
      left === 0
        ? 'Usuário, e-mail ou senha incorretos. Por segurança, o login dessa conta ficou bloqueado aqui por 15 min: use "Esqueci minha senha" se precisar.'
        : left <= 2
          ? `Usuário, e-mail ou senha incorretos. Mais ${left} tentativa(s) erradas e o login fica bloqueado por 15 min.`
          : 'Usuário, e-mail ou senha incorretos.',
    );
  }
  // só depois da senha certa: quem chuta senha não descobre que a conta existe e está suspensa
  if (user!.banned_at) fail(403, bannedMessage(user!));
  if (!stagingAllows(user!.username)) fail(403, STAGING_BLOCKED);
  return user!;
}

const BANNED = 'Esta conta foi suspensa pela equipe do Concord.';
/** Motivo gravado quando a própria pessoa informa menos de 13 anos (a equipe pode desfazer no /admin). */
const UNDERAGE_REASON = `Idade informada abaixo de ${MIN_AGE} anos`;
const bannedMessage = (u: UserRow) =>
  u.ban_reason === UNDERAGE_REASON ? `${UNDERAGE_MESSAGE} Se a data foi informada errado, fale com a equipe do Concord.` : BANNED;

api.post('/auth/login', async (req, res) => {
  // o campo continua se chamando "username" (apps antigos), mas aceita o e-mail também
  const login = str(req.body?.username, 'usuário ou e-mail', 1, 254);
  const password = str(req.body?.password, 'senha', 1, 128);
  const user = await checkPassword(login, password, clientIp(req));
  sendLogin(res, user);
});

/** Responde um login: o token de sessão, ou, com o 2FA ligado, o ticket para pedir o código. */
function sendLogin(res: express.Response, user: UserRow, opts: { recovery?: boolean } = {}) {
  const result = twoFactor.loginResult(user, opts);
  res.json('mfa' in result ? result : { token: result.token, user: meJson(user) });
}

/** Segunda etapa do login: o ticket da senha (ou do Google) + o código do app ou de backup. */
api.post('/auth/2fa', async (req, res) => {
  const { user, kind, recovery } = twoFactor.finishLogin(req.body?.ticket, req.body?.code);
  const recoveryCode = recovery ? await rotateRecoveryCode(user.id) : undefined;
  const fresh = get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!;
  res.json({ token: signToken(user.id), user: meJson(fresh), recoveryCode, usedBackup: kind === 'backup' });
});

// Prévia do convite é pública: aparece na tela de login de quem recebeu o link.
// convites e links de presente abrem sem login: limite por IP contra quem tenta adivinhar códigos
const publicLookups = limiter(120, 60_000, { name: 'public-lookups' });

api.get('/invites/:code', (req, res) => {
  if (!publicLookups(clientIp(req))) fail(429, 'Muitas consultas. Tente daqui a pouco.');
  const invite = get<InviteRow>('SELECT * FROM invites WHERE code = ?', req.params.code);
  if (!invite || !inviteValid(invite)) fail(404, 'Convite inválido ou expirado');
  const server = getServer(invite!.server_id);
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM members WHERE server_id = ?', server.id)!.n;
  const header = req.headers.authorization;
  const viewer = verifyToken(header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  res.json({
    code: invite!.code,
    server: serverJson(server),
    memberCount: count,
    alreadyMember: !!viewer && isMember(server.id, viewer),
    // servidor trazido do Discord: quem entra com o Discord chega com os cargos de lá
    discordRoles: !!discordRoles.importOfInvite(invite!.code),
  });
});

/**
 * Prévia do link do convite (Discord, WhatsApp, X...): os robôs não rodam o app, então o index.html sai com o nome,
 * o ícone e uma frase do servidor no lugar da prévia genérica do Concord. Convite inválido: null (fica a genérica).
 */
export function inviteLinkPreview(code: string): { title: string; description: string; image: string | null } | null {
  const invite = get<InviteRow>('SELECT * FROM invites WHERE code = ?', code);
  if (!invite || !inviteValid(invite)) return null;
  const server = getServer(invite.server_id);
  if (server.kids) return null;
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM members WHERE server_id = ?', server.id)!.n;
  const fromDiscord = !!discordRoles.importOfInvite(code);
  return {
    title: fromDiscord ? `${server.name} está no Concord` : `Entre em ${server.name} no Concord`,
    description: fromDiscord
      ? 'Entre com a sua conta do Discord e chegue com o mesmo cargo de lá. Voz, chat e transmissão de tela a 60 fps.'
      : `${count} ${count === 1 ? 'membro' : 'membros'}. Voz, chat e transmissão de tela a 60 fps, de graça.`,
    image: server.icon_url && config.publicUrl ? `${config.publicUrl}${server.icon_url}` : null,
  };
}

// ---- Login com Google e com Discord ----
// As rotas são as mesmas para os dois (/auth/google/... e /auth/discord/...): o que muda está em PROVIDERS.

interface ProviderInfo {
  /** nome que aparece nas mensagens ("Entrar com o Google", "Entrar com o Discord") */
  label: string;
  /** "conta Google", "conta do Discord" */
  account: string;
  /** coluna de users com o identificador da conta de fora */
  column: 'google_sub' | 'discord_id';
  enabled: () => boolean;
  startUrl: (opts: { mode: oauth.OAuthMode; userId?: string; desktop?: oauth.DesktopReturn; guildId?: string; serverId?: string }) => string;
  finish: (state: string, code: string) => Promise<{ sub: string; pending: oauth.Pending; profile?: oauth.ExternalProfile; member?: discord.GuildMember | null }>;
}

const PROVIDERS: Record<oauth.Provider, ProviderInfo> = {
  google: { label: 'Google', account: 'conta Google', column: 'google_sub', enabled: google.googleEnabled, startUrl: google.startUrl, finish: google.finish },
  discord: { label: 'Discord', account: 'conta do Discord', column: 'discord_id', enabled: discord.discordEnabled, startUrl: discord.startUrl, finish: discord.finish },
};

/** A conta do Concord ligada a essa conta de fora (a coluna vem de PROVIDERS, nunca de quem pede). */
const ownerOf = (p: ProviderInfo, sub: string) => get<UserRow>(`SELECT * FROM users WHERE ${p.column} = ?`, sub);
const setExternal = (p: ProviderInfo, userId: string, sub: string | null) => run(`UPDATE users SET ${p.column} = ? WHERE id = ?`, sub, userId);
/** Entra por alguma conta de fora (não precisa de senha nem de e-mail para voltar). */
const hasExternalLogin = (u: { google_sub?: string | null; discord_id?: string | null }) => !!(u.google_sub || u.discord_id);

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Página simples do login com conta de fora (no visual do app), para quando o navegador precisa mostrar algo. */
function authPage(title: string, body: string) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Concord</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f8fd;color:#0f1b3d;font-family:system-ui,sans-serif;text-align:center}
.c{max-width:420px;padding:32px}img{width:84px;height:84px}h1{font-size:24px;margin:16px 0 8px}p{color:#52608a;line-height:1.5}b{color:#0f1b3d}
button,a.b{display:inline-block;margin:8px 4px 0;padding:12px 22px;border:0;border-radius:999px;font:700 15px system-ui,sans-serif;cursor:pointer;text-decoration:none}
button{background:#1f4fd1;color:#fff}a.b{background:#e4ebf7;color:#0f1b3d}
label.k{display:flex;gap:10px;align-items:center;justify-content:center;margin:4px 0 14px;color:#0f1b3d;font-size:15px;cursor:pointer}label.k input{width:18px;height:18px;accent-color:#1f4fd1}</style></head>
<body><div class="c"><img src="/brand/concord-simbolo.svg" alt=""><h1>${escapeHtml(title)}</h1>${body}</div></body></html>`;
}

/**
 * Conectar uma conta de fora: antes de ligar, a pessoa vê para qual conta do Concord vai. Sem isso,
 * alguém mandaria o próprio link de conexão para outra pessoa e a conta Google dela iria parar na dele.
 */
function linkConfirmPage(id: oauth.Provider, target: UserRow, nonce: string, profile?: oauth.ExternalProfile) {
  const p = PROVIDERS[id];
  // foto e banner de lá: opcional, desmarcado (a pessoa já tem a foto dela aqui)
  const what = profile?.avatarUrl && profile?.bannerUrl ? 'a foto e o banner' : profile?.avatarUrl ? 'a foto' : profile?.bannerUrl ? 'o banner' : '';
  const photos =
    what && ageBand(target.birth_date) !== 'minor'
      ? `<label class="k"><input type="checkbox" name="photos" value="1"> Usar também ${what} do ${p.label} aqui</label>`
      : '';
  return authPage(
    `Conectar o ${p.label}`,
    `<p>A ${p.account} que você escolheu vai entrar na conta do Concord <b>@${escapeHtml(target.username)}</b> (${escapeHtml(target.display_name)}).</p>
<p>Se não foi você que pediu isso no Concord, feche esta página.</p>
<form method="post" action="/api/auth/${id}/link-confirm"><input type="hidden" name="nonce" value="${escapeHtml(nonce)}">${photos}
<button type="submit">Conectar a @${escapeHtml(target.username)}</button><a class="b" href="/">Cancelar</a></form>`,
  );
}

/** Entrega o resultado: no app desktop, para o endereço local do app; no navegador, pelo # (ex.: #discord-token=). */
function deliverOAuth(id: oauth.Provider, res: express.Response, result: oauth.HandoffResult, desktop?: oauth.DesktopReturn) {
  if (desktop && !('signup' in result)) return res.redirect(oauth.desktopRedirect(desktop, result));
  const hash =
    'token' in result
      ? `${id}-token=${result.token}`
      : 'mfa' in result
        ? `${id}-mfa=${result.mfa}`
        : 'signup' in result
          ? `${id}-signup=${result.signup}`
          : 'linked' in result
            ? `${id}-linked=1`
            : `${id}-error=${encodeURIComponent(result.error)}`;
  // o token vai no fragmento (#): não é enviado a servidor nenhum nem aparece em logs
  res.redirect(`/#${hash}`);
}

// rotas do login com conta de fora: por rede, para ninguém ficar chutando códigos (são longos e de uso único, mas não custa)
const oauthPerIp = limiter(60, 10 * 60_000, { name: 'oauth-ip' });
function oauthLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const ip = clientIp(req);
  if (ip && !oauthPerIp(ip)) return res.status(429).json({ error: 'Muitas tentativas. Espere alguns minutos e tente de novo.' });
  next();
}

/**
 * Cadastro pelo Discord: se a pessoa marcou, a foto e o banner de lá viram a foto e o banner daqui (baixados e
 * guardados no nosso armazenamento). Menor de 18 escolhe a foto na galeria pronta, como em qualquer envio.
 * Qualquer falha só deixa a conta sem a foto: o cadastro já deu certo.
 */
async function copyExternalPhotos(userId: string, profile: oauth.ExternalProfile | undefined) {
  if (!profile?.avatarUrl && !profile?.bannerUrl) return;
  try {
    requireAdultForProfileImage(userId);
  } catch {
    return;
  }
  for (const [kind, url, column] of [
    ['avatars', profile.avatarUrl, 'avatar_url'],
    ['banners', profile.bannerUrl, 'banner_url'],
  ] as const) {
    const buf = await discord.downloadImage(url);
    if (!buf) continue;
    try {
      run(`UPDATE users SET ${column} = ? WHERE id = ?`, saveImage(kind, userId, buf), userId);
    } catch {
      // formato que não aceitamos: fica sem
    }
  }
}

for (const id of Object.keys(PROVIDERS) as oauth.Provider[]) {
  const p = PROVIDERS[id];
  const expired = `Esse cadastro expirou. Entre com o ${p.label} de novo.`;

  api.get(`/auth/${id}/start`, (req, res) => {
    if (!p.enabled()) fail(404, `Login com ${p.label} não está configurado neste servidor`);
    const desktop = oauth.desktopReturn(req.query.desktop, req.query.challenge);
    if (req.query.desktop !== undefined && !desktop) fail(400, 'Pedido inválido');
    let userId: string | undefined;
    if (typeof req.query.link === 'string') {
      userId = oauth.takeLinkTicket(id, req.query.link) ?? fail(400, 'O pedido para conectar a conta expirou. Tente de novo.');
    }
    // convite de um servidor trazido do Discord: o login também lê os cargos da pessoa lá (ver discordRoles.ts)
    const imported =
      id !== 'discord'
        ? null
        : (discordRoles.importOfInvite(req.query.invite) ??
          (userId && isMember(String(req.query.server), userId) ? discordRoles.importOfServer(req.query.server) : null));
    res.redirect(p.startUrl({ mode: userId ? 'link' : 'login', userId, desktop, guildId: imported?.guildId, serverId: imported?.serverId }));
  });

  api.get(`/auth/${id}/callback`, oauthLimit, async (req, res) => {
    if (typeof req.query.error === 'string') return deliverOAuth(id, res, { error: `Login com ${p.label} cancelado.` });
    let sub: string;
    let pending: oauth.Pending;
    let profile: oauth.ExternalProfile | undefined;
    let member: discord.GuildMember | null | undefined;
    try {
      ({ sub, pending, profile, member } = await p.finish(String(req.query.state ?? ''), String(req.query.code ?? '')));
    } catch (err) {
      return deliverOAuth(id, res, { error: (err as Error).message });
    }
    // os cargos ficam presos ao id do Discord: só a conta dona desse id recebe, quando entrar pelo convite
    if (member && pending.serverId) discordRoles.stash(sub, pending.serverId, member);
    const owner = ownerOf(p, sub);
    if (pending.mode === 'link') {
      if (owner && owner.id !== pending.userId) {
        return deliverOAuth(
          id,
          res,
          { error: `Essa ${p.account} já está ligada a outra conta do Concord (@${owner.username}). Cada ${p.account} só entra em uma conta do Concord.` },
          pending.desktop,
        );
      }
      const target = get<UserRow>('SELECT * FROM users WHERE id = ?', pending.userId!);
      if (!target) return deliverOAuth(id, res, { error: 'Conta não encontrada.' }, pending.desktop);
      // já era dessa conta (ex.: voltou só para trazer os cargos do Discord): nada a confirmar
      if (owner?.id === target.id) return deliverOAuth(id, res, { linked: true }, pending.desktop);
      // trocar de conta de fora sem desconectar antes não: senão a mesma conta do Discord passaria de uma conta do
      // Concord pra outra levando os cargos junto
      if (target[p.column] && target[p.column] !== sub) return deliverOAuth(id, res, { error: `Essa conta do Concord já está conectada a outra ${p.account}. Desconecte a atual em Configurações antes de conectar outra.` }, pending.desktop);
      return res.type('html').send(linkConfirmPage(id, target, oauth.newLinkConfirm(id, sub, target.id, pending.desktop, profile), profile));
    }
    if (owner?.banned_at) return deliverOAuth(id, res, { error: bannedMessage(owner) }, pending.desktop);
    if (owner && !stagingAllows(owner.username)) return deliverOAuth(id, res, { error: STAGING_BLOCKED }, pending.desktop);
    if (owner) return deliverOAuth(id, res, twoFactor.loginResult(owner), pending.desktop);
    if (!config.allowRegistration) return deliverOAuth(id, res, { error: 'Cadastro desativado neste servidor.' }, pending.desktop);
    deliverOAuth(id, res, { signup: oauth.newSignup(id, sub, profile, pending.desktop) });
  });

  /** A pessoa confirmou, na página, a conta do Concord que recebe a conta de fora. */
  api.post(`/auth/${id}/link-confirm`, oauthLimit, express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
    const c = oauth.takeLinkConfirm(id, req.body?.nonce);
    if (!c) return deliverOAuth(id, res, { error: 'O pedido para conectar a conta expirou. Tente de novo.' });
    const owner = ownerOf(p, c.sub);
    if (owner && owner.id !== c.userId) {
      return deliverOAuth(id, res, { error: `Essa ${p.account} já está ligada a outra conta do Concord (@${owner.username}).` }, c.desktop);
    }
    const current = get<UserRow>('SELECT * FROM users WHERE id = ?', c.userId)?.[p.column];
    if (current && current !== c.sub) return deliverOAuth(id, res, { error: `Essa conta do Concord já está conectada a outra ${p.account}. Desconecte a atual em Configurações antes de conectar outra.` }, c.desktop);
    setExternal(p, c.userId, c.sub);
    if (req.body?.photos === '1') {
      await copyExternalPhotos(c.userId, c.profile);
      const fresh = get<UserRow>('SELECT * FROM users WHERE id = ?', c.userId);
      if (fresh) emitToUser(c.userId, 'me:updated', meJson(fresh));
    }
    deliverOAuth(id, res, { linked: true }, c.desktop);
  });

  /**
   * Conta de fora nova: confere se o ticket ainda vale (a tela de escolher o nome usa) e manda o que dá para
   * preencher: o @ sugerido (se estiver livre), o nome e se há foto e banner para trazer (os links não saem daqui).
   */
  api.get(`/auth/${id}/signup/:ticket`, (req, res) => {
    const t = oauth.peekSignup(id, req.params.ticket) ?? fail(404, expired);
    const pr = t.profile;
    const free = !!pr?.username && !get('SELECT 1 FROM users WHERE username = ?', pr.username);
    res.json({
      ok: true,
      desktop: !!t.desktop,
      profile: pr
        ? { username: free ? pr.username : null, displayName: pr.displayName ?? null, avatar: !!pr.avatarUrl, banner: !!pr.bannerUrl }
        : null,
    });
  });

  api.post(`/auth/${id}/signup`, oauthLimit, async (req, res) => {
    if (!config.allowRegistration) fail(403, 'Cadastro desativado neste servidor');
    const username = str(req.body?.username, 'usuário', 3, 32);
    if (!/^[a-zA-Z0-9_.]+$/.test(username)) fail(400, 'Usuário deve conter apenas letras, números, "_" e "."');
    if (!stagingAllows(username)) fail(403, STAGING_BLOCKED);
    const displayName = optStr(req.body?.displayName?.trim?.() || undefined, 'nome', 1, 32) || username;
    if (get('SELECT 1 FROM users WHERE username = ?', username)) {
      fail(409, `Esse nome de usuário já está em uso. Se essa conta é sua, use "Já tenho conta" para conectar o ${p.label} a ela.`);
    }
    requireUnreservedName(username);
    const birthDate = signupBirthDate(req.body?.birthDate);
    const ticket = oauth.takeSignup(id, String(req.body?.ticket ?? '')) ?? fail(400, expired);
    const existing = ownerOf(p, ticket.sub);
    const userId = existing?.id ?? randomUUID();
    if (!existing) {
      if (!signupAllowed(req)) fail(429, SIGNUP_LIMITED);
      signupCreated(req);
      run(
        `INSERT INTO users (id, username, display_name, password_hash, avatar_color, ${p.column}, birth_date, created_at) VALUES (?, ?, ?, '', ?, ?, ?, ?)`,
        userId,
        username,
        displayName,
        pickColor(),
        ticket.sub,
        birthDate,
        now(),
      );
      joinCommunity(userId);
      if (req.body?.copyPhotos === true) await copyExternalPhotos(userId, ticket.profile);
    }
    const recoveryCode = existing ? undefined : await rotateRecoveryCode(userId);
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', userId)!;
    const result = twoFactor.loginResult(user);
    // app desktop: o navegador segue para o endereço local do app, que termina de entrar
    if (ticket.desktop) return res.json({ desktopRedirect: oauth.desktopRedirect(ticket.desktop, result) });
    res.json('mfa' in result ? result : { token: result.token, user: meJson(user), recoveryCode });
  });

  /**
   * Conta de fora ainda sem dono, mas a pessoa já tem conta no Concord: entra com usuário e senha e a conta
   * de fora fica conectada a essa conta (em vez de criar uma segunda conta vazia).
   */
  api.post(`/auth/${id}/signup/link`, oauthLimit, async (req, res) => {
    const username = str(req.body?.username, 'usuário', 1, 32);
    const password = str(req.body?.password, 'senha', 1, 128);
    const ticketId = String(req.body?.ticket ?? '');
    // só olha o ticket aqui: senha errada não deve obrigar a refazer o login lá fora
    if (!oauth.peekSignup(id, ticketId)) fail(400, expired);
    const user = await checkPassword(username, password, clientIp(req));
    if (user.is_bot) fail(400, `Bots não entram com o ${p.label}.`);
    const ticket = oauth.takeSignup(id, ticketId) ?? fail(400, expired);
    const owner = ownerOf(p, ticket.sub);
    if (owner && owner.id !== user.id) fail(409, `Essa ${p.account} já está ligada a outra conta do Concord (@${owner.username}).`);
    const current = user[p.column];
    if (current && current !== ticket.sub) {
      fail(409, `Essa conta do Concord já está conectada a outra ${p.account}. Entre com aquela ${p.account}, ou entre com a senha e troque em Configurações > Conta.`);
    }
    setExternal(p, user.id, ticket.sub);
    const linked = get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!;
    if (ticket.desktop) return res.json({ desktopRedirect: oauth.desktopRedirect(ticket.desktop, twoFactor.loginResult(linked)) });
    sendLogin(res, linked);
  });
}

/** App desktop: troca o código que chegou no endereço local do app pelo resultado do login (uma vez só). */
api.post('/auth/handoff', oauthLimit, (req, res) => {
  const result = oauth.takeHandoff(req.body?.code, req.body?.verifier) ?? fail(400, 'Esse login expirou. Tente entrar de novo.');
  res.json(result);
});

// ---- Trazer um servidor do Discord: a volta da autorização do bot (sem o token do Concord; ver discordImport.ts) ----
// A prévia só vale para a conta que começou E só chega ao navegador que autorizou: quem mandar o próprio link
// de autorização pra outra pessoa não fica sabendo o id da prévia.
api.get('/discord/import/callback', oauthLimit, async (req, res) => {
  const back = (key: string, value: string) => res.redirect(`${config.publicUrl}/#${key}=${encodeURIComponent(value)}`);
  if (typeof req.query.error === 'string') return back('discord-import-error', 'A autorização no Discord foi cancelada.');
  try {
    back('discord-import', await discordImport.finishImport(String(req.query.state ?? ''), String(req.query.code ?? '')));
  } catch (e) {
    back('discord-import-error', e instanceof Error ? e.message : 'Não deu para ler o servidor do Discord.');
  }
});

// ---- Patches de presente (link de resgate) ----

const dropValid = (d: PatchDropRow) => (!d.expires_at || d.expires_at > now()) && (!d.max_uses || d.uses < d.max_uses);
const findDrop = (code: string) => get<PatchDropRow>('SELECT * FROM patch_drops WHERE code = ?', code);
/** O patch como fica no perfil de quem resgatou (marcado com o resgate). */
const claimedPatch = (d: PatchDropRow): Patch => ({ ...(JSON.parse(d.patch) as Patch), id: `d${d.id.slice(0, 12)}`, drop: d.id });

/** Prévia pública: aparece na página de resgate, antes do login. */
api.get('/drops/:code', (req, res) => {
  if (!publicLookups(clientIp(req))) fail(429, 'Muitas consultas. Tente daqui a pouco.');
  const drop = findDrop(req.params.code) ?? fail(404, 'Este link de presente não existe');
  const creator = get<UserRow>('SELECT * FROM users WHERE id = ?', drop.creator_id)!;
  const header = req.headers.authorization;
  const viewer = verifyToken(header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  res.json({
    code: drop.code,
    patch: claimedPatch(drop),
    creator: { displayName: creator.display_name, avatarUrl: creator.avatar_url, avatarColor: creator.avatar_color, frame: styleJson(parseStyle(creator.profile_style)).frame },
    server: (() => {
      const sv = drop.server_id ? get<ServerRow>('SELECT * FROM servers WHERE id = ?', drop.server_id) : undefined;
      return sv ? { name: sv.name, iconUrl: sv.icon_url, iconColor: sv.icon_color } : null;
    })(),
    remaining: drop.max_uses ? Math.max(0, drop.max_uses - drop.uses) : null,
    expiresAt: drop.expires_at,
    available: dropValid(drop),
    claimed: !!viewer && !!get('SELECT 1 FROM patch_claims WHERE drop_id = ? AND user_id = ?', drop.id, viewer),
  });
});

// Pix do apoio: quem chama o webhook é o Mercado Pago, sem login
registerSupportWebhook(api);
// webhooks de entrada: quem chama é outro app, com o token no endereço, sem login (ver webhooks.ts)
registerPublicWebhookRoutes(api, { deliver: deliverWebhookMessage });

// a volta do login da Steam chega pelo navegador, sem o token (ver integrations.ts)
registerPublicIntegrationRoutes(api, {
  meUpdated: (userId) => {
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', userId);
    if (user) emitToUser(userId, 'me:updated', meJson(user));
  },
});

// o app pode quebrar antes do login, e o navegador manda o relatório da CSP sem token: ficam antes do requireAuth
registerClientErrorRoutes(api);
// páginas do responsável (o link do e-mail, sem login; ver kids.ts)
registerGuardianPublicRoutes(api);
registerCspReportRoutes(api);
// API do agente de IA da equipe: chave de serviço, sem login de pessoa (ver serviceApi.ts)
registerServiceApiRoutes(api);

api.use(requireAuth);

// Conta com senha e sem e-mail confirmado (criada antes do e-mail obrigatório): até confirmar um e-mail, só dá
// para ver a própria conta e cadastrar o e-mail. Quem entra pelo Google ou pelo Discord e os bots não passam por isso.
const EMAIL_GATE_OPEN = new Set(['GET /me', 'PUT /me/email', 'PATCH /me']);
api.use((req, res, next) => {
  if (res.locals.isBot || !emailRequired() || EMAIL_GATE_OPEN.has(`${req.method} ${req.path}`)) return next();
  const u = get<{ email: string | null; google_sub: string | null; discord_id: string | null }>('SELECT email, google_sub, discord_id FROM users WHERE id = ?', uid(res));
  if (!u || u.email || hasExternalLogin(u)) return next();
  res.status(403).json({ error: 'Confirme um e-mail para continuar usando o Concord.', code: 'email_required' });
});

// página "Conectar o Claude" (login OAuth do conector remoto da equipe, ver oauth.ts)
registerOAuthAppRoutes(api);

/** Em qual sala de voz a conta está agora (em qualquer aparelho): o deck do celular usa para achar a call do PC. */
api.get('/me/voice', (_req, res) => {
  const v = getVoiceState(uid(res));
  res.json(v ? { serverId: v.serverId, channelId: v.channelId } : null);
});

/**
 * Câmera do celular (ver shared/phoneCamera.ts): o celular da conta entra na sala em que ela está no PC, só com a
 * câmera. Precisa estar numa sala agora e poder transmitir nela (o palco e a quarentena contam).
 */
const phoneCamTokens = limiter(20, 10 * 60_000, { name: 'phone-camera' });
api.post('/me/voice/phone-camera', humansOnly, async (_req, res) => {
  const me = uid(res);
  if (!phoneCamTokens(me)) fail(429, 'Muitas tentativas. Espere um pouco para ligar a câmera de novo.');
  const v = getVoiceState(me) ?? fail(409, 'Entre numa sala de voz no computador primeiro.');
  const channel = getVoiceChannel(v!.channelId);
  if (isKidsServer(channel.server_id)) fail(403, 'Nos servidores só para adolescentes ninguém liga câmera.');
  const perms = stagePerms(channel, channelPermissions(channel, me), v!.stage === 'speaker');
  if (!has(perms, P.STREAM)) {
    fail(403, v!.stage === 'audience' ? 'Na apresentação, só quem está no palco liga a câmera.' : 'Você não pode ligar a câmera nesta sala.');
  }
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  const token = await createPhoneCamToken({
    roomName: channel.id,
    identity: phoneCamIdentity(me),
    name: user.display_name,
    metadata: JSON.stringify({ phoneCamOf: me }),
  });
  phoneCamJoined(me, channel.id);
  res.json({ token, url: config.livekit.publicUrl || null, channelId: channel.id, channelName: channel.name, serverId: channel.server_id });
});

api.get('/me', (_req, res) => {
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', uid(res)) ?? fail(401, 'Sessão inválida');
  // aparelho que entrou antes dos "aparelhos conectados" (token sem sessão): ganha uma sessão ao abrir o app,
  // e passa a aparecer na lista. O app troca o token guardado pelo novo (ver store/app.ts#bootstrap)
  // (essa sessão nasce de um token antigo, não de um login: não vale como "acabou de entrar")
  const sessionToken = !res.locals.sessionId && !res.locals.isBot ? signToken(user.id, false) : undefined;
  res.json(sessionToken ? { ...meJson(user), sessionToken } : meJson(user));
});

/**
 * Conta de antes da regra de idade informa a data de nascimento (uma vez só: trocar depois, só com a equipe, para
 * ninguém virar adulto de uma hora para outra). Abaixo de 13 anos a conta fica suspensa (a equipe pode desfazer).
 */
const birthDatePerUser = limiter(10, 60 * 60_000, 'birth-date');
api.post('/me/birth-date', humansOnly, async (req, res) => {
  const me = uid(res);
  if (!birthDatePerUser(me)) fail(429, 'Muitas tentativas. Espere um pouco.');
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  if (user.birth_date) fail(409, 'A data de nascimento já foi informada. Para corrigir, fale com a equipe do Concord.');
  const birthDate = parseBirthDate(req.body?.birthDate) ?? fail(400, 'Data de nascimento inválida');
  if (ageOn(birthDate) < MIN_AGE) {
    // a data não fica guardada: só o motivo da suspensão
    run('UPDATE users SET banned_at = ?, ban_reason = ?, banned_by = NULL WHERE id = ?', now(), UNDERAGE_REASON, me);
    invalidateTrust(me);
    console.log(`[idade] conta @${user.username} suspensa: idade informada abaixo de ${MIN_AGE}`);
    res.status(403).json({ error: `${UNDERAGE_MESSAGE} Sua conta foi suspensa. Se a data foi informada errado, fale com a equipe do Concord.` });
    await kickEverywhere(me);
    return;
  }
  run('UPDATE users SET birth_date = ? WHERE id = ?', birthDate, me);
  const fresh = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  emitToUser(me, 'me:updated', meJson(fresh));
  res.json(meJson(fresh));
});

/** Avisa os servidores do usuário que o perfil dele mudou (nome, foto...). */
function profileChanged(userId: string) {
  for (const { server_id } of all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = ?', userId)) {
    serverChanged(server_id);
  }
}

api.patch('/me', async (req, res) => {
  const me = uid(res);
  let publicChange = false;
  const displayName = optStr(req.body?.displayName, 'nome', 1, 32);
  if (displayName) {
    run('UPDATE users SET display_name = ? WHERE id = ?', displayName, me);
    publicChange = true;
  }
  if (req.body?.avatarColor !== undefined) {
    run('UPDATE users SET avatar_color = ? WHERE id = ?', color(req.body.avatarColor) ?? pickColor(), me);
    publicChange = true;
  }
  if (req.body?.bannerColor !== undefined) {
    run('UPDATE users SET banner_color = ? WHERE id = ?', color(req.body.bannerColor), me);
    publicChange = true;
  }
  const bio = optStr(req.body?.bio, 'sobre mim', 0, 190);
  if (bio !== undefined) {
    run('UPDATE users SET bio = ? WHERE id = ?', bio, me);
    publicChange = true;
  }
  if (req.body?.settings !== undefined) {
    const json = JSON.stringify(req.body.settings ?? {});
    if (json.length > 20_000) fail(400, 'Configurações muito grandes');
    run('UPDATE users SET settings = ? WHERE id = ?', json, me);
    broadcastStatus(me);
  }
  // senha trocada: os outros aparelhos saem da conta e este recebe um token novo
  let token: string | undefined;
  if (req.body?.newPassword !== undefined) {
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
    const newPassword = str(req.body.newPassword, 'nova senha', 6, 128);
    // quem entrou pelo Google e ainda não tem senha cria uma sem informar a atual, mas só logo depois de entrar
    await requireOwner(res, user, req.body.currentPassword, 'Senha atual incorreta');
    twoFactor.requireCode(user, req.body.twoFactorCode);
    await setPassword(user, newPassword, typeof req.body.socketId === 'string' ? req.body.socketId : undefined);
    token = signToken(me);
  }
  if (publicChange) profileChanged(me);
  const updated = meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!);
  // os outros aparelhos da pessoa (app desktop + navegador + celular) ficam iguais
  if (req.body?.settings !== undefined || publicChange) emitToUser(me, 'me:updated', updated);
  res.json(token ? { ...updated, token } : updated);
});

/** Gera um novo código de recuperação (o antigo deixa de valer). Pede a senha atual. */
api.post('/me/recovery-code', humansOnly, async (req, res) => {
  const me = uid(res);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  await requireOwner(res, user, req.body?.password, 'Senha incorreta');
  twoFactor.requireCode(user, req.body?.twoFactorCode);
  res.json({ code: await rotateRecoveryCode(me) });
});

// ---- Verificação em duas etapas (ver twoFactor.ts) ----

/** Começa: pede a senha (quem pegou a sessão de alguém não liga o 2FA e tranca o dono do lado de fora). */
api.post('/me/2fa/setup', humansOnly, async (req, res) => {
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', uid(res))!;
  await requireOwner(res, user, req.body?.password, 'Senha incorreta');
  res.json(twoFactor.startSetup(user));
});

/** Confirma com o primeiro código do app: liga o 2FA e mostra os códigos de backup (uma vez). */
api.post('/me/2fa/enable', humansOnly, (req, res) => {
  const me = uid(res);
  const { backupCodes, clockOffsetSec } = twoFactor.enable(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!, req.body?.code);
  const updated = meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!);
  emitToUser(me, 'me:updated', updated);
  res.json({ backupCodes, me: updated, clockOffsetSec });
});

api.post('/me/2fa/disable', humansOnly, (req, res) => {
  const me = uid(res);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  if (!user.totp_enabled) fail(400, 'A verificação em duas etapas já está desligada.');
  twoFactor.requireCode(user, req.body?.code);
  twoFactor.disable(me);
  const updated = meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!);
  emitToUser(me, 'me:updated', updated);
  res.json(updated);
});

/** Códigos de backup novos (os antigos deixam de valer). */
api.post('/me/2fa/backup-codes', humansOnly, (req, res) => {
  const me = uid(res);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  if (!user.totp_enabled) fail(400, 'Ligue a verificação em duas etapas primeiro.');
  twoFactor.requireCode(user, req.body?.code);
  const backupCodes = twoFactor.rotateBackupCodes(me);
  const updated = meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!);
  emitToUser(me, 'me:updated', updated);
  res.json({ backupCodes, me: updated });
});

// ---- Aparelhos conectados (sessões, ver http.ts#signToken) ----

const SESSION_MS = SESSION_DAYS * 24 * 60 * 60_000;

// sessões vencidas (o token dura 30 dias) ou de antes da última troca de senha já não valem: saem do banco
setInterval(() => {
  run('DELETE FROM sessions WHERE created_at < ? OR version != (SELECT token_version FROM users WHERE users.id = sessions.user_id)', now() - SESSION_MS);
}, 60 * 60_000).unref();

interface SessionRow {
  id: string;
  created_at: number;
  last_seen_at: number;
  user_agent: string | null;
}

api.get('/me/sessions', humansOnly, (_req, res) => {
  const me = uid(res);
  const version = get<{ token_version: number }>('SELECT token_version FROM users WHERE id = ?', me)!.token_version ?? 0;
  const current = (res.locals.sessionId as string | null) ?? null;
  const rows = all<SessionRow>(
    'SELECT id, created_at, last_seen_at, user_agent FROM sessions WHERE user_id = ? AND version = ? AND created_at > ? ORDER BY last_seen_at DESC',
    me,
    version,
    now() - SESSION_MS,
  );
  res.json({
    sessions: rows.map((r) => ({ id: r.id, current: r.id === current, createdAt: r.created_at, lastSeenAt: r.last_seen_at, userAgent: r.user_agent })),
    // false: este aparelho entrou antes da lista existir (ele some depois de "sair de todos os outros")
    currentListed: !!current,
  });
});

/** Tira um aparelho da conta: o token dele para de valer e a conexão cai na hora. */
api.delete('/me/sessions/:id', humansOnly, (req, res) => {
  const me = uid(res);
  if (!run('DELETE FROM sessions WHERE id = ? AND user_id = ?', req.params.id, me).changes) fail(404, 'Esse aparelho já saiu da conta.');
  endSessionSockets(req.params.id);
  res.json({ ok: true });
});

/**
 * Sai de todos os outros aparelhos, inclusive os que entraram antes da lista existir (sem sessão): a versão
 * do token sobe, como numa troca de senha, e só este aparelho recebe um token novo.
 */
api.post('/me/sessions/logout-others', humansOnly, (req, res) => {
  const me = uid(res);
  const sid = (res.locals.sessionId as string | null) ?? null;
  const version = (get<{ token_version: number }>('SELECT token_version FROM users WHERE id = ?', me)!.token_version ?? 0) + 1;
  tx(() => {
    run('UPDATE users SET token_version = ? WHERE id = ?', version, me);
    run('DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?', me, sid);
    if (sid) run('UPDATE sessions SET version = ? WHERE id = ?', version, sid);
  });
  const token = sid ? sessionToken(me, sid, version) : signToken(me, false);
  void revokeSockets(me, typeof req.body?.socketId === 'string' ? req.body.socketId : undefined);
  res.json({ token });
});

/** Sair da conta: a sessão acaba no servidor também (um token copiado deste aparelho não serve mais). */
api.post('/auth/logout', (_req, res) => {
  const sid = res.locals.sessionId as string | null;
  if (sid) {
    run('DELETE FROM sessions WHERE id = ?', sid);
    endSessionSockets(sid);
  }
  res.json({ ok: true });
});

const imageBody = express.raw({ type: () => true, limit: '9mb' });

// anti-abuso: todas as trocas de imagem do perfil (avatar, banner, card, background, patch) somadas
const profileImageUploads = limiter(10, 60 * 60_000, { name: 'profile-images' });
function requireProfileUploadQuota(me: string) {
  if (!profileImageUploads(me)) fail(429, 'Muitas trocas de imagem em pouco tempo. Espere um pouco.');
}

api.post('/me/avatar', imageBody, (req, res) => {
  const me = uid(res);
  requireAdultForProfileImage(me);
  requireProfileUploadQuota(me);
  const old = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.avatar_url;
  const url = saveImage('avatars', me, req.body);
  run('UPDATE users SET avatar_url = ? WHERE id = ?', url, me);
  removeUpload(old);
  profileChanged(me);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

/** Foto da galeria pronta (ver shared/cosmetics.ts#AVATAR_PRESETS): qualquer um usa; quem é menor só usa estas. */
api.put('/me/avatar-preset', (req, res) => {
  const me = uid(res);
  const id = String(req.body?.id ?? '');
  if (!(AVATAR_PRESETS as readonly string[]).includes(id)) fail(400, 'Foto inválida');
  removeUpload(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.avatar_url);
  run('UPDATE users SET avatar_url = ? WHERE id = ?', avatarPresetUrl(id), me);
  profileChanged(me);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

api.delete('/me/avatar', (_req, res) => {
  const me = uid(res);
  removeUpload(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.avatar_url);
  run('UPDATE users SET avatar_url = NULL WHERE id = ?', me);
  profileChanged(me);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

/** Capa do perfil (aceita GIF animado). */
api.post('/me/banner', imageBody, (req, res) => {
  const me = uid(res);
  requireAdultForProfileImage(me);
  requireProfileUploadQuota(me);
  const old = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.banner_url;
  const url = saveImage('banners', me, req.body);
  run('UPDATE users SET banner_url = ? WHERE id = ?', url, me);
  removeUpload(old);
  profileChanged(me);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

api.delete('/me/banner', (_req, res) => {
  const me = uid(res);
  removeUpload(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.banner_url);
  run('UPDATE users SET banner_url = NULL WHERE id = ?', me);
  profileChanged(me);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

// ---- Cosméticos: moldura animada, fundo do cartão e patches ----

function saveStyle(userId: string, style: ProfileStyle) {
  run('UPDATE users SET profile_style = ? WHERE id = ?', JSON.stringify(style), userId);
  profileChanged(userId);
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Imagem enviada por quem criou o patch, ou de um patch compartilhado num servidor da pessoa. */
function patchImageAllowed(url: unknown, me: string): url is string {
  if (typeof url !== 'string' || !/^\/uploads\/patches\/[\w-]+\.(png|jpg|gif|webp)$/.test(url)) return false;
  if (url.startsWith(`/uploads/patches/${me}-`)) return true;
  // patch ganho por link de presente
  if (get('SELECT 1 FROM patch_claims c JOIN patch_drops d ON d.id = c.drop_id WHERE c.user_id = ? AND d.patch LIKE ? LIMIT 1', me, `%${url}%`)) return true;
  return !!get(
    `SELECT 1 FROM server_patches p JOIN members m ON m.server_id = p.server_id AND m.user_id = ? WHERE p.data LIKE ? LIMIT 1`,
    me,
    `%${url}%`,
  );
}

/** Apaga a imagem de um patch quando ninguém mais usa. */
function dropPatchImage(url: string | undefined) {
  if (!url) return;
  const like = `%${url}%`;
  if (get('SELECT 1 FROM server_patches WHERE data LIKE ? LIMIT 1', like)) return;
  if (get('SELECT 1 FROM users WHERE profile_style LIKE ? LIMIT 1', like)) return;
  if (get('SELECT 1 FROM patch_drops WHERE patch LIKE ? LIMIT 1', like)) return;
  removeUpload(url);
}

/** Tamanho e posição do desenho dentro do patch (só guarda o que foi mexido). */
function artFields(p: Record<string, unknown>) {
  const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);
  const out: Pick<Patch, 'artScale' | 'artX' | 'artY'> = {};
  const scale = num(p?.artScale, ART_SCALE.min, ART_SCALE.max);
  const x = num(p?.artX, -ART_OFFSET, ART_OFFSET);
  const y = num(p?.artY, -ART_OFFSET, ART_OFFSET);
  if (scale !== undefined && Math.abs(scale - 1) > 0.001) out.artScale = Math.round(scale * 100) / 100;
  if (x) out.artX = Math.round(x * 10) / 10;
  if (y) out.artY = Math.round(y * 10) / 10;
  return out;
}

function cleanPatch(p: Record<string, unknown>, me: string): Patch {
  const pick = (v: unknown, fallback: string) => (typeof v === 'string' && HEX.test(v) ? v : fallback);
  return {
    id: typeof p?.id === 'string' && /^[\w-]{1,40}$/.test(p.id) ? p.id : randomUUID(),
    shape: (PATCH_SHAPES as readonly string[]).includes(p?.shape as string) ? (p.shape as Patch['shape']) : 'circle',
    bg: pick(p?.bg, '#2b2234'),
    border: pick(p?.border, '#ff8a6b'),
    fg: pick(p?.fg, '#ffffff'),
    icon: typeof p?.icon === 'string' ? [...p.icon].slice(0, 4).join('') : '',
    text: typeof p?.text === 'string' ? p.text.trim().slice(0, 14) : '',
    // quem tem menos de 18 não põe imagem no patch (nem a de um presente ou de um servidor): fica texto e emoji
    ...(!isProtected(me) && patchImageAllowed(p?.image, me) ? { image: p.image as string } : {}),
    ...artFields(p),
    ...(typeof p?.drop === 'string' && get('SELECT 1 FROM patch_claims WHERE drop_id = ? AND user_id = ?', p.drop, me) ? { drop: p.drop } : {}),
  };
}

function cleanPatches(raw: unknown, me: string): Patch[] {
  if (!Array.isArray(raw)) fail(400, 'Patches inválidos');
  const list = raw as Record<string, unknown>[];
  if (list.length > MAX_PATCHES) fail(400, `No máximo ${MAX_PATCHES} patches`);
  return list.map((p) => cleanPatch(p, me));
}

api.patch('/me/style', (req, res) => {
  const me = uid(res);
  const style = parseStyle(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.profile_style);
  let dropped: Patch[] = [];
  if (req.body?.frame !== undefined) {
    const frame = req.body.frame;
    if (frame !== null && !(FRAMES as readonly string[]).includes(frame)) fail(400, 'Moldura inválida');
    style.frame = frame;
  }
  if (req.body?.patches !== undefined) {
    const next = cleanPatches(req.body.patches, me);
    dropped = (style.patches ?? []).filter((old) => old.image && !next.some((p) => p.image === old.image));
    style.patches = next;
  }
  saveStyle(me, style);
  dropped.forEach((p) => dropPatchImage(p.image));
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

/** Fundo do mini perfil (imagem ou GIF). */
api.post('/me/card-bg', imageBody, (req, res) => {
  const me = uid(res);
  requireAdultForProfileImage(me);
  requireProfileUploadQuota(me);
  const style = parseStyle(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.profile_style);
  const old = style.cardBg;
  style.cardBg = saveImage('cards', me, req.body);
  saveStyle(me, style);
  removeUpload(old);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

api.delete('/me/card-bg', (_req, res) => {
  const me = uid(res);
  const style = parseStyle(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.profile_style);
  removeUpload(style.cardBg);
  style.cardBg = null;
  saveStyle(me, style);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

/** Imagem de um patch (logo do time etc.). Só passa a valer quando o patch é salvo. */
api.post('/me/patch-image', imageBody, (req, res) => {
  requireAdultForProfileImage(uid(res));
  requireProfileUploadQuota(uid(res));
  res.json({ url: saveImage('patches', uid(res), req.body) });
});

/** Fundo do tema: guardado no servidor para aparecer igual no navegador e no app desktop. */
api.post('/me/background', imageBody, (req, res) => {
  const me = uid(res);
  requireProfileUploadQuota(me);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  let previous: string | undefined;
  try {
    previous = JSON.parse(user.settings || '{}')?.theme?.background?.url;
  } catch {
    // ignorado
  }
  const url = saveImage('backgrounds', me, req.body);
  if (previous?.startsWith('/uploads/backgrounds/')) removeUpload(previous);
  res.json({ url });
});

// ============================================================ Servidores

api.get('/servers', (_req, res) => {
  const rows = all<ServerRow>(
    'SELECT s.* FROM servers s JOIN members m ON m.server_id = s.id WHERE m.user_id = ? ORDER BY m.joined_at',
    uid(res),
  );
  // plaza: o servidor tem a Praça (o app mostra as notas de Novidades da Praça só para quem está num desses)
  // highlights: o servidor tem os clipes (mesma ideia, para as notas dos clipes)
  res.json(rows.map((r) => ({ ...serverJson(r), ...(plazaEnabled(r.id) ? { plaza: true } : {}), ...(highlightsEnabled(r.id) ? { highlights: true } : {}), ...(studyEnabled(r.id) ? { study: true } : {}) })));
});

const MAX_OWNED_SERVERS = 5;
const serverCreateRate = limiter(3, 60 * 60_000, { name: 'server-create' });

api.post('/servers', humansOnly, (req, res) => {
  const me = uid(res);
  const owned = get<{ n: number }>('SELECT COUNT(*) AS n FROM servers WHERE owner_id = ?', me)!.n;
  if (owned >= MAX_OWNED_SERVERS) fail(400, `Você já é dono de ${MAX_OWNED_SERVERS} servidores. Apague algum antes de criar outro.`);
  if (!serverCreateRate(me)) fail(429, 'Você já criou servidores agora há pouco. Espere um pouco.');
  const name = str(req.body?.name, 'nome', 2, 50);
  // servidor baixinho: só quem pode estar num (adolescente, com responsável abaixo de 16) cria
  const kids = req.body?.kids === true;
  if (kids) {
    const problem = kidsProblem(me);
    if (problem) fail(403, problem);
    requireKidsTextAlways(name);
  }
  const server: ServerRow = { id: randomUUID(), name, owner_id: me, kids: kids ? 1 : 0, icon_color: pickColor(), icon_url: null, verified: 0, public: 0, description: '', afk_channel_id: null, afk_timeout: 15, created_at: now() };

  tx(() => {
    run('INSERT INTO servers (id, name, owner_id, icon_color, kids, created_at) VALUES (?, ?, ?, ?, ?, ?)', server.id, name, me, server.icon_color, kids ? 1 : 0, server.created_at);
    const everyone = randomUUID();
    const mod = randomUUID();
    const admin = randomUUID();
    const insRole = 'INSERT INTO roles (id, server_id, name, color, permissions, position, is_default, hoist) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
    run(insRole, everyone, server.id, '@everyone', null, DEFAULT_EVERYONE, 0, 1, 0);
    run(insRole, mod, server.id, 'Moderador', '#3ba55c', DEFAULT_MODERATOR, 1, 0, 1);
    run(insRole, admin, server.id, 'Admin', '#ed4245', P.ADMINISTRATOR, 2, 0, 1);
    run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', server.id, me, now());
    run('INSERT INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)', server.id, me, admin);
    const insChan = 'INSERT INTO channels (id, server_id, name, type, topic, position) VALUES (?, ?, ?, ?, ?, ?)';
    if (req.body?.template === 'community') {
      const ch = (name: string, type: string, topic: string, pos: number) => {
        const id = randomUUID();
        run(insChan, id, server.id, name, type, topic, pos);
        return id;
      };
      // anúncios e boas-vindas: só quem modera escreve
      const readOnly = [
        ch('anúncios', 'text', 'Novidades, versões novas e avisos', 0),
        ch('boas-vindas', 'text', 'Comece por aqui: como a comunidade funciona', 1),
      ];
      for (const id of readOnly) run('INSERT INTO channel_overwrites (channel_id, role_id, allow, deny) VALUES (?, ?, 0, ?)', id, everyone, P.SEND_MESSAGES);
      ch('geral', 'text', 'Bate-papo geral', 2);
      ch('off-topic', 'text', 'Qualquer assunto', 3);
      ch('ideias', 'forum', 'Sugira recursos e vote nas ideias da galera', 0);
      ch('bugs', 'forum', 'Achou um problema? Conte o que aconteceu e como repetir', 1);
      ch('feedback', 'forum', 'O que está bom, o que pode melhorar', 2);
      ch('ajuda', 'forum', 'Dúvidas sobre usar ou hospedar o Concord', 3);
      ch('Bate-papo', 'voice', '', 0);
      ch('Jogando junto', 'voice', '', 1);
      const welcome = readOnly[1];
      run(
        'INSERT INTO messages (id, channel_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)',
        randomUUID(),
        welcome,
        me,
        [
          `Bem-vindo à comunidade do ${name}! 👋`,
          '',
          '💡 #ideias: sugira recursos e vote (+1) nas ideias que você quer ver.',
          '🐞 #bugs: conte o que aconteceu, o que esperava e como repetir.',
          '💬 #feedback: o que está bom e o que pode melhorar.',
          '❓ #ajuda: dúvidas sobre usar ou hospedar.',
          '',
          'Seja gentil, sem spam. A moderação marca o status de cada post (em análise, planejado, feito) pra todo mundo acompanhar.',
        ].join('\n'),
        now(),
      );
    } else {
      run(insChan, randomUUID(), server.id, 'geral', 'text', 'Bate-papo geral', 0);
      run(insChan, randomUUID(), server.id, 'clipes-e-prints', 'text', '', 1);
      run(insChan, randomUUID(), server.id, 'Sala de Transmissão', 'voice', '', 0);
      run(insChan, randomUUID(), server.id, 'Lounge', 'voice', '', 1);
    }
  });

  joinServerRoom(me, server.id);
  res.json(serverJson(server));
});

// ---- Trazer do Discord (ver discordImport.ts): começar, ver a prévia, montar ----

function requireCanCreateServer(me: string) {
  const owned = get<{ n: number }>('SELECT COUNT(*) AS n FROM servers WHERE owner_id = ?', me)!.n;
  if (owned >= MAX_OWNED_SERVERS) fail(400, `Você já é dono de ${MAX_OWNED_SERVERS} servidores. Apague algum antes de criar outro.`);
}

api.post('/discord/import/start', humansOnly, (_req, res) => {
  if (!discordImport.importEnabled()) fail(404, 'Trazer do Discord não está ligado nesta instalação.');
  requireCanCreateServer(uid(res));
  res.json({ url: discordImport.startUrl(uid(res)) });
});

api.get('/discord/import/:id', (req, res) => {
  const plan = discordImport.peekPlan(req.params.id, uid(res)) ?? fail(404, 'Essa prévia expirou. Comece de novo pelo Discord.');
  const { iconUrl: _url, icon, ...rest } = plan;
  // o ícone vai junto, como data: (o navegador não fala com o Discord)
  const iconData = icon ? `data:image/${(detectImage(icon) ?? 'png').replace('jpg', 'jpeg')};base64,${icon.toString('base64')}` : null;
  // esse servidor do Discord já foi trazido? (evita duas cópias do mesmo servidor)
  const me = uid(res);
  const existing = discordRoles.earlierImports(plan.guildId).map((e) => {
    const mine = e.owner_id === me;
    const member = mine || isMember(e.server_id, me);
    // o nome da cópia só aparece pra quem está nela (pode ser um servidor fechado)
    return { serverId: e.server_id, name: member ? e.name : null, mine, member, ownerUsername: e.owner_username, byGuildOwner: !!e.by_guild_owner, at: e.created_at };
  });
  const { authorizerId: _a, guildOwnerId: _o, ...shown } = rest;
  res.json({
    ...shown,
    iconData,
    existing,
    // a cópia do dono do servidor no Discord é a oficial: quem não é o dono não monta outra
    blocked: !plan.byOwner && existing.some((e) => e.byGuildOwner && !e.mine),
    roles: plan.roles.map((r) => ({ ...r, risky: (r.permissions & RISKY_PERMS) !== 0 })),
  });
});

/** O bot posta o aviso com o convite num canal do Discord e sai de lá. */
api.post('/discord/import/announce/:id', humansOnly, async (req, res) => {
  const channel = await discordImport.announce(req.params.id, uid(res), {
    channelId: req.body?.channelId,
    everyone: req.body?.everyone,
    note: req.body?.note,
  }).catch((e: Error) => fail(400, e.message));
  res.json({ channel });
});

/** O dono pulou o aviso: o bot sai do servidor do Discord na hora. */
api.post('/discord/import/announce/:id/skip', (req, res) => {
  discordImport.skipAnnounce(req.params.id, uid(res));
  res.json({ ok: true });
});

/** Cargos que mandam no servidor: a prévia avisa (e, quando os cargos vierem na chegada, não vêm sozinhos). */
const { RISKY_PERMS } = discordRoles;

const idList = (v: unknown) => new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 1000) : []);

api.post('/discord/import/:id', humansOnly, async (req, res) => {
  const me = uid(res);
  const peek = discordImport.peekPlan(req.params.id, me) ?? fail(404, 'Essa prévia expirou. Comece de novo pelo Discord.');
  // o dono do servidor no Discord já trouxe: essa é a cópia oficial, quem não é o dono não monta outra
  if (!peek.byOwner) {
    const official = discordRoles.earlierImports(peek.guildId).find((e) => e.by_guild_owner && e.owner_id !== me);
    if (official) fail(409, `O dono desse servidor no Discord já trouxe ele pro Concord. Peça o convite a @${official.owner_username}.`);
  }
  requireCanCreateServer(me);
  if (!serverCreateRate(me)) fail(429, 'Você já criou servidores agora há pouco. Espere um pouco.');
  const plan = discordImport.takePlan(req.params.id, me) ?? fail(404, 'Essa prévia expirou. Comece de novo pelo Discord.');

  // o que a pessoa desmarcou na prévia ("none" = canais fora de categoria)
  const skipCats = idList(req.body?.skipCategories);
  const skipRoles = idList(req.body?.skipRoles);
  const withEmojis = req.body?.emojis !== false;
  const roles = plan.roles.filter((r) => !skipRoles.has(r.id));
  const categories = plan.categories.filter((c) => !skipCats.has(c.id));
  const channels = plan.channels.filter((c) => !skipCats.has(c.categoryId ?? 'none'));

  const serverId = randomUUID();
  // ícone e emojis: baixados antes da transação (a transação não espera rede)
  const saved: string[] = [];
  let iconUrl: string | null = null;
  const iconBuf = plan.icon ?? null;
  if (iconBuf) {
    try {
      iconUrl = saveImage('icons', serverId, iconBuf);
      saved.push(iconUrl);
    } catch {
      // formato que não aceitamos: fica com a cor
    }
  }
  const stickers: { name: string; url: string }[] = [];
  if (withEmojis) {
    for (const e of plan.emojis) {
      const buf = await discordImport.downloadImage(discordImport.emojiUrl(e));
      if (!buf) continue;
      try {
        const url = saveImage('stickers', serverId, buf);
        saved.push(url);
        stickers.push({ name: e.name, url });
      } catch {
        // pula
      }
    }
  }

  const server: ServerRow = {
    id: serverId,
    name: plan.name,
    owner_id: me,
    kids: 0,
    icon_color: pickColor(),
    icon_url: iconUrl,
    verified: 0,
    public: 0,
    description: plan.description,
    afk_channel_id: null,
    afk_timeout: plan.afkMinutes ?? 15,
    created_at: now(),
  };
  const roleIds = new Map<string, string>(); // snowflake do Discord → cargo do Concord
  const channelIds = new Map<string, string>();
  const inviteCode = randomBytes(6).toString('base64url');
  try {
    tx(() => {
      run(
        'INSERT INTO servers (id, name, owner_id, icon_color, icon_url, kids, description, afk_timeout, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
        server.id, server.name, me, server.icon_color, iconUrl, server.description, server.afk_timeout, server.created_at,
      );
      const insRole = 'INSERT INTO roles (id, server_id, name, color, permissions, position, is_default, hoist) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
      const everyone = randomUUID();
      roleIds.set(plan.guildId, everyone);
      run(insRole, everyone, server.id, '@everyone', null, plan.everyone, 0, 1, 0);
      roles.forEach((r, i) => {
        const id = randomUUID();
        roleIds.set(r.id, id);
        // gravar a sala é sensível: ninguém recebe na importação (o dono liga depois, se quiser)
        run(insRole, id, server.id, r.name, r.color, r.permissions & ~P.RECORD_CALLS, i + 1, 0, r.hoist ? 1 : 0);
      });
      run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', server.id, me, now());
      const catIds = new Map<string, string>();
      categories.forEach((c, i) => {
        const id = randomUUID();
        catIds.set(c.id, id);
        run('INSERT INTO channel_categories (id, server_id, name, position) VALUES (?, ?, ?, ?)', id, server.id, c.name, i);
      });
      const nextPos = new Map<string, number>();
      for (const c of channels) {
        const cat = c.categoryId ? catIds.get(c.categoryId) ?? null : null;
        const key = `${c.type}|${cat}`;
        const pos = nextPos.get(key) ?? 0;
        nextPos.set(key, pos + 1);
        const id = randomUUID();
        channelIds.set(c.id, id);
        run(
          'INSERT INTO channels (id, server_id, name, type, topic, position, category_id, stage, user_limit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          id, server.id, normalizeChannelName(c.name, c.type), c.type, c.topic, pos, cat, c.stage ? 1 : 0, c.userLimit,
        );
        for (const o of c.overwrites) {
          const role = roleIds.get(o.roleId);
          if (role) run('INSERT INTO channel_overwrites (channel_id, role_id, allow, deny) VALUES (?, ?, ?, ?)', id, role, o.allow & ~P.RECORD_CALLS, o.deny);
        }
      }
      const afk = plan.afkChannelId ? channelIds.get(plan.afkChannelId) : undefined;
      if (afk) run('UPDATE servers SET afk_channel_id = ? WHERE id = ?', afk, server.id);
      for (const st of stickers) {
        run('INSERT INTO custom_stickers (id, server_id, name, url, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', randomUUID(), server.id, st.name, st.url, me, now());
      }
      // cargos na chegada: o mapa do Discord pra cá (cargo que manda no servidor espera o dono confirmar)
      run(
        'INSERT INTO discord_imports (server_id, guild_id, imported_by, created_at, roles_until, member_count, guild_owner_id, by_guild_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        server.id, plan.guildId, me, now(), now() + discordRoles.ROLES_DAYS * 24 * 3600_000, plan.memberCount || null, plan.guildOwnerId, plan.byOwner ? 1 : 0,
      );
      discordRoles.recordArrival(server.id, me, plan.authorizerId);
      for (const r of roles) {
        run(
          'INSERT INTO discord_role_map (server_id, discord_role_id, role_id, auto) VALUES (?, ?, ?, ?)',
          server.id, r.id, roleIds.get(r.id)!, r.permissions & RISKY_PERMS ? 0 : 1,
        );
      }
      // convite pra colar no Discord: vale enquanto os cargos voltam (o aviso lá não fica com o link morto)
      run(
        'INSERT INTO invites (code, server_id, creator_id, uses, max_uses, expires_at, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)',
        inviteCode, server.id, me, now() + discordRoles.ROLES_DAYS * 24 * 3600_000, now(),
      );
    });
  } catch (e) {
    for (const url of saved) removeUpload(url);
    throw e;
  }
  audit(server.id, me, 'server_import', {
    target: { type: 'server', id: server.id, name: server.name },
    changes: [
      ...change('Cargos', null, String(roles.length)),
      ...change('Categorias', null, String(categories.length)),
      ...change('Canais', null, String(channels.length)),
      ...change('Stickers', null, String(stickers.length)),
    ],
  });
  joinServerRoom(me, server.id);
  res.json({
    server: serverJson(getServer(server.id)),
    invite: inviteCode,
    // "Avisar no Discord": o bot ainda está lá, esperando o dono decidir se posta o convite
    announce: plan.announceChannels.length
      ? { id: discordImport.newAnnounce(me, plan, `${config.publicUrl}/invite/${inviteCode}`), channels: plan.announceChannels }
      : null,
    counts: { roles: roles.length, categories: categories.length, channels: channels.length, stickers: stickers.length },
  });
});

api.get('/servers/:id', (req, res) => {
  const me = uid(res);
  const server = requireMember(req.params.id, me);
  const perms = serverPermissions(server.id, me);

  const roles = all<RoleRow>('SELECT * FROM roles WHERE server_id = ? ORDER BY position DESC', server.id);
  const channels = all<ChannelRow>('SELECT * FROM channels WHERE server_id = ? ORDER BY position, name', server.id)
    .map((c) => ({ c, perms: channelPermissions(c, me) }))
    .filter(({ perms }) => perms !== 0)
    .map(({ c, perms }) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      topic: c.topic,
      position: c.position,
      categoryId: c.category_id,
      userLimit: c.user_limit,
      stage: c.type === 'voice' && !!c.stage,
      overwrites: channelOverwrites(c.id),
      permissions: perms,
      // modo gravação (ver director.ts): o selo aparece em cima do nome da sala
      recording: c.type === 'voice' ? recordingOf(c.id) : null,
      canRecord: c.type === 'voice' && !!config.authorityServerId && server.id === config.authorityServerId && isAdmin(me),
      // exigências de confiança que a pessoa não alcança aqui (o app explica por que não dá para falar/transmitir)
      trustBlock: unmetRequirements(server.id, c.id, me),
    }));
  // categoria só com canais que a pessoa não vê fica escondida (o nome já diria do que se trata);
  // quem gerencia canais vê todas, até as vazias, para poder arrumar
  const seesAllCategories = has(perms, P.MANAGE_CHANNELS);
  const categories = all<CategoryRow>('SELECT * FROM channel_categories WHERE server_id = ? ORDER BY position, name', server.id)
    .filter((cat) => seesAllCategories || channels.some((c) => c.categoryId === cat.id))
    .map((cat) => ({ id: cat.id, name: cat.name, position: cat.position }));

  const memberRows = all<UserRow & { joined_at: number; nickname: string | null }>(
    `SELECT u.*, m.joined_at, m.nickname FROM members m JOIN users u ON u.id = m.user_id WHERE m.server_id = ? ORDER BY m.joined_at`,
    server.id,
  );
  const links = all<{ user_id: string; role_id: string }>('SELECT user_id, role_id FROM member_roles WHERE server_id = ?', server.id);
  // foto escolhida pelo Mecenas: só aparece nos servidores do contrato (ver contracts.ts#contractAvatarsIn)
  const contractAvatars = contractAvatarsIn(server.id);
  // servidor trazido do Discord: quem era de lá ganha o selo "veio do Discord"
  const discordInfo = discordRoles.importInfo(server.id);
  const arrived = discordInfo ? discordRoles.arrivedIds(server.id) : null;
  const members = memberRows.map((u) => ({
    ...(arrived?.has(u.id) ? { fromDiscord: true } : {}),
    ...userJson(contractAvatars.has(u.id) ? { ...u, avatar_url: contractAvatars.get(u.id)! } : u),
    nickname: u.nickname,
    joinedAt: u.joined_at,
    roleIds: links.filter((l) => l.user_id === u.id).map((l) => l.role_id),
  }));

  res.json({
    server: serverJson(server),
    permissions: perms,
    highestPosition: highestPosition(server.id, me) === Infinity ? 1e9 : highestPosition(server.id, me),
    roles: roles.map(roleJson),
    categories,
    channels,
    members,
    // faixa "Você tinha cargos no Discord?": servidor trazido, ainda devolvendo cargos, e a pessoa não trouxe os dela
    ...(discordInfo && discordInfo.roles_until > Date.now() && !arrived!.has(me) ? { discordClaim: true } : {}),
    voiceStates: voiceStatesFor(server.id),
    jams: jamsFor(server.id),
    // gravar a sala: liberado neste servidor? (ver config.recordingServers)
    // (servidor baixinho nunca grava: vozes e telas de adolescentes não saem da sala)
    recording: (!config.recordingServers || config.recordingServers.has(server.id)) && !recordingBlocked(server.id),
    // clipes do servidor (replay + feed, ver highlights.ts): liberados onde a gravação está
    highlights: highlightsEnabled(server.id) && !recordingBlocked(server.id),
    // Praça do servidor (ver plaza.ts): liberada aqui? e quantas pessoas estão andando por ela agora
    plaza: plazaEnabled(server.id) ? { count: plazaCount(server.id) } : null,
    // sala de estudo (canal 'study', ver study.ts): liberada aqui?
    study: studyEnabled(server.id),
    // quem está invisível conta como offline (menos a própria pessoa)
    online: onlineUserIds().filter((id) => members.some((m) => m.id === id) && (id === me || isVisiblyOnline(id))),
  });
});

api.patch('/servers/:id', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_SERVER);
  const name = optStr(req.body?.name, 'nome', 2, 50);
  requireKidsText(server.id, name, req.body?.description);
  if (name) run('UPDATE servers SET name = ? WHERE id = ?', name, server.id);
  if (req.body?.iconColor) run('UPDATE servers SET icon_color = ? WHERE id = ?', color(req.body.iconColor), server.id);
  // público: aparece em "Descobrir" e entra quem quiser, sem convite
  if (typeof req.body?.public === 'boolean') run('UPDATE servers SET public = ? WHERE id = ?', req.body.public ? 1 : 0, server.id);
  if (typeof req.body?.description === 'string') {
    run('UPDATE servers SET description = ? WHERE id = ?', req.body.description.replace(/\s+/g, ' ').trim().slice(0, 200), server.id);
  }
  // sala AFK (opcional): uma sala de voz deste servidor, ou null para desligar
  if (req.body?.afkChannelId !== undefined) {
    const id = req.body.afkChannelId;
    if (id === null || id === '') run('UPDATE servers SET afk_channel_id = NULL WHERE id = ?', server.id);
    else {
      const ch = get<ChannelRow>("SELECT * FROM channels WHERE id = ? AND server_id = ? AND type = 'voice'", String(id), server.id);
      if (!ch) fail(400, 'Escolha uma sala de voz deste servidor');
      run('UPDATE servers SET afk_channel_id = ? WHERE id = ?', ch!.id, server.id);
    }
  }
  // tempo parado até ir para a sala AFK: de 10 minutos a 2 horas
  if (req.body?.afkTimeout !== undefined) {
    const min = Number(req.body.afkTimeout);
    if (!Number.isInteger(min) || min < AFK_MIN_MINUTES || min > AFK_MAX_MINUTES) fail(400, `O tempo da sala AFK vai de ${AFK_MIN_MINUTES} a ${AFK_MAX_MINUTES} minutos`);
    run('UPDATE servers SET afk_timeout = ? WHERE id = ?', min, server.id);
  }
  // a sala AFK mudou: quem está nas salas recebe as permissões novas (na AFK ninguém fala)
  if (req.body?.afkChannelId !== undefined) resyncServerVoice(server.id);
  const after = getServer(server.id);
  const room = (id: string | null) => (id ? (get<{ name: string }>('SELECT name FROM channels WHERE id = ?', id)?.name ?? null) : null);
  audit(server.id, uid(res), 'server_update', {
    target: { type: 'server', id: server.id, name: after.name },
    ifChanged: true,
    changes: [
      ...change('Nome', server.name, after.name),
      ...change('Cor do ícone', server.icon_color, after.icon_color),
      ...change('Público (em Descobrir)', !!server.public, !!after.public),
      ...change('Descrição', server.description, after.description),
      ...change('Sala AFK', room(server.afk_channel_id), room(after.afk_channel_id)),
      ...change('Tempo até a sala AFK', `${server.afk_timeout} min`, `${after.afk_timeout} min`),
    ],
  });
  serverChanged(server.id);
  res.json(serverJson(after));
});

const serverIconRate = limiter(5, 60 * 60_000, { name: 'server-icon' });

api.post('/servers/:id/icon', imageBody, (req, res) => {
  // a permissão vem antes da cota: senão quem nem é do servidor gastava as trocas de ícone dele
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_SERVER);
  if (!serverIconRate(server.id)) fail(429, 'Muitas trocas de ícone em pouco tempo. Espere um pouco.');
  makeRoom(server.id, bytesOf(req.body));
  const url = saveImage('icons', server.id, req.body);
  run('UPDATE servers SET icon_url = ? WHERE id = ?', url, server.id);
  removeUpload(server.icon_url);
  audit(server.id, uid(res), 'server_icon', { target: { type: 'server', id: server.id, name: server.name } });
  serverChanged(server.id);
  res.json(serverJson(getServer(server.id)));
});

api.delete('/servers/:id/icon', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_SERVER);
  removeUpload(server.icon_url);
  run('UPDATE servers SET icon_url = NULL WHERE id = ?', server.id);
  if (server.icon_url) audit(server.id, uid(res), 'server_icon_remove', { target: { type: 'server', id: server.id, name: server.name } });
  serverChanged(server.id);
  res.json(serverJson(getServer(server.id)));
});

// ---- selo de verificado (autoridade da instalação, ver access.ts#isInstanceAuthority) ----

api.put('/servers/:id/verified', (req, res) => {
  if (!isInstanceAuthority(uid(res))) fail(403, 'Você não tem permissão para isso');
  const server = getServer(req.params.id);
  run('UPDATE servers SET verified = ? WHERE id = ?', req.body?.verified ? 1 : 0, server.id);
  serverChanged(server.id);
  res.json(serverJson(getServer(server.id)));
});

api.put('/users/:id/verified', (req, res) => {
  if (!isInstanceAuthority(uid(res))) fail(403, 'Você não tem permissão para isso');
  const target = get<UserRow>('SELECT * FROM users WHERE id = ?', req.params.id) ?? fail(404, 'Usuário não encontrado');
  run('UPDATE users SET verified = ? WHERE id = ?', req.body?.verified ? 1 : 0, target.id);
  profileChanged(target.id);
  res.json(userJson(get<UserRow>('SELECT * FROM users WHERE id = ?', target.id)!));
});

/** Motivo no registro de auditoria quando a ação veio de um contrato de Mecenato (não de um cargo). */
const MECENATO = 'Pelo contrato de Mecenato';
/** "Sala: Papo", para as ações de voz no registro de auditoria. */
const roomChange = (channelId: string | undefined) =>
  change('Sala', null, channelId ? get<{ name: string }>('SELECT name FROM channels WHERE id = ?', channelId)?.name : null);

/** Apelido por servidor: o próprio (CHANGE_NICKNAME) ou de quem está abaixo (MANAGE_NICKNAMES). */
api.put('/servers/:id/members/:userId/nickname', (req, res) => {
  const me = uid(res);
  const target = req.params.userId === '@me' ? me : req.params.userId;
  const server = requireMember(req.params.id, me);
  if (!isMember(server.id, target)) fail(404, 'Membro não encontrado');
  const perms = serverPermissions(server.id, me);
  const raw = req.body?.nickname;
  const nickname = raw === null || raw === '' ? null : str(raw, 'apelido', 1, 32);
  requireKidsText(server.id, nickname);
  const mecenas = target === me ? 'no' : mecenasPower(me, target, server.id);
  const oldNick = get<{ nickname: string | null }>('SELECT nickname FROM members WHERE server_id = ? AND user_id = ?', server.id, target)?.nickname ?? null;
  const logNick = (reason?: string) =>
    audit(server.id, me, 'member_nickname', { target: userTarget(target), changes: change('Apelido', oldNick, nickname), ifChanged: true, reason });
  if (mecenas === 'yes') {
    mecenasNickname(me, target, server.id, nickname);
    logNick(MECENATO);
    return res.json({ ok: true, nickname });
  }
  if (target === me) {
    if (!has(perms, P.CHANGE_NICKNAME) && !has(perms, P.MANAGE_NICKNAMES)) fail(403, 'Você não pode alterar seu apelido aqui');
  } else {
    shieldAware(mecenas, target, () => {
      if (!has(perms, P.MANAGE_NICKNAMES) || !outranks(server.id, me, target)) fail(403, 'Você não pode alterar o apelido deste membro');
    });
  }
  run('UPDATE members SET nickname = ? WHERE server_id = ? AND user_id = ?', nickname, server.id, target);
  logNick();
  serverChanged(server.id);
  res.json({ ok: true, nickname });
});

api.delete('/servers/:id', (req, res) => {
  const server = getServer(req.params.id);
  if (server.owner_id !== uid(res)) fail(403, 'Apenas o dono pode apagar o servidor');
  for (const v of voiceStatesFor(server.id)) {
    dropVoice(v.userId, 'O servidor foi apagado.');
    void removeFromRoom(v.channelId, v.userId);
  }
  emitToServer(server.id, 'server:removed', { serverId: server.id, reason: 'O servidor foi apagado.' });
  const memberIds = all<{ user_id: string }>('SELECT user_id FROM members WHERE server_id = ?', server.id);
  run('DELETE FROM servers WHERE id = ?', server.id);
  removeUpload(server.icon_url);
  memberIds.forEach((m) => leaveServerRoom(m.user_id, server.id));
  res.json({ ok: true });
});

api.post('/servers/:id/leave', (req, res) => {
  const me = uid(res);
  const server = requireMember(req.params.id, me);
  if (server.owner_id === me) fail(400, 'O dono não pode sair. Apague o servidor ou transfira a posse.');
  removeMember(server.id, me);
  res.json({ ok: true });
});

function removeMember(serverId: string, userId: string) {
  // de todas as salas de voz do servidor, não só da que o app mostra: alguém pode estar no LiveKit sem aparecer
  for (const { id } of all<{ id: string }>("SELECT id FROM channels WHERE server_id = ? AND type = 'voice'", serverId)) {
    void removeFromRoom(id, userId);
  }
  run('DELETE FROM members WHERE server_id = ? AND user_id = ?', serverId, userId);
  // os convites que a pessoa criou saem junto: quem foi expulso ou banido não deixa uma porta aberta para voltar
  // com outra conta (nem para mandar gente para dentro)
  run('DELETE FROM invites WHERE server_id = ? AND creator_id = ?', serverId, userId);
  // e os webhooks que ela criou param: quem saiu (ou foi banido) com o endereço guardado não posta mais
  // (as mensagens que eles já mandaram ficam)
  run('DELETE FROM webhooks WHERE creator_id = ? AND channel_id IN (SELECT id FROM channels WHERE server_id = ?)', userId, serverId);
  leaveServerRoom(userId, serverId);
  serverChanged(serverId);
}

// ============================================================ Canais

const CHANNEL_KIND = { text: 'texto', voice: 'voz', forum: 'fórum', study: 'sala de estudo' } as const;
/** Como o canal aparece no registro de auditoria: "#geral" (texto e fórum) ou "Papo" (sala de voz). */
const channelLabel = (name: string, type: string) => (type === 'voice' ? name : `#${name}`);

function normalizeChannelName(name: string, type: string) {
  // salas de voz e de estudo têm nome livre ("Biblioteca"); canais de texto e fóruns, o jeito "#nome-do-canal"
  return type !== 'voice' && type !== 'study' ? name.toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '') || 'canal' : name;
}

api.post('/servers/:id/channels', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_CHANNELS);
  const type = req.body?.type === 'voice' || req.body?.type === 'forum' || req.body?.type === 'study' ? req.body.type : 'text';
  if (type === 'study' && !studyEnabled(server.id)) fail(403, 'A sala de estudo ainda não abriu neste servidor');
  const rawName = str(req.body?.name, 'nome', 1, CHANNEL_NAME_MAX);
  const topic = optStr(req.body?.topic, 'tópico', 0, 300) ?? '';
  requireKidsText(server.id, rawName, topic);
  const name = normalizeChannelName(rawName, type);
  const categoryId = categoryIn(server.id, req.body?.categoryId);
  const id = randomUUID();
  run(
    'INSERT INTO channels (id, server_id, name, type, topic, position, category_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    server.id,
    name,
    type,
    topic,
    nextChannelPosition(server.id, type, categoryId),
    categoryId,
  );
  if (req.body?.private === true) {
    run('INSERT INTO channel_overwrites (channel_id, role_id, allow, deny) VALUES (?, ?, 0, ?)', id, everyoneRole(server.id).id, P.VIEW_CHANNEL);
  }
  audit(server.id, uid(res), 'channel_create', {
    target: { type: 'channel', id, name: channelLabel(name, type) },
    changes: [...change('Tipo', null, CHANNEL_KIND[type as keyof typeof CHANNEL_KIND]), ...(req.body?.private === true ? change('Privado', null, true) : [])],
  });
  serverChanged(server.id);
  res.json({ id });
});

api.patch('/channels/:id', async (req, res) => {
  const channel = requireChannelPerm(req.params.id, uid(res), P.MANAGE_CHANNELS);
  const before = { ...channel };
  const name = optStr(req.body?.name, 'nome', 1, CHANNEL_NAME_MAX);
  const topic = optStr(req.body?.topic, 'tópico', 0, 300);
  requireKidsText(channel.server_id, name, topic);
  if (name) run('UPDATE channels SET name = ? WHERE id = ?', normalizeChannelName(name, channel.type), channel.id);
  if (topic !== undefined) run('UPDATE channels SET topic = ? WHERE id = ?', topic, channel.id);
  if (req.body?.userLimit !== undefined) {
    run('UPDATE channels SET user_limit = ? WHERE id = ?', Math.max(0, Math.min(99, int(req.body.userLimit, 'limite'))), channel.id);
  }
  // modo apresentação (palco): só nas salas de voz
  const stageChange = typeof req.body?.stage === 'boolean' && channel.type === 'voice' && req.body.stage !== !!channel.stage;
  if (stageChange) run('UPDATE channels SET stage = ? WHERE id = ?', req.body.stage ? 1 : 0, channel.id);
  // trocar de categoria (null = fora de qualquer uma): entra no fim da lista do mesmo tipo lá
  if (req.body?.categoryId !== undefined) {
    const categoryId = categoryIn(channel.server_id, req.body.categoryId);
    if (categoryId !== channel.category_id) {
      run(
        'UPDATE channels SET category_id = ?, position = ? WHERE id = ?',
        categoryId,
        nextChannelPosition(channel.server_id, channel.type, categoryId),
        channel.id,
      );
      channel.category_id = categoryId;
    }
  }
  if (req.body?.move === 'up' || req.body?.move === 'down') {
    // sobe e desce entre os canais do mesmo tipo e da mesma categoria (é assim que a barra lateral mostra)
    const siblings = all<ChannelRow>(
      'SELECT * FROM channels WHERE server_id = ? AND type = ? AND category_id IS ? ORDER BY position, name',
      channel.server_id,
      channel.type,
      channel.category_id,
    );
    swapAndRenumber(siblings, channel.id, req.body.move, 'channels');
  }
  const after = getChannel(channel.id);
  const catName = (id: string | null) => (id ? (get<{ name: string }>('SELECT name FROM channel_categories WHERE id = ?', id)?.name ?? null) : null);
  audit(channel.server_id, uid(res), 'channel_update', {
    target: { type: 'channel', id: channel.id, name: channelLabel(after.name, after.type) },
    ifChanged: true,
    changes: [
      ...change('Nome', before.name, after.name),
      ...change('Tópico', before.topic, after.topic),
      ...change('Limite de pessoas', before.user_limit || 'sem limite', after.user_limit || 'sem limite'),
      ...change('Modo apresentação', !!before.stage, !!after.stage),
      ...change('Categoria', catName(before.category_id), catName(after.category_id)),
    ],
  });
  serverChanged(channel.server_id);
  // quem já está na sala passa a seguir o palco (ou volta a falar, se ele foi desligado)
  if (stageChange) await stageChanged(channel.id);
  res.json({ ok: true });
});

/** Categoria do servidor escolhida no pedido: null/'' = sem categoria; de outro servidor ou inexistente = erro. */
function categoryIn(serverId: string, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const cat = typeof value === 'string' ? get<CategoryRow>('SELECT * FROM channel_categories WHERE id = ?', value) : undefined;
  return cat && cat.server_id === serverId ? cat.id : fail(400, 'Categoria inválida');
}

function nextChannelPosition(serverId: string, type: string, categoryId: string | null) {
  return get<{ p: number }>(
    'SELECT COALESCE(MAX(position), -1) + 1 AS p FROM channels WHERE server_id = ? AND type = ? AND category_id IS ?',
    serverId,
    type,
    categoryId,
  )!.p;
}

/** Troca o item com o vizinho de cima/baixo e renumera a lista toda (0, 1, 2...), numa transação. */
function swapAndRenumber(list: { id: string }[], id: string, move: 'up' | 'down', table: 'channels' | 'channel_categories') {
  const i = list.findIndex((x) => x.id === id);
  const j = move === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  tx(() => list.forEach((x, idx) => run(`UPDATE ${table} SET position = ? WHERE id = ?`, idx, x.id)));
}

// ============================================================ Categorias

const MAX_CATEGORIES = 50;

function requireCategory(id: string, userId: string) {
  const cat = get<CategoryRow>('SELECT * FROM channel_categories WHERE id = ?', id) ?? fail(404, 'Categoria não encontrada');
  requireServerPerm(cat.server_id, userId, P.MANAGE_CHANNELS);
  return cat;
}

api.post('/servers/:id/categories', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_CHANNELS);
  const name = str(req.body?.name, 'nome', 1, CHANNEL_NAME_MAX);
  requireKidsText(server.id, name);
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM channel_categories WHERE server_id = ?', server.id)!.n;
  if (count >= MAX_CATEGORIES) fail(400, `O servidor já tem ${MAX_CATEGORIES} categorias`);
  const pos = get<{ p: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM channel_categories WHERE server_id = ?', server.id)!.p;
  const id = randomUUID();
  run('INSERT INTO channel_categories (id, server_id, name, position) VALUES (?, ?, ?, ?)', id, server.id, name, pos);
  audit(server.id, uid(res), 'category_create', { target: { type: 'category', id, name } });
  serverChanged(server.id);
  res.json({ id });
});

api.patch('/categories/:id', (req, res) => {
  const cat = requireCategory(req.params.id, uid(res));
  const name = optStr(req.body?.name, 'nome', 1, CHANNEL_NAME_MAX);
  requireKidsText(cat.server_id, name);
  if (name) run('UPDATE channel_categories SET name = ? WHERE id = ?', name, cat.id);
  if (req.body?.move === 'up' || req.body?.move === 'down') {
    const siblings = all<CategoryRow>('SELECT * FROM channel_categories WHERE server_id = ? ORDER BY position, name', cat.server_id);
    swapAndRenumber(siblings, cat.id, req.body.move, 'channel_categories');
  }
  audit(cat.server_id, uid(res), 'category_update', {
    target: { type: 'category', id: cat.id, name: name || cat.name },
    changes: change('Nome', cat.name, name || cat.name),
    ifChanged: true,
  });
  serverChanged(cat.server_id);
  res.json({ ok: true });
});

api.delete('/categories/:id', (req, res) => {
  const cat = requireCategory(req.params.id, uid(res));
  tx(() => {
    // os canais ficam: voltam para fora das categorias, no fim de cada tipo
    for (const c of all<ChannelRow>('SELECT * FROM channels WHERE category_id = ? ORDER BY position, name', cat.id)) {
      run('UPDATE channels SET category_id = NULL, position = ? WHERE id = ?', nextChannelPosition(cat.server_id, c.type, null), c.id);
    }
    run('DELETE FROM channel_categories WHERE id = ?', cat.id);
  });
  audit(cat.server_id, uid(res), 'category_delete', { target: { type: 'category', id: cat.id, name: cat.name } });
  serverChanged(cat.server_id);
  res.json({ ok: true });
});

api.delete('/channels/:id', (req, res) => {
  const channel = requireChannelPerm(req.params.id, uid(res), P.MANAGE_CHANNELS);
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM channels WHERE server_id = ?', channel.server_id)!.n;
  if (count <= 1) fail(400, 'O servidor precisa ter pelo menos um canal');
  for (const v of voiceStatesFor(channel.server_id).filter((v) => v.channelId === channel.id)) {
    dropVoice(v.userId, 'A sala foi apagada.');
  }
  if (channel.type === 'study') {
    dropStudyChannel(channel.id);
    dropStudyShelf(channel.id);
  }
  run('DELETE FROM channels WHERE id = ?', channel.id);
  forgetChannelRules(channel.server_id, channel.id);
  // era a sala AFK do servidor: a função desliga (ninguém é movido para uma sala que não existe)
  run('UPDATE servers SET afk_channel_id = NULL WHERE id = ? AND afk_channel_id = ?', channel.server_id, channel.id);
  audit(channel.server_id, uid(res), 'channel_delete', { target: { type: 'channel', id: channel.id, name: channelLabel(channel.name, channel.type) } });
  serverChanged(channel.server_id);
  res.json({ ok: true });
});

api.put('/channels/:id/overwrites/:roleId', (req, res) => {
  const me = uid(res);
  const channel = requireChannelPerm(req.params.id, me, P.MANAGE_CHANNELS);
  const role = getRole(req.params.roleId);
  if (role.server_id !== channel.server_id) fail(400, 'Cargo inválido');
  if (!has(serverPermissions(channel.server_id, me), P.MANAGE_ROLES)) fail(403, 'Você precisa de "Gerenciar cargos"');
  // as mesmas regras da edição de cargos: só em cargos abaixo do seu, e só com permissões que você tem neste canal
  // (senão daria para se dar, num canal, o que o servidor não deu, ou trancar a moderação acima de você)
  if (!role.is_default && role.position >= highestPosition(channel.server_id, me)) {
    fail(403, 'Você só pode mudar as permissões de cargos abaixo do seu cargo mais alto');
  }
  const allow = int(req.body?.allow ?? 0, 'allow') & ALL_PERMISSIONS & ~P.ADMINISTRATOR;
  const deny = int(req.body?.deny ?? 0, 'deny') & ALL_PERMISSIONS & ~P.ADMINISTRATOR & ~allow;
  const old = get<{ allow: number; deny: number }>('SELECT allow, deny FROM channel_overwrites WHERE channel_id = ? AND role_id = ?', channel.id, role.id);
  const changed = (allow ^ (old?.allow ?? 0)) | (deny ^ (old?.deny ?? 0));
  if (changed & ~channelPermissions(channel, me)) fail(403, 'Você não pode conceder ou negar permissões que não tem neste canal');
  if (!allow && !deny) {
    run('DELETE FROM channel_overwrites WHERE channel_id = ? AND role_id = ?', channel.id, role.id);
  } else {
    run(
      `INSERT INTO channel_overwrites (channel_id, role_id, allow, deny) VALUES (?, ?, ?, ?)
       ON CONFLICT (channel_id, role_id) DO UPDATE SET allow = excluded.allow, deny = excluded.deny`,
      channel.id,
      role.id,
      allow,
      deny,
    );
  }
  audit(channel.server_id, me, 'channel_permissions', {
    target: { type: 'channel', id: channel.id, name: channelLabel(channel.name, channel.type) },
    ifChanged: true,
    changes: [
      ...permChange(`Liberado para ${role.name}`, old?.allow ?? 0, allow),
      ...permChange(`Negado para ${role.name}`, old?.deny ?? 0, deny),
    ],
  });
  serverChanged(channel.server_id);
  res.json({ ok: true });
});

// ============================================================ Cargos

/** Garante que o ator pode editar este cargo (abaixo do seu cargo mais alto). */
function requireManageableRole(roleId: string, me: string) {
  const role = getRole(roleId);
  requireServerPerm(role.server_id, me, P.MANAGE_ROLES);
  if (!role.is_default && role.position >= highestPosition(role.server_id, me)) {
    fail(403, 'Você só pode gerenciar cargos abaixo do seu cargo mais alto');
  }
  return role;
}

api.post('/servers/:id/roles', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.MANAGE_ROLES);
  const name = optStr(req.body?.name, 'nome', 1, 32) || 'novo cargo';
  requireKidsText(server.id, name);
  const id = randomUUID();
  tx(() => {
    run('UPDATE roles SET position = position + 1 WHERE server_id = ? AND is_default = 0', server.id);
    run(
      'INSERT INTO roles (id, server_id, name, color, permissions, position, is_default, hoist) VALUES (?, ?, ?, ?, ?, 1, 0, 0)',
      id,
      server.id,
      name,
      color(req.body?.color ?? null),
      everyoneRole(server.id).permissions,
    );
  });
  audit(server.id, me, 'role_create', { target: { type: 'role', id, name } });
  serverChanged(server.id);
  res.json(roleJson(getRole(id)));
});

api.patch('/roles/:id', (req, res) => {
  const me = uid(res);
  const role = requireManageableRole(req.params.id, me);
  const myPerms = serverPermissions(role.server_id, me);

  if (!role.is_default) {
    const name = optStr(req.body?.name, 'nome', 1, 32);
    requireKidsText(role.server_id, name);
    if (name) run('UPDATE roles SET name = ? WHERE id = ?', name, role.id);
    if (req.body?.color !== undefined) run('UPDATE roles SET color = ? WHERE id = ?', color(req.body.color), role.id);
    if (typeof req.body?.hoist === 'boolean') run('UPDATE roles SET hoist = ? WHERE id = ?', req.body.hoist ? 1 : 0, role.id);
  }
  if (req.body?.permissions !== undefined) {
    const next = int(req.body.permissions, 'permissões') & ALL_PERMISSIONS;
    const changed = next ^ role.permissions;
    if (changed & ~myPerms) fail(403, 'Você não pode conceder ou remover permissões que não possui');
    run('UPDATE roles SET permissions = ? WHERE id = ?', next, role.id);
  }
  if ((req.body?.move === 'up' || req.body?.move === 'down') && !role.is_default) {
    const ordered = all<RoleRow>('SELECT * FROM roles WHERE server_id = ? AND is_default = 0 ORDER BY position', role.server_id);
    const i = ordered.findIndex((r) => r.id === role.id);
    const j = req.body.move === 'up' ? i + 1 : i - 1;
    if (j >= 0 && j < ordered.length) {
      if (ordered[j].position >= highestPosition(role.server_id, me)) fail(403, 'Não é possível mover acima do seu cargo');
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
      tx(() => ordered.forEach((r, idx) => run('UPDATE roles SET position = ? WHERE id = ?', idx + 1, r.id)));
    }
  }
  const after = getRole(role.id);
  audit(role.server_id, me, 'role_update', {
    target: { type: 'role', id: role.id, name: after.is_default ? '@everyone' : after.name },
    ifChanged: true,
    changes: [
      ...change('Nome', role.name, after.name),
      ...change('Cor', role.color, after.color),
      ...change('Mostrar separado na lista', !!role.hoist, !!after.hoist),
      ...permChange('Permissões', role.permissions, after.permissions),
    ],
  });
  serverChanged(role.server_id);
  res.json(roleJson(after));
});

api.delete('/roles/:id', (req, res) => {
  const role = requireManageableRole(req.params.id, uid(res));
  if (role.is_default) fail(400, 'O cargo @everyone não pode ser apagado');
  run('DELETE FROM roles WHERE id = ?', role.id);
  audit(role.server_id, uid(res), 'role_delete', { target: { type: 'role', id: role.id, name: role.name } });
  serverChanged(role.server_id);
  res.json({ ok: true });
});

// ============================================================ Membros e moderação

api.put('/servers/:id/members/:userId/roles', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.MANAGE_ROLES);
  const target = req.params.userId;
  if (!isMember(server.id, target)) fail(404, 'Membro não encontrado');
  if (target !== me && !outranks(server.id, me, target)) fail(403, 'Você não pode gerenciar este membro');
  if (!Array.isArray(req.body?.roleIds)) fail(400, 'roleIds inválido');

  const mine = highestPosition(server.id, me);
  const wanted = new Set<string>(req.body.roleIds);
  const roles = all<RoleRow>('SELECT * FROM roles WHERE server_id = ? AND is_default = 0', server.id);
  const current = new Set(memberRoles(server.id, target).map((r) => r.id));

  const added: string[] = [];
  const removed: string[] = [];
  tx(() => {
    for (const r of roles) {
      if (r.position >= mine) continue; // não pode mexer em cargos iguais ou acima do seu
      if (wanted.has(r.id) && !current.has(r.id)) {
        run('INSERT INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)', server.id, target, r.id);
        added.push(r.name);
      } else if (!wanted.has(r.id) && current.has(r.id)) {
        run('DELETE FROM member_roles WHERE server_id = ? AND user_id = ? AND role_id = ?', server.id, target, r.id);
        removed.push(r.name);
      }
    }
  });
  audit(server.id, me, 'member_roles', { target: userTarget(target), changes: listChange('Cargos', added, removed), ifChanged: true });
  serverChanged(server.id);
  res.json({ ok: true });
});

api.delete('/servers/:id/members/:userId', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.KICK_MEMBERS);
  const target = req.params.userId;
  if (!isMember(server.id, target)) fail(404, 'Membro não encontrado');
  if (!outranks(server.id, me, target)) fail(403, 'Você não pode expulsar este membro');
  emitToUser(target, 'server:removed', { serverId: server.id, reason: `Você foi expulso de ${server.name}.` });
  dropVoice(target, 'Você foi expulso do servidor.');
  removeMember(server.id, target);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) || null : null;
  audit(server.id, me, 'member_kick', { target: userTarget(target), reason });
  res.json({ ok: true });
});

// ---- Banimentos: a pessoa sai e não volta por convite enquanto o ban existir ----

const isBanned = (serverId: string, userId: string) => !!get('SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ?', serverId, userId);

api.get('/servers/:id/bans', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.BAN_MEMBERS);
  const rows = all<{ user_id: string; reason: string | null; created_at: number; username: string; display_name: string; avatar_color: string; avatar_url: string | null; by_name: string | null }>(
    `SELECT b.user_id, b.reason, b.created_at, u.username, u.display_name, u.avatar_color, u.avatar_url, m.display_name AS by_name
     FROM server_bans b JOIN users u ON u.id = b.user_id LEFT JOIN users m ON m.id = b.banned_by
     WHERE b.server_id = ? ORDER BY b.created_at DESC`,
    server.id,
  );
  res.json(
    rows.map((r) => ({
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name,
      avatarColor: r.avatar_color,
      avatarUrl: r.avatar_url,
      reason: r.reason,
      bannedBy: r.by_name,
      createdAt: r.created_at,
    })),
  );
});

api.post('/servers/:id/bans', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.BAN_MEMBERS);
  const target = String(req.body?.userId ?? '');
  const reason = optStr(req.body?.reason?.trim?.() || undefined, 'motivo', 1, 300) ?? null;
  if (target === me) fail(400, 'Você não pode banir a si mesmo');
  if (target === server.owner_id) fail(403, 'O dono do servidor não pode ser banido');
  const user = get<{ id: string }>('SELECT id FROM users WHERE id = ?', target) ?? fail(404, 'Pessoa não encontrada');
  if (isBanned(server.id, user.id)) fail(409, 'Essa pessoa já está banida');
  // quem está no servidor só pode ser banido por quem tem cargo acima dela (como na expulsão)
  const member = isMember(server.id, user.id);
  if (member && !outranks(server.id, me, user.id)) fail(403, 'Você não pode banir este membro');
  run('INSERT INTO server_bans (server_id, user_id, reason, banned_by, created_at) VALUES (?, ?, ?, ?, ?)', server.id, user.id, reason, me, now());
  invalidateTrust(user.id);
  audit(server.id, me, 'member_ban', { target: userTarget(user.id), reason });
  if (member) {
    emitToUser(user.id, 'server:removed', { serverId: server.id, reason: `Você foi banido de ${server.name}.` });
    dropVoice(user.id, 'Você foi banido do servidor.');
    removeMember(server.id, user.id);
  }
  res.json({ ok: true });
});

api.delete('/servers/:id/bans/:userId', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.BAN_MEMBERS);
  if (!isBanned(server.id, req.params.userId)) fail(404, 'Essa pessoa não está banida');
  run('DELETE FROM server_bans WHERE server_id = ? AND user_id = ?', server.id, req.params.userId);
  invalidateTrust(req.params.userId);
  audit(server.id, uid(res), 'member_unban', { target: userTarget(req.params.userId) });
  res.json({ ok: true });
});

/** Valida uma ação de moderação de voz sobre um membro que está numa sala deste servidor. */
function voiceTarget(serverId: string, me: string, target: string, flag: number) {
  requireMember(serverId, me);
  const v = getVoiceState(target);
  if (!v || v.serverId !== serverId) fail(400, 'Este membro não está em uma sala de voz');
  if (!has(channelPermissions(getVoiceChannel(v!.channelId), me), flag)) fail(403, 'Você não tem permissão para isso');
  if (target !== me && !outranks(serverId, me, target)) fail(403, 'Você não pode moderar este membro');
  return v!;
}

/**
 * Moderação normal sobre alguém que também é alvo de um Mecenas: se quem tenta só teria o poder pelo contrato
 * e o Escudo do alvo está ligado, a recusa diz isso (em vez de "sem permissão").
 */
function shieldAware<T>(mecenas: MecenasPower, target: string, check: () => T): T {
  try {
    return check();
  } catch (err) {
    if (mecenas === 'shielded' && err instanceof HttpError && err.status === 403) {
      const name = get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', target)?.display_name ?? 'Essa pessoa';
      fail(409, `${name} está com o Escudo ligado`);
    }
    throw err;
  }
}

api.post('/servers/:id/members/:userId/voice-mute', async (req, res) => {
  const me = uid(res);
  const serverId = req.params.id;
  const target = req.params.userId;
  const muted = req.body?.muted !== false;
  const mecenas = mecenasPower(me, target, serverId);
  if (mecenas === 'yes') {
    // o Mecenas silencia o alvo dele sem precisar de cargo no servidor
    requireMember(serverId, me);
    await mecenasMute(me, target, muted, serverId);
    audit(serverId, me, muted ? 'voice_mute' : 'voice_unmute', { target: userTarget(target), reason: MECENATO });
    return res.json({ ok: true, muted });
  }
  if (getVoiceState(target)?.serverId === serverId) {
    const v = shieldAware(mecenas, target, () => voiceTarget(serverId, me, target, P.MUTE_MEMBERS));
    if (muted) await muteTracks(v.channelId, target, [TrackSource.MICROPHONE]);
  } else {
    shieldAware(mecenas, target, () => {
      requireServerPerm(serverId, me, P.MUTE_MEMBERS);
      if (!outranks(serverId, me, target)) fail(403, 'Você não pode moderar este membro');
    });
  }
  await setServerMute(serverId, target, muted);
  audit(serverId, me, muted ? 'voice_mute' : 'voice_unmute', { target: userTarget(target) });
  res.json({ ok: true, muted });
});

/** Ensurdecer pelo servidor: não há cargo para isso, só o Mecenas faz (ver contracts.ts). */
api.post('/servers/:id/members/:userId/voice-deafen', async (req, res) => {
  const me = uid(res);
  requireMember(req.params.id, me);
  const deafened = req.body?.deafened !== false;
  await mecenasDeafen(me, req.params.userId, deafened, req.params.id);
  audit(req.params.id, me, deafened ? 'voice_deafen' : 'voice_undeafen', { target: userTarget(req.params.userId), reason: MECENATO });
  res.json({ ok: true });
});

api.post('/servers/:id/members/:userId/voice-disconnect', async (req, res) => {
  const me = uid(res);
  const target = req.params.userId;
  const mecenas = mecenasPower(me, target, req.params.id);
  if (mecenas === 'yes') {
    requireMember(req.params.id, me);
    if (getVoiceState(target)?.serverId !== req.params.id) fail(400, 'Este membro não está em uma sala de voz');
    const room = getVoiceState(target)?.channelId;
    await mecenasDisconnect(me, target, req.params.id);
    audit(req.params.id, me, 'voice_disconnect', { target: userTarget(target), changes: roomChange(room), reason: MECENATO });
    return res.json({ ok: true });
  }
  const v = shieldAware(mecenas, target, () => voiceTarget(req.params.id, me, target, P.MOVE_MEMBERS));
  dropVoice(v.userId, 'Você foi desconectado da sala por um moderador.');
  await removeFromRoom(v.channelId, v.userId);
  audit(req.params.id, me, 'voice_disconnect', { target: userTarget(target), changes: roomChange(v.channelId) });
  res.json({ ok: true });
});

// ============================================================ Chamar atenção (estilo MSN)

const NUDGE_COOLDOWN_MS = 15_000;
const lastNudge = new Map<string, number>(); // `${de}:${para}` -> quando
// proteção contra bombardeio com várias contas: no máximo 6 nudges por minuto na mesma pessoa
const nudgesPerTarget = limiter(6, 60_000, { name: 'nudges' });

interface NudgePrefs {
  status?: string;
  notifications?: { nudges?: boolean };
  mutedNudges?: string[];
}

api.post('/servers/:id/members/:userId/nudge', (req, res) => {
  const me = uid(res);
  const target = req.params.userId;
  const server = requireMember(req.params.id, me);
  if (target === me) fail(400, 'Você não pode chamar a sua própria atenção');
  const targetUser = get<UserRow>('SELECT * FROM users WHERE id = ?', target);
  if (!targetUser || !isMember(server.id, target)) fail(404, 'Membro não encontrado');
  const name = get<{ nickname: string | null }>('SELECT nickname FROM members WHERE server_id = ? AND user_id = ?', server.id, target)?.nickname || targetUser!.display_name;
  // invisível: para quem chama, a pessoa está offline
  if (!isVisiblyOnline(target)) fail(409, `${name} está offline`);

  let prefs: NudgePrefs = {};
  try {
    prefs = JSON.parse(targetUser!.settings || '{}');
  } catch {
    // ignorado
  }
  if (prefs.status === 'dnd') fail(409, `${name} está em "Não perturbe"`);
  if (prefs.notifications?.nudges === false) fail(409, `${name} não está recebendo chamadas de atenção`);
  // a chamada leva uma mensagem: entre faixas de idade diferentes, só entre amigos (como a DM, ver shared/age.ts)
  if (!areFriends(me, target) && !strangersMayTalk(me, target)) fail(409, `${name} só recebe chamadas de atenção de amigos`);

  const key = `${me}:${target}`;
  const wait = (lastNudge.get(key) ?? 0) + NUDGE_COOLDOWN_MS - now();
  if (wait > 0) fail(429, `Calma! Espere ${Math.ceil(wait / 1000)}s para chamar de novo`);
  if (!nudgesPerTarget(target)) fail(429, `${name} já recebeu chamadas demais agora. Espere um pouco.`);
  lastNudge.set(key, now());

  // mensagem opcional junto da tremida (sem opção de copiar do lado de quem recebe, ver NudgeCard.tsx)
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 140) : '';

  // quem foi silenciado (ou bloqueado, em qualquer direção) não fica sabendo: a resposta é a mesma, só não entregamos
  if (!prefs.mutedNudges?.includes(me) && !blockedBetween(me, target)) {
    const sender = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
    const senderNick = get<{ nickname: string | null }>('SELECT nickname FROM members WHERE server_id = ? AND user_id = ?', server.id, me)?.nickname;
    const voice = getVoiceState(me);
    emitToUser(target, 'nudge', {
      from: { ...userJson(sender), nickname: senderNick ?? null },
      serverId: server.id,
      serverName: server.name,
      channelId: voice?.serverId === server.id ? voice.channelId : null,
      at: now(),
      message: message || undefined,
    });
  }
  res.json({ ok: true });
});

api.post('/servers/:id/members/:userId/stop-stream', async (req, res) => {
  const v = voiceTarget(req.params.id, uid(res), req.params.userId, P.MUTE_MEMBERS);
  emitToUser(v.userId, 'voice:stop-stream', { reason: 'Um moderador encerrou sua transmissão.' });
  await muteTracks(v.channelId, v.userId, [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]);
  audit(req.params.id, uid(res), 'stream_stop', { target: userTarget(v.userId), changes: roomChange(v.channelId) });
  res.json({ ok: true });
});

// ============================================================ Convites

const inviteJson = (i: InviteRow & { creator_name?: string }) => ({
  code: i.code,
  serverId: i.server_id,
  creatorId: i.creator_id,
  creatorName: i.creator_name,
  uses: i.uses,
  maxUses: i.max_uses,
  expiresAt: i.expires_at,
  createdAt: i.created_at,
});

const inviteValid = (i: InviteRow) => (!i.expires_at || i.expires_at > now()) && (!i.max_uses || i.uses < i.max_uses);

api.get('/servers/:id/invites', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.CREATE_INVITE);
  const canManage = has(serverPermissions(server.id, me), P.MANAGE_SERVER);
  const rows = all<InviteRow & { creator_name: string }>(
    `SELECT i.*, u.display_name AS creator_name FROM invites i JOIN users u ON u.id = i.creator_id
     WHERE i.server_id = ? ORDER BY i.created_at DESC`,
    server.id,
  );
  res.json(rows.filter((i) => inviteValid(i) && (canManage || i.creator_id === me)).map(inviteJson));
});

const inviteCreateRate = limiter(10, 60 * 60_000, { name: 'invite-create' });

/** "em 7 dias", "em 12 horas", "em 30 minutos" (validade do convite, no registro de auditoria). */
function inviteExpiry(seconds: number) {
  if (seconds % 86_400 === 0) return `em ${seconds / 86_400} dia(s)`;
  if (seconds % 3600 === 0) return `em ${seconds / 3600} hora(s)`;
  return `em ${Math.round(seconds / 60)} minuto(s)`;
}

api.post('/servers/:id/invites', (req, res) => {
  const me = uid(res);
  if (!inviteCreateRate(me)) fail(429, 'Muitos convites criados em pouco tempo. Espere um pouco.');
  const server = requireServerPerm(req.params.id, me, P.CREATE_INVITE);
  const maxUses = Math.max(0, Math.min(1000, Number(req.body?.maxUses ?? 0) | 0));
  const expiresIn = Number(req.body?.expiresIn ?? 7 * 24 * 3600) | 0; // segundos; 0 = nunca
  const invite: InviteRow = {
    code: randomBytes(6).toString('base64url'),
    server_id: server.id,
    creator_id: me,
    uses: 0,
    max_uses: maxUses,
    expires_at: expiresIn > 0 ? now() + expiresIn * 1000 : null,
    created_at: now(),
  };
  run(
    'INSERT INTO invites (code, server_id, creator_id, uses, max_uses, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)',
    invite.code,
    invite.server_id,
    me,
    invite.max_uses,
    invite.expires_at,
    invite.created_at,
  );
  audit(server.id, me, 'invite_create', {
    target: { type: 'invite', id: invite.code, name: invite.code },
    changes: [
      ...change('Usos', null, maxUses ? `até ${maxUses}` : 'sem limite'),
      ...change('Expira', null, expiresIn > 0 ? inviteExpiry(expiresIn) : 'nunca'),
    ],
  });
  res.json(inviteJson(invite));
});

api.delete('/invites/:code', (req, res) => {
  const me = uid(res);
  const invite = get<InviteRow>('SELECT * FROM invites WHERE code = ?', req.params.code) ?? fail(404, 'Convite não encontrado');
  if (invite.creator_id !== me) requireServerPerm(invite.server_id, me, P.MANAGE_SERVER);
  run('DELETE FROM invites WHERE code = ?', invite.code);
  audit(invite.server_id, me, 'invite_delete', {
    target: { type: 'invite', id: invite.code, name: invite.code },
    changes: invite.creator_id !== me ? change('Criado por', null, userName(invite.creator_id)) : [],
  });
  res.json({ ok: true });
});

api.post('/invites/:code', humansOnly, (req, res) => {
  const me = uid(res);
  const invite = get<InviteRow>('SELECT * FROM invites WHERE code = ?', req.params.code);
  if (!invite || !inviteValid(invite)) fail(404, 'Convite inválido ou expirado');
  const server = getServer(invite!.server_id);
  if (!isMember(server.id, me)) {
    if (isBanned(server.id, me)) fail(403, `Você foi banido de ${server.name}.`);
    requireKidsJoin(server.id, me);
    requireJoinTrust(server.id, server.name, me);
    tx(() => {
      run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', server.id, me, now());
      run('UPDATE invites SET uses = uses + 1 WHERE code = ?', invite!.code);
    });
    joinServerRoom(me, server.id);
    serverChanged(server.id);
    if (server.kids) notifyGuardianJoin(me, server.name);
  }
  // cargos que a pessoa trouxe do Discord (se entrou com o Discord pelo convite de um servidor trazido de lá)
  const carried = deliverCarried(server, me);
  res.json({ ...serverJson(server), ...(typeof carried === 'object' ? { carried } : {}) });
});

/**
 * Dá os cargos que a pessoa trouxe do Discord (guardados no login). Cargo que manda no servidor vira pedido, e o
 * dono fica sabendo na hora.
 */
function deliverCarried(server: ServerRow, me: string) {
  const carried = discordRoles.applyCarried(server.id, me);
  if (typeof carried === 'string') return carried;
  // o apelido de lá: só se a pessoa pode ter apelido aqui e ele passa pelas regras do servidor
  if (carried.nick) {
    const perms = serverPermissions(server.id, me);
    let ok = has(perms, P.CHANGE_NICKNAME) || has(perms, P.MANAGE_NICKNAMES);
    try {
      requireKidsText(server.id, carried.nick);
    } catch {
      ok = false;
    }
    if (ok) run("UPDATE members SET nickname = ? WHERE server_id = ? AND user_id = ? AND (nickname IS NULL OR nickname = '')", carried.nick, server.id, me);
  }
  if (carried.granted.length) audit(server.id, me, 'member_roles', { target: userTarget(me), changes: listChange('Cargos (do Discord)', carried.granted, []) });
  serverChanged(server.id);
  const who = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  if (carried.pending.length && server.owner_id !== me) {
    emitToUser(server.owner_id, 'discord:role-request', {
      serverId: server.id,
      serverName: server.name,
      displayName: who.display_name,
      roles: carried.pending,
    });
  }
  // o dono do servidor no Discord chegou numa cópia que outra pessoa trouxe: quem cuida daqui fica sabendo
  if (carried.guildOwner && server.owner_id !== me) {
    emitToUser(server.owner_id, 'discord:guild-owner', { serverId: server.id, serverName: server.name, displayName: who.display_name });
  }
  const { granted, pending } = carried;
  return { granted, pending };
}

/** Quem já é membro traz os cargos do Discord depois (voltou do login com o Discord por /auth/discord/start?server=). */
api.post('/servers/:id/discord-roles/claim', humansOnly, (req, res) => {
  const me = uid(res);
  const server = get<ServerRow>('SELECT * FROM servers WHERE id = ?', req.params.id) ?? fail(404, 'Servidor não encontrado');
  if (!isMember(server.id, me)) fail(403, 'Você não está nesse servidor.');
  const carried = deliverCarried(server, me);
  if (carried === 'already') fail(400, 'Você já trouxe seus cargos do Discord pra este servidor.');
  if (carried === 'used') fail(400, 'Essa conta do Discord já trouxe cargos pra este servidor, em outra conta do Concord.');
  if (carried === 'none') fail(400, 'Não achamos você nesse servidor do Discord. Entre com a conta do Discord que estava lá.');
  res.json({ carried });
});

/** Pedidos de cargo que esperam o dono: quem chegou do Discord com um cargo que manda no servidor. */
api.get('/servers/:id/discord-roles', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_ROLES);
  const info = discordRoles.importInfo(server.id);
  if (!info) return res.json(null);
  const came = discordRoles.arrivals(server.id);
  res.json({
    rolesUntil: info.roles_until,
    memberCount: info.member_count,
    arrived: came.length,
    arrivals: came.slice(0, 12).map((a) => ({ userId: a.user_id, displayName: a.display_name, avatarUrl: a.avatar_url, avatarColor: a.avatar_color, at: a.at })),
    requests: discordRoles.listRequests(server.id).map((q) => ({
      userId: q.user_id,
      displayName: q.display_name,
      username: q.username,
      avatarUrl: q.avatar_url,
      avatarColor: q.avatar_color,
      roleId: q.role_id,
      roleName: q.role_name,
      roleColor: q.color,
      at: q.created_at,
    })),
  });
});

api.post('/servers/:id/discord-roles/:userId/:roleId', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.MANAGE_ROLES);
  const role = get<RoleRow>('SELECT * FROM roles WHERE id = ? AND server_id = ?', req.params.roleId, server.id) ?? fail(404, 'Cargo não encontrado');
  const give = req.body?.give === true;
  if (give && server.owner_id !== me && role.position >= highestPosition(server.id, me)) fail(403, 'Esse cargo é igual ou mais alto que o seu.');
  if (!discordRoles.answerRequest(server.id, req.params.userId, role.id, give)) fail(404, 'Esse pedido já foi respondido.');
  if (give) {
    audit(server.id, me, 'member_roles', { target: userTarget(req.params.userId), changes: listChange('Cargos (do Discord)', [role.name], []) });
    serverChanged(server.id);
  }
  res.json({ ok: true });
});

// ============================================================ Servidores públicos ("Descobrir")

/** Servidores públicos, dos mais cheios para os mais vazios (busca pelo nome ou pela descrição). */
api.get('/discover', (req, res) => {
  const me = uid(res);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 50).toLowerCase() : '';
  const rows = all<ServerRow & { members: number; mine: number }>(
    `SELECT s.*, (SELECT COUNT(*) FROM members m WHERE m.server_id = s.id) AS members,
            EXISTS (SELECT 1 FROM members m WHERE m.server_id = s.id AND m.user_id = ?) AS mine
       FROM servers s
      WHERE s.public = 1
        AND NOT EXISTS (SELECT 1 FROM server_bans b WHERE b.server_id = s.id AND b.user_id = ?)
        AND (s.kids = 0 OR ? = 1)
        AND (? = '' OR lower(s.name) LIKE ? OR lower(s.description) LIKE ?)
      ORDER BY members DESC, s.created_at
      LIMIT 60`,
    me,
    me,
    // servidor baixinho só aparece para quem pode entrar nele
    kidsProblem(me) ? 0 : 1,
    q,
    `%${q}%`,
    `%${q}%`,
  );
  const online = new Set(visibleOnlineIds());
  res.json(
    rows.map((s) => ({
      ...serverJson(s),
      memberCount: s.members,
      onlineCount: all<{ user_id: string }>('SELECT user_id FROM members WHERE server_id = ?', s.id).filter((m) => online.has(m.user_id)).length,
      joined: !!s.mine,
    })),
  );
});

const publicJoinRate = limiter(20, 60 * 60_000, { name: 'public-join' });

/** Entrar num servidor público sem convite (banido continua barrado). */
api.post('/servers/:id/join', humansOnly, (req, res) => {
  const me = uid(res);
  const server = get<ServerRow>('SELECT * FROM servers WHERE id = ?', req.params.id);
  if (!server || !server.public) fail(404, 'Esse servidor não é público. Peça um convite.');
  if (!isMember(server!.id, me)) {
    if (isBanned(server!.id, me)) fail(403, `Você foi banido de ${server!.name}.`);
    if (!publicJoinRate(me)) fail(429, 'Muitas entradas em pouco tempo. Espere um pouco.');
    requireKidsJoin(server!.id, me);
    requireJoinTrust(server!.id, server!.name, me);
    run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', server!.id, me, now());
    joinServerRoom(me, server!.id);
    serverChanged(server!.id);
    if (server!.kids) notifyGuardianJoin(me, server!.name);
  }
  res.json(serverJson(server!));
});

// ============================================================ Mensagens

api.get('/channels/:id/messages', (req, res) => {
  const channel = requireChannelPerm(req.params.id, uid(res), P.VIEW_CHANNEL);
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
  const rows = all<MessageWithAuthor>(
    `${MESSAGE_SELECT} WHERE m.channel_id = ? AND (m.thread_id IS NULL OR m.also_channel = 1) AND m.created_at < ? ORDER BY m.created_at DESC LIMIT ?`,
    channel.id,
    before,
    limit,
  );
  res.json(rows.reverse().map(messageJson));
});

/**
 * Uma thread: a mensagem que abriu, o resumo, se eu sigo e as respostas, aos poucos: as 50 mais recentes (na ordem
 * de leitura) e, com `before` (a hora da mais antiga que já tenho), as anteriores. `hasMore` diz se ainda tem antes.
 */
api.get('/messages/:id/thread', (req, res) => {
  const me = uid(res);
  const rootRow = get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, req.params.id) ?? fail(404, 'Mensagem não encontrada');
  requireChannelPerm(rootRow.channel_id, me, P.VIEW_CHANNEL);
  if (rootRow.thread_id) fail(400, 'Isso já é uma resposta de thread');
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
  const page = all<MessageWithAuthor>(
    `${MESSAGE_SELECT} WHERE m.thread_id = ? AND m.created_at < ? ORDER BY m.created_at DESC LIMIT ?`,
    rootRow.id,
    before,
    limit + 1,
  );
  const hasMore = page.length > limit;
  const replies = page.slice(0, limit).reverse().map(messageJson);
  const f = get<{ following: number }>('SELECT following FROM thread_followers WHERE thread_id = ? AND user_id = ?', rootRow.id, me);
  res.json({ root: messageJson(rootRow), replies, hasMore, following: !!f?.following });
});

// ---- Busca de mensagens (lupa / Ctrl+F) ----
// Varre todos os canais de texto e os chats das salas de voz que a pessoa vê no servidor, ou todas as conversas
// privadas dela. Só o texto das mensagens (figurinha e jogo ficam de fora), das mais novas para as mais antigas,
// 25 por página (`before` = data da última recebida).

const SEARCH_PAGE = 25;
const searchRate = limiter(40, 60_000, { name: 'search' });

/** O termo da busca (2 a 100 letras) no formato do LIKE, com % e _ escapados. */
function searchPattern(raw: unknown): string {
  const q = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (q.length < 2) fail(400, 'Digite pelo menos 2 letras');
  if (q.length > 100) fail(400, 'Busca grande demais');
  // dobrado como o texto das mensagens no SQL (fold): sem acento e em minúsculas
  return `%${foldText(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

interface SearchRow {
  id: string;
  content: string;
  created_at: number;
  author_id: string;
  display_name: string;
  username: string;
  avatar_color: string;
  avatar_url: string | null;
}
const searchAuthor = (r: SearchRow & { nickname?: string | null }) => ({
  id: r.author_id,
  name: r.nickname || r.display_name,
  username: r.username,
  avatarColor: r.avatar_color,
  avatarUrl: r.avatar_url,
});

api.get('/servers/:id/search', (req, res) => {
  const me = uid(res);
  const server = requireMember(req.params.id, me);
  const pattern = searchPattern(req.query.q);
  if (!searchRate(me)) fail(429, 'Muitas buscas em pouco tempo. Espere um pouco.');
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const channels = all<ChannelRow>("SELECT * FROM channels WHERE server_id = ? AND type IN ('text', 'voice')", server.id).filter((c) =>
    has(channelPermissions(c, me), P.VIEW_CHANNEL),
  );
  if (!channels.length) return res.json({ results: [], hasMore: false });
  const byId = new Map(channels.map((c) => [c.id, c]));
  const rows = all<SearchRow & { channel_id: string; nickname: string | null }>(
    `SELECT m.id, m.content, m.created_at, m.channel_id, m.author_id, u.display_name, u.username, u.avatar_color, u.avatar_url, mb.nickname
     FROM messages m JOIN users u ON u.id = m.author_id
     LEFT JOIN members mb ON mb.server_id = ? AND mb.user_id = m.author_id
     WHERE m.channel_id IN (${channels.map(() => '?').join(',')}) AND m.kind = 'text' AND (m.thread_id IS NULL OR m.also_channel = 1) AND fold(m.content) LIKE ? ESCAPE '\\' AND m.created_at < ?
     ORDER BY m.created_at DESC LIMIT ?`,
    server.id,
    ...channels.map((c) => c.id),
    pattern,
    before,
    SEARCH_PAGE + 1,
  );
  res.json({
    hasMore: rows.length > SEARCH_PAGE,
    results: rows.slice(0, SEARCH_PAGE).map((r) => ({
      id: r.id,
      content: r.content,
      createdAt: r.created_at,
      author: searchAuthor(r),
      place: { kind: 'channel' as const, serverId: server.id, id: r.channel_id, name: byId.get(r.channel_id)!.name, type: byId.get(r.channel_id)!.type },
    })),
  });
});

api.get('/dms/search', (req, res) => {
  const me = uid(res);
  const pattern = searchPattern(req.query.q);
  if (!searchRate(me)) fail(429, 'Muitas buscas em pouco tempo. Espere um pouco.');
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const rows = all<SearchRow & { dm_id: string; other_name: string }>(
    `SELECT m.id, m.content, m.created_at, m.dm_id, m.author_id, u.display_name, u.username, u.avatar_color, u.avatar_url, o.display_name AS other_name
     FROM dm_messages m JOIN dm_channels d ON d.id = m.dm_id JOIN users u ON u.id = m.author_id
     JOIN users o ON o.id = CASE WHEN d.user_a = ? THEN d.user_b ELSE d.user_a END
     WHERE (d.user_a = ? OR d.user_b = ?) AND m.kind = 'text' AND fold(m.content) LIKE ? ESCAPE '\\' AND m.created_at < ?
     ORDER BY m.created_at DESC LIMIT ?`,
    me,
    me,
    me,
    pattern,
    before,
    SEARCH_PAGE + 1,
  );
  res.json({
    hasMore: rows.length > SEARCH_PAGE,
    results: rows.slice(0, SEARCH_PAGE).map((r) => ({
      id: r.id,
      content: r.content,
      createdAt: r.created_at,
      author: searchAuthor(r),
      place: { kind: 'dm' as const, id: r.dm_id, name: r.other_name },
    })),
  });
});

// ---- Anexos ----

interface AttachmentJson {
  id: string;
  name: string;
  size: number;
  url: string;
  image: boolean;
  /** saiu pelo prazo ou pela cota do servidor (ver storage.ts): a mensagem fica, sem o arquivo */
  expired?: boolean;
}
const attachmentJson = (a: AttachmentRow): AttachmentJson => ({ id: a.id, name: a.name, size: a.size, url: a.url, image: !!a.image });
/** O anexo como vai para o app: o banco guarda o link puro, quem vê a mensagem recebe o link assinado. */
function attachmentOut(a: AttachmentJson): AttachmentJson {
  return { ...a, url: signFileUrl(a.url) };
}

const MAX_ATTACHMENTS = 10;
const attachmentBody = express.raw({ type: () => true, limit: '21mb' });
const uploadsPerUser = limiter(60, 60 * 60_000, { name: 'uploads' });

/** Envia um arquivo; ele só aparece para alguém quando vai junto de uma mensagem. */
api.post('/attachments', humansOnly, attachmentBody, (req, res) => {
  const me = uid(res);
  if (!uploadsPerUser(me)) fail(429, 'Muitos arquivos em pouco tempo. Espere um pouco.');
  // ?name=a&name=b chega como lista: só um nome de verdade vale
  const name = cleanFileName(typeof req.query.name === 'string' ? req.query.name : undefined);
  const { url, image } = saveAttachment(me, req.body, name);
  const row: AttachmentRow = { id: randomUUID(), uploader_id: me, url, name, size: (req.body as Buffer).length, image: image ? 1 : 0, message_id: null, created_at: now() };
  run(
    'INSERT INTO attachments (id, uploader_id, url, name, size, image, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)',
    row.id,
    row.uploader_id,
    row.url,
    row.name,
    row.size,
    row.image,
    row.created_at,
  );
  res.json(attachmentOut(attachmentJson(row)));
});

/** Confere os anexos de uma mensagem nova: enviados por quem manda e ainda sem mensagem. */
function pendingAttachments(raw: unknown, me: string): AttachmentRow[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_ATTACHMENTS || raw.some((x) => typeof x !== 'string')) fail(400, `Até ${MAX_ATTACHMENTS} anexos por mensagem`);
  const ids = [...new Set(raw as string[])];
  const rows = ids.map((id) => get<AttachmentRow>('SELECT * FROM attachments WHERE id = ? AND uploader_id = ? AND message_id IS NULL', id, me));
  if (rows.some((r) => !r)) fail(400, 'Um dos anexos expirou. Envie o arquivo de novo.');
  return rows as AttachmentRow[];
}

const attachmentsField = (rows: AttachmentRow[]) => (rows.length ? JSON.stringify(rows.map(attachmentJson)) : null);
function claimAttachments(rows: AttachmentRow[], messageId: string) {
  for (const r of rows) run('UPDATE attachments SET message_id = ? WHERE id = ?', messageId, r.id);
}

/** Mensagem apagada: os arquivos dela também saem do disco. */
function deleteAttachments(messageId: string) {
  for (const a of all<AttachmentRow>('SELECT * FROM attachments WHERE message_id = ?', messageId)) removeUpload(a.url);
  run('DELETE FROM attachments WHERE message_id = ?', messageId);
}

/**
 * Mensagem de um webhook (ver webhooks.ts): os arquivos chegam junto no pedido, então são gravados aqui,
 * já presos à mensagem. Avisa quem foi mencionado por @usuario (o @todos não vale: a conta não é membro).
 */
async function deliverWebhookMessage(channel: ChannelRow, authorId: string, content: string, files: WebhookFile[], data: unknown, root: MessageRow | null = null) {
  // servidor baixinho não recebe webhook (quem tem o link falaria com os adolescentes sem conta e sem idade)
  requireNoUploadsInKids(channel.server_id, 'mensagens de webhook');
  if (files.length) makeRoom(channel.server_id, files.reduce((n, f) => n + f.buf.length, 0));
  const id = randomUUID();
  const rows: AttachmentRow[] = files.map((f) => {
    const name = cleanFileName(f.name);
    const { url, image } = saveAttachment(authorId, f.buf, name);
    return { id: randomUUID(), uploader_id: authorId, url, name, size: f.buf.length, image: image ? 1 : 0, message_id: id, created_at: now() };
  });
  tx(() => {
    run(
      "INSERT INTO messages (id, channel_id, author_id, content, kind, data, attachments, thread_id, created_at) VALUES (?, ?, ?, ?, 'text', ?, ?, ?, ?)",
      id,
      channel.id,
      authorId,
      content,
      data ? JSON.stringify(data) : null,
      attachmentsField(rows),
      root?.id ?? null,
      now(),
    );
    for (const r of rows) {
      run(
        'INSERT INTO attachments (id, uploader_id, url, name, size, image, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        r.id,
        r.uploader_id,
        r.url,
        r.name,
        r.size,
        r.image,
        r.message_id,
        r.created_at,
      );
    }
  });
  const msg = messageJson(get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, id)!);
  if (!root) await emitToChannel(channel, 'message:new', msg);
  const mentioned = content ? notifyMentions(channel, authorId, content, msg) : [];
  if (root) await onReply(channel, root, authorId, msg, mentioned);
  else pushAllLevel(channel, authorId, msg, mentioned);
  return msg;
}

/** Texto da mensagem: pode ficar vazio quando vai só com anexos. */
function messageContent(raw: unknown, hasAttachments: boolean) {
  if (hasAttachments && (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim()))) return '';
  return str(raw, 'mensagem', 1, 2000);
}

// faxina de hora em hora: arquivos enviados e nunca mandados (1 dia), e os de mensagens que sumiram
// (canal, servidor ou conta apagados levam as mensagens junto, mas não os arquivos)
setInterval(() => {
  const orphans = all<AttachmentRow>(
    `SELECT * FROM attachments WHERE (message_id IS NULL AND created_at < ?)
       OR (message_id IS NOT NULL AND message_id NOT IN (SELECT id FROM messages) AND message_id NOT IN (SELECT id FROM dm_messages))`,
    now() - 24 * 60 * 60_000,
  );
  for (const a of orphans) {
    removeUpload(a.url);
    run('DELETE FROM attachments WHERE id = ?', a.id);
  }
}, 60 * 60_000).unref();

// anti-flood: por pessoa (ou bot), somando canais e conversas privadas. Uma conversa animada não chega perto disso.
const messagesBurst = limiter(10, 10_000, { name: 'messages-burst' });
const messagesMinute = limiter(30, 60_000, { name: 'messages-minute' });
function requireMessageQuota(me: string) {
  if (!messagesBurst(me) || !messagesMinute(me)) fail(429, 'Calma! Você está mandando mensagens rápido demais. Espere alguns segundos.');
}

api.post('/channels/:id/messages', async (req, res) => {
  const me = uid(res);
  const channel = requireChannelPerm(req.params.id, me, P.SEND_MESSAGES);
  requireMessageQuota(me);
  if (channel.type === 'forum') fail(400, 'Num fórum, crie um post');
  const files = pendingAttachments(req.body?.attachments, me);
  if (files.length) requireNoUploadsInKids(channel.server_id, 'imagens nem arquivos');
  const content = messageContent(req.body?.content, files.length > 0);
  requireKidsText(channel.server_id, content);
  // cota do servidor: os anexos mais antigos saem para caber os novos (ver storage.ts)
  if (files.length) makeRoom(channel.server_id, files.reduce((n, f) => n + f.size, 0));
  const replyTo = replyTarget(req.body?.replyTo, 'messages', 'channel_id', channel.id);
  // resposta numa thread: só aparece dentro dela, a não ser com "também enviar para o canal"
  const root = req.body?.threadId ? threadRoot(req.body.threadId, channel.id) : null;
  const alsoChannel = !!root && req.body?.alsoChannel === true;
  const id = randomUUID();
  run(
    'INSERT INTO messages (id, channel_id, author_id, content, attachments, reply_to, thread_id, also_channel, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    channel.id,
    me,
    content,
    attachmentsField(files),
    replyTo,
    root?.id ?? null,
    alsoChannel ? 1 : 0,
    now(),
  );
  claimAttachments(files, id);
  const msg = messageJson(get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, id)!);
  if (!root || alsoChannel) await emitToChannel(channel, 'message:new', msg);
  const mentioned = notifyMentions(channel, me, content, msg);
  if (root) await onReply(channel, root, me, msg, mentioned);
  if (!root || alsoChannel) pushAllLevel(channel, me, msg, mentioned);
  // quem escreve já leu até a própria mensagem
  if (!root || alsoChannel) markRead(me, channel.id, msg.createdAt);
  jamFromChat(channel, me, content);
  res.json(msg);
  // depois de responder: quem disparou spam fica sabendo pelo aviso de quarentena, e a mensagem some
  await guardSpam(channel, me, { id, content }).catch((err) => console.error('[antispam]', err));
});

// ============================================================ Antispam e quarentena (ver antispam.ts)

/** Fica de fora do antispam: dono, bots, quem modera (apaga mensagens, expulsa ou administra) e os cargos isentos. */
function spamExempt(serverId: string, userId: string, exemptRoleIds: string[]) {
  if (getServer(serverId).owner_id === userId) return true;
  if (get<{ is_bot: number }>('SELECT is_bot FROM users WHERE id = ?', userId)?.is_bot) return true;
  const perms = serverPermissions(serverId, userId);
  if (has(perms, P.MANAGE_MESSAGES) || has(perms, P.KICK_MEMBERS)) return true;
  return memberRoles(serverId, userId).some((r) => exemptRoleIds.includes(r.id));
}

/** Confere a mensagem; se for spam, apaga o disparo, põe a pessoa na quarentena e avisa a moderação. */
async function guardSpam(channel: ChannelRow, me: string, msg: { id: string; content: string }) {
  const settings = antispamSettings(channel.server_id);
  if (!settings.enabled || isQuarantined(channel.server_id, me) || spamExempt(channel.server_id, me, settings.exemptRoleIds)) return;
  const hit = checkMessage(channel.server_id, me, { id: msg.id, channelId: channel.id, content: msg.content }, settings.sensitivity);
  if (!hit) return;
  forgetRecent(channel.server_id, me);
  const until = quarantine(channel.server_id, me, hit.reason, settings.quarantineMinutes);
  let deleted = 0;
  for (const id of hit.messageIds) {
    const row = get<MessageRow>('SELECT * FROM messages WHERE id = ? AND author_id = ?', id, me);
    if (!row) continue;
    const ch = getChannel(row.channel_id);
    run('DELETE FROM messages WHERE id = ?', id);
    deleteAttachments(id);
    deleted++;
    if (row.thread_id) {
      const t = recount(row.thread_id);
      if (t) await emitToChannel(ch, 'thread:update', { channelId: ch.id, rootId: t.id, thread: threadJson(t) });
    }
    await emitToChannel(ch, 'message:delete', { id, channelId: ch.id });
  }
  audit(channel.server_id, null, 'member_quarantine', { target: userTarget(me), reason: `Antispam: ${hit.reason}`, actorName: 'Antispam' });
  const server = getServer(channel.server_id);
  // o app de todo mundo recalcula as permissões (a pessoa perde o campo de mensagem) e a voz acompanha
  serverChanged(server.id);
  resyncServerVoice(server.id);
  emitToUser(me, 'antispam:quarantined', { serverId: server.id, serverName: server.name, reason: hit.reason, until });
  const name = get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', me)?.display_name ?? 'Alguém';
  for (const { user_id } of all<{ user_id: string }>('SELECT user_id FROM members WHERE server_id = ?', server.id)) {
    const perms = serverPermissions(server.id, user_id);
    if (user_id !== me && (has(perms, P.KICK_MEMBERS) || has(perms, P.BAN_MEMBERS) || has(perms, P.MANAGE_MESSAGES))) {
      emitToUser(user_id, 'antispam:caught', { serverId: server.id, serverName: server.name, userId: me, name, reason: hit.reason, deleted });
    }
  }
}

// quarentenas com prazo: quando acaba, a pessoa volta a escrever e o app de todo mundo fica sabendo
setInterval(() => {
  for (const { serverId, userId } of expiredQuarantines()) {
    serverChanged(serverId);
    resyncServerVoice(serverId);
    emitToUser(userId, 'antispam:released', { serverId });
  }
}, 30_000).unref();

const canSeeQuarantine = (perms: number) => has(perms, P.KICK_MEMBERS) || has(perms, P.BAN_MEMBERS) || has(perms, P.MANAGE_MESSAGES);

api.get('/servers/:id/antispam', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_SERVER);
  res.json(antispamSettings(server.id));
});

api.put('/servers/:id/antispam', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.MANAGE_SERVER);
  const before = antispamSettings(server.id);
  const b = req.body ?? {};
  const sensitivity = SENSITIVITIES.includes(b.sensitivity) ? (b.sensitivity as Sensitivity) : fail(400, 'Sensibilidade inválida');
  const minutes = QUARANTINE_MINUTES.includes(b.quarantineMinutes) ? (b.quarantineMinutes as number) : fail(400, 'Duração inválida');
  const roles = new Set(all<{ id: string }>('SELECT id FROM roles WHERE server_id = ? AND is_default = 0', server.id).map((r) => r.id));
  const exempt = Array.isArray(b.exemptRoleIds) ? [...new Set(b.exemptRoleIds.filter((id: unknown) => typeof id === 'string' && roles.has(id)))] as string[] : [];
  const after = { enabled: b.enabled === true, sensitivity, quarantineMinutes: minutes, exemptRoleIds: exempt };
  saveAntispamSettings(server.id, after);
  const label = { low: 'baixa', normal: 'normal', high: 'alta' };
  const duration = (m: number) => (m === 0 ? 'até liberar' : m < 60 ? `${m} min` : m === 60 ? '1 hora' : `${m / 60} horas`);
  audit(server.id, me, 'antispam_settings', {
    target: { type: 'server', id: server.id, name: server.name },
    ifChanged: true,
    changes: [
      ...change('Ligado', before.enabled, after.enabled),
      ...change('Sensibilidade', label[before.sensitivity], label[after.sensitivity]),
      ...change('Quarentena', duration(before.quarantineMinutes), duration(after.quarantineMinutes)),
      ...change('Cargos isentos', before.exemptRoleIds.length, after.exemptRoleIds.length),
    ],
  });
  res.json(after);
});

api.get('/servers/:id/quarantine', (req, res) => {
  const me = uid(res);
  const server = requireMember(req.params.id, me);
  if (!canSeeQuarantine(serverPermissions(server.id, me))) fail(403, 'Você não tem permissão para isso');
  res.json(
    quarantineList(server.id).map((q) => {
      const u = get<UserRow>('SELECT * FROM users WHERE id = ?', q.user_id);
      return {
        userId: q.user_id,
        username: u?.username ?? '',
        displayName: u?.display_name ?? 'Conta apagada',
        avatarColor: u?.avatar_color ?? '#888',
        avatarUrl: u?.avatar_url ?? null,
        reason: q.reason,
        createdAt: q.created_at,
        until: q.until,
      };
    }),
  );
});

/** Liberar: falso positivo (ou a pessoa já recuperou a conta). Expulsar e banir usam as rotas de sempre. */
api.delete('/servers/:id/quarantine/:userId', (req, res) => {
  const me = uid(res);
  const server = requireMember(req.params.id, me);
  if (!canSeeQuarantine(serverPermissions(server.id, me))) fail(403, 'Você não tem permissão para isso');
  if (!isQuarantined(server.id, req.params.userId)) fail(404, 'Essa pessoa não está na quarentena');
  release(server.id, req.params.userId);
  audit(server.id, me, 'member_release', { target: userTarget(req.params.userId) });
  serverChanged(server.id);
  resyncServerVoice(server.id);
  emitToUser(req.params.userId, 'antispam:released', { serverId: server.id });
  res.json({ ok: true });
});

// ============================================================ Jam do Spotify na sala de voz (ver realtime.ts)

// links de convite de Jam aceitos no botão: o do app no computador (open.spotify.com/socialsession/...) e os curtos do celular
const JAM_LINK = /https:\/\/(?:open\.spotify\.com\/socialsession\/[A-Za-z0-9]+|spotify\.link\/[A-Za-z0-9]+|spotify\.app\.link\/[A-Za-z0-9]+)(?:\?[^\s<>"]*)?/;
const JAM_SESSION = /https:\/\/open\.spotify\.com\/socialsession\/[A-Za-z0-9]+/;
const SHORT_LINK = /https:\/\/(?:spotify\.link|spotify\.app\.link)\/[A-Za-z0-9]+/;
// O servidor só busca nestes endereços: a origem vem desta lista, nunca do texto da pessoa nem do redirecionamento
const SPOTIFY_ORIGINS = ['https://spotify.link', 'https://spotify.app.link', 'https://open.spotify.com', 'https://www.spotify.com'];
/** O mesmo endereço, mas com a origem tirada da lista fixa; null se for de fora do Spotify. */
function spotifyUrl(href: string, base?: string): string | null {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  const origin = SPOTIFY_ORIGINS.find((o) => o === u.origin);
  return origin ? origin + u.pathname + u.search : null;
}

/**
 * O link da Jam, no formato completo (open.spotify.com/socialsession/...). O link curto do celular
 * (spotify.link) serve para música, playlist e Jam: ele abre uma página do Spotify que tem o endereço de
 * destino, então lemos essa página para saber se é Jam. Devolve null se não for Jam (ou não deu para ler).
 * Só busca nos dois domínios de link curto do Spotify.
 */
async function resolveJamLink(text: string): Promise<string | null> {
  const full = JAM_SESSION.exec(text)?.[0];
  if (full) return full;
  const short = SHORT_LINK.exec(text)?.[0];
  if (!short) return null;
  // já conferido: a resposta fica guardada (link curto não muda de destino)
  const known = get<{ jam_url: string | null; checked_at: number }>('SELECT jam_url, checked_at FROM jam_links WHERE short_url = ?', short);
  if (known && (known.jam_url || now() - known.checked_at < 86_400_000)) return known.jam_url;
  let jamUrl: string | null = null;
  try {
    // redirecionamento manual: o servidor só busca endereços do Spotify, nunca um destino qualquer
    const signal = AbortSignal.timeout(5000);
    let url = spotifyUrl(short);
    for (let hop = 0; hop < 5 && url && !jamUrl; hop++) {
      const res = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'Mozilla/5.0 Concord' } });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) {
        // a página do link curto traz o destino no HTML
        if (res.ok) jamUrl = JAM_SESSION.exec((await res.text()).slice(0, 300_000))?.[0] ?? null;
        break;
      }
      jamUrl = JAM_SESSION.exec(location)?.[0] ?? null;
      url = spotifyUrl(location, url);
    }
  } catch {
    return null; // sem resposta do Spotify: não guarda, tenta de novo na próxima
  }
  run(
    'INSERT INTO jam_links (short_url, jam_url, checked_at) VALUES (?, ?, ?) ON CONFLICT (short_url) DO UPDATE SET jam_url = excluded.jam_url, checked_at = excluded.checked_at',
    short,
    jamUrl,
    now(),
  );
  return jamUrl;
}

// o chat pergunta, uma vez por link, se um spotify.link é de Jam (para mostrar o cartão)
const jamLinkLookups = limiter(120, 60_000, { name: 'jam-links' });

/** Um link curto do Spotify leva a uma Jam? Devolve o endereço dela, ou null. */
api.get('/spotify/jam-link', async (req, res) => {
  if (!jamLinkLookups(uid(res))) fail(429, 'Muitas consultas de link. Tente daqui a pouco.');
  const short = SHORT_LINK.exec(String(req.query.url ?? ''))?.[0] ?? fail(400, 'Link inválido');
  res.json({ url: await resolveJamLink(short!) });
});

/** Quem está na sala e cola um link de Jam no chat dela fixa (ou troca) a própria Jam. */
function jamFromChat(channel: ChannelRow, me: string, content: string) {
  const inRoom = () => channel.type === 'voice' && getVoiceState(me)?.channelId === channel.id;
  const sourceUrl = JAM_SESSION.exec(content)?.[0] ?? SHORT_LINK.exec(content)?.[0];
  if (!inRoom() || !sourceUrl) return;
  void resolveJamLink(content).then((url) => {
    // ler o link curto leva um instante: confere de novo se a pessoa continua na sala
    if (url && inRoom()) setJam(channel.server_id, channel.id, me, { url, sourceUrl });
  });
}

/** Fixa (ou troca) a própria Jam: só quem está na sala. Cada pessoa tem a sua. */
api.put('/channels/:id/jam', humansOnly, async (req, res) => {
  const me = uid(res);
  const channel = requireChannelPerm(req.params.id, me, P.VIEW_CHANNEL);
  if (channel.type !== 'voice') fail(400, 'A Jam fica numa sala de voz');
  if (getVoiceState(me)?.channelId !== channel.id) fail(400, 'Entre na sala para fixar a Jam');
  const raw = JAM_LINK.exec(String(req.body?.url ?? '').trim())?.[0] ?? fail(400, 'Isso não parece um link de Jam do Spotify. No Spotify, toque em Convidar e depois em Copiar link.');
  // link curto: guarda o endereço da Jam que ele aponta (e recusa link curto de música ou playlist)
  const url =
    (await resolveJamLink(raw!)) ?? fail(400, 'Esse link do Spotify não é de uma Jam (ou o Spotify não respondeu). Na Jam, toque em Convidar e depois em Copiar link.');
  setJam(channel.server_id, channel.id, me, { url, sourceUrl: raw! });
  res.json({ ok: true });
});

/** Tira a própria Jam: só quem fixou (ninguém tira a Jam dos outros). */
api.delete('/channels/:id/jam', humansOnly, (req, res) => {
  const me = uid(res);
  const channel = requireChannelPerm(req.params.id, me, P.VIEW_CHANNEL);
  if (getJam(channel.id, me)) setJam(channel.server_id, channel.id, me, null);
  res.json({ ok: true });
});

/** @usuario avisa a pessoa; @todos avisa todo mundo que vê o canal (precisa de "Mencionar todos"). */
/**
 * Push no celular de uma mensagem de canal (ver push.ts) para essas pessoas, respeitando o silenciar e o "nada" de
 * cada uma. Título "Ana · #incidentes" (ou "· thread em #incidentes"), texto = o começo da mensagem.
 */
function pushChannelMessage(userIds: string[], channel: ChannelRow, msg: ReturnType<typeof messageJson>) {
  if (!userIds.length) return;
  const name = (msg.data as { webhook?: { name?: string } } | null)?.webhook?.name || msg.author.displayName;
  for (const id of userIds) {
    const { level, muted } = effectiveLevel(id, channel.server_id, channel.id);
    if (muted || level === 'none') continue;
    pushTo(id, {
      title: msg.threadId ? `${name} · thread em #${channel.name}` : `${name} · #${channel.name}`,
      body: pushPreview(msg.content, msg.attachments.length),
      tag: msg.threadId ? `th:${msg.threadId}` : `ch:${channel.id}`,
      icon: absoluteUrl(msg.author.avatarUrl),
      target: { serverId: channel.server_id, channelId: channel.id, ...(msg.threadId ? { threadId: msg.threadId } : {}) },
    });
  }
}

/** Push de canal em "todas as mensagens": quem escolheu isso, vê o canal e não é o autor nem foi mencionado. */
function pushAllLevel(channel: ChannelRow, authorId: string, msg: ReturnType<typeof messageJson>, mentioned: string[]) {
  const ids = allLevelUsers(channel.server_id, channel.id).filter(
    (id) => id !== authorId && !mentioned.includes(id) && has(channelPermissions(channel, id), P.VIEW_CHANNEL),
  );
  pushChannelMessage(ids, channel, msg);
}

function notifyMentions(channel: ChannelRow, authorId: string, content: string, msg: ReturnType<typeof messageJson>): string[] {
  const everyone = /(^|\s)@(todos|everyone|all)\b/i.test(content) && has(channelPermissions(channel, authorId), P.MENTION_EVERYONE);
  const names = [...content.matchAll(/(^|\s)@([a-zA-Z0-9_.]{3,32})/g)].map((m) => m[2].toLowerCase());
  // responder alguém também avisa a pessoa (como no Discord)
  const replied = msg.replyTo && !('deleted' in msg.replyTo) ? msg.replyTo.authorId : null;
  if (!everyone && names.length === 0 && !replied) return [];

  const members = all<{ id: string; username: string }>(
    'SELECT u.id, u.username FROM members m JOIN users u ON u.id = m.user_id WHERE m.server_id = ?',
    channel.server_id,
  );
  const targets = members.filter(
    (m) =>
      m.id !== authorId &&
      (everyone || m.id === replied || names.includes(m.username.toLowerCase())) &&
      has(channelPermissions(channel, m.id), P.VIEW_CHANNEL),
  );
  const server = getServer(channel.server_id);
  // guarda para o contador vermelho (some quando a pessoa lê o canal)
  recordMentions(channel.id, msg.id, msg.createdAt, targets.map((t) => t.id));
  for (const t of targets) {
    emitToUser(t.id, 'mention', { message: msg, serverId: server.id, serverName: server.name, channelName: channel.name, everyone });
  }
  pushChannelMessage(
    targets.map((t) => t.id),
    channel,
    msg,
  );
  return targets.map((t) => t.id);
}

api.patch('/messages/:id', async (req, res) => {
  const me = uid(res);
  const msg = get<MessageRow>('SELECT * FROM messages WHERE id = ?', req.params.id) ?? fail(404, 'Mensagem não encontrada');
  if (msg.author_id !== me) fail(403, 'Você só pode editar suas mensagens');
  if (msg.kind !== 'text') fail(400, 'Mensagens de jogo não podem ser editadas');
  const channel = requireChannelPerm(msg.channel_id, me, P.SEND_MESSAGES);
  const content = messageContent(req.body?.content, !!msg.attachments);
  requireKidsText(channel.server_id, content);
  run('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?', content, now(), msg.id);
  const updated = messageJson(get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, msg.id)!);
  await emitToChannel(channel, 'message:update', updated);
  res.json(updated);
});

api.delete('/messages/:id', async (req, res) => {
  const me = uid(res);
  const msg = get<MessageRow>('SELECT * FROM messages WHERE id = ?', req.params.id) ?? fail(404, 'Mensagem não encontrada');
  const channel = msg.author_id === me
    ? requireChannelPerm(msg.channel_id, me, P.VIEW_CHANNEL)
    : requireChannelPerm(msg.channel_id, me, P.MANAGE_MESSAGES);
  run('DELETE FROM messages WHERE id = ?', msg.id);
  deleteAttachments(msg.id);
  if (msg.thread_id) {
    const t = recount(msg.thread_id);
    if (t) await emitToChannel(channel, 'thread:update', { channelId: channel.id, rootId: t.id, thread: threadJson(t) });
  }
  // só quando alguém apaga a mensagem de outra pessoa (como no Discord); o texto não vai para o registro
  if (msg.author_id !== me) {
    audit(channel.server_id, me, 'message_delete', { target: userTarget(msg.author_id), changes: change('Canal', null, channelLabel(channel.name, channel.type)) });
  }
  await emitToChannel(channel, 'message:delete', { id: msg.id, channelId: channel.id });
  res.json({ ok: true });
});

// ============================================================ Voz (LiveKit)

api.post('/channels/:id/voice-token', humansOnly, async (req, res) => {
  const me = uid(res);
  // sala de voz ou mesa de uma sala de estudo (ver getVoiceChannel)
  const channel = getVoiceChannel(req.params.id);
  if (!has(channelPermissions(channel, me), P.CONNECT)) fail(channelPermissions(channel, me) ? 403 : 404, 'Você não tem permissão para isso');
  if (channel.type !== 'voice') fail(400, 'Este canal não é uma sala de voz');
  if (channel.user_limit > 0) {
    const inRoom = voiceStatesFor(channel.server_id).filter((v) => v.channelId === channel.id && v.userId !== me).length;
    if (inRoom >= channel.user_limit && !has(channelPermissions(channel, me), P.MOVE_MEMBERS)) fail(403, 'A sala está cheia');
  }
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  // palco: quem chega entra na plateia (sem microfone, câmera e tela), a não ser quem modera; quem só
  // reconectou e estava no palco continua lá
  const prev = getVoiceState(me);
  const perms = stagePerms(channel, channelPermissions(channel, me), prev?.channelId === channel.id && prev.stage === 'speaker');
  const token = await createVoiceToken({
    roomName: channel.id,
    identity: me,
    name: user.display_name,
    metadata: JSON.stringify({ avatarColor: user.avatar_color, username: user.username }),
    perms,
    serverMuted: isServerMuted(channel.server_id, me),
    serverDeafened: isServerDeafened(channel.server_id, me),
  });
  res.json({ token, url: config.livekit.publicUrl || null, permissions: perms });
});

// Editor da Praça: quem gerencia o servidor monta o chão, as paredes e os móveis do lobby e do estabelecimento.
// `style: null` volta o lugar ao padrão. O servidor confere tudo (shared/plaza.ts#validateStyle).
const plazaEditRate = limiter(30, 10 * 60_000, { name: 'plaza-edit' });
api.put('/servers/:id/plaza/place', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_SERVER);
  if (!plazaEnabled(server.id)) fail(404, 'A praça não abriu neste servidor');
  const scene = req.body?.scene;
  if (!isPlaceScene(scene)) fail(400, 'Lugar inválido');
  if (!plazaEditRate(server.id)) fail(429, 'Muitas mudanças na praça em pouco tempo. Espere um pouco.');
  const error = savePlace(server.id, scene, req.body?.style ?? null);
  if (error) fail(400, error);
  res.json({ ok: true });
});

// Quarto na Praça: só o dono monta o dele (o mesmo em toda Praça). `style: null` volta ao padrão.
const roomEditRate = limiter(30, 10 * 60_000, { name: 'room-edit' });
api.put('/me/plaza-room', (req, res) => {
  const me = uid(res);
  if (!roomEditRate(me)) fail(429, 'Muitas mudanças no quarto em pouco tempo. Espere um pouco.');
  const error = saveRoom(me, req.body?.style ?? null);
  if (error) fail(400, error);
  res.json({ ok: true });
});

// Andares do estabelecimento: quem gerencia escolhe em que andar fica cada sala (o resto vai sozinho).
api.put('/servers/:id/plaza/floors', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_SERVER);
  if (!plazaEnabled(server.id)) fail(404, 'A praça não abriu neste servidor');
  if (!plazaEditRate(server.id)) fail(429, 'Muitas mudanças na praça em pouco tempo. Espere um pouco.');
  const error = saveFloors(server.id, req.body?.assign ?? {});
  if (error) fail(400, error);
  res.json({ ok: true });
});

// Voz por proximidade na Praça (ver plaza.ts): só para quem está andando por ela agora (lobby ou dentro). Só microfone
// (nada de tela ou câmera), e quem foi silenciado no servidor entra só ouvindo.
api.post('/servers/:id/plaza/voice-token', humansOnly, async (req, res) => {
  const me = uid(res);
  const server = getServer(req.params.id);
  if (!server || !isMember(server.id, me)) fail(404, 'Servidor não encontrado');
  if (!plazaEnabled(server.id)) fail(404, 'A praça não abriu neste servidor');
  if (!inPlaza(server.id, me)) fail(409, 'Você não está na praça');
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  const serverPerms = serverPermissions(server.id, me);
  // exigência de confiança para falar (a do servidor; a Praça não é um canal)
  const perms = trustMask(server.id, null, me, serverPerms, has(serverPerms, P.SPEAK) ? P.SPEAK : 0);
  const token = await createVoiceToken({
    roomName: lobbyRoom(server.id),
    identity: me,
    name: user.display_name,
    metadata: JSON.stringify({ avatarColor: user.avatar_color, username: user.username }),
    perms,
    serverMuted: isServerMuted(server.id, me),
    serverDeafened: isServerDeafened(server.id, me),
  });
  res.json({ token, url: config.livekit.publicUrl || null, canSpeak: perms !== 0 && !isServerMuted(server.id, me) });
});

// ============================================================ Mesa de sons

const soundJson = (s: SoundRow) => ({
  id: s.id,
  serverId: s.server_id,
  name: s.name,
  url: s.url,
  uploaderId: s.uploader_id,
  createdAt: s.created_at,
});

const MAX_SOUNDS = 50;
const lastSoundPlay = new Map<string, number>();

api.get('/servers/:id/sounds', (req, res) => {
  const server = requireMember(req.params.id, uid(res));
  res.json(all<SoundRow>('SELECT * FROM sounds WHERE server_id = ? ORDER BY name COLLATE NOCASE', server.id).map(soundJson));
});

api.post('/servers/:id/sounds', humansOnly, express.raw({ type: () => true, limit: '1200kb' }), (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.USE_SOUNDBOARD);
  requireNoUploadsInKids(server.id, 'sons próprios');
  makeRoom(server.id, bytesOf(req.body));
  const name = str(req.query.name, 'nome do som', 1, 32);
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM sounds WHERE server_id = ?', server.id)!.n;
  if (count >= MAX_SOUNDS) fail(400, `A mesa de sons já tem ${MAX_SOUNDS} sons. Apague algum antes.`);
  const sound: SoundRow = { id: randomUUID(), server_id: server.id, name, url: saveSound(server.id, req.body), uploader_id: me, created_at: now() };
  run(
    'INSERT INTO sounds (id, server_id, name, url, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    sound.id,
    sound.server_id,
    name,
    sound.url,
    me,
    sound.created_at,
  );
  audit(server.id, me, 'sound_create', { target: { type: 'sound', id: sound.id, name } });
  emitToServer(server.id, 'sounds:changed', { serverId: server.id });
  res.json(soundJson(sound));
});

api.delete('/sounds/:id', (req, res) => {
  const me = uid(res);
  const sound = get<SoundRow>('SELECT * FROM sounds WHERE id = ?', req.params.id) ?? fail(404, 'Som não encontrado');
  if (sound.uploader_id !== me) requireServerPerm(sound.server_id, me, P.MANAGE_SERVER);
  run('DELETE FROM sounds WHERE id = ?', sound.id);
  removeUpload(sound.url);
  audit(sound.server_id, me, 'sound_delete', { target: { type: 'sound', id: sound.id, name: sound.name } });
  emitToServer(sound.server_id, 'sounds:changed', { serverId: sound.server_id });
  res.json({ ok: true });
});

/** Toca um som para todos que estão na mesma sala de voz de quem tocou. */
api.post('/sounds/:id/play', (req, res) => {
  const me = uid(res);
  const sound = get<SoundRow>('SELECT * FROM sounds WHERE id = ?', req.params.id) ?? fail(404, 'Som não encontrado');
  const v = getVoiceState(me);
  if (!v || v.serverId !== sound.server_id) fail(400, 'Entre numa sala deste servidor para tocar sons');
  if (!has(channelPermissions(getVoiceChannel(v!.channelId), me), P.USE_SOUNDBOARD)) fail(403, 'Você não pode usar a mesa de sons nesta sala');
  const wait = (lastSoundPlay.get(me) ?? 0) + 1500 - now();
  if (wait > 0) fail(429, 'Calma, um som de cada vez');
  lastSoundPlay.set(me, now());
  for (const s of voiceStatesFor(sound.server_id).filter((x) => x.channelId === v!.channelId)) {
    emitToUser(s.userId, 'sound:play', { soundId: sound.id, url: sound.url, name: sound.name, userId: me, channelId: v!.channelId });
  }
  res.json({ ok: true });
});

// ============================================================ Patches do servidor

const MAX_SERVER_PATCHES = 120;
// Patches e stickers do servidor são de todo mundo, então um membro sozinho não pode ocupar todas as vagas (e
// deixar o servidor sem nenhuma). Quem gerencia o servidor não tem essa parte: usa o limite inteiro.
const MEMBER_SERVER_PATCHES = 20;
const MEMBER_CUSTOM_STICKERS = 10;
const serverArtRate = limiter(30, 60 * 60_000, { name: 'server-art' });

const serverPatchJson = (r: ServerPatchRow) => {
  let patch: Patch;
  try {
    patch = JSON.parse(r.data) as Patch;
  } catch {
    patch = { id: r.id, shape: 'circle', bg: '#2b2234', border: '#ff8a6b', fg: '#ffffff', icon: '?', text: '' };
  }
  return { id: r.id, serverId: r.server_id, creatorId: r.creator_id, createdAt: r.created_at, patch: { ...patch, id: r.id } };
};

api.get('/servers/:id/patches', (req, res) => {
  const server = requireMember(req.params.id, uid(res));
  res.json(all<ServerPatchRow>('SELECT * FROM server_patches WHERE server_id = ? ORDER BY created_at DESC', server.id).map(serverPatchJson));
});

/** Qualquer membro pode criar um patch para o servidor; todo mundo de lá pode usar. */
api.post('/servers/:id/patches', humansOnly, (req, res) => {
  const me = uid(res);
  const server = requireMember(req.params.id, me);
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM server_patches WHERE server_id = ?', server.id)!.n;
  if (count >= MAX_SERVER_PATCHES) fail(400, `O servidor já tem ${MAX_SERVER_PATCHES} patches. Apague algum antes.`);
  if (!has(serverPermissions(server.id, me), P.MANAGE_SERVER)) {
    const mine = get<{ n: number }>('SELECT COUNT(*) AS n FROM server_patches WHERE server_id = ? AND creator_id = ?', server.id, me)!.n;
    if (mine >= MEMBER_SERVER_PATCHES) fail(400, `Você já criou ${MEMBER_SERVER_PATCHES} patches neste servidor. Apague algum dos seus antes.`);
  }
  if (!serverArtRate(me)) fail(429, 'Muitos patches e stickers criados em pouco tempo. Espere um pouco.');
  const id = randomUUID();
  const patch = { ...cleanPatch((req.body?.patch ?? {}) as Record<string, unknown>, me), id };
  if (!patch.text && !patch.icon && !patch.image) fail(400, 'O patch precisa de texto, emoji ou imagem');
  requireKidsText(server.id, patch.text);
  if (patch.image) requireNoUploadsInKids(server.id, 'patches com imagem');
  const row: ServerPatchRow = { id, server_id: server.id, creator_id: me, data: JSON.stringify(patch), created_at: now() };
  run('INSERT INTO server_patches (id, server_id, creator_id, data, created_at) VALUES (?, ?, ?, ?, ?)', id, server.id, me, row.data, row.created_at);
  audit(server.id, me, 'patch_create', { target: { type: 'patch', id, name: patch.text || patch.icon || null } });
  emitToServer(server.id, 'server-patches:changed', { serverId: server.id });
  res.json(serverPatchJson(row));
});

api.delete('/server-patches/:id', (req, res) => {
  const me = uid(res);
  const row = get<ServerPatchRow>('SELECT * FROM server_patches WHERE id = ?', req.params.id) ?? fail(404, 'Patch não encontrado');
  if (row.creator_id !== me) requireServerPerm(row.server_id, me, P.MANAGE_SERVER);
  run('DELETE FROM server_patches WHERE id = ?', row.id);
  const gone = serverPatchJson(row).patch;
  dropPatchImage(gone.image);
  audit(row.server_id, me, 'patch_delete', {
    target: { type: 'patch', id: row.id, name: gone.text || gone.icon || null },
    changes: row.creator_id && row.creator_id !== me ? change('Criado por', null, userName(row.creator_id)) : [],
  });
  emitToServer(row.server_id, 'server-patches:changed', { serverId: row.server_id });
  res.json({ ok: true });
});

// ============================================================ Stickers

const customStickerJson = (s: CustomStickerRow) => ({ id: s.id, serverId: s.server_id, name: s.name, url: s.url, uploaderId: s.uploader_id });
const placedJson = (s: PlacedStickerRow) => ({
  id: s.id,
  sticker: s.sticker,
  finish: s.finish,
  x: s.x,
  y: s.y,
  rot: s.rot,
  scale: s.scale,
  authorId: s.author_id,
});

const placedIn = (channelId: string) =>
  all<PlacedStickerRow>('SELECT * FROM placed_stickers WHERE channel_id = ? ORDER BY created_at', channelId).map(placedJson);

function stickersChanged(channel: ChannelRow) {
  void emitToChannel(channel, 'stickers:changed', { channelId: channel.id, stickers: placedIn(channel.id) });
}

const unit = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);
const rotation = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-180, Math.min(180, v)) : fallback);
const scaleOf = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0.4, Math.min(3, v)) : fallback);
const finishOf = (v: unknown, fallback: string) => ((STICKER_FINISHES as readonly unknown[]).includes(v) ? (v as string) : fallback);

api.get('/servers/:id/stickers', (req, res) => {
  const server = requireMember(req.params.id, uid(res));
  res.json(all<CustomStickerRow>('SELECT * FROM custom_stickers WHERE server_id = ? ORDER BY created_at', server.id).map(customStickerJson));
});

api.post('/servers/:id/stickers', humansOnly, imageBody, (req, res) => {
  const me = uid(res);
  const server = requireMember(req.params.id, me);
  requireNoUploadsInKids(server.id, 'stickers próprios (só os do Concord)');
  makeRoom(server.id, bytesOf(req.body));
  const name = str(req.query.name, 'nome do sticker', 1, 32);
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM custom_stickers WHERE server_id = ?', server.id)!.n;
  if (count >= MAX_CUSTOM_STICKERS) fail(400, `O servidor já tem ${MAX_CUSTOM_STICKERS} stickers. Apague algum antes.`);
  if (!has(serverPermissions(server.id, me), P.MANAGE_SERVER)) {
    const mine = get<{ n: number }>('SELECT COUNT(*) AS n FROM custom_stickers WHERE server_id = ? AND uploader_id = ?', server.id, me)!.n;
    if (mine >= MEMBER_CUSTOM_STICKERS) fail(400, `Você já enviou ${MEMBER_CUSTOM_STICKERS} stickers neste servidor. Apague algum dos seus antes.`);
  }
  if (!serverArtRate(me)) fail(429, 'Muitos patches e stickers criados em pouco tempo. Espere um pouco.');
  const row: CustomStickerRow = { id: randomUUID(), server_id: server.id, name, url: saveImage('stickers', server.id, req.body), uploader_id: me, created_at: now() };
  run(
    'INSERT INTO custom_stickers (id, server_id, name, url, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    row.id,
    row.server_id,
    name,
    row.url,
    me,
    row.created_at,
  );
  audit(server.id, me, 'sticker_create', { target: { type: 'sticker', id: row.id, name } });
  emitToServer(server.id, 'custom-stickers:changed', { serverId: server.id });
  res.json(customStickerJson(row));
});

api.delete('/stickers/:id', (req, res) => {
  const me = uid(res);
  const row = get<CustomStickerRow>('SELECT * FROM custom_stickers WHERE id = ?', req.params.id) ?? fail(404, 'Sticker não encontrado');
  if (row.uploader_id !== me) requireServerPerm(row.server_id, me, P.MANAGE_SERVER);
  const channels = all<ChannelRow>(
    'SELECT DISTINCT c.* FROM channels c JOIN placed_stickers p ON p.channel_id = c.id WHERE p.sticker = ?',
    `custom:${row.id}`,
  );
  run('DELETE FROM placed_stickers WHERE sticker = ?', `custom:${row.id}`);
  run('DELETE FROM custom_stickers WHERE id = ?', row.id);
  removeUpload(row.url);
  audit(row.server_id, me, 'sticker_delete', {
    target: { type: 'sticker', id: row.id, name: row.name },
    changes: row.uploader_id && row.uploader_id !== me ? change('Enviado por', null, userName(row.uploader_id)) : [],
  });
  emitToServer(row.server_id, 'custom-stickers:changed', { serverId: row.server_id });
  channels.forEach(stickersChanged);
  res.json({ ok: true });
});

/** Stickers colados no palco de uma sala de voz (todo mundo vê). */
api.get('/channels/:id/stickers', (req, res) => {
  const channel = requireChannelPerm(req.params.id, uid(res), P.VIEW_CHANNEL);
  res.json(placedIn(channel.id));
});

const placeStickerRate = limiter(10, 60_000, { name: 'place-sticker' });

api.post('/channels/:id/stickers', humansOnly, (req, res) => {
  const me = uid(res);
  if (!placeStickerRate(me)) fail(429, 'Muitos stickers em pouco tempo. Espere um pouco.');
  const channel = requireChannelPerm(req.params.id, me, P.CONNECT);
  if (channel.type !== 'voice') fail(400, 'Stickers só podem ser colados em salas de voz');
  const sticker = String(req.body?.sticker ?? '');
  if (sticker.startsWith('custom:')) {
    requireNoUploadsInKids(channel.server_id, 'stickers próprios (só os do Concord)');
    if (!get('SELECT 1 FROM custom_stickers WHERE id = ? AND server_id = ?', sticker.slice(7), channel.server_id)) fail(404, 'Sticker não encontrado');
  } else if (!sticker.startsWith('preset:') || !(PRESET_STICKERS as readonly string[]).includes(sticker.slice(7))) {
    fail(400, 'Sticker inválido');
  } else if (!(KIDS_STICKERS as readonly string[]).includes(sticker.slice(7))) {
    requireNoUploadsInKids(channel.server_id, 'esse sticker');
  }
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM placed_stickers WHERE channel_id = ?', channel.id)!.n;
  if (count >= MAX_PLACED_STICKERS) fail(400, `A sala já tem ${MAX_PLACED_STICKERS} stickers. Tire algum antes.`);
  const row: PlacedStickerRow = {
    id: randomUUID(),
    channel_id: channel.id,
    sticker,
    finish: finishOf(req.body?.finish, 'gloss'),
    x: unit(req.body?.x, 0.5),
    y: unit(req.body?.y, 0.5),
    rot: rotation(req.body?.rot, 0),
    scale: scaleOf(req.body?.scale, 1),
    author_id: me,
    created_at: now(),
  };
  run(
    'INSERT INTO placed_stickers (id, channel_id, sticker, finish, x, y, rot, scale, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    row.id,
    row.channel_id,
    row.sticker,
    row.finish,
    row.x,
    row.y,
    row.rot,
    row.scale,
    me,
    row.created_at,
  );
  stickersChanged(channel);
  res.json(placedJson(row));
});

/** Quem colou (ou quem modera mensagens) pode mover, girar, redimensionar e tirar. */
function ownSticker(channelId: string, stickerId: string, me: string) {
  const channel = requireChannelPerm(channelId, me, P.VIEW_CHANNEL);
  const row =
    get<PlacedStickerRow>('SELECT * FROM placed_stickers WHERE id = ? AND channel_id = ?', stickerId, channel.id) ?? fail(404, 'Sticker não encontrado');
  if (row.author_id !== me && !has(channelPermissions(channel, me), P.MANAGE_MESSAGES)) fail(403, 'Só quem colou pode mexer nesse sticker');
  return { channel, row };
}

api.patch('/channels/:id/stickers/:sid', (req, res) => {
  const { channel, row } = ownSticker(req.params.id, req.params.sid, uid(res));
  const next = {
    x: unit(req.body?.x, row.x),
    y: unit(req.body?.y, row.y),
    rot: rotation(req.body?.rot, row.rot),
    scale: scaleOf(req.body?.scale, row.scale),
    finish: finishOf(req.body?.finish, row.finish),
  };
  run('UPDATE placed_stickers SET x = ?, y = ?, rot = ?, scale = ?, finish = ? WHERE id = ?', next.x, next.y, next.rot, next.scale, next.finish, row.id);
  stickersChanged(channel);
  res.json(placedJson({ ...row, ...next }));
});

api.delete('/channels/:id/stickers/:sid', (req, res) => {
  const { channel, row } = ownSticker(req.params.id, req.params.sid, uid(res));
  run('DELETE FROM placed_stickers WHERE id = ?', row.id);
  stickersChanged(channel);
  res.json({ ok: true });
});

api.delete('/channels/:id/stickers', (req, res) => {
  const channel = requireChannelPerm(req.params.id, uid(res), P.MANAGE_MESSAGES);
  const n = Number(run('DELETE FROM placed_stickers WHERE channel_id = ?', channel.id).changes);
  if (n) audit(channel.server_id, uid(res), 'stickers_clear', { target: { type: 'channel', id: channel.id, name: channelLabel(channel.name, channel.type) } });
  stickersChanged(channel);
  res.json({ ok: true });
});

// ============================================================ Bots

const newBotToken = () => `cb_${randomBytes(32).toString('base64url')}`;

function botJson(u: UserRow) {
  const servers = all<{ id: string; name: string }>(
    'SELECT s.id, s.name FROM members m JOIN servers s ON s.id = m.server_id WHERE m.user_id = ? ORDER BY s.name',
    u.id,
  );
  return { ...userJson(u), ownerId: u.bot_owner_id, createdAt: u.created_at, servers };
}

function requireOwnBot(botId: string, me: string): UserRow {
  const bot = get<UserRow>('SELECT * FROM users WHERE id = ? AND is_bot = 1', botId);
  if (!bot || bot.bot_owner_id !== me) fail(404, 'Bot não encontrado');
  return bot!;
}

const botById = (id: string) => botJson(get<UserRow>('SELECT * FROM users WHERE id = ?', id)!);

api.get('/bots', humansOnly, (_req, res) => {
  res.json(all<UserRow>('SELECT * FROM users WHERE is_bot = 1 AND bot_owner_id = ? ORDER BY created_at', uid(res)).map(botJson));
});

api.post('/bots', humansOnly, async (req, res) => {
  const me = uid(res);
  const name = str(req.body?.name, 'nome do bot', 2, 32);
  const owned = get<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE is_bot = 1 AND bot_owner_id = ?', me)!.n;
  if (owned >= 10) fail(400, 'Limite de 10 bots por conta');
  const base = name.normalize('NFD').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase().slice(0, 20) || 'bot';
  let username = `${base}_bot`;
  while (get('SELECT 1 FROM users WHERE username = ?', username)) username = `${base}_${randomBytes(2).toString('hex')}_bot`;
  const token = newBotToken();
  const id = randomUUID();
  run(
    `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_bot, bot_owner_id, bot_token_hash)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    id,
    username,
    name,
    await bcrypt.hash(randomBytes(32).toString('hex'), 10), // bots não entram com senha
    pickColor(),
    now(),
    me,
    hashBotToken(token),
  );
  res.json({ bot: botById(id), token });
});

api.patch('/bots/:id', humansOnly, (req, res) => {
  const bot = requireOwnBot(req.params.id, uid(res));
  const name = optStr(req.body?.name, 'nome', 2, 32);
  if (name) run('UPDATE users SET display_name = ? WHERE id = ?', name, bot.id);
  const bio = optStr(req.body?.bio, 'descrição', 0, 190);
  if (bio !== undefined) run('UPDATE users SET bio = ? WHERE id = ?', bio, bot.id);
  profileChanged(bot.id);
  res.json(botById(bot.id));
});

api.post('/bots/:id/avatar', humansOnly, imageBody, (req, res) => {
  const bot = requireOwnBot(req.params.id, uid(res));
  // conta na cota de quem é dono do bot (a mesma das imagens do perfil)
  requireProfileUploadQuota(uid(res));
  const url = saveImage('avatars', bot.id, req.body);
  run('UPDATE users SET avatar_url = ? WHERE id = ?', url, bot.id);
  removeUpload(bot.avatar_url);
  profileChanged(bot.id);
  res.json(botById(bot.id));
});

api.post('/bots/:id/token', humansOnly, (req, res) => {
  const bot = requireOwnBot(req.params.id, uid(res));
  const token = newBotToken();
  run('UPDATE users SET bot_token_hash = ? WHERE id = ?', hashBotToken(token), bot.id);
  res.json({ token });
});

api.delete('/bots/:id', humansOnly, (req, res) => {
  const bot = requireOwnBot(req.params.id, uid(res));
  const servers = all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = ?', bot.id);
  removeUpload(bot.avatar_url);
  run('DELETE FROM users WHERE id = ?', bot.id);
  servers.forEach((s) => serverChanged(s.server_id));
  res.json({ ok: true });
});

/** Adiciona o bot a um servidor onde você pode gerenciar o servidor. */
api.post('/bots/:id/servers/:serverId', humansOnly, (req, res) => {
  const me = uid(res);
  const bot = requireOwnBot(req.params.id, me);
  const server = requireServerPerm(req.params.serverId, me, P.MANAGE_SERVER);
  if (!isMember(server.id, bot.id)) {
    if (isBanned(server.id, bot.id)) fail(403, 'Este bot está banido do servidor. Desbana antes de adicionar.');
    if (server.kids) fail(403, 'Bots não entram em servidores só para adolescentes.');
    run('INSERT INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)', server.id, bot.id, now());
    joinServerRoom(bot.id, server.id);
    audit(server.id, me, 'bot_add', { target: { type: 'user', id: bot.id, name: bot.display_name } });
    serverChanged(server.id);
  }
  res.json(botById(bot.id));
});

api.delete('/bots/:id/servers/:serverId', humansOnly, (req, res) => {
  const bot = requireOwnBot(req.params.id, uid(res));
  const left = Number(run('DELETE FROM members WHERE server_id = ? AND user_id = ?', req.params.serverId, bot.id).changes);
  if (left) audit(req.params.serverId, uid(res), 'bot_remove', { target: { type: 'user', id: bot.id, name: bot.display_name } });
  leaveServerRoom(bot.id, req.params.serverId);
  serverChanged(req.params.serverId);
  res.json(botById(bot.id));
});

// ============================================================ Minigames (roleta, dado, cara ou coroa)

api.post('/channels/:id/games', async (req, res) => {
  const me = uid(res);
  requireMessageQuota(me);
  const channel = requireChannelPerm(req.params.id, me, P.SEND_MESSAGES);
  if (channel.type === 'forum') fail(400, 'Num fórum, crie um post');
  const { content, data } = playGame(req.body);
  const id = randomUUID();
  run(
    "INSERT INTO messages (id, channel_id, author_id, content, kind, data, created_at) VALUES (?, ?, ?, ?, 'game', ?, ?)",
    id,
    channel.id,
    me,
    content,
    JSON.stringify(data),
    now(),
  );
  const msg = messageJson(get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, id)!);
  await emitToChannel(channel, 'message:new', msg);
  res.json(msg);
});

// ============================================================ Figurinhas no chat (os packs ficam em stickerPacks.ts)

api.post('/channels/:id/sticker-messages', async (req, res) => {
  const me = uid(res);
  requireMessageQuota(me);
  const channel = requireChannelPerm(req.params.id, me, P.SEND_MESSAGES);
  if (channel.type === 'forum') fail(400, 'Num fórum, crie um post');
  // servidor baixinho: só as figurinhas do Concord (as dos packs são enviadas pelas pessoas)
  const stickerId = String(req.body?.stickerId ?? '');
  if (!stickerId.startsWith('preset:')) requireNoUploadsInKids(channel.server_id, 'figurinhas de packs (só as do Concord)');
  else if (!(KIDS_STICKERS as readonly string[]).includes(stickerId.slice(7))) requireNoUploadsInKids(channel.server_id, 'essa figurinha');
  const data = stickerMessageData(req.body?.stickerId, me);
  const id = randomUUID();
  run(
    "INSERT INTO messages (id, channel_id, author_id, content, kind, data, created_at) VALUES (?, ?, ?, ?, 'sticker', ?, ?)",
    id,
    channel.id,
    me,
    STICKER_MESSAGE_TEXT,
    JSON.stringify(data),
    now(),
  );
  const msg = messageJson(get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, id)!);
  await emitToChannel(channel, 'message:new', msg);
  res.json(msg);
});

// ============================================================ Código compartilhado
// "Clipboard da sala": manda um texto (código de sala do jogo etc.) que aparece por cima da tela de
// quem está na mesma sala de voz, para copiar sem sair do jogo. Também fica no papo da sala.

const lastClip = new Map<string, number>();

api.post('/voice/clip', humansOnly, async (req, res) => {
  const me = uid(res);
  const v = getVoiceState(me) ?? fail(400, 'Entre numa sala de voz para compartilhar um código');
  const channel = requireChannelPerm(v.channelId, me, P.SEND_MESSAGES);
  const text = str(req.body?.text, 'código', 1, 200).trim();
  if (!text) fail(400, 'Digite o código');
  requireKidsText(channel.server_id, text);
  const wait = (lastClip.get(me) ?? 0) + 2500 - now();
  if (wait > 0) fail(429, 'Calma, um código de cada vez');
  lastClip.set(me, now());

  const id = randomUUID();
  run(
    "INSERT INTO messages (id, channel_id, author_id, content, kind, data, created_at) VALUES (?, ?, ?, ?, 'clip', ?, ?)",
    id,
    channel.id,
    me,
    text,
    JSON.stringify({ text }),
    now(),
  );
  const msg = messageJson(get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, id)!);
  await emitToChannel(channel, 'message:new', msg);
  const detailNick = get<{ nickname: string | null }>('SELECT nickname FROM members WHERE server_id = ? AND user_id = ?', channel.server_id, me)?.nickname;
  const payload = { messageId: id, text, channelId: channel.id, serverId: channel.server_id, from: { ...msg.author, nickname: detailNick ?? null } };
  let delivered = 0;
  for (const other of voiceStatesFor(channel.server_id)) {
    if (other.channelId !== channel.id || other.userId === me) continue;
    emitToUser(other.userId, 'clip', payload);
    delivered++;
  }
  res.json({ message: msg, delivered });
});

// ============================================================ Conversas privadas (DMs)

const DM_SELECT = `SELECT m.id, m.dm_id AS channel_id, m.author_id, m.content, m.kind, m.data, m.attachments, m.reply_to, m.created_at, m.edited_at,
  u.username, u.display_name, u.avatar_color, u.avatar_url, u.banner_color, u.bio, u.banner_url, u.is_bot, u.profile_style,
  ${REPLY_COLUMNS}
  FROM dm_messages m JOIN users u ON u.id = m.author_id
  LEFT JOIN dm_messages r ON r.id = m.reply_to LEFT JOIN users ru ON ru.id = r.author_id`;

const otherOf = (dm: DmChannelRow, me: string) => (dm.user_a === me ? dm.user_b : dm.user_a);

function dmJson(dm: DmChannelRow, me: string) {
  const other = get<UserRow>('SELECT * FROM users WHERE id = ?', otherOf(dm, me))!;
  const last = get<MessageWithAuthor>(`${DM_SELECT} WHERE m.dm_id = ? ORDER BY m.created_at DESC LIMIT 1`, dm.id);
  const readAt = get<{ last_read_at: number }>('SELECT last_read_at FROM dm_reads WHERE dm_id = ? AND user_id = ?', dm.id, me)?.last_read_at ?? 0;
  const unread = get<{ n: number }>(
    'SELECT COUNT(*) AS n FROM dm_messages WHERE dm_id = ? AND author_id != ? AND created_at > ?',
    dm.id,
    me,
    readAt,
  )!.n;
  return { id: dm.id, user: userJson(other), lastMessage: last ? messageJson(last) : null, lastMessageAt: dm.last_message_at, unread };
}

function requireDm(dmId: string, me: string): DmChannelRow {
  const dm = get<DmChannelRow>('SELECT * FROM dm_channels WHERE id = ?', dmId);
  if (!dm || (dm.user_a !== me && dm.user_b !== me)) fail(404, 'Conversa não encontrada');
  return dm!;
}

/**
 * Conversa privada entre quem não é amigo só na mesma faixa de idade (ver shared/age.ts). A mensagem não diz a
 * idade de ninguém: só o caminho que funciona.
 */
const ONLY_FRIENDS = 'Essa pessoa só recebe mensagens privadas de amigos. Mande um pedido de amizade primeiro.';

const sharesServer = (a: string, b: string) =>
  !!get('SELECT 1 FROM members x JOIN members y ON x.server_id = y.server_id WHERE x.user_id = ? AND y.user_id = ? LIMIT 1', a, b);

/** Envia a mensagem para os dois lados, cada um com o resumo da conversa do seu ponto de vista. */
function deliverDm(dm: DmChannelRow, event: string, message: unknown) {
  for (const userId of [dm.user_a, dm.user_b]) emitToUser(userId, event, { dm: dmJson(dm, userId), message });
}

api.get('/dms', (_req, res) => {
  const me = uid(res);
  const dms = all<DmChannelRow>('SELECT * FROM dm_channels WHERE user_a = ? OR user_b = ? ORDER BY last_message_at DESC', me, me);
  res.json(dms.map((dm) => dmJson(dm, me)));
});

/** Abre (ou reabre) a conversa com alguém de um servidor em comum. */
api.post('/dms', (req, res) => {
  const me = uid(res);
  const other = str(req.body?.userId, 'usuário', 1, 64);
  if (other === me) fail(400, 'Você não pode conversar consigo mesmo');
  if (!get('SELECT 1 FROM users WHERE id = ?', other)) fail(404, 'Usuário não encontrado');
  const [a, b] = me < other ? [me, other] : [other, me];
  let dm = get<DmChannelRow>('SELECT * FROM dm_channels WHERE user_a = ? AND user_b = ?', a, b);
  if (blockedBetween(me, other)) fail(403, 'Não é possível conversar com essa pessoa.');
  if (!dm) {
    if (!sharesServer(me, other) && !areFriends(me, other)) fail(403, 'Vocês precisam ser amigos ou estar em algum servidor em comum');
    if (!areFriends(me, other) && !strangersMayTalk(me, other)) fail(403, ONLY_FRIENDS);
    dm = { id: randomUUID(), user_a: a, user_b: b, created_at: now(), last_message_at: now() };
    run('INSERT INTO dm_channels (id, user_a, user_b, created_at, last_message_at) VALUES (?, ?, ?, ?, ?)', dm.id, a, b, dm.created_at, dm.last_message_at);
  }
  res.json(dmJson(dm, me));
});

api.get('/dms/:id/messages', (req, res) => {
  const dm = requireDm(req.params.id, uid(res));
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
  const rows = all<MessageWithAuthor>(`${DM_SELECT} WHERE m.dm_id = ? AND m.created_at < ? ORDER BY m.created_at DESC LIMIT ?`, dm.id, before, limit);
  res.json(rows.reverse().map(messageJson));
});

function insertDmMessage(
  dm: DmChannelRow,
  me: string,
  content: string,
  kind = 'text',
  data: unknown = null,
  files: AttachmentRow[] = [],
  replyTo: string | null = null,
) {
  const other = otherOf(dm, me);
  if (blockedBetween(me, other)) fail(403, 'Não é possível mandar mensagens para essa pessoa.');
  // conversa aberta antes da regra de idade (ou amizade desfeita depois): segue a mesma regra de abrir
  if (!areFriends(me, other) && !strangersMayTalk(me, other)) fail(403, ONLY_FRIENDS);
  if (kind === 'text') requireMinorDmText(me, other, content);
  const id = randomUUID();
  const at = now();
  run(
    'INSERT INTO dm_messages (id, dm_id, author_id, content, kind, data, attachments, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    dm.id,
    me,
    content,
    kind,
    data ? JSON.stringify(data) : null,
    attachmentsField(files),
    replyTo,
    at,
  );
  claimAttachments(files, id);
  run('UPDATE dm_channels SET last_message_at = ? WHERE id = ?', at, dm.id);
  // quem envia já leu a própria mensagem
  run(
    'INSERT INTO dm_reads (dm_id, user_id, last_read_at) VALUES (?, ?, ?) ON CONFLICT (dm_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at',
    dm.id,
    me,
    at,
  );
  const fresh = get<DmChannelRow>('SELECT * FROM dm_channels WHERE id = ?', dm.id)!;
  const msg = messageJson(get<MessageWithAuthor>(`${DM_SELECT} WHERE m.id = ?`, id)!);
  deliverDm(fresh, 'dm:message', msg);
  // push no celular de quem recebe (mensagem direta sempre avisa, menos no "Não perturbe")
  pushTo(otherOf(dm, me), {
    title: msg.author.displayName,
    body: pushPreview(msg.content, msg.attachments.length),
    tag: `dm:${dm.id}`,
    icon: absoluteUrl(msg.author.avatarUrl),
    target: { dmId: dm.id },
  });
  return msg;
}

api.post('/dms/:id/messages', (req, res) => {
  const me = uid(res);
  const dm = requireDm(req.params.id, me);
  requireMessageQuota(me);
  const files = pendingAttachments(req.body?.attachments, me);
  const replyTo = replyTarget(req.body?.replyTo, 'dm_messages', 'dm_id', dm.id);
  res.json(insertDmMessage(dm, me, messageContent(req.body?.content, files.length > 0), 'text', null, files, replyTo));
});

api.post('/dms/:id/games', (req, res) => {
  const me = uid(res);
  requireMessageQuota(me);
  const dm = requireDm(req.params.id, me);
  const { content, data } = playGame(req.body);
  res.json(insertDmMessage(dm, me, content, 'game', data));
});

api.post('/dms/:id/sticker-messages', (req, res) => {
  const me = uid(res);
  requireMessageQuota(me);
  const dm = requireDm(req.params.id, me);
  res.json(insertDmMessage(dm, me, STICKER_MESSAGE_TEXT, 'sticker', stickerMessageData(req.body?.stickerId, me)));
});

api.post('/dms/:id/read', (req, res) => {
  const me = uid(res);
  const dm = requireDm(req.params.id, me);
  run(
    'INSERT INTO dm_reads (dm_id, user_id, last_read_at) VALUES (?, ?, ?) ON CONFLICT (dm_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at',
    dm.id,
    me,
    now(),
  );
  res.json(dmJson(dm, me));
});

api.patch('/dm-messages/:id', (req, res) => {
  const me = uid(res);
  const row = get<{ dm_id: string; author_id: string; kind: string; attachments: string | null }>(
    'SELECT dm_id, author_id, kind, attachments FROM dm_messages WHERE id = ?',
    req.params.id,
  );
  if (!row || row.author_id !== me || row.kind !== 'text') fail(404, 'Mensagem não encontrada');
  const dm = requireDm(row!.dm_id, me);
  const content = messageContent(req.body?.content, !!row!.attachments);
  requireMinorDmText(me, otherOf(dm, me), content);
  run('UPDATE dm_messages SET content = ?, edited_at = ? WHERE id = ?', content, now(), req.params.id);
  const msg = messageJson(get<MessageWithAuthor>(`${DM_SELECT} WHERE m.id = ?`, req.params.id)!);
  deliverDm(dm, 'dm:update', msg);
  res.json(msg);
});

api.delete('/dm-messages/:id', (req, res) => {
  const me = uid(res);
  const row = get<{ dm_id: string; author_id: string }>('SELECT dm_id, author_id FROM dm_messages WHERE id = ?', req.params.id);
  if (!row || row.author_id !== me) fail(404, 'Mensagem não encontrada');
  const dm = requireDm(row!.dm_id, me);
  run('DELETE FROM dm_messages WHERE id = ?', req.params.id);
  deleteAttachments(req.params.id);
  deliverDm(dm, 'dm:delete', { id: req.params.id, channelId: dm.id });
  res.json({ ok: true });
});

// ============================================================ E-mail de recuperação

/** Cadastrar ou trocar o e-mail: só passa a valer depois do clique no link de confirmação. */
api.put('/me/email', humansOnly, async (req, res) => {
  if (!mailEnabled()) fail(404, 'Recuperação por e-mail não está configurada neste servidor');
  const me = uid(res);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  if (String(req.body?.email ?? '').trim().toLowerCase() === user.email) fail(400, 'Esse já é o e-mail confirmado da sua conta');
  const { email } = accountEmail(req.body?.email, me);
  if (!verifyPerUser(me)) fail(429, 'Muitas tentativas. Espere um pouco e tente de novo.');
  // pede a senha: quem pegou a sessão de alguém não consegue trocar o e-mail e depois a senha
  await requireOwner(res, user, req.body?.password, 'Senha incorreta');
  twoFactor.requireCode(user, req.body?.twoFactorCode);
  const token = newEmailToken(me, 'verify', email, 24 * 60 * 60_000);
  try {
    await sendVerifyEmail(email, user.username, `${config.publicUrl}/#verify-email=${token}`);
  } catch (err) {
    mailError(err);
    run('DELETE FROM email_tokens WHERE token_hash = ?', hashToken(token));
    fail(500, 'Não foi possível enviar o e-mail agora. Tente de novo em instantes.');
  }
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

api.delete('/me/email', humansOnly, (_req, res) => {
  const me = uid(res);
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
  if (emailRequired() && !hasExternalLogin(user)) fail(400, 'O e-mail é obrigatório nas contas com senha. Dá para trocar por outro, mas não para remover.');
  // conta sem senha: o e-mail é o único outro caminho de volta, não sai com uma sessão antiga
  if (!user.password_hash && user.email) requireFreshLogin(res);
  run('DELETE FROM email_tokens WHERE user_id = ?', me);
  run('UPDATE users SET email = NULL, email_key = NULL WHERE id = ?', me);
  if (user.email && mailEnabled()) sendEmailChanged(user.email, user.username, null).catch(mailError);
  res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
});

// ============================================================ Contas de fora (Google, Discord)

for (const id of Object.keys(PROVIDERS) as oauth.Provider[]) {
  const p = PROVIDERS[id];

  /** Conectar à conta logada: o navegador vai para /auth/<provedor>/start?link=<ticket>. */
  api.post(`/me/${id}/link-ticket`, humansOnly, (_req, res) => {
    if (!p.enabled()) fail(404, `Login com ${p.label} não está configurado neste servidor`);
    res.json({ ticket: oauth.newLinkTicket(id, uid(res)) });
  });

  /**
   * Cadastro pela conta de fora interrompido no "Já tenho conta": a pessoa entrou de outro jeito (ex.: pelo Google,
   * sem senha) e agora liga a conta de fora pendente à conta logada.
   */
  api.post(`/me/${id}/link-signup`, humansOnly, oauthLimit, (req, res) => {
    const me = uid(res);
    const t = oauth.takeSignup(id, String(req.body?.ticket ?? '')) ?? fail(400, `Esse pedido expirou. Conecte o ${p.label} em Configurações.`);
    const owner = ownerOf(p, t.sub);
    if (owner && owner.id !== me) fail(409, `Essa ${p.account} já está ligada a outra conta do Concord (@${owner.username}).`);
    const current = get<UserRow>('SELECT * FROM users WHERE id = ?', me)![p.column];
    if (current && current !== t.sub) fail(409, `Essa conta do Concord já está conectada a outra ${p.account}. Desconecte a atual em Configurações antes de conectar outra.`);
    setExternal(p, me, t.sub);
    res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
  });

  api.delete(`/me/${id}`, humansOnly, (_req, res) => {
    const me = uid(res);
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
    // sem senha, tem que sobrar outro jeito de entrar (a outra conta de fora)
    const other = (Object.keys(PROVIDERS) as oauth.Provider[]).some((o) => o !== id && !!user[PROVIDERS[o].column]);
    if (!user.password_hash && !other) fail(400, `Crie uma senha antes de desconectar o ${p.label}, senão você fica sem como entrar.`);
    setExternal(p, me, null);
    res.json(meJson(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!));
  });
}

// ============================================================ Patches de presente

const dropJson = (d: PatchDropRow) => ({
  code: d.code,
  serverId: d.server_id,
  patch: JSON.parse(d.patch) as Patch,
  uses: d.uses,
  maxUses: d.max_uses,
  expiresAt: d.expires_at,
  createdAt: d.created_at,
});

/** Cria um link de resgate para um patch do próprio perfil (só patch criado pela pessoa). */
api.post('/me/drops', humansOnly, (req, res) => {
  const me = uid(res);
  // só admin de servidor cria link de presente, e o link sai em nome desse servidor
  const server = requireServerPerm(str(req.body?.serverId, 'servidor', 1, 64), me, P.ADMINISTRATOR);
  const style = parseStyle(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.profile_style);
  const patch = (style.patches ?? []).find((p) => p.id === req.body?.patchId) ?? fail(404, 'Patch não encontrado no seu perfil');
  if (patch.drop) fail(403, 'Patches ganhos de presente não podem ser repassados');
  if (patch.image && !patch.image.startsWith(`/uploads/patches/${me}-`)) fail(403, 'Só dá para presentear patches criados por você');
  if ((get<{ n: number }>('SELECT COUNT(*) AS n FROM patch_drops WHERE creator_id = ?', me)?.n ?? 0) >= 50) fail(400, 'Você já tem 50 links de presente. Apague algum antes.');
  const maxUses = Math.max(0, Math.min(1000, Number(req.body?.maxUses ?? 0) | 0));
  const expiresIn = Math.max(0, Number(req.body?.expiresIn ?? 0) | 0); // segundos; 0 = nunca
  const { id: _id, drop: _drop, ...art } = patch;
  const row: PatchDropRow = {
    id: randomUUID(),
    code: randomBytes(6).toString('base64url'),
    creator_id: me,
    server_id: server.id,
    patch: JSON.stringify(art),
    max_uses: maxUses,
    uses: 0,
    expires_at: expiresIn > 0 ? now() + expiresIn * 1000 : null,
    created_at: now(),
  };
  run(
    'INSERT INTO patch_drops (id, code, creator_id, server_id, patch, max_uses, uses, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)',
    row.id,
    row.code,
    me,
    server.id,
    row.patch,
    row.max_uses,
    row.expires_at,
    row.created_at,
  );
  res.json(dropJson(row));
});

/** Servidores em que a pessoa é admin (onde pode criar links de presente). */
api.get('/me/admin-servers', (_req, res) => {
  const me = uid(res);
  const rows = all<ServerRow>('SELECT s.* FROM servers s JOIN members m ON m.server_id = s.id AND m.user_id = ? ORDER BY s.name', me);
  res.json(rows.filter((s) => has(serverPermissions(s.id, me), P.ADMINISTRATOR)).map(serverJson));
});

api.get('/me/drops', (_req, res) => {
  res.json(all<PatchDropRow>('SELECT * FROM patch_drops WHERE creator_id = ? ORDER BY created_at DESC', uid(res)).map(dropJson));
});

/** Apagar o link não tira o patch de quem já resgatou. */
api.delete('/me/drops/:code', (req, res) => {
  const me = uid(res);
  const drop = findDrop(req.params.code);
  if (!drop || drop.creator_id !== me) fail(404, 'Link não encontrado');
  if (get('SELECT 1 FROM patch_claims WHERE drop_id = ? LIMIT 1', drop!.id)) {
    // mantém o registro (o patch de quem resgatou continua valendo); só para de aceitar resgates
    run('UPDATE patch_drops SET expires_at = ? WHERE id = ?', now() - 1, drop!.id);
  } else {
    run('DELETE FROM patch_drops WHERE id = ?', drop!.id);
  }
  res.json({ ok: true });
});

/** Resgata o patch (uma vez por pessoa). Não costura sozinho: o app pergunta se quer equipar. */
api.post('/drops/:code/claim', humansOnly, (req, res) => {
  const me = uid(res);
  const drop = findDrop(req.params.code) ?? fail(404, 'Este link de presente não existe');
  if (isProtected(me) && claimedPatch(drop).image) fail(403, 'Quem tem menos de 18 anos não recebe patches com imagem.');
  if (!get('SELECT 1 FROM patch_claims WHERE drop_id = ? AND user_id = ?', drop.id, me)) {
    if (!dropValid(drop)) fail(410, drop.max_uses && drop.uses >= drop.max_uses ? 'Os resgates deste patch acabaram' : 'Este link de presente expirou');
    tx(() => {
      run('INSERT INTO patch_claims (drop_id, user_id, claimed_at) VALUES (?, ?, ?)', drop.id, me, now());
      run('UPDATE patch_drops SET uses = uses + 1 WHERE id = ?', drop.id);
    });
  }
  res.json({ patch: claimedPatch(drop) });
});

/** Patches que a pessoa ganhou de presente (para equipar depois). */
api.get('/me/claimed-patches', (_req, res) => {
  const rows = all<PatchDropRow>(
    'SELECT d.* FROM patch_claims c JOIN patch_drops d ON d.id = c.drop_id WHERE c.user_id = ? ORDER BY c.claimed_at DESC',
    uid(res),
  );
  res.json(rows.map(claimedPatch));
});

// ============================================================ Fórum

registerForumRoutes(api, authorJson);
registerStudyRoutes(api);
registerBoardRoutes(api);
registerNotebookRoutes(api);
registerHighlightRoutes(api, authorJson);
registerUnreadRoutes(api);
registerThreadRoutes(api);
registerPushRoutes(api);
registerWebhookRoutes(api);
registerFriendRoutes(api, userJson);

// ---- Espaço do servidor (ver storage.ts)

// anexo que saiu pelo prazo ou pela cota: quem está com o canal aberto vê o aviso no lugar do arquivo
setAttachmentGoneHandler((messageId) => {
  const row = get<MessageWithAuthor>(`${MESSAGE_SELECT} WHERE m.id = ?`, messageId);
  if (!row) return;
  const channel = get<ChannelRow>('SELECT * FROM channels WHERE id = ?', row.channel_id);
  if (channel) void emitToChannel(channel, 'message:update', messageJson(row));
});
startStorageCycle();

const storedFileJson = (f: StoredFile) => ({
  kind: f.kind,
  id: f.id,
  name: f.name,
  size: f.size,
  createdAt: f.createdAt,
  expiresAt: f.expiresAt,
  channelId: f.channelId ?? null,
  messageId: f.messageId ?? null,
  author: f.authorId ? (get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', f.authorId)?.display_name ?? null) : null,
});

/** O que ocupa o espaço do servidor e o que vai sair (só quem gerencia o servidor). */
api.get('/servers/:id/storage', (req, res) => {
  const server = requireServerPerm(req.params.id, uid(res), P.MANAGE_SERVER);
  const files = serverFiles(server.id);
  res.json({
    ...summarize(server.id, files),
    // os próximos a sair: pelo prazo, ou primeiro se a cota encher
    leaving: leavingOrder(files).slice(0, 30).map(storedFileJson),
    largest: [...files].sort((a, b) => b.size - a.size).slice(0, 20).map(storedFileJson),
  });
});

/** O dono encurta (ou volta ao padrão) o prazo dos anexos e clipes. */
api.patch('/servers/:id/storage', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.MANAGE_SERVER);
  const days = req.body?.retentionDays;
  if (!(RETENTION_CHOICES as readonly number[]).includes(days) || days > config.storage.retentionDays) fail(400, 'Prazo inválido');
  const before = server.retention_days ?? config.storage.retentionDays;
  run('UPDATE servers SET retention_days = ? WHERE id = ?', days === config.storage.retentionDays ? null : days, server.id);
  audit(server.id, me, 'server_update', { changes: change('Prazo dos anexos e clipes', `${before} dias`, `${days} dias`) });
  res.json(summarize(server.id));
});

/** Tirar agora um anexo ou clipe (para liberar espaço). A mensagem fica, com o aviso de arquivo removido. */
api.delete('/servers/:id/storage/:kind/:fileId', (req, res) => {
  const me = uid(res);
  const server = requireServerPerm(req.params.id, me, P.MANAGE_MESSAGES);
  if (req.params.kind !== 'attachment' && req.params.kind !== 'clip' && req.params.kind !== 'study') fail(400, 'Só anexos, clipes e material de estudo saem por aqui');
  const f = serverFiles(server.id).find((x) => x.kind === req.params.kind && x.id === req.params.fileId) ?? fail(404, 'Arquivo não encontrado');
  removeStoredFile(f!);
  audit(server.id, me, 'file_remove', { target: { type: 'file', id: f!.id, name: f!.name } });
  res.json(summarize(server.id));
});
registerKidsRoutes(api, {
  removeMember,
  meChanged: (id) => {
    const u = get<UserRow>('SELECT * FROM users WHERE id = ?', id);
    if (u) emitToUser(id, 'me:updated', meJson(u));
  },
});
registerStickerPackRoutes(api);
registerSupportRoutes(api);
registerDiagnosticRoutes(api);
registerFeedbackRoutes(api);
registerAdminRoutes(api);
// depois do admin: as rotas /admin/contracts* ficam atrás do requireAdmin
registerContractRoutes(api);
registerTrustRoutes(api);
registerAuditRoutes(api);
registerDirectorRoutes(api);
// também depois do admin: /admin/reports* só para a equipe
registerReportRoutes(api, {
  deleteMessage: async (id) => {
    const msg = get<MessageRow>('SELECT * FROM messages WHERE id = ?', id);
    if (!msg) return false;
    const channel = getChannel(msg.channel_id);
    run('DELETE FROM messages WHERE id = ?', msg.id);
    deleteAttachments(msg.id);
    await emitToChannel(channel, 'message:delete', { id: msg.id, channelId: channel.id });
    return true;
  },
  deleteDmMessage: async (id) => {
    const row = get<{ dm_id: string }>('SELECT dm_id FROM dm_messages WHERE id = ?', id);
    const dm = row && get<DmChannelRow>('SELECT * FROM dm_channels WHERE id = ?', row.dm_id);
    if (!dm) return false;
    run('DELETE FROM dm_messages WHERE id = ?', id);
    deleteAttachments(id);
    deliverDm(dm, 'dm:delete', { id, channelId: dm.id });
    return true;
  },
  deleteClipComment: async (id) => !!removeClipComment(id),
  stopStream: async (userId) => {
    const v = getVoiceState(userId);
    if (!v || (!v.streaming && !v.camera)) return false;
    emitToUser(userId, 'voice:stop-stream', { reason: 'A equipe do Concord encerrou sua transmissão.' });
    await muteTracks(v.channelId, userId, [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO, TrackSource.CAMERA]);
    return true;
  },
});
registerIntegrationRoutes(api, {
  meUpdated: (userId) => {
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', userId);
    if (user) emitToUser(userId, 'me:updated', meJson(user));
  },
  canSee: canSeeProfile,
});

// ============================================================ Página do perfil

/** Dá para ver o perfil completo de alguém: o próprio, quem divide servidor, tem conversa privada ou relação (amigo, pedido) com a pessoa. */
function canSeeProfile(me: string, userId: string): boolean {
  if (me === userId) return true;
  if (relationOf(me, userId)) return true;
  if (get('SELECT 1 FROM members a JOIN members b ON a.server_id = b.server_id WHERE a.user_id = ? AND b.user_id = ? LIMIT 1', me, userId)) return true;
  return !!get('SELECT 1 FROM dm_channels WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)', me, userId, userId, me);
}

api.get('/users/:id/profile', (req, res) => {
  const me = uid(res);
  if (!canSeeProfile(me, req.params.id)) fail(404, 'Perfil não encontrado');
  const u = get<UserRow>('SELECT * FROM users WHERE id = ?', req.params.id) ?? fail(404, 'Perfil não encontrado');
  const mutual = all<ServerRow>(
    'SELECT s.* FROM servers s JOIN members a ON a.server_id = s.id JOIN members b ON b.server_id = s.id WHERE a.user_id = ? AND b.user_id = ? ORDER BY s.name',
    me,
    u!.id,
  );
  res.json({
    user: { ...userJson(u!), createdAt: u!.created_at },
    page: pageJson(parseStyle(u!.profile_style).page),
    steamLinked: !!u!.steam_id && integrationsStatus().steam,
    mutualServers: me === u!.id ? [] : mutual.map(serverJson),
    // como eu vejo a pessoa: amigo, pedido mandado/recebido, bloqueado (null = nada)
    relationship: me === u!.id ? null : relationOf(me, u!.id),
    mutualFriends: me === u!.id ? [] : mutualFriends(me, u!.id).map(userJson),
  });
});

/** Ajustes da própria página (fundo vai por /me/profile-bg). */
api.put('/me/profile-page', (req, res) => {
  const me = uid(res);
  const style = parseStyle(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.profile_style);
  const page: ProfilePage = { ...style.page };
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (b.dim !== undefined) page.dim = Math.max(0, Math.min(80, Math.round(Number(b.dim) || 0)));
  if (b.accent !== undefined) page.accent = b.accent === null ? null : color(b.accent);
  if (b.featured !== undefined) {
    if (!Array.isArray(b.featured)) fail(400, 'Jogos inválidos');
    const ids = (b.featured as unknown[]).filter((n): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) < 1e9);
    page.featured = [...new Set(ids)].slice(0, MAX_FEATURED);
  }
  if (b.favoriteAsBg !== undefined) page.favoriteAsBg = b.favoriteAsBg !== false;
  if (b.coverGame !== undefined) {
    if (b.coverGame !== null && !(Number.isInteger(b.coverGame) && (b.coverGame as number) > 0 && (b.coverGame as number) < 1e9)) fail(400, 'Jogo inválido');
    page.coverGame = b.coverGame as number | null;
  }
  if (b.showcases !== undefined) {
    if (!Array.isArray(b.showcases)) fail(400, 'Vitrines inválidas');
    page.showcases = [...new Set((b.showcases as unknown[]).filter((s): s is Showcase => (SHOWCASES as readonly unknown[]).includes(s)))];
  }
  style.page = page;
  saveStyle(me, style);
  res.json(pageJson(page));
});

/** Fundo da página do perfil (imagem ou GIF). */
api.post('/me/profile-bg', imageBody, (req, res) => {
  const me = uid(res);
  requireAdultForProfileImage(me);
  requireProfileUploadQuota(me);
  const style = parseStyle(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.profile_style);
  const old = style.page?.bg;
  style.page = { ...style.page, bg: saveImage('cards', me, req.body) };
  saveStyle(me, style);
  removeUpload(old);
  res.json(pageJson(style.page));
});

api.delete('/me/profile-bg', (_req, res) => {
  const me = uid(res);
  const style = parseStyle(get<UserRow>('SELECT * FROM users WHERE id = ?', me)!.profile_style);
  removeUpload(style.page?.bg);
  style.page = { ...style.page, bg: null };
  saveStyle(me, style);
  res.json(pageJson(style.page));
});
const meHooks = {
  meUpdated: (userId: string) => {
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', userId);
    if (user) emitToUser(userId, 'me:updated', meJson(user));
  },
  profileChanged: (userId: string) => profileChanged(userId),
};
setSupportHooks(meHooks);
setContractHooks(meHooks);
