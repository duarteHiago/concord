// Faixa de idade das contas no servidor (regras em shared/age.ts).
import { ageBand, sameBand, type AgeBand } from '../../shared/age.ts';
import { get } from './db.ts';

/** Faixa da conta. Bot conta como adulto: é de alguém, e não deve conversar sozinho com menor. */
export function bandOf(userId: string): AgeBand | null {
  const u = get<{ birth_date: string | null; is_bot: number }>('SELECT birth_date, is_bot FROM users WHERE id = ?', userId);
  if (!u) return null;
  if (u.is_bot) return 'adult';
  return ageBand(u.birth_date);
}

/** Os dois podem conversar sem ser amigos (mesma faixa de idade, ver shared/age.ts#sameBand). */
export const strangersMayTalk = (a: string, b: string) => sameBand(bandOf(a), bandOf(b));

/** Conta protegida: menor, ou ainda sem idade informada. */
export const isProtected = (userId: string) => bandOf(userId) !== 'adult';
