// Clipes do servidor: o replay guarda no aparelho os últimos minutos da sala; a pessoa recorta um trecho curto
// e publica no feed de clipes do servidor (vertical, um por tela), onde a galera curte e comenta.
// Compartilhado entre o app e o servidor.

/** Quanto o replay guarda (segundos): "salvar replay" pega isto para trás. */
export const REPLAY_SECONDS = 120;
/** O recorte publicado no feed: no máximo isto (segundos). */
export const CLIP_MAX_SECONDS = 20;
/** Folga para o fim do recorte cair num quadro inteiro e o contêiner arredondar. */
export const CLIP_MAX_SECONDS_SLACK = 1.5;
export const CLIP_MIN_SECONDS = 1;
export const CLIP_TITLE_MAX = 100;
export const CLIP_COMMENT_MAX = 500;
/** 20 s em 1080p30 do replay ficam por volta de 18 MB */
export const CLIP_MAX_BYTES = 30 * 1024 * 1024;
