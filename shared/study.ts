// Sala de estudo (canal do tipo 'study'): uma biblioteca do servidor. Cada pessoa senta com um status (a matéria e
// o que está estudando, ou só "estudando" se preferir não mostrar), e quem quiser conversar abre uma mesa: uma
// sala de voz pequena e passageira dentro da biblioteca, que some quando fica vazia. Aqui ficam as regras que o
// servidor e o app dividem.

/** Ícones das matérias (o app desenha cada um num quadradinho colorido, como os ícones do iPhone). */
export const STUDY_ICONS = [
  'book',
  'calculator',
  'sigma',
  'flask',
  'atom',
  'dna',
  'leaf',
  'stethoscope',
  'brain',
  'scale',
  'landmark',
  'globe',
  'languages',
  'pen',
  'code',
  'cpu',
  'chart',
  'briefcase',
  'palette',
  'music',
  'graduation',
] as const;
export type StudyIcon = (typeof STUDY_ICONS)[number];

/** Cores do sistema do iOS (as de ícone de app). */
export const STUDY_COLORS = [
  '#FF3B30', // vermelho
  '#FF9500', // laranja
  '#FFCC00', // amarelo
  '#34C759', // verde
  '#00C7BE', // menta
  '#30B0C7', // azul-petróleo
  '#32ADE6', // ciano
  '#007AFF', // azul
  '#5856D6', // índigo
  '#AF52DE', // roxo
  '#FF2D55', // rosa
  '#A2845E', // marrom
  '#8E8E93', // cinza
] as const;

export interface StudySubject {
  id: string;
  name: string;
  icon: StudyIcon;
  color: string;
}

export const SUBJECT_NAME_MAX = 24;
export const MAX_SUBJECTS = 16;
export const TOPIC_MAX = 60;
export const TABLE_NAME_MAX = 32;
/** Gente por mesa (é uma mesa, não um auditório). */
export const TABLE_MAX = 8;
/** Mesas abertas ao mesmo tempo numa biblioteca. */
export const MAX_TABLES = 12;
/** Mesa nova e ainda vazia espera este tempo por alguém antes de sumir. */
export const TABLE_EMPTY_MS = 45_000;

/** Matérias de quando ninguém escolheu ainda. */
export const DEFAULT_SUBJECTS: StudySubject[] = [
  { id: 'geral', name: 'Geral', icon: 'book', color: '#007AFF' },
  { id: 'exatas', name: 'Exatas', icon: 'sigma', color: '#FF9500' },
  { id: 'biologicas', name: 'Biológicas', icon: 'dna', color: '#34C759' },
  { id: 'humanas', name: 'Humanas', icon: 'landmark', color: '#AF52DE' },
  { id: 'linguas', name: 'Línguas', icon: 'languages', color: '#FF2D55' },
  { id: 'tecnologia', name: 'Tecnologia', icon: 'code', color: '#5856D6' },
];

const ID_RE = /^[a-z0-9-]{1,32}$/;

const clean = (raw: unknown, max: number) =>
  typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Id estável de uma matéria a partir do nome ("Cálculo II" → "calculo-ii"). */
export function subjectId(name: string) {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return base || 'materia';
}

/** Lista de matérias que veio de fora (o app ou o banco): só o que for válido, sem repetir id. */
export function sanitizeSubjects(raw: unknown): StudySubject[] {
  if (!Array.isArray(raw)) return [];
  const out: StudySubject[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_SUBJECTS * 2)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = clean(o.name, SUBJECT_NAME_MAX);
    if (!name) continue;
    let id = typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : subjectId(name);
    for (let n = 2; seen.has(id); n++) id = `${subjectId(name).slice(0, 28)}-${n}`;
    const icon = STUDY_ICONS.includes(o.icon as StudyIcon) ? (o.icon as StudyIcon) : 'book';
    const color = STUDY_COLORS.includes(o.color as (typeof STUDY_COLORS)[number]) ? (o.color as string) : STUDY_COLORS[7];
    seen.add(id);
    out.push({ id, name, icon, color });
    if (out.length >= MAX_SUBJECTS) break;
  }
  return out;
}

/** O que a pessoa conta sobre o próprio estudo. */
export interface StudyStatus {
  subjectId: string | null;
  topic: string;
  /** não mostra matéria nem assunto: aparece só "Estudando" */
  hidden: boolean;
  /** não quer ser chamada para conversar */
  dnd: boolean;
}

export function sanitizeStatus(raw: unknown, subjects: StudySubject[]): StudyStatus {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const subject = typeof o.subjectId === 'string' && subjects.some((s) => s.id === o.subjectId) ? o.subjectId : null;
  return { subjectId: subject, topic: clean(o.topic, TOPIC_MAX), hidden: o.hidden === true, dnd: o.dnd === true };
}

export function cleanTableName(raw: unknown) {
  return clean(raw, TABLE_NAME_MAX);
}

// ---- mesas ----
// A mesa não é um canal de verdade (não aparece na barra lateral nem na Praça): o id dela começa com "mesa_" e a
// voz usa esse id como nome da sala no LiveKit. Permissões: as da biblioteca onde ela está.
export const TABLE_PREFIX = 'mesa_';
const TABLE_RE = /^mesa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isTableId = (id: unknown): id is string => typeof id === 'string' && TABLE_RE.test(id);

// ---- pomodoro da sala ----
export const FOCUS_OPTIONS = [25, 50] as const;
export const BREAK_OPTIONS = [5, 10] as const;

export interface Pomodoro {
  phase: 'focus' | 'break';
  /** quando a fase acaba (ms desde 1970) */
  endsAt: number;
  focusMin: number;
  breakMin: number;
  /** quem ligou */
  by: string;
  /** quantos focos completos desde que ligou */
  rounds: number;
}

// ---- o que o servidor manda para o app ----
export interface StudyPerson {
  userId: string;
  /** null quando a pessoa escondeu */
  subjectId: string | null;
  topic: string;
  hidden: boolean;
  dnd: boolean;
  /** sentou na biblioteca em (ms) */
  since: number;
  /** a lousa pessoal, quando a pessoa deixou a galera ver */
  board: string | null;
}

export interface StudyTable {
  id: string;
  name: string;
  subjectId: string | null;
  createdBy: string;
  createdAt: number;
  /** o último item aberto na mesa (quem está lá vai para ele), ou null */
  itemId: string | null;
  /** quando alguém abriu (ou chamou a mesa para) o item aberto: muda até quando é o mesmo item */
  openedAt: number;
  /** abas da mesa: lousas e PDFs abertos lá, na ordem em que foram abertos */
  tabs: StudyTab[];
}

/** Uma aba da mesa: algo da estante aberto para todo mundo que está nela. */
export interface StudyTab {
  id: string;
  kind: StudyItemKind;
  title: string;
}

/** Quantas abas cabem numa mesa (abrir mais fecha a mais antiga). */
export const TABLE_TABS_MAX = 6;

/** As abas guardadas de uma mesa (JSON de ids, mais o item aberto, que sempre é uma delas). */
export function tabIdsOf(raw: string | null | undefined, itemId: string | null | undefined): string[] {
  let ids: string[] = [];
  try {
    const v = JSON.parse(raw ?? '[]');
    if (Array.isArray(v)) ids = v.filter((x): x is string => typeof x === 'string');
  } catch {
    // estragado: começa sem abas
  }
  if (itemId && !ids.includes(itemId)) ids.push(itemId);
  return [...new Set(ids)];
}

export interface StudyState {
  channelId: string;
  subjects: StudySubject[];
  people: StudyPerson[];
  tables: StudyTable[];
  pomodoro: Pomodoro | null;
}

// ---- Estante: material da biblioteca (lousas agora; PDFs depois) ----
export type StudyItemKind = 'board' | 'pdf';
export const ITEM_TITLE_MAX = 60;
/** Itens na estante de uma biblioteca. */
export const MAX_ITEMS = 200;
/** Lousa: quantos elementos e quanto texto (JSON) cabem. */
export const BOARD_MAX_ELEMENTS = 6000;
export const BOARD_MAX_BYTES = 3 * 1024 * 1024;
/** Imagem colada na lousa. */
export const BOARD_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
/** PDF na estante: tamanho e páginas. */
export const PDF_MAX_BYTES = 40 * 1024 * 1024;
export const PDF_MAX_PAGES = 2000;
/** Miniatura da lousa (PNG em data URL, feita pelo app). */
export const THUMB_MAX_CHARS = 120_000;

export interface StudyItem {
  id: string;
  kind: StudyItemKind;
  title: string;
  subjectId: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  /** data URL da miniatura (ou null enquanto ninguém desenhou) */
  thumb: string | null;
  /** lousa pessoal (não aparece na estante) e se a galera pode ver */
  personal: boolean;
  shared: boolean;
  /** PDF: o endereço do arquivo (assinado) e quantas páginas tem */
  fileUrl: string | null;
  pages: number | null;
  /** lousa: quem desenha (o PDF ignora: cada um grifa o seu) */
  editMode: BoardEditMode;
}

/** Quem desenha numa lousa da estante: quem usa a biblioteca, quem está numa mesa com ela aberta, ou só quem criou.
 *  Quem criou e a moderação desenham sempre. */
export type BoardEditMode = 'all' | 'table' | 'owner';
export const BOARD_EDIT_MODES: BoardEditMode[] = ['all', 'table', 'owner'];

/** Lixeira da biblioteca: quantos dias o item apagado espera antes de sair de vez. */
export const TRASH_DAYS = 7;

export interface StudyTrashItem {
  id: string;
  kind: StudyItemKind;
  title: string;
  thumb: string | null;
  createdBy: string;
  deletedBy: string;
  deletedAt: number;
  /** quando sai de vez */
  purgeAt: number;
}

/** Elementos que a lousa não aceita: embutir sites (iframe) abriria qualquer página dentro do app. */
export const BLOCKED_ELEMENT_TYPES = new Set(['embeddable', 'iframe']);

/** Elemento de lousa que veio de fora: precisa ter id e versão; tira link que não é http(s) e tipos bloqueados. */
export function cleanBoardElement(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const el = raw as Record<string, unknown>;
  if (typeof el.id !== 'string' || el.id.length > 64 || typeof el.type !== 'string' || BLOCKED_ELEMENT_TYPES.has(el.type)) return null;
  if (typeof el.version !== 'number' || !Number.isFinite(el.version)) return null;
  if (el.link != null && (typeof el.link !== 'string' || !/^https?:\/\//i.test(el.link))) return { ...el, link: null };
  return el;
}

/** Junta duas versões de um elemento: vale a de versão maior; empate, a de versionNonce menor (todos chegam ao mesmo). */
export function newerElement(a: { version: number; versionNonce?: unknown } | undefined, b: { version: number; versionNonce?: unknown }) {
  if (!a) return true;
  if (b.version !== a.version) return b.version > a.version;
  return Number(b.versionNonce ?? 0) < Number(a.versionNonce ?? 0);
}

// ---- anotações do PDF: grifos, post-its e marcadores, guardados como os elementos da lousa ----
export type PdfMarkType = 'highlight' | 'note' | 'bookmark';
/** Cores de marca-texto e de post-it (as do iOS). */
export const MARK_COLORS = ['#FFD60A', '#30D158', '#64D2FF', '#FF6482', '#FF9F0A'] as const;
export const MARK_TEXT_MAX = 1000;
export const MARK_EXCERPT_MAX = 600;
const MARK_RECTS_MAX = 80;

export interface MarkRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfMark {
  id: string;
  type: PdfMarkType;
  version: number;
  versionNonce: number;
  isDeleted: boolean;
  page: number;
  /** quem fez (o servidor que põe) e quando */
  by: string;
  at: number;
  color: string;
  /** grifo: os retângulos do trecho, em fração da página (0 a 1), e o texto grifado */
  rects?: MarkRect[];
  excerpt?: string;
  /** post-it: o ponto na página (fração); também o comentário de um grifo */
  x?: number;
  y?: number;
  text?: string;
}

const unit = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max) : undefined);

/** Anotação que veio de fora: só os campos conhecidos, tudo dentro dos limites. `by` e `at` o servidor que decide. */
export function cleanPdfMark(raw: unknown): PdfMark | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== 'string' || !/^[\w-]{1,64}$/.test(m.id)) return null;
  if (m.type !== 'highlight' && m.type !== 'note' && m.type !== 'bookmark') return null;
  if (!Number.isInteger(m.version) || (m.version as number) < 1 || (m.version as number) > 1e9) return null;
  if (!Number.isInteger(m.page) || (m.page as number) < 1 || (m.page as number) > PDF_MAX_PAGES) return null;
  const color = MARK_COLORS.includes(m.color as (typeof MARK_COLORS)[number]) ? (m.color as string) : MARK_COLORS[0];
  const out: PdfMark = {
    id: m.id,
    type: m.type,
    version: m.version as number,
    versionNonce: Number.isFinite(m.versionNonce) ? Math.trunc(m.versionNonce as number) : 0,
    isDeleted: m.isDeleted === true,
    page: m.page as number,
    by: '',
    at: 0,
    color,
  };
  if (m.type === 'highlight') {
    if (!Array.isArray(m.rects) || !m.rects.length || m.rects.length > MARK_RECTS_MAX) return null;
    const rects: MarkRect[] = [];
    for (const r of m.rects as Record<string, unknown>[]) {
      if (!r || !unit(r.x) || !unit(r.y) || !unit(r.w) || !unit(r.h) || !(r.w as number) || !(r.h as number)) return null;
      rects.push({ x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number });
    }
    out.rects = rects;
    out.excerpt = clip(m.excerpt, MARK_EXCERPT_MAX) ?? '';
  }
  if (m.type === 'note') {
    if (!unit(m.x) || !unit(m.y)) return null;
    out.x = m.x as number;
    out.y = m.y as number;
  }
  if (m.type !== 'bookmark') out.text = clip(m.text, MARK_TEXT_MAX) ?? '';
  return out;
}

// ---- cadernos de lousas (álbum da biblioteca) ----

export const NOTEBOOK_TITLE_MAX = 40;
export const CAPTION_MAX = 80;
export const NOTEBOOK_SLOTS_MAX = 200;
export const MAX_NOTEBOOKS = 60;

/** Cores da capa (o mármore do caderno de redação) e das lombadas. */
export const COVER_COLORS = ['#1b1b1f', '#1f4fd1', '#ff7a6a', '#2f8f5b', '#b3261e', '#6b4bd8', '#c98a12', '#0f7c8c'] as const;
export const COVER_PATTERNS = ['marble', 'plain', 'grid'] as const;
export type CoverPattern = (typeof COVER_PATTERNS)[number];

export interface NotebookCover {
  color: string;
  pattern: CoverPattern;
  /** subtítulo na etiqueta (ex.: "CCNA 200-301") */
  label: string;
}

/** Uma lousa colada no caderno. A foto acompanha a lousa; se ela for apagada, fica a última foto. */
export interface NotebookSlot {
  itemId: string;
  caption: string;
  addedBy: string;
  addedAt: number;
  /** nome atual da lousa (ou o que era, se foi apagada) */
  title: string;
  thumb: string | null;
  /** a lousa foi apagada da estante: só a foto ficou */
  gone: boolean;
  /** lousa pessoal que a dona escondeu: fica o lugar, sem a foto */
  hidden: boolean;
}

export interface StudyNotebook {
  id: string;
  title: string;
  cover: NotebookCover;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  /** fechado: só quem criou (e a moderação) cola, legenda e tira */
  locked: boolean;
  slots: NotebookSlot[];
}

export function cleanNotebookText(raw: unknown, max: number) {
  return clean(raw, max);
}

export function cleanCover(raw: unknown): NotebookCover {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const color = typeof c.color === 'string' && (COVER_COLORS as readonly string[]).includes(c.color) ? c.color : COVER_COLORS[0];
  const pattern = typeof c.pattern === 'string' && (COVER_PATTERNS as readonly string[]).includes(c.pattern) ? (c.pattern as CoverPattern) : 'marble';
  const label = clean(c.label, NOTEBOOK_TITLE_MAX);
  return { color, pattern, label };
}
