// Cargos que a pessoa traz do Discord (ver server/src/discordRoles.ts): avisos e a chave guardada na ida ao Discord.
import { toast } from '../store/toast';
import type { CarriedRoles } from './types';

/** "Trazer meus cargos" de dentro do servidor: o servidor, enquanto a pessoa vai ao Discord. */
export const CLAIM_ROLES_KEY = 'concord.claimRoles';

export const rolesList = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : names[0]);

/** Um aviso só: os cargos que vieram e os que esperam o dono. */
export function announceCarried(c: CarriedRoles | undefined, joined = true) {
  if (!c) return;
  const got = !c.granted.length ? '' : joined ? `Você chegou como ${rolesList(c.granted)}.` : `Você agora é ${rolesList(c.granted)} aqui também.`;
  const wait = c.pending.length ? `${rolesList(c.pending)} espera${c.pending.length > 1 ? 'm' : ''} o dono confirmar.` : '';
  toast.success([got, wait].filter(Boolean).join(' ') || 'Nenhum dos seus cargos do Discord tem par aqui.');
}
