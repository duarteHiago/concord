// Idade da conta (ECA Digital, Lei 15.211/2025). O Concord guarda só a data de nascimento que a pessoa informou,
// nunca documento ou foto. A partir dela, cada conta cai numa faixa:
//   'adult'  18 anos ou mais
//   'minor'  13 a 17 anos: proteções ligadas por padrão (quem pode abrir conversa, pedir amizade, chamar atenção)
//   null     ainda não informou (contas de antes da regra): o app pede a data toda vez que abre; até lá a conta
//            segue como antes, sem as regras de idade (menos com quem já se declarou menor, ver sameBand)
// Abaixo de 13 anos não dá para ter conta.

export const MIN_AGE = 13;
export const ADULT_AGE = 18;

export type AgeBand = 'adult' | 'minor';

/** "AAAA-MM-DD" de uma data que existe no calendário (31/02 não passa), entre 1900 e hoje. */
export function parseBirthDate(raw: unknown, today = new Date()): string | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1900 || dt.getTime() > today.getTime()) return null;
  return raw;
}

/** Idade completa em anos na data `today` (aniversário conta no próprio dia; 29/02 faz aniversário em 01/03). */
export function ageOn(birthDate: string, today = new Date()): number {
  const [y, m, d] = birthDate.split('-').map(Number);
  const ty = today.getFullYear();
  const tm = today.getMonth() + 1;
  const td = today.getDate();
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

export function ageBand(birthDate: string | null | undefined, today = new Date()): AgeBand | null {
  if (!birthDate) return null;
  return ageOn(birthDate, today) >= ADULT_AGE ? 'adult' : 'minor';
}

/**
 * Pode puxar conversa (DM nova, mensagem numa DM, chamar atenção) com alguém que não é amigo?
 * O que se fecha é o contato entre um menor e quem não é menor: adulto, ou conta que ainda não informou a idade
 * (senão um adulto escaparia da regra só deixando de informar a data). Entre adultos, entre menores e entre contas
 * sem idade, segue livre. Amizade libera tudo, e o pedido de amizade tem a sua regra (ver friends.ts).
 */
export const sameBand = (a: AgeBand | null, b: AgeBand | null) => (a === 'minor') === (b === 'minor');

export const UNDERAGE_MESSAGE = `O Concord é para quem tem ${MIN_AGE} anos ou mais.`;
