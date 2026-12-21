import { ALL_PERMISSIONS, P, computeChannelPermissions, has } from '../../shared/permissions.ts';
import { config } from './config.ts';
import { TABLE_MAX, isTableId } from '../../shared/study.ts';
import { all, get, type ChannelRow, type OverwriteRow, type RoleRow, type ServerRow } from './db.ts';
import { fail } from './http.ts';
import { trustMask } from './trust.ts';
import { QUARANTINE_MASK, isQuarantined } from './antispam.ts';

export function getServer(serverId: string): ServerRow {
  return get<ServerRow>('SELECT * FROM servers WHERE id = ?', serverId) ?? fail(404, 'Servidor não encontrado');
}

export function getChannel(channelId: string): ChannelRow {
  return get<ChannelRow>('SELECT * FROM channels WHERE id = ?', channelId) ?? fail(404, 'Canal não encontrado');
}

/**
 * Canal de uma conexão de voz: uma sala de voz de verdade ou a mesa de uma sala de estudo (que não fica na tabela
 * channels: vira uma sala de voz pequena com as permissões da biblioteca, ver shared/study.ts).
 */
export function getVoiceChannel(channelId: string): ChannelRow {
  if (!isTableId(channelId)) return getChannel(channelId);
  const t =
    get<{ id: string; channel_id: string; name: string }>('SELECT id, channel_id, name FROM study_tables WHERE id = ?', channelId) ??
    fail(404, 'Esta mesa já foi desfeita');
  const study = getChannel(t.channel_id);
  return { ...study, id: t.id, name: t.name, type: 'voice', topic: '', position: 0, user_limit: TABLE_MAX, stage: 0, perm_id: study.id };
}

export function getRole(roleId: string): RoleRow {
  return get<RoleRow>('SELECT * FROM roles WHERE id = ?', roleId) ?? fail(404, 'Cargo não encontrado');
}

export function isMember(serverId: string, userId: string): boolean {
  return !!get('SELECT 1 FROM members WHERE server_id = ? AND user_id = ?', serverId, userId);
}

export function memberRoles(serverId: string, userId: string): RoleRow[] {
  return all<RoleRow>(
    `SELECT r.* FROM roles r JOIN member_roles mr ON mr.role_id = r.id
     WHERE mr.server_id = ? AND mr.user_id = ?`,
    serverId,
    userId,
  );
}

export function everyoneRole(serverId: string): RoleRow {
  return get<RoleRow>('SELECT * FROM roles WHERE server_id = ? AND is_default = 1', serverId)!;
}

/** Permissões no nível do servidor (0 se não for membro). */
export function serverPermissions(serverId: string, userId: string): number {
  const server = get<ServerRow>('SELECT * FROM servers WHERE id = ?', serverId);
  if (!server || !isMember(serverId, userId)) return 0;
  if (server.owner_id === userId) return ALL_PERMISSIONS;
  let perms = everyoneRole(serverId).permissions;
  for (const r of memberRoles(serverId, userId)) perms |= r.permissions;
  // quarentena do antispam: só ver e ouvir, até a moderação liberar (ou o prazo acabar)
  if (isQuarantined(serverId, userId)) return perms & QUARANTINE_MASK;
  return perms & P.ADMINISTRATOR ? ALL_PERMISSIONS : perms;
}

export function channelOverwrites(channelId: string) {
  return all<OverwriteRow>('SELECT * FROM channel_overwrites WHERE channel_id = ?', channelId).map((o) => ({
    roleId: o.role_id,
    allow: o.allow,
    deny: o.deny,
  }));
}

export function channelPermissions(channel: ChannelRow, userId: string): number {
  const base = serverPermissions(channel.server_id, userId);
  if (!base) return 0;
  const server = getServer(channel.server_id);
  // na sala AFK ninguém fala nem transmite (nem o dono): é a sala de quem ficou parado. Sai também o bit de
  // Administrador, que no has() vale "pode tudo"; as outras permissões de quem administra continuam, uma por uma.
  const permId = channel.perm_id ?? channel.id;
  const afk = server.afk_channel_id === permId ? ~(P.SPEAK | P.STREAM | P.ADMINISTRATOR) : ~0;
  if (server.owner_id === userId) return ALL_PERMISSIONS & afk;
  const perms = computeChannelPermissions(
    base,
    channelOverwrites(permId),
    everyoneRole(channel.server_id).id,
    memberRoles(channel.server_id, userId).map((r) => r.id),
  );
  // exigências de confiança do servidor/canal (ver trust.ts): tira falar/transmitir de quem não alcança o mínimo.
  // Na quarentena, nem um cargo liberado no canal devolve o que ela tirou.
  const quarantine = isQuarantined(channel.server_id, userId) ? QUARANTINE_MASK : ~0;
  return trustMask(channel.server_id, permId, userId, base, perms) & afk & quarantine;
}

/** Posição do cargo mais alto do membro (dono = infinito). */
export function highestPosition(serverId: string, userId: string): number {
  if (getServer(serverId).owner_id === userId) return Infinity;
  return Math.max(0, ...memberRoles(serverId, userId).map((r) => r.position));
}

export function requireMember(serverId: string, userId: string) {
  const server = getServer(serverId);
  if (!isMember(serverId, userId)) fail(404, 'Servidor não encontrado');
  return server;
}

export function requireServerPerm(serverId: string, userId: string, flag: number) {
  const server = requireMember(serverId, userId);
  if (!has(serverPermissions(serverId, userId), flag)) fail(403, 'Você não tem permissão para isso');
  return server;
}

export function requireChannelPerm(channelId: string, userId: string, flag: number) {
  const channel = getChannel(channelId);
  const perms = channelPermissions(channel, userId);
  if (!perms) fail(404, 'Canal não encontrado');
  if (!has(perms, flag)) fail(403, 'Você não tem permissão para isso');
  return channel;
}

/** Autoridade da instalação (selo de verificado): quem tem Administrador no servidor configurado em
 * AUTHORITY_SERVER_ID pode verificar/desverificar qualquer servidor ou pessoa, não só o próprio. */
export function isInstanceAuthority(userId: string): boolean {
  if (!config.authorityServerId) return false;
  return has(serverPermissions(config.authorityServerId, userId), P.ADMINISTRATOR);
}

/** O ator pode agir sobre o alvo? (hierarquia de cargos) */
export function outranks(serverId: string, actorId: string, targetId: string): boolean {
  const server = getServer(serverId);
  if (targetId === server.owner_id) return false;
  if (actorId === server.owner_id) return true;
  return highestPosition(serverId, actorId) > highestPosition(serverId, targetId);
}
