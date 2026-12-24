// Sala de estudo (canal 'study', ver shared/study.ts). Quem está sentado na biblioteca e o pomodoro da sala ficam
// só na memória (somem quando a pessoa sai ou o servidor reinicia); as matérias e as mesas abertas ficam no banco,
// para uma mesa sobreviver a um reinício no meio da conversa. A voz de cada mesa é a de uma sala comum: o id da
// mesa entra no lugar do id do canal (ver access.ts#getVoiceChannel).
import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import type { Socket } from 'socket.io';
import { P, has } from '../../shared/permissions.ts';
import {
  BREAK_OPTIONS,
  DEFAULT_SUBJECTS,
  FOCUS_OPTIONS,
  MAX_TABLES,
  TABLE_EMPTY_MS,
  TABLE_PREFIX,
  cleanTableName,
  sanitizeStatus,
  sanitizeSubjects,
  tabIdsOf,
  type Pomodoro,
  type StudyPerson,
  type StudyState,
  type StudyStatus,
  type StudySubject,
  type StudyTab,
  type StudyTable,
} from '../../shared/study.ts';
import { channelPermissions, getChannel } from './access.ts';
import { config } from './config.ts';
import { all, get, run, type ChannelRow, type UserRow } from './db.ts';
import { fail, uid } from './http.ts';
import { requireKidsText } from './kids.ts';
import { dropVoice, emitToChannel, emitToUser, getVoiceState, onVoiceChange, voiceStatesFor } from './realtime.ts';
import { limiter } from './recovery.ts';
import { dropBoardIfEmpty } from './studyBoard.ts';

/** Sala de estudo liberada neste servidor? No Concord de testes, em todos; na produção, só nos de STUDY_SERVERS. */
export function studyEnabled(serverId: string) {
  if (config.studyServers) return config.studyServers.has('*') || config.studyServers.has(serverId);
  return config.staging;
}

interface Seat {
  status: StudyStatus;
  since: number;
  sockets: Set<string>;
}

const seats = new Map<string, Map<string, Seat>>(); // canal -> pessoa -> lugar
const pomodoros = new Map<string, { p: Pomodoro; timer: NodeJS.Timeout }>();
/** mesa vazia desde (para não desfazer a mesa numa queda de conexão de poucos segundos) */
const emptySince = new Map<string, number>();

interface TableRow {
  id: string;
  channel_id: string;
  server_id: string;
  name: string;
  subject_id: string | null;
  created_by: string;
  created_at: number;
  item_id: string | null;
  tabs?: string | null;
  opened_at?: number | null;
}

export function subjectsOf(channelId: string): StudySubject[] {
  const row = get<{ subjects: string }>('SELECT subjects FROM study_rooms WHERE channel_id = ?', channelId);
  if (!row) return DEFAULT_SUBJECTS;
  try {
    const list = sanitizeSubjects(JSON.parse(row.subjects));
    return list.length ? list : DEFAULT_SUBJECTS;
  } catch {
    return DEFAULT_SUBJECTS;
  }
}

const tableJson = (t: TableRow): StudyTable => ({
  id: t.id,
  name: t.name,
  subjectId: t.subject_id,
  createdBy: t.created_by,
  createdAt: t.created_at,
  itemId: t.item_id ?? null,
  openedAt: t.opened_at ?? 0,
  tabs: tabsOf(t),
});

/** As abas da mesa com o nome e o tipo de cada item (o que foi apagado da estante some). */
function tabsOf(t: TableRow): StudyTab[] {
  const ids = tabIdsOf(t.tabs, t.item_id);
  if (!ids.length) return [];
  const rows = all<StudyTab>(`SELECT id, kind, title FROM study_items WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  return ids.flatMap((id) => rows.filter((r) => r.id === id).map((r) => ({ id: r.id, kind: r.kind, title: r.title })));
}

function tablesOf(channelId: string) {
  return all<TableRow>('SELECT * FROM study_tables WHERE channel_id = ? ORDER BY created_at', channelId);
}

export function studyState(channelId: string): StudyState & { now: number } {
  // lousas pessoais que a pessoa deixou a galera ver
  const boards = new Map(
    all<{ id: string; created_by: string }>('SELECT id, created_by FROM study_items WHERE channel_id = ? AND personal = 1 AND shared = 1', channelId).map(
      (r) => [r.created_by, r.id],
    ),
  );
  const people: StudyPerson[] = [...(seats.get(channelId) ?? new Map<string, Seat>()).entries()].map(([userId, s]) => ({
    userId,
    // escondido: o servidor nem manda a matéria e o assunto
    subjectId: s.status.hidden ? null : s.status.subjectId,
    topic: s.status.hidden ? '' : s.status.topic,
    hidden: s.status.hidden,
    dnd: s.status.dnd,
    since: s.since,
    board: boards.get(userId) ?? null,
  }));
  return {
    channelId,
    subjects: subjectsOf(channelId),
    people,
    tables: tablesOf(channelId).map(tableJson),
    pomodoro: pomodoros.get(channelId)?.p ?? null,
    now: Date.now(),
  };
}

/** Algo da sala mudou por fora deste arquivo (a lousa de uma mesa abriu ou fechou): manda o estado de novo. */
export const studyChanged = (channelId: string) => broadcast(channelId);

function broadcast(channelId: string) {
  let channel: ChannelRow;
  try {
    channel = getChannel(channelId);
  } catch {
    return; // canal apagado
  }
  void emitToChannel(channel, 'study:state', studyState(channelId));
}

function requireStudy(channelId: unknown, userId: string, flag: number): ChannelRow {
  if (typeof channelId !== 'string') fail(400, 'Canal inválido');
  const channel = getChannel(channelId as string);
  const perms = channelPermissions(channel, userId);
  if (!perms) fail(404, 'Canal não encontrado');
  if (channel.type !== 'study') fail(400, 'Este canal não é uma sala de estudo');
  if (!studyEnabled(channel.server_id)) fail(403, 'A sala de estudo ainda não abriu neste servidor');
  if (!has(perms, flag)) fail(403, 'Você não tem permissão para isso');
  return channel;
}

const tableRate = limiter(10, 10 * 60_000, { name: 'study-table' });

function createTable(channel: ChannelRow, userId: string, subjectIdRaw: unknown, nameRaw: unknown): StudyTable {
  if (!tableRate(userId)) fail(429, 'Muitas mesas em pouco tempo. Espere um pouco.');
  const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM study_tables WHERE channel_id = ?', channel.id)!.n;
  if (count >= MAX_TABLES) fail(409, 'A biblioteca já está com todas as mesas ocupadas');
  const subjects = subjectsOf(channel.id);
  const subject = subjects.find((s) => s.id === subjectIdRaw) ?? null;
  const name = cleanTableName(nameRaw) || (subject ? `Mesa de ${subject.name}` : 'Mesa');
  requireKidsText(channel.server_id, name);
  const t: TableRow = {
    id: TABLE_PREFIX + randomUUID(),
    channel_id: channel.id,
    server_id: channel.server_id,
    name,
    subject_id: subject?.id ?? null,
    created_by: userId,
    created_at: Date.now(),
    item_id: null,
  };
  run(
    'INSERT INTO study_tables (id, channel_id, server_id, name, subject_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    t.id,
    t.channel_id,
    t.server_id,
    t.name,
    t.subject_id,
    t.created_by,
    t.created_at,
  );
  broadcast(channel.id);
  return tableJson(t);
}

/** Desfaz as mesas vazias (a nova espera TABLE_EMPTY_MS; a que esvaziou, uns segundos, por causa de quedas). */
function sweepTables(serverId?: string) {
  const rows = serverId ? all<TableRow>('SELECT * FROM study_tables WHERE server_id = ?', serverId) : all<TableRow>('SELECT * FROM study_tables');
  if (!rows.length) return;
  const now = Date.now();
  const occupied = new Set<string>();
  for (const sid of new Set(rows.map((r) => r.server_id))) for (const v of voiceStatesFor(sid)) occupied.add(v.channelId);
  const changed = new Set<string>();
  for (const t of rows) {
    if (occupied.has(t.id)) {
      emptySince.delete(t.id);
      continue;
    }
    if (now - t.created_at < TABLE_EMPTY_MS) continue;
    const since = emptySince.get(t.id) ?? now;
    emptySince.set(t.id, since);
    if (now - since < 15_000) continue;
    run('DELETE FROM study_tables WHERE id = ?', t.id);
    emptySince.delete(t.id);
    for (const id of tabIdsOf(t.tabs, t.item_id)) dropBoardIfEmpty(id);
    changed.add(t.channel_id);
  }
  for (const id of changed) broadcast(id);
}

/** Canal apagado: quem estava numa mesa dele sai da voz, e o resto que ficou na memória vai embora. */
export function dropStudyChannel(channelId: string) {
  for (const t of tablesOf(channelId)) {
    for (const v of voiceStatesFor(t.server_id).filter((v) => v.channelId === t.id)) dropVoice(v.userId, 'A sala de estudo foi apagada.');
  }
  seats.delete(channelId);
  stopPomodoro(channelId);
}

// ---- pomodoro ----

function stopPomodoro(channelId: string) {
  const cur = pomodoros.get(channelId);
  if (cur) clearTimeout(cur.timer);
  pomodoros.delete(channelId);
}

function schedulePomodoro(channelId: string, p: Pomodoro) {
  const timer = setTimeout(() => {
    const next: Pomodoro =
      p.phase === 'focus'
        ? { ...p, phase: 'break', endsAt: Date.now() + p.breakMin * 60_000, rounds: p.rounds + 1 }
        : { ...p, phase: 'focus', endsAt: Date.now() + p.focusMin * 60_000 };
    schedulePomodoro(channelId, next);
    broadcast(channelId);
  }, Math.max(0, p.endsAt - Date.now()));
  timer.unref();
  pomodoros.set(channelId, { p, timer });
}

// ---- conexões ----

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

/** Tira a pessoa da biblioteca (todas as conexões). */
function stand(channelId: string, userId: string) {
  const m = seats.get(channelId);
  if (!m?.delete(userId)) return;
  if (!m.size) {
    seats.delete(channelId);
    stopPomodoro(channelId); // biblioteca vazia: o pomodoro para junto
  }
  broadcast(channelId);
}

const answer = (ack: unknown, r: unknown) => {
  if (typeof ack === 'function') (ack as (r: unknown) => void)(r);
};

function guard(ack: unknown, fn: () => unknown) {
  try {
    const r = fn();
    answer(ack, r ?? { ok: true });
  } catch (err) {
    answer(ack, { ok: false, error: (err as Error).message || 'Não deu certo' });
  }
}

const callCooldown = new Map<string, number>(); // "de:para" -> até quando não chama de novo

export function registerStudy(socket: Socket, userId: string) {
  const statusRate = rate(20, 30_000);
  const enterRate = rate(10, 20_000);
  const callRate = rate(4, 60_000);
  const pomoRate = rate(10, 60_000);

  socket.on('study:enter', (data: { channelId?: unknown; status?: unknown }, ack?: unknown) =>
    guard(ack, () => {
      if (!enterRate()) fail(429, 'Calma, tente de novo em instantes.');
      const channel = requireStudy(data?.channelId, userId, P.VIEW_CHANNEL);
      const status = sanitizeStatus(data?.status, subjectsOf(channel.id));
      requireKidsText(channel.server_id, status.topic);
      // uma biblioteca por vez: sentar aqui levanta de outra
      for (const [cid, m] of seats) if (cid !== channel.id && m.has(userId)) stand(cid, userId);
      const m = seats.get(channel.id) ?? new Map<string, Seat>();
      seats.set(channel.id, m);
      const seat = m.get(userId) ?? { status, since: Date.now(), sockets: new Set<string>() };
      seat.status = status;
      seat.sockets.add(socket.id);
      m.set(userId, seat);
      broadcast(channel.id);
      return { ok: true, state: studyState(channel.id) };
    }),
  );

  socket.on('study:leave', (data: { channelId?: unknown }) => {
    if (typeof data?.channelId === 'string') stand(data.channelId, userId);
  });

  socket.on('study:status', (data: { channelId?: unknown; status?: unknown }, ack?: unknown) =>
    guard(ack, () => {
      if (!statusRate()) fail(429, 'Calma, tente de novo em instantes.');
      const channel = requireStudy(data?.channelId, userId, P.VIEW_CHANNEL);
      const seat = seats.get(channel.id)?.get(userId);
      if (!seat) fail(409, 'Sente na biblioteca primeiro');
      const status = sanitizeStatus(data?.status, subjectsOf(channel.id));
      requireKidsText(channel.server_id, status.topic);
      seat!.status = status;
      broadcast(channel.id);
    }),
  );

  // chamar alguém da biblioteca para conversar: vai para a mesa de quem chama (ou uma nova, só dos dois)
  socket.on('study:call', (data: { channelId?: unknown; userId?: unknown }, ack?: unknown) =>
    guard(ack, () => {
      const channel = requireStudy(data?.channelId, userId, P.CONNECT);
      const target = typeof data?.userId === 'string' ? data.userId : '';
      if (!target || target === userId) fail(400, 'Pessoa inválida');
      const seat = seats.get(channel.id)?.get(target);
      if (!seat) fail(404, 'Essa pessoa saiu da biblioteca');
      if (seat!.status.dnd) fail(403, 'Essa pessoa preferiu não ser chamada agora');
      if (!has(channelPermissions(channel, target), P.CONNECT)) fail(403, 'Essa pessoa não pode entrar nas mesas');
      const key = `${userId}:${target}`;
      if ((callCooldown.get(key) ?? 0) > Date.now()) fail(429, 'Você acabou de chamar essa pessoa. Espere um pouco.');
      if (!callRate()) fail(429, 'Muitos chamados em pouco tempo. Espere um pouco.');
      const mine = getVoiceState(userId);
      const current = mine ? get<TableRow>('SELECT * FROM study_tables WHERE id = ? AND channel_id = ?', mine.channelId, channel.id) : undefined;
      const caller = get<UserRow>('SELECT * FROM users WHERE id = ?', userId)!;
      const table = current ? tableJson(current) : createTable(channel, userId, seats.get(channel.id)?.get(userId)?.status.subjectId ?? null, `Conversa de ${caller.display_name}`);
      callCooldown.set(key, Date.now() + 30_000);
      emitToUser(target, 'study:called', { serverId: channel.server_id, channelId: channel.id, tableId: table.id, tableName: table.name, fromId: userId });
      return { ok: true, tableId: table.id, joinNow: !current };
    }),
  );

  socket.on('study:answer', (data: { channelId?: unknown; fromId?: unknown; accept?: unknown }) => {
    try {
      const channel = requireStudy(data?.channelId, userId, P.VIEW_CHANNEL);
      if (typeof data?.fromId !== 'string' || data.accept === true) return;
      emitToUser(data.fromId, 'study:declined', { channelId: channel.id, userId });
    } catch {
      // canal apagado ou sem acesso: nada a avisar
    }
  });

  socket.on('study:pomodoro', (data: { channelId?: unknown; action?: unknown; focusMin?: unknown; breakMin?: unknown }, ack?: unknown) =>
    guard(ack, () => {
      if (!pomoRate()) fail(429, 'Calma, tente de novo em instantes.');
      const channel = requireStudy(data?.channelId, userId, P.VIEW_CHANNEL);
      if (!seats.get(channel.id)?.has(userId)) fail(409, 'Sente na biblioteca para mexer no pomodoro');
      const action = data?.action;
      if (action === 'stop') stopPomodoro(channel.id);
      else if (action === 'skip') {
        const cur = pomodoros.get(channel.id);
        if (!cur) fail(409, 'O pomodoro não está ligado');
        clearTimeout(cur!.timer);
        schedulePomodoro(channel.id, { ...cur!.p, endsAt: Date.now() });
      } else if (action === 'start') {
        const focusMin = FOCUS_OPTIONS.includes(data?.focusMin as 25) ? (data!.focusMin as number) : FOCUS_OPTIONS[0];
        const breakMin = BREAK_OPTIONS.includes(data?.breakMin as 5) ? (data!.breakMin as number) : BREAK_OPTIONS[0];
        stopPomodoro(channel.id);
        schedulePomodoro(channel.id, { phase: 'focus', endsAt: Date.now() + focusMin * 60_000, focusMin, breakMin, by: userId, rounds: 0 });
      } else fail(400, 'Ação inválida');
      broadcast(channel.id);
    }),
  );

  socket.on('disconnect', () => {
    for (const [cid, m] of [...seats]) {
      const seat = m.get(userId);
      if (!seat?.sockets.delete(socket.id)) continue;
      if (!seat.sockets.size) stand(cid, userId);
    }
  });
}

export function setupStudy() {
  onVoiceChange((serverId) => sweepTables(serverId));
  setInterval(() => {
    sweepTables();
    const now = Date.now();
    for (const [k, until] of callCooldown) if (until < now) callCooldown.delete(k);
  }, 10_000).unref();
}

/** Saiu do servidor (ou foi expulso): levanta das bibliotecas de lá. */
export function studyLeaveServer(serverId: string, userId: string) {
  for (const [cid, m] of [...seats]) {
    if (!m.has(userId)) continue;
    try {
      if (getChannel(cid).server_id === serverId) stand(cid, userId);
    } catch {
      seats.delete(cid);
    }
  }
}

export function registerStudyRoutes(api: Router) {
  api.get('/channels/:id/study', (req, res) => {
    const channel = requireStudy(req.params.id, uid(res), P.VIEW_CHANNEL);
    res.json(studyState(channel.id));
  });

  api.post('/channels/:id/study/tables', (req, res) => {
    const me = uid(res);
    const channel = requireStudy(req.params.id, me, P.CONNECT);
    res.json(createTable(channel, me, req.body?.subjectId, req.body?.name));
  });

  // matérias da sala: quem gerencia os canais escolhe (nome, ícone e cor de cada uma)
  const subjectsRate = limiter(30, 10 * 60_000, { name: 'study-subjects' });
  api.put('/channels/:id/study', (req, res) => {
    const me = uid(res);
    const channel = requireStudy(req.params.id, me, P.MANAGE_CHANNELS);
    if (!subjectsRate(me)) fail(429, 'Muitas mudanças em pouco tempo. Espere um pouco.');
    const subjects = sanitizeSubjects(req.body?.subjects);
    if (!subjects.length) fail(400, 'Deixe pelo menos uma matéria');
    requireKidsText(channel.server_id, subjects.map((s) => s.name).join(' '));
    run(
      'INSERT INTO study_rooms (channel_id, subjects) VALUES (?, ?) ON CONFLICT(channel_id) DO UPDATE SET subjects = excluded.subjects',
      channel.id,
      JSON.stringify(subjects),
    );
    // quem estava com uma matéria que saiu da lista fica sem matéria
    for (const seat of seats.get(channel.id)?.values() ?? []) {
      if (seat.status.subjectId && !subjects.some((s) => s.id === seat.status.subjectId)) seat.status.subjectId = null;
    }
    broadcast(channel.id);
    res.json({ ok: true });
  });
}
