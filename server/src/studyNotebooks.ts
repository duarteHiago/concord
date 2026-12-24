// Cadernos de lousas da sala de estudo: um álbum da biblioteca onde a galera cola as lousas de cada sessão (ver
// shared/study.ts). Como a Estante: é da biblioteca, todo mundo que vê a sala vê os cadernos, e quem usa a biblioteca
// cria, cola e escreve a legenda (num caderno fechado, só quem criou e a moderação). A foto de cada lousa acompanha a
// lousa (é a miniatura dela); se a lousa for apagada da estante, o caderno guarda a última foto para não ficar um
// buraco no álbum.
import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import { P, has } from '../../shared/permissions.ts';
import {
  CAPTION_MAX,
  MAX_NOTEBOOKS,
  NOTEBOOK_SLOTS_MAX,
  NOTEBOOK_TITLE_MAX,
  cleanCover,
  cleanNotebookText,
  type NotebookSlot,
  type StudyNotebook,
} from '../../shared/study.ts';
import { channelPermissions } from './access.ts';
import { all, get, run } from './db.ts';
import { fail, uid } from './http.ts';
import { requireKidsText } from './kids.ts';
import { limiter } from './recovery.ts';
import { requireItem, requireStudyChannel, shelfChanged, type ItemRow } from './studyBoard.ts';

interface NotebookRow {
  id: string;
  channel_id: string;
  server_id: string;
  title: string;
  cover: string;
  slots: string;
  created_by: string;
  created_at: number;
  updated_at: number;
  locked: number;
}

/** Como a colagem fica guardada: só a referência, a legenda e (depois que a lousa foi apagada) a última foto. */
interface StoredSlot {
  itemId: string;
  caption: string;
  addedBy: string;
  addedAt: number;
  /** a lousa foi apagada: o nome e a foto que ela tinha */
  title?: string;
  snapshot?: string | null;
  gone?: boolean;
}

function parse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const slotsOf = (row: NotebookRow) => {
  const v = parse<unknown>(row.slots, []);
  return Array.isArray(v) ? (v as StoredSlot[]).filter((s) => s && typeof s.itemId === 'string') : [];
};

function notebookJson(row: NotebookRow): StudyNotebook {
  const stored = slotsOf(row);
  const live = stored.filter((s) => !s.gone).map((s) => s.itemId);
  const items = live.length
    ? all<Pick<ItemRow, 'id' | 'title' | 'thumb' | 'personal' | 'shared'>>(
        `SELECT id, title, thumb, personal, shared FROM study_items WHERE id IN (${live.map(() => '?').join(',')})`,
        ...live,
      )
    : [];
  const slots: NotebookSlot[] = stored.map((s) => {
    const item = s.gone ? undefined : items.find((i) => i.id === s.itemId);
    // lousa pessoal que a dona escondeu de novo: o lugar fica no caderno, sem a foto
    const hidden = !!item?.personal && !item.shared;
    return {
      itemId: s.itemId,
      caption: s.caption,
      addedBy: s.addedBy,
      addedAt: s.addedAt,
      title: hidden ? 'Lousa pessoal (escondida)' : (item?.title ?? s.title ?? 'Lousa'),
      thumb: hidden ? null : item ? item.thumb : (s.snapshot ?? null),
      gone: !item,
      hidden,
    };
  });
  return {
    id: row.id,
    title: row.title,
    cover: cleanCover(parse(row.cover, {})),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    locked: !!row.locked,
    slots,
  };
}

function requireNotebook(id: string, userId: string, flag: number) {
  const row = get<NotebookRow>('SELECT * FROM study_notebooks WHERE id = ?', id);
  if (!row) fail(404, 'Este caderno não existe mais');
  const channel = requireStudyChannel(row!.channel_id, userId, flag);
  return { row: row!, channel, perms: channelPermissions(channel, userId) };
}

/** Caderno fechado: só quem criou (e a moderação) mexe no que está dentro e na capa. */
function requireOpen(row: NotebookRow, userId: string, perms: number) {
  if (row.locked && row.created_by !== userId && !has(perms, P.MODERATE_STUDY)) fail(403, 'Este caderno está fechado: só quem criou cola e escreve nele');
}

function save(row: NotebookRow, slots: StoredSlot[]) {
  run('UPDATE study_notebooks SET slots = ?, updated_at = ? WHERE id = ?', JSON.stringify(slots), Date.now(), row.id);
  shelfChanged(row.channel_id);
}

/** A lousa vai ser apagada da estante: os cadernos em que ela está guardam a última foto e o nome. */
export function keepNotebookPhotos(item: Pick<ItemRow, 'id' | 'channel_id' | 'title' | 'thumb'>) {
  const rows = all<NotebookRow>("SELECT * FROM study_notebooks WHERE channel_id = ? AND slots LIKE '%' || ? || '%'", item.channel_id, item.id);
  for (const row of rows) {
    const slots = slotsOf(row).map((s) => (s.itemId === item.id && !s.gone ? { ...s, gone: true, title: item.title, snapshot: item.thumb } : s));
    run('UPDATE study_notebooks SET slots = ? WHERE id = ?', JSON.stringify(slots), row.id);
  }
}

/** A lousa voltou da lixeira: os cadernos voltam a mostrar a foto dela, ao vivo. */
export function restoreNotebookPhotos(item: Pick<ItemRow, 'id' | 'channel_id'>) {
  const rows = all<NotebookRow>("SELECT * FROM study_notebooks WHERE channel_id = ? AND slots LIKE '%' || ? || '%'", item.channel_id, item.id);
  for (const row of rows) {
    let back = false;
    const slots = slotsOf(row).map((s) => {
      if (s.itemId !== item.id || !s.gone || back) return s;
      back = true;
      return { itemId: s.itemId, caption: s.caption, addedBy: s.addedBy, addedAt: s.addedAt };
    });
    if (back) run('UPDATE study_notebooks SET slots = ? WHERE id = ?', JSON.stringify(slots), row.id);
  }
}

const createRate = limiter(20, 10 * 60_000, { name: 'notebook-create' });
const editRate = limiter(120, 60_000, { name: 'notebook-edit' });

export function registerNotebookRoutes(api: Router) {
  api.get('/channels/:id/study/notebooks', (req, res) => {
    const me = uid(res);
    const channel = requireStudyChannel(req.params.id, me, P.VIEW_CHANNEL);
    res.json(all<NotebookRow>('SELECT * FROM study_notebooks WHERE channel_id = ? ORDER BY updated_at DESC', channel.id).map(notebookJson));
  });

  api.post('/channels/:id/study/notebooks', (req, res) => {
    const me = uid(res);
    const channel = requireStudyChannel(req.params.id, me, P.USE_STUDY);
    if (!createRate(me)) fail(429, 'Calma: muitos cadernos em pouco tempo.');
    const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM study_notebooks WHERE channel_id = ?', channel.id)!.n;
    if (count >= MAX_NOTEBOOKS) fail(400, `Esta biblioteca já tem ${MAX_NOTEBOOKS} cadernos. Apague algum antes.`);
    const title = cleanNotebookText(req.body?.title, NOTEBOOK_TITLE_MAX) || 'Caderno';
    const cover = cleanCover(req.body?.cover);
    requireKidsText(channel.server_id, title, cover.label);
    const now = Date.now();
    const row: NotebookRow = {
      id: randomUUID(),
      channel_id: channel.id,
      server_id: channel.server_id,
      title,
      cover: JSON.stringify(cover),
      slots: '[]',
      created_by: me,
      created_at: now,
      updated_at: now,
      locked: req.body?.locked === true ? 1 : 0,
    };
    run(
      'INSERT INTO study_notebooks (id, channel_id, server_id, title, cover, slots, created_by, created_at, updated_at, locked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row.id,
      row.channel_id,
      row.server_id,
      row.title,
      row.cover,
      row.slots,
      row.created_by,
      row.created_at,
      row.updated_at,
      row.locked,
    );
    shelfChanged(channel.id);
    res.json(notebookJson(row));
  });

  // nome e capa: quem usa a biblioteca (o caderno é dela); fechado, só quem criou ou a moderação.
  // Abrir ou fechar: só quem criou ou a moderação.
  api.patch('/study/notebooks/:id', (req, res) => {
    const me = uid(res);
    const { row, channel, perms } = requireNotebook(req.params.id, me, P.USE_STUDY);
    if (!editRate(me)) fail(429, 'Calma: muitas mudanças em pouco tempo.');
    requireOpen(row, me, perms);
    let locked = row.locked;
    if (typeof req.body?.locked === 'boolean') {
      if (row.created_by !== me && !has(perms, P.MODERATE_STUDY)) fail(403, 'Só quem criou o caderno (ou a moderação) abre ou fecha');
      locked = req.body.locked ? 1 : 0;
    }
    const title = req.body?.title !== undefined ? cleanNotebookText(req.body.title, NOTEBOOK_TITLE_MAX) || row.title : row.title;
    const cover = req.body?.cover !== undefined ? cleanCover(req.body.cover) : cleanCover(parse(row.cover, {}));
    requireKidsText(channel.server_id, title, cover.label);
    run('UPDATE study_notebooks SET title = ?, cover = ?, locked = ?, updated_at = ? WHERE id = ?', title, JSON.stringify(cover), locked, Date.now(), row.id);
    shelfChanged(row.channel_id);
    res.json(notebookJson({ ...row, title, cover: JSON.stringify(cover), locked }));
  });

  // apagar o caderno: quem criou ou a moderação (as lousas continuam na estante)
  api.delete('/study/notebooks/:id', (req, res) => {
    const me = uid(res);
    const { row, perms } = requireNotebook(req.params.id, me, P.VIEW_CHANNEL);
    if (row.created_by !== me && !has(perms, P.MODERATE_STUDY)) fail(403, 'Só quem criou o caderno (ou a moderação) apaga');
    run('DELETE FROM study_notebooks WHERE id = ?', row.id);
    shelfChanged(row.channel_id);
    res.json({ ok: true });
  });

  // colar uma lousa da estante (só da mesma biblioteca, e lousa pessoal só se estiver aberta para a galera)
  api.post('/study/notebooks/:id/slots', (req, res) => {
    const me = uid(res);
    const { row, channel, perms } = requireNotebook(req.params.id, me, P.USE_STUDY);
    if (!editRate(me)) fail(429, 'Calma: muitas mudanças em pouco tempo.');
    requireOpen(row, me, perms);
    const { item } = requireItem(req.body?.itemId, me, P.VIEW_CHANNEL);
    if (item.channel_id !== row.channel_id) fail(400, 'Esta lousa é de outra biblioteca');
    if (item.kind !== 'board') fail(400, 'Só lousas vão para o caderno');
    if (item.personal && !item.shared) fail(400, 'Mostre a sua lousa para a galera antes de colar no caderno');
    const slots = slotsOf(row);
    if (slots.some((s) => s.itemId === item.id && !s.gone)) fail(400, 'Esta lousa já está neste caderno');
    if (slots.length >= NOTEBOOK_SLOTS_MAX) fail(400, `O caderno está cheio (${NOTEBOOK_SLOTS_MAX} lousas). Comece outro.`);
    const caption = cleanNotebookText(req.body?.caption, CAPTION_MAX) || item.title;
    requireKidsText(channel.server_id, caption);
    slots.push({ itemId: item.id, caption, addedBy: me, addedAt: Date.now() });
    save(row, slots);
    res.json(notebookJson({ ...row, slots: JSON.stringify(slots) }));
  });

  // legenda (ou trocar de lugar): quem pode mandar mensagem
  api.patch('/study/notebooks/:id/slots/:itemId', (req, res) => {
    const me = uid(res);
    const { row, channel, perms } = requireNotebook(req.params.id, me, P.USE_STUDY);
    if (!editRate(me)) fail(429, 'Calma: muitas mudanças em pouco tempo.');
    requireOpen(row, me, perms);
    const slots = slotsOf(row);
    const i = slots.findIndex((s) => s.itemId === req.params.itemId);
    if (i < 0) fail(404, 'Esta lousa não está no caderno');
    if (req.body?.caption !== undefined) {
      const caption = cleanNotebookText(req.body.caption, CAPTION_MAX);
      requireKidsText(channel.server_id, caption);
      slots[i] = { ...slots[i], caption };
    }
    if (typeof req.body?.index === 'number' && Number.isInteger(req.body.index)) {
      const [moved] = slots.splice(i, 1);
      slots.splice(Math.max(0, Math.min(slots.length, req.body.index)), 0, moved);
    }
    save(row, slots);
    res.json(notebookJson({ ...row, slots: JSON.stringify(slots) }));
  });

  // descolar: quem colou, quem criou o caderno ou a moderação (a lousa continua na estante)
  api.delete('/study/notebooks/:id/slots/:itemId', (req, res) => {
    const me = uid(res);
    const { row, perms } = requireNotebook(req.params.id, me, P.USE_STUDY);
    requireOpen(row, me, perms);
    const slots = slotsOf(row);
    const slot = slots.find((s) => s.itemId === req.params.itemId);
    if (!slot) fail(404, 'Esta lousa não está no caderno');
    if (slot!.addedBy !== me && row.created_by !== me && !has(perms, P.MODERATE_STUDY)) fail(403, 'Só quem colou, quem criou o caderno ou a moderação tira');
    save(
      row,
      slots.filter((s) => s !== slot),
    );
    res.json({ ok: true });
  });
}
