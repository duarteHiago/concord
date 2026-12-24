// O aviso que o bot posta no Discord depois de trazer um servidor (ver server/src/discordImport.ts#announce).
// O texto é fixo, com um recado curto do dono: o bot posta com o nome do Concord, então não vira um mural livre.
// O cliente mostra a mesma coisa na prévia e no "Só copiar o texto".

export const ANNOUNCE_NOTE_MAX = 200;

/** Título e corpo do aviso. `via`: o bot tem botão; colando à mão, o link vai no texto. */
export const announceLines = (name: string, via: 'botão' | 'link') => [
  `${name} agora também está no Concord!`,
  `Entra com a sua conta do Discord pelo ${via} e você chega com o mesmo cargo daqui.`,
];

/** O recado não leva link (o único link é o do convite). */
export const noteHasLink = (s: string) => /https?:|www\.|discord\.gg|\b[\w-]+\.(com|net|org|gg|io|me|xyz|br|ly|app|link)\b/i.test(s);
