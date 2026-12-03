// Filtro do chat nos servidores só para adolescentes (ver server/src/kids.ts): o texto é livre, mas não passam
// links, telefones, e-mails, contatos de outros apps (o caminho de quem quer levar a conversa para longe da
// moderação) e palavrões. Roda no servidor (que decide) e no app (que avisa antes de mandar).

/** Tira acentos, troca números/símbolos que imitam letras e junta letras repetidas ("P0RRRAAA" -> "pora"). */
function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[0134578@$]/g, (c) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's' })[c]!)
    .replace(/([a-z])\1+/g, '$1');
}

/** Lista de palavras (ou expressões) inteiras, já no mesmo formato do texto normalizado. */
function words(list: string[]) {
  const alts = list.map((w) => normalize(w).replace(/ /g, ' ?'));
  return new RegExp(`(^|[^a-z])(${alts.join('|')})(?=$|[^a-z])`);
}

// palavrões e xingamentos comuns no Brasil (fora os que também têm uso inocente: pelada, macaco, gozar...)
const BAD = words([
  'porra', 'caralho', 'carai', 'krl', 'puta', 'puto', 'putaria', 'merda', 'buceta', 'boceta', 'xoxota', 'xereca', 'piroca',
  'cu', 'cuzao', 'foda', 'foda se', 'foder', 'fode', 'fodido', 'fdp', 'vsf', 'vtnc', 'tnc', 'pqp', 'arrombado', 'viado',
  'veado', 'bicha', 'sapatao', 'traveco', 'punheta', 'punheteiro', 'vagabunda', 'vagabundo', 'corno', 'cacete', 'bosta',
  'retardado', 'mongoloide', 'piranha', 'rapariga', 'vadia', 'escroto', 'otario', 'babaca', 'boquete', 'nudes', 'nude',
  'sexo', 'transar', 'safada', 'safado', 'tesao', 'gostosa',
]);

// contatos de fora: apps e redes que alguém usaria para chamar o adolescente para conversar em outro lugar
const CONTACT = words([
  'whatsapp', 'whats', 'wpp', 'zap', 'zap zap', 'insta', 'instagram', 'ig', 'telegram', 'tg', 'snap', 'snapchat', 'tiktok',
  'tik tok', 'kwai', 'discord', 'kik', 'facebook', 'face', 'twitter', 'skype', 'signal', 'gmail', 'hotmail', 'outlook',
  'email', 'e mail', 'meu numero', 'me chama no', 'me add no', 'me adiciona no', 'chama no pv', 'chama na dm',
]);

// "site.com", "site(dot)com", "site[.]com"; um ponto seguido de espaço ("tá bom. com certeza") não é link
const TLD = '(com|net|org|br|gg|io|me|tv|app|link|ly|xyz|site|online|co|info|live|chat|club|fun)';
const URL = new RegExp(`(https?://|www\\.|\\b[a-z0-9-]{2,}(\\.|\\s?\\(dot\\)\\s?|\\s?\\[\\.\\]\\s?)${TLD}\\b)`, 'i');
/** Algo como "nome@dominio.algo". Parte de cada @ (sem regex que volta atrás: texto montado não deixa lento). */
function hasEmail(text: string) {
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    if (at === 0 || /\s/.test(text[at - 1])) continue;
    if (/^[^\s@]{1,253}\.[^\s@]/.test(text.slice(at + 1, at + 260))) return true;
  }
  return false;
}

/** Por que o texto não pode ser mandado num servidor só para adolescentes (null = pode). */
export function kidsTextProblem(text: string): string | null {
  if (!text) return null;
  if (URL.test(text)) return 'Nos servidores só para adolescentes não dá para mandar links.';
  if (hasEmail(text)) return 'Nos servidores só para adolescentes não dá para mandar e-mail.';
  // 8 dígitos ou mais, mesmo separados por espaço, ponto, traço ou parênteses: um telefone
  if (/\d{8,}/.test(text.replace(/[\s().+-]/g, ''))) return 'Nos servidores só para adolescentes não dá para mandar números de telefone.';
  const n = normalize(text);
  if (CONTACT.test(n)) return 'Nos servidores só para adolescentes não dá para combinar conversa em outros apps. Fique por aqui.';
  if (BAD.test(n)) return 'Essa mensagem tem uma palavra que não passa nos servidores só para adolescentes.';
  return null;
}
