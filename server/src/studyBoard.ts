// Estante da sala de estudo e lousas compartilhadas (ver shared/study.ts). Cada lousa guarda os elementos do
// Excalidraw como JSON no banco; as imagens coladas viram arquivos (contam no espaço do servidor e saem pelo mesmo
// prazo dos anexos, ver storage.ts). Enquanto alguém está com a lousa aberta, os elementos ficam na memória e vão
// para o banco a cada pausa: cada mudança chega a quem está olhando pelo socket, só os elementos que mudaram.
import { randomUUID } from 'node:crypto';
import express, { type Router } from 'express';
import type { Server, Socket } from 'socket.io';
import { P, has } from '../../shared/permissions.ts';
import {
  BOARD_EDIT_MODES,
  BOARD_IMAGE_MAX_BYTES,
  BOARD_MAX_BYTES,
  BOARD_MAX_ELEMENTS,
  ITEM_TITLE_MAX,
  MAX_ITEMS,
  PDF_MAX_BYTES,
  PDF_MAX_PAGES,
  TABLE_TABS_MAX,
  THUMB_MAX_CHARS,
  TRASH_DAYS,
  cleanBoardElement,
  cleanPdfMark,
  newerElement,
  tabIdsOf,
  type BoardEditMode,
  type StudyItem,
  type StudyTrashItem,
} from '../../shared/study.ts';
import { channelPermissions, getChannel } from './access.ts';
import { all, get, run, type ChannelRow } from './db.ts';
import { signFileUrl } from './fileLinks.ts';
import { fail, uid } from './http.ts';
import { requireKidsText } from './kids.ts';
import { emitToChannel, getVoiceState } from './realtime.ts';
import { limiter } from './recovery.ts';
import { bytesOf, makeRoom } from './storage.ts';
import { saveImage, saveStudyPdf, removeUpload, cleanFileName } from './uploads.ts';
import { studyEnabled, studyChanged, subjectsOf } from './study.ts';
import { keepNotebookPhotos, restoreNotebookPhotos } from './studyNotebooks.ts';

export interface ItemRow {
  id: string;
  channel_id: string;
  server_id: string;
  kind: 'board' | 'pdf';
  title: string;
  subject_id: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  scene: string;
  thumb: string | null;
  personal: number;
  shared: number;
  pages: number | null;
  edit_mode: BoardEditMode;
}

interface FileRow {
  id: string;
  item_id: string;
  file_key: string;
  name: string;
  url: string;
  mime: string;
  size: number;
}

const itemJson = (r: ItemRow): StudyItem => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  subjectId: r.subject_id,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  thumb: r.thumb,
  personal: !!r.personal,
  shared: !!r.shared,
  fileUrl: r.kind === 'pdf' ? docUrl(r.id) : null,
  pages: r.pages ?? null,
  editMode: BOARD_EDIT_MODES.includes(r.edit_mode) ? r.edit_mode : 'all',
});

/** O arquivo de um PDF da estante (guardado em study_files com a chave "document"). */
function docUrl(itemId: string) {
  const f = get<{ url: string }>("SELECT url FROM study_files WHERE item_id = ? AND file_key = 'document'", itemId);
  return f ? signFileUrl(f.url) : null;
}

const fileJson = (f: FileRow) => ({ key: f.file_key, url: signFileUrl(f.url), mime: f.mime });

const cleanTitle = (raw: unknown) =>
  typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, ITEM_TITLE_MAX) : '';

/** A sala de estudo de um item, conferindo a permissão de quem pede. */
export function requireItem(itemId: unknown, userId: string, flag: number): { item: ItemRow; channel: ChannelRow; perms: number } {
  const item = typeof itemId === 'string' ? get<ItemRow>('SELECT * FROM study_items WHERE id = ?', itemId) : undefined;
  if (!item) fail(404, 'Este material não existe mais');
  const channel = getChannel(item!.channel_id);
  const perms = channelPermissions(channel, userId);
  if (!perms || !has(perms, P.VIEW_CHANNEL)) fail(404, 'Este material não existe mais');
  if (!studyEnabled(channel.server_id)) fail(403, 'A sala de estudo ainda não abriu neste servidor');
  if (!has(perms, flag)) fail(403, 'Você não tem permissão para isso');
  // lousa pessoal: só a dona mexe; a galera só vê, e só quando ela deixou
  if (item!.personal && item!.created_by !== userId) {
    if (!item!.shared) fail(404, 'Este material não existe mais');
    if (flag !== P.VIEW_CHANNEL) fail(403, 'Esta lousa é de outra pessoa: dá só para ver');
  }
  return { item: item!, channel, perms };
}

/** Está numa mesa (na voz dela) que tem esta lousa aberta numa aba. */
function inTableWith(itemId: string, userId: string) {
  const voice = getVoiceState(userId)?.channelId;
  if (!voice) return false;
  const t = get<TableTabs>('SELECT id, item_id, tabs FROM study_tables WHERE id = ?', voice);
  return !!t && tabIdsOf(t.tabs, t.item_id).includes(itemId);
}

/**
 * Pode desenhar (ou grifar o PDF): usa a biblioteca e, na lousa pessoal, é a dona. Na lousa da estante vale o que
 * quem criou escolheu (edit_mode); quem criou e a moderação desenham sempre.
 */
function canEditItem(item: ItemRow, userId: string, perms: number) {
  if (!has(perms, P.USE_STUDY)) return false;
  if (item.created_by === userId) return true;
  if (item.personal) return false;
  if (item.kind === 'pdf' || item.edit_mode === 'all' || has(perms, P.MODERATE_STUDY)) return true;
  return item.edit_mode === 'table' && inTableWith(item.id, userId);
}

const lockMessage = (item: ItemRow) =>
  item.edit_mode === 'table' ? 'Nesta lousa só desenha quem está numa mesa com ela aberta' : 'Quem criou trancou esta lousa: dá só para ver';

export function requireStudyChannel(channelId: string, userId: string, flag: number) {
  const channel = getChannel(channelId);
  const perms = channelPermissions(channel, userId);
  if (!perms || !has(perms, P.VIEW_CHANNEL)) fail(404, 'Canal não encontrado');
  if (channel.type !== 'study') fail(400, 'Este canal não é uma sala de estudo');
  if (!studyEnabled(channel.server_id)) fail(403, 'A sala de estudo ainda não abriu neste servidor');
  if (!has(perms, flag)) fail(403, 'Você não tem permissão para isso');
  return channel;
}

/** A estante mudou (item novo, renomeado, apagado ou com miniatura nova): quem vê a sala busca de novo. */
export function shelfChanged(channelId: string) {
  try {
    void emitToChannel(getChannel(channelId), 'study:shelf', { channelId });
  } catch {
    // canal apagado
  }
}

const createRate = limiter(30, 10 * 60_000, { name: 'board-create' });

/** "21 dez", no horário de Brasília: o nome padrão diz de quando é a lousa (e não parece a lousa da sala toda). */
function today() {
  const parts = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: 'America/Sao_Paulo' }).formatToParts(new Date());
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  const month = (parts.find((p) => p.type === 'month')?.value ?? '').replace('.', '');
  return `${day} ${month}`.trim();
}

const shelfCount = (channelId: string) => get<{ n: number }>('SELECT COUNT(*) AS n FROM study_items WHERE channel_id = ? AND personal = 0', channelId)!.n;

export function createItem(
  channel: ChannelRow,
  userId: string,
  titleRaw: unknown,
  subjectRaw: unknown,
  { personal = false, kind = 'board', pages = null }: { personal?: boolean; kind?: ItemRow['kind']; pages?: number | null } = {},
): ItemRow {
  if (!createRate(userId)) fail(429, 'Muita coisa nova em pouco tempo. Espere um pouco.');
  if (!personal && shelfCount(channel.id) >= MAX_ITEMS) fail(409, 'A estante está cheia. Apague algo antes de criar outro.');
  const subject = subjectsOf(channel.id).find((s) => s.id === subjectRaw) ?? null;
  const title = cleanTitle(titleRaw) || `${subject?.name ?? 'Lousa'} · ${today()}`;
  requireKidsText(channel.server_id, title);
  const t = Date.now();
  const row: ItemRow = {
    id: randomUUID(),
    channel_id: channel.id,
    server_id: channel.server_id,
    kind,
    title,
    subject_id: subject?.id ?? null,
    created_by: userId,
    created_at: t,
    updated_at: t,
    scene: '[]',
    thumb: null,
    personal: personal ? 1 : 0,
    shared: 0,
    pages,
    edit_mode: 'all',
  };
  run(
    'INSERT INTO study_items (id, channel_id, server_id, kind, title, subject_id, created_by, created_at, updated_at, scene, personal, pages) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    row.id,
    row.channel_id,
    row.server_id,
    row.kind,
    row.title,
    row.subject_id,
    row.created_by,
    row.created_at,
    row.updated_at,
    row.scene,
    row.personal,
    row.pages,
  );
  return row;
}

interface TableTabs {
  id: string;
  item_id: string | null;
  tabs: string | null;
}

/**
 * Tira o item da estante. Com `by` (alguém apagou) e fora da lousa pessoal, vai para a lixeira: a linha e os arquivos
 * ficam guardados TRASH_DAYS dias e podem voltar. Sem `by` (a lousa vazia de uma mesa desfeita), sai de vez.
 */
function deleteItem(item: ItemRow, by?: string) {
  const b = live.get(item.id);
  if (b?.timer) clearTimeout(b.timer);
  // o que estava só na memória vai junto para a lixeira
  if (b) item = { ...item, scene: JSON.stringify([...b.elements.values()]) };
  const files = all<FileRow & Record<string, unknown>>('SELECT * FROM study_files WHERE item_id = ?', item.id);
  const trash = !!by && !item.personal;
  // nos cadernos fica a última foto (o álbum não ganha um buraco; se a lousa voltar, a foto volta a ser a dela)
  keepNotebookPhotos(item);
  if (trash) {
    run(
      'INSERT OR REPLACE INTO study_trash (id, channel_id, item, files, deleted_by, deleted_at) VALUES (?, ?, ?, ?, ?, ?)',
      item.id,
      item.channel_id,
      JSON.stringify(item),
      JSON.stringify(files),
      by,
      Date.now(),
    );
  }
  run('DELETE FROM study_items WHERE id = ?', item.id);
  if (!trash) for (const f of files) removeUpload(f.url);
  // sai das abas das mesas em que estava aberto
  for (const t of all<TableTabs>("SELECT id, item_id, tabs FROM study_tables WHERE channel_id = ? AND (item_id = ? OR tabs LIKE '%' || ? || '%')", item.channel_id, item.id, item.id)) {
    const ids = tabIdsOf(t.tabs, t.item_id).filter((x) => x !== item.id);
    run('UPDATE study_tables SET tabs = ?, item_id = ? WHERE id = ?', JSON.stringify(ids), t.item_id === item.id ? (ids.at(-1) ?? null) : t.item_id, t.id);
  }
  live.delete(item.id);
  io?.to(room(item.id)).emit('board:gone', { itemId: item.id });
  shelfChanged(item.channel_id);
  studyChanged(item.channel_id);
}

/** A mesa foi desfeita: a lousa dela só fica na estante se alguém desenhou alguma coisa. */
export function dropBoardIfEmpty(itemId: string | null) {
  if (!itemId) return;
  const b = live.get(itemId);
  if (b && (b.viewers.size || b.elements.size)) return;
  const item = get<ItemRow>('SELECT * FROM study_items WHERE id = ?', itemId);
  if (!item || item.scene !== '[]' || get('SELECT 1 FROM study_files WHERE item_id = ?', itemId)) return;
  deleteItem(item);
}

/** A sala de estudo foi apagada: os arquivos das lousas saem do disco (as linhas saem em cascata). */
export function dropStudyShelf(channelId: string) {
  for (const f of all<FileRow>('SELECT f.* FROM study_files f JOIN study_items i ON i.id = f.item_id WHERE i.channel_id = ?', channelId)) removeUpload(f.url);
  for (const t of all<TrashRow>('SELECT * FROM study_trash WHERE channel_id = ?', channelId)) for (const f of trashFiles(t)) removeUpload(f.url);
  for (const { id } of all<{ id: string }>('SELECT id FROM study_items WHERE channel_id = ?', channelId)) live.delete(id);
}

// ---- lixeira ----

interface TrashRow {
  id: string;
  channel_id: string;
  item: string;
  files: string;
  deleted_by: string;
  deleted_at: number;
}

const TRASH_MS = TRASH_DAYS * 24 * 60 * 60_000;

function trashItem(t: TrashRow): ItemRow | null {
  try {
    return JSON.parse(t.item) as ItemRow;
  } catch {
    return null;
  }
}

function trashFiles(t: TrashRow): (FileRow & Record<string, unknown>)[] {
  try {
    const v = JSON.parse(t.files) as unknown;
    return Array.isArray(v) ? (v as (FileRow & Record<string, unknown>)[]) : [];
  } catch {
    return [];
  }
}

function trashJson(t: TrashRow): StudyTrashItem | null {
  const item = trashItem(t);
  if (!item) return null;
  return {
    id: t.id,
    kind: item.kind,
    title: item.title,
    thumb: item.thumb,
    createdBy: item.created_by,
    deletedBy: t.deleted_by,
    deletedAt: t.deleted_at,
    purgeAt: t.deleted_at + TRASH_MS,
  };
}

/** Linha guardada de volta na sua tabela (as colunas vêm da própria linha, lida do banco com SELECT *). */
function reinsert(table: 'study_items' | 'study_files', row: Record<string, unknown>) {
  const cols = Object.keys(row).filter((c) => /^[a-z_]+$/.test(c));
  run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c] as string | number | null));
}

function purgeTrash(t: TrashRow) {
  for (const f of trashFiles(t)) removeUpload(f.url);
  run('DELETE FROM study_trash WHERE id = ?', t.id);
}

/** O que passou do prazo sai de vez (roda ao subir e de hora em hora). */
export function purgeOldTrash(now = Date.now()) {
  for (const t of all<TrashRow>('SELECT * FROM study_trash WHERE deleted_at < ?', now - TRASH_MS)) purgeTrash(t);
}

// ---- lousa ao vivo ----

interface LiveBoard {
  elements: Map<string, Record<string, unknown>>;
  bytes: number;
  timer: NodeJS.Timeout | null;
  /** pessoa -> conexões com a lousa aberta */
  viewers: Map<string, Set<string>>;
  /** PDF: em que página cada pessoa está (vai e some, nada fica guardado) */
  pages: Map<string, number>;
}

const live = new Map<string, LiveBoard>();
let io: Server | null = null;
const room = (itemId: string) => `board:${itemId}`;

function loadBoard(item: ItemRow): LiveBoard {
  let b = live.get(item.id);
  if (b) return b;
  const elements = new Map<string, Record<string, unknown>>();
  try {
    for (const raw of JSON.parse(item.scene) as unknown[]) {
      const el = cleanBoardElement(raw);
      if (el) elements.set(el.id as string, el);
    }
  } catch {
    // cena estragada: começa vazia
  }
  b = { elements, bytes: item.scene.length, timer: null, viewers: new Map(), pages: new Map() };
  live.set(item.id, b);
  return b;
}

function saveSoon(itemId: string, b: LiveBoard) {
  if (b.timer) return;
  b.timer = setTimeout(() => {
    b.timer = null;
    const scene = JSON.stringify([...b.elements.values()]);
    b.bytes = scene.length;
    run('UPDATE study_items SET scene = ?, updated_at = ? WHERE id = ?', scene, Date.now(), itemId);
    // ninguém mais olhando: sai da memória (o banco já tem tudo)
    if (!b.viewers.size) live.delete(itemId);
  }, 1500);
  b.timer.unref();
}

function viewersOf(itemId: string) {
  return [...(live.get(itemId)?.viewers.keys() ?? [])];
}

function emitViewers(itemId: string) {
  io?.to(room(itemId)).emit('board:viewers', { itemId, userIds: viewersOf(itemId) });
}

const pagesOf = (itemId: string) => Object.fromEntries(live.get(itemId)?.pages ?? []);
const emitPages = (itemId: string) => io?.to(room(itemId)).emit('pdf:pages', { itemId, pages: pagesOf(itemId) });

/** A dona fechou a lousa pessoal: quem estava olhando sai dela na hora (e para de receber as mudanças). */
/** Mudou quem desenha: cada um com a lousa aberta fica sabendo se ainda pode (ou se agora pode). */
async function refreshAccess(item: ItemRow) {
  if (!io) return;
  const channel = getChannel(item.channel_id);
  for (const s of await io.in(room(item.id)).fetchSockets()) {
    const who = s.data.userId as string;
    s.emit('board:access', { itemId: item.id, editMode: item.edit_mode, canEdit: canEditItem(item, who, channelPermissions(channel, who)) });
  }
}

async function kickViewers(itemId: string, ownerId: string) {
  if (!io) return;
  const b = live.get(itemId);
  for (const s of await io.in(room(itemId)).fetchSockets()) {
    const who = s.data.userId as string;
    if (who === ownerId) continue;
    s.leave(room(itemId));
    s.emit('board:gone', { itemId, message: 'A pessoa fechou a lousa dela.' });
    b?.viewers.delete(who);
    b?.pages.delete(who);
  }
  emitViewers(itemId);
}

function rate(max: number, ms: number) {
  const times: number[] = [];
  return () => {
    const now = Date.now();
    while (times.length && now - times[0] > ms) times.shift();
    if (times.length >= max) return false;
    times.push(now);
    return true;
  };
}

const answer = (ack: unknown, r: unknown) => {
  if (typeof ack === 'function') (ack as (r: unknown) => void)(r);
};

function guard(ack: unknown, fn: () => unknown) {
  try {
    answer(ack, fn() ?? { ok: true });
  } catch (err) {
    answer(ack, { ok: false, error: (err as Error).message || 'Não deu certo' });
  }
}

export function setupBoards(server: Server) {
  io = server;
}

export function registerBoards(socket: Socket, userId: string) {
  const open = new Set<string>();
  const updateRate = rate(60, 5_000);
  const pointerRate = rate(40, 2_000);
  const thumbRate = rate(6, 60_000);

  const leave = (itemId: string) => {
    if (!open.delete(itemId)) return;
    void socket.leave(room(itemId));
    const b = live.get(itemId);
    const conns = b?.viewers.get(userId);
    conns?.delete(socket.id);
    if (b && conns && !conns.size) {
      b.viewers.delete(userId);
      if (b.pages.delete(userId)) emitPages(itemId);
    }
    if (b && !b.viewers.size && !b.timer) live.delete(itemId);
    emitViewers(itemId);
  };

  socket.on('board:open', (data: { itemId?: unknown }, ack?: unknown) =>
    guard(ack, () => {
      const { item, perms } = requireItem(data?.itemId, userId, P.VIEW_CHANNEL);
      const b = loadBoard(item);
      open.add(item.id);
      void socket.join(room(item.id));
      const conns = b.viewers.get(userId) ?? new Set<string>();
      conns.add(socket.id);
      b.viewers.set(userId, conns);
      emitViewers(item.id);
      const files = all<FileRow>('SELECT * FROM study_files WHERE item_id = ?', item.id).map(fileJson);
      return {
        ok: true,
        item: itemJson(item),
        elements: [...b.elements.values()],
        files: files.filter((f) => f.key !== 'document'),
        canEdit: canEditItem(item, userId, perms),
        canModerate: has(perms, P.MODERATE_STUDY),
        viewers: viewersOf(item.id),
        pages: pagesOf(item.id),
      };
    }),
  );

  socket.on('board:close', (data: { itemId?: unknown }) => {
    if (typeof data?.itemId === 'string') leave(data.itemId);
  });

  socket.on('board:update', (data: { itemId?: unknown; elements?: unknown }, ack?: unknown) =>
    guard(ack, () => {
      if (!updateRate()) fail(429, 'Calma: muitas mudanças em pouco tempo.');
      if (typeof data?.itemId !== 'string' || !open.has(data.itemId)) fail(409, 'Abra a lousa primeiro');
      const { item, perms } = requireItem(data.itemId, userId, P.USE_STUDY);
      const pdf = item.kind === 'pdf';
      if (!pdf && !canEditItem(item, userId, perms)) fail(403, lockMessage(item));
      if (!Array.isArray(data.elements) || data.elements.length > 2000) fail(400, 'Mudança inválida');
      const b = loadBoard(item);
      const accepted: Record<string, unknown>[] = [];
      for (const raw of data.elements as unknown[]) {
        // no PDF só entram anotações (grifo, post-it, marcador), e cada um mexe só nas suas (a moderação pode apagar)
        const el = (pdf ? cleanPdfMark(raw) : cleanBoardElement(raw)) as Record<string, unknown> | null;
        if (!el) continue;
        const cur = b.elements.get(el.id as string);
        if (pdf) {
          const owner = (cur?.by as string | undefined) ?? userId;
          if (owner !== userId && !(has(perms, P.MODERATE_STUDY) && el.isDeleted === true)) continue;
          el.by = owner;
          el.at = (cur?.at as number | undefined) ?? Date.now();
        }
        if (!cur && b.elements.size >= BOARD_MAX_ELEMENTS) fail(413, 'A lousa está cheia. Abra outra.');
        if (!newerElement(cur as { version: number } | undefined, el as { version: number })) continue;
        b.elements.set(el.id as string, el);
        accepted.push(el);
      }
      if (!accepted.length) return { ok: true };
      // tamanho aproximado: cada elemento novo soma o que pesa (a conta exata vem no salvamento)
      b.bytes += accepted.reduce((n, el) => n + JSON.stringify(el).length, 0);
      if (b.bytes > BOARD_MAX_BYTES * 1.2) {
        const real = JSON.stringify([...b.elements.values()]).length;
        b.bytes = real;
        if (real > BOARD_MAX_BYTES) fail(413, 'A lousa ficou grande demais. Abra outra para continuar.');
      }
      socket.to(room(item.id)).emit('board:update', { itemId: item.id, elements: accepted, from: userId });
      saveSoon(item.id, b);
      return { ok: true };
    }),
  );

  // cursor de quem está na lousa (vai e some: nada fica guardado)
  socket.on('board:pointer', (data: { itemId?: unknown; x?: unknown; y?: unknown; down?: unknown }) => {
    // a sala do socket (e não só o "open"): quem foi tirado de uma lousa pessoal não manda mais o cursor
    if (typeof data?.itemId !== 'string' || !socket.rooms.has(room(data.itemId)) || !pointerRate()) return;
    const x = Number(data.x);
    const y = Number(data.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    socket.to(room(data.itemId)).volatile.emit('board:pointer', { itemId: data.itemId, userId, x, y, down: data.down === true });
  });

  // PDF: a página em que estou (para a galera ver onde cada um está e para quem me segue)
  const pageRate = rate(30, 5_000);
  socket.on('pdf:page', (data: { itemId?: unknown; page?: unknown }) => {
    if (typeof data?.itemId !== 'string' || !socket.rooms.has(room(data.itemId)) || !pageRate()) return;
    const page = Number(data.page);
    const b = live.get(data.itemId);
    if (!b || !Number.isInteger(page) || page < 1 || page > PDF_MAX_PAGES) return;
    if (b.pages.get(userId) === page) return;
    b.pages.set(userId, page);
    emitPages(data.itemId);
  });

  socket.on('board:thumb', (data: { itemId?: unknown; dataUrl?: unknown }) => {
    try {
      if (typeof data?.itemId !== 'string' || !open.has(data.itemId) || !thumbRate()) return;
      const { item } = requireItem(data.itemId, userId, P.USE_STUDY);
      if (item.personal && item.created_by !== userId) return;
      const url = data.dataUrl;
      if (typeof url !== 'string' || url.length > THUMB_MAX_CHARS || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return;
      run('UPDATE study_items SET thumb = ? WHERE id = ?', url, item.id);
      if (!item.personal) shelfChanged(item.channel_id);
    } catch {
      // sem acesso: ignora
    }
  });

  socket.on('disconnect', () => {
    for (const id of [...open]) leave(id);
  });
}

export function registerBoardRoutes(api: Router) {
  purgeOldTrash();
  setInterval(() => purgeOldTrash(), 60 * 60_000).unref();

  // lixeira: o que foi apagado da estante nos últimos TRASH_DAYS dias
  api.get('/channels/:id/study/trash', (req, res) => {
    const channel = requireStudyChannel(req.params.id, uid(res), P.USE_STUDY);
    res.json(
      all<TrashRow>('SELECT * FROM study_trash WHERE channel_id = ? ORDER BY deleted_at DESC', channel.id)
        .map(trashJson)
        .filter((t) => !!t),
    );
  });

  const requireTrash = (id: string, me: string) => {
    const t = get<TrashRow>('SELECT * FROM study_trash WHERE id = ?', id);
    if (!t) fail(404, 'Isso já saiu da lixeira');
    const channel = requireStudyChannel(t!.channel_id, me, P.USE_STUDY);
    const item = trashItem(t!) ?? fail(410, 'Não dá para recuperar este item');
    const perms = channelPermissions(channel, me);
    return { t: t!, channel, item, perms };
  };

  // devolver à estante: quem criou, quem apagou ou a moderação
  api.post('/study/trash/:id/restore', (req, res) => {
    const me = uid(res);
    const { t, channel, item, perms } = requireTrash(req.params.id, me);
    if (item.created_by !== me && t.deleted_by !== me && !has(perms, P.MODERATE_STUDY)) fail(403, 'Só quem criou, quem apagou ou a moderação devolve');
    if (shelfCount(channel.id) >= MAX_ITEMS) fail(409, 'A estante está cheia. Apague algo antes.');
    if (get('SELECT 1 FROM study_items WHERE id = ?', item.id)) fail(409, 'Este item já está na estante');
    reinsert('study_items', item as unknown as Record<string, unknown>);
    for (const f of trashFiles(t)) reinsert('study_files', f);
    run('DELETE FROM study_trash WHERE id = ?', t.id);
    restoreNotebookPhotos(item);
    shelfChanged(channel.id);
    res.json(itemJson(get<ItemRow>('SELECT * FROM study_items WHERE id = ?', item.id)!));
  });

  // apagar de vez antes do prazo: quem criou ou a moderação
  api.delete('/study/trash/:id', (req, res) => {
    const me = uid(res);
    const { t, channel, item, perms } = requireTrash(req.params.id, me);
    if (item.created_by !== me && !has(perms, P.MODERATE_STUDY)) fail(403, 'Só quem criou (ou a moderação) apaga de vez');
    purgeTrash(t);
    shelfChanged(channel.id);
    res.json({ ok: true });
  });

  api.get('/channels/:id/study/items', (req, res) => {
    const channel = requireStudyChannel(req.params.id, uid(res), P.VIEW_CHANNEL);
    res.json(all<ItemRow>('SELECT * FROM study_items WHERE channel_id = ? AND personal = 0 ORDER BY updated_at DESC', channel.id).map(itemJson));
  });

  // a minha lousa pessoal desta biblioteca (criada na primeira vez): começa só minha
  api.post('/channels/:id/study/my-board', (req, res) => {
    const me = uid(res);
    const channel = requireStudyChannel(req.params.id, me, P.USE_STUDY);
    const mine = get<ItemRow>('SELECT * FROM study_items WHERE channel_id = ? AND personal = 1 AND created_by = ?', channel.id, me);
    res.json(itemJson(mine ?? createItem(channel, me, 'Minha lousa', null, { personal: true })));
  });

  api.post('/channels/:id/study/items', (req, res) => {
    const me = uid(res);
    const channel = requireStudyChannel(req.params.id, me, P.USE_STUDY);
    const row = createItem(channel, me, req.body?.title, req.body?.subjectId);
    shelfChanged(channel.id);
    res.json(itemJson(row));
  });

  // PDF para ler junto: o app manda os bytes; o nome e quantas páginas vêm no endereço
  const pdfBody = express.raw({ type: () => true, limit: PDF_MAX_BYTES + 1024 });
  api.post('/channels/:id/study/pdfs', pdfBody, (req, res) => {
    const me = uid(res);
    const channel = requireStudyChannel(req.params.id, me, P.USE_STUDY);
    if (!Buffer.isBuffer(req.body) || !req.body.length) fail(400, 'Envie um PDF');
    const size = bytesOf(req.body);
    if (size > PDF_MAX_BYTES) fail(413, `PDF muito grande (máx. ${PDF_MAX_BYTES / 1024 / 1024} MB)`);
    if (shelfCount(channel.id) >= MAX_ITEMS) fail(409, 'A estante está cheia. Apague algo antes de criar outro.');
    const pagesRaw = Number(req.query.pages);
    const pages = Number.isInteger(pagesRaw) && pagesRaw >= 1 && pagesRaw <= PDF_MAX_PAGES ? pagesRaw : null;
    const name = cleanFileName(req.query.name).replace(/\.pdf$/i, '');
    makeRoom(channel.server_id, size);
    const url = saveStudyPdf(me, req.body, PDF_MAX_BYTES);
    let row: ItemRow;
    try {
      row = createItem(channel, me, name === 'arquivo' ? '' : name, req.query.subjectId, { kind: 'pdf', pages });
    } catch (err) {
      removeUpload(url);
      throw err;
    }
    run(
      'INSERT INTO study_files (id, item_id, server_id, file_key, name, url, mime, size, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      randomUUID(),
      row.id,
      channel.server_id,
      'document',
      `PDF "${row.title}"`,
      url,
      'application/pdf',
      size,
      me,
      Date.now(),
    );
    shelfChanged(channel.id);
    res.json(itemJson(row));
  });

  // miniatura feita pelo app (a primeira página do PDF)
  api.post('/study/items/:itemId/thumb', (req, res) => {
    const me = uid(res);
    const { item } = requireItem(req.params.itemId, me, P.USE_STUDY);
    if (item.created_by !== me) fail(403, 'Só quem enviou muda a capa');
    const url = req.body?.dataUrl;
    if (typeof url !== 'string' || url.length > THUMB_MAX_CHARS || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) fail(400, 'Imagem inválida');
    run('UPDATE study_items SET thumb = ? WHERE id = ?', url, item.id);
    shelfChanged(item.channel_id);
    res.json({ ok: true });
  });

  api.patch('/study/items/:itemId', (req, res) => {
    const me = uid(res);
    const { item, channel, perms } = requireItem(req.params.itemId, me, P.USE_STUDY);
    if (item.created_by !== me && !has(perms, P.MODERATE_STUDY)) fail(403, 'Só quem criou (ou a moderação) muda o nome');
    const title = req.body?.title !== undefined ? cleanTitle(req.body.title) : item.title;
    if (!title) fail(400, 'Dê um nome');
    requireKidsText(channel.server_id, title);
    const subject = req.body?.subjectId === undefined ? item.subject_id : (subjectsOf(channel.id).find((s) => s.id === req.body.subjectId)?.id ?? null);
    // quem desenha: só na lousa da estante (a pessoal já é só da dona)
    let editMode = item.edit_mode;
    if (req.body?.editMode !== undefined) {
      if (item.personal || item.kind !== 'board') fail(400, 'Só as lousas da estante escolhem quem desenha');
      if (!BOARD_EDIT_MODES.includes(req.body.editMode)) fail(400, 'Escolha inválida');
      editMode = req.body.editMode as BoardEditMode;
    }
    let personal = item.personal;
    let shared = item.shared;
    if (item.personal) {
      if (item.created_by !== me) fail(403, 'Só a dona mexe na lousa pessoal');
      if (typeof req.body?.shared === 'boolean') shared = req.body.shared ? 1 : 0;
      // pôr na estante: vira uma lousa da sala como as outras (e a próxima "minha lousa" começa em branco)
      if (req.body?.toShelf === true) {
        if (shelfCount(channel.id) >= MAX_ITEMS) fail(409, 'A estante está cheia. Apague algo antes.');
        personal = 0;
        shared = 0;
      }
    }
    run('UPDATE study_items SET title = ?, subject_id = ?, personal = ?, shared = ?, edit_mode = ? WHERE id = ?', title, subject, personal, shared, editMode, item.id);
    if (editMode !== item.edit_mode) void refreshAccess({ ...item, edit_mode: editMode });
    if (!personal) shelfChanged(channel.id);
    if (personal !== item.personal || shared !== item.shared) {
      studyChanged(channel.id);
      if (item.shared && !shared) void kickViewers(item.id, me);
    }
    res.json({ ok: true });
  });

  api.delete('/study/items/:itemId', (req, res) => {
    const me = uid(res);
    const { item, perms } = requireItem(req.params.itemId, me, P.USE_STUDY);
    if (item.created_by !== me && !has(perms, P.MODERATE_STUDY)) fail(403, 'Só quem criou (ou a moderação) apaga');
    deleteItem(item, me);
    res.json({ ok: true });
  });

  // imagem colada na lousa: o app manda os bytes com a chave que o Excalidraw deu ao arquivo
  const imageBody = express.raw({ type: () => true, limit: '9mb' });
  const uploadRate = limiter(60, 60 * 60_000, { name: 'board-upload' });
  api.post('/study/items/:itemId/files', imageBody, (req, res) => {
    const me = uid(res);
    const { item, channel, perms } = requireItem(req.params.itemId, me, P.USE_STUDY);
    if (!canEditItem(item, me, perms)) fail(403, lockMessage(item));
    if (!uploadRate(me)) fail(429, 'Muitas imagens em pouco tempo. Espere um pouco.');
    const key = typeof req.query.key === 'string' && /^[\w-]{8,80}$/.test(req.query.key) ? req.query.key : fail(400, 'Arquivo inválido');
    const done = get<FileRow>('SELECT * FROM study_files WHERE item_id = ? AND file_key = ?', item.id, key);
    if (done) return res.json(fileJson(done));
    if (bytesOf(req.body) > BOARD_IMAGE_MAX_BYTES) fail(413, 'Imagem muito grande (máx. 8 MB)');
    makeRoom(channel.server_id, bytesOf(req.body));
    const url = saveImage('files', me, req.body);
    const ext = url.split('.').pop()!;
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;

    const row: FileRow = { id: randomUUID(), item_id: item.id, file_key: key, name: `Imagem da lousa "${item.title}"`, url, mime, size: bytesOf(req.body) };
    run(
      'INSERT INTO study_files (id, item_id, server_id, file_key, name, url, mime, size, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row.id,
      row.item_id,
      channel.server_id,
      row.file_key,
      row.name,
      row.url,
      row.mime,
      row.size,
      me,
      Date.now(),
    );
    io?.to(room(item.id)).emit('board:file', { itemId: item.id, file: fileJson(row), by: me });
    res.json(fileJson(row));
  });

  // abas da mesa: quem está nela abre uma lousa nova ou algo da estante (lousa ou PDF), e abre para todo mundo de lá
  const tableOf = (tableId: string, me: string, verb: string) => {
    const table = get<TableTabs & { channel_id: string; name: string; subject_id: string | null }>(
      'SELECT id, channel_id, name, subject_id, item_id, tabs FROM study_tables WHERE id = ?',
      tableId,
    );
    if (!table) fail(404, 'Esta mesa já foi desfeita');
    if (getVoiceState(me)?.channelId !== table!.id) fail(403, `Entre na mesa para ${verb}`);
    return table!;
  };

  api.post('/study/tables/:tableId/board', (req, res) => {
    const me = uid(res);
    const table = tableOf(req.params.tableId, me, 'abrir algo nela');
    const channel = requireStudyChannel(table.channel_id, me, P.USE_STUDY);
    const alive = tabIdsOf(table.tabs, table.item_id).filter((id) => get('SELECT 1 FROM study_items WHERE id = ?', id));
    let itemId: string | null = null;
    if (typeof req.body?.itemId === 'string') {
      const picked = requireItem(req.body.itemId, me, P.VIEW_CHANNEL).item;
      if (picked.channel_id !== channel.id) fail(400, 'Isto é de outra biblioteca');
      if (picked.personal && !picked.shared) fail(400, 'Compartilhe a sua lousa pessoal antes de abrir na mesa');
      itemId = picked.id;
    } else if (req.body?.fresh !== true) {
      // sem dizer o quê: a lousa da mesa (a primeira lousa aberta nela, ou uma nova)
      itemId = alive.find((id) => get<{ kind: string }>('SELECT kind FROM study_items WHERE id = ?', id)?.kind === 'board') ?? null;
    }
    if (!itemId) {
      const boards = alive.filter((id) => get<{ kind: string }>('SELECT kind FROM study_items WHERE id = ?', id)?.kind === 'board').length;
      itemId = createItem(channel, me, `${table.name}${boards ? ` ${boards + 1}` : ''} · ${today()}`, table.subject_id).id;
      shelfChanged(channel.id);
    }
    let tabs = [...alive.filter((id) => id !== itemId), itemId];
    // passou do limite: fecha as mais antigas (continuam na estante)
    while (tabs.length > TABLE_TABS_MAX) tabs = tabs.slice(1);
    // a ordem das abas é a de abertura: o que já estava aberto fica no lugar
    if (alive.includes(itemId)) tabs = alive;
    run('UPDATE study_tables SET item_id = ?, tabs = ?, opened_at = ? WHERE id = ?', itemId, JSON.stringify(tabs), Date.now(), table.id);
    studyChanged(channel.id);
    res.json({ itemId });
  });

  // fecha uma aba da mesa (o item continua na estante); sem dizer qual, fecha todas
  api.delete('/study/tables/:tableId/board', (req, res) => {
    const me = uid(res);
    const table = tableOf(req.params.tableId, me, 'fechar o que está aberto nela');
    const which = typeof req.query.itemId === 'string' ? req.query.itemId : null;
    const tabs = which ? tabIdsOf(table.tabs, table.item_id).filter((id) => id !== which) : [];
    const active = table.item_id && tabs.includes(table.item_id) ? table.item_id : (tabs.at(-1) ?? null);
    run('UPDATE study_tables SET item_id = ?, tabs = ? WHERE id = ?', active, JSON.stringify(tabs), table.id);
    if (which) dropBoardIfEmpty(which);
    studyChanged(table.channel_id);
    res.json({ ok: true });
  });
}
