// Clipes do servidor: o recorte curto (até 20 s) que alguém fez do replay da sala e publicou no feed do servidor,
// com curtidas e comentários. O replay e o recorte acontecem no aparelho de quem clipa (ver
// client/src/lib/replay.ts); para cá só vem o recorte que a pessoa escolheu publicar.
//
// Liberado onde a gravação está liberada (config.recordingServers): na produção, só nos servidores da lista.
import { randomUUID } from 'node:crypto';
import express, { type Router } from 'express';
import { CLIP_COMMENT_MAX, CLIP_MAX_BYTES, CLIP_MAX_SECONDS, CLIP_MAX_SECONDS_SLACK, CLIP_TITLE_MAX } from '../../shared/highlights.ts';
import { P, has } from '../../shared/permissions.ts';
import { getServer, requireMember, serverPermissions } from './access.ts';
import { audit, change, userTarget } from './audit.ts';
import { config } from './config.ts';
import { all, get, run, tx, type HighlightCommentRow, type HighlightRow, type UserRow } from './db.ts';
import { HttpError, fail, humansOnly, str, uid } from './http.ts';
import { absoluteUrl, pushTo } from './push.ts';
import { emitToServer, emitToUser } from './realtime.ts';
import { limiter } from './recovery.ts';
import { trustMask } from './trust.ts';
import { removeUpload, saveHighlightVideo } from './uploads.ts';
import { bytesOf, makeRoom } from './storage.ts';
import { isKidsServer } from './kids.ts';

type AuthorFields = Pick<
  UserRow,
  'username' | 'display_name' | 'avatar_color' | 'avatar_url' | 'banner_color' | 'bio' | 'banner_url' | 'is_bot' | 'profile_style' | 'verified'
>;
type AuthorJson = (u: AuthorFields & { id: string }) => unknown;
type HighlightWithAuthor = HighlightRow & AuthorFields;
type CommentWithAuthor = HighlightCommentRow & AuthorFields;

const AUTHOR_COLS = 'u.username, u.display_name, u.avatar_color, u.avatar_url, u.banner_color, u.bio, u.banner_url, u.is_bot, u.profile_style, u.verified';
const CLIP_SELECT = `SELECT h.*, ${AUTHOR_COLS} FROM highlights h JOIN users u ON u.id = h.author_id`;
const COMMENT_SELECT = `SELECT c.*, ${AUTHOR_COLS} FROM highlight_comments c JOIN users u ON u.id = c.author_id`;
const PAGE = 10;

// cada publicação sobe um vídeo; curtir e comentar avisam o servidor inteiro
const postRate = limiter(12, 60 * 60_000, { name: 'clips-post' });
const likeRate = limiter(90, 60_000, { name: 'clips-like' });
const commentRate = limiter(20, 5 * 60_000, { name: 'clips-comment' });

/** Os clipes estão liberados neste servidor? (os mesmos da gravação) */
// servidor baixinho não tem clipes: vozes e telas de adolescentes não saem da sala (ver kids.ts)
export const highlightsEnabled = (serverId: string) => (!config.recordingServers || config.recordingServers.has(serverId)) && !isKidsServer(serverId);

function requireFeed(serverId: string, userId: string) {
  const server = requireMember(serverId, userId);
  if (!highlightsEnabled(serverId)) fail(403, 'Os clipes ainda não estão liberados neste servidor.');
  return server;
}

const getClip = (id: string) => get<HighlightRow>('SELECT * FROM highlights WHERE id = ?', id) ?? fail(404, 'Este clipe não existe mais');

const counts = (h: HighlightRow) => {
  const row = get<{ like_count: number; comment_count: number }>('SELECT like_count, comment_count FROM highlights WHERE id = ?', h.id);
  return { id: h.id, serverId: h.server_id, likeCount: row?.like_count ?? 0, commentCount: row?.comment_count ?? 0 };
};

/**
 * Apaga um comentário de clipe e avisa o feed de quem está olhando. Usado pela moderação do servidor (rota abaixo)
 * e pela equipe do Concord (denúncia, ver reports.ts). false se ele já não existe.
 */
export function removeClipComment(id: string): { comment: HighlightCommentRow; clip: HighlightRow } | null {
  const comment = get<HighlightCommentRow>('SELECT * FROM highlight_comments WHERE id = ?', id);
  const clip = comment && get<HighlightRow>('SELECT * FROM highlights WHERE id = ?', comment.highlight_id);
  if (!comment || !clip) return null;
  tx(() => {
    run('DELETE FROM highlight_comments WHERE id = ?', comment.id);
    run('UPDATE highlights SET comment_count = MAX(0, comment_count - 1) WHERE id = ?', clip.id);
  });
  emitToServer(clip.server_id, 'highlights:counts', { ...counts(clip), removedComment: comment.id });
  return { comment, clip };
}

// ---------------------------------------------------------------- MP4: duração e tamanho, lidos do arquivo

interface Mp4Info {
  seconds: number;
  width: number;
  height: number;
}

/** Caixas filhas de um trecho do MP4 (tamanho de 32 ou 64 bits). */
function* boxes(buf: Buffer, start: number, end: number): Generator<{ type: string; body: number; end: number }> {
  let at = start;
  while (at + 8 <= end) {
    let size = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) return;
      size = Number(buf.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = end - at;
    if (size < header || at + size > end) return;
    yield { type, body: at + header, end: at + size };
    at += size;
  }
}

/**
 * Lê a duração (mvhd, ou a soma dos fragmentos) e o tamanho do vídeo (tkhd) sem decodificar nada. null se o arquivo
 * não parece um MP4 inteiro.
 */
export function mp4Info(buf: Buffer): Mp4Info | null {
  let seconds = 0;
  let width = 0;
  let height = 0;
  let found = false;
  for (const top of boxes(buf, 0, buf.length)) {
    if (top.type !== 'moov') continue;
    for (const b of boxes(buf, top.body, top.end)) {
      if (b.type === 'mvhd') {
        const v = buf[b.body];
        const timescale = v === 1 ? buf.readUInt32BE(b.body + 20) : buf.readUInt32BE(b.body + 12);
        const duration = v === 1 ? Number(buf.readBigUInt64BE(b.body + 24)) : buf.readUInt32BE(b.body + 16);
        if (timescale > 0) {
          seconds = duration / timescale;
          found = true;
        }
      } else if (b.type === 'trak') {
        for (const t of boxes(buf, b.body, b.end)) {
          if (t.type !== 'tkhd') continue;
          const v = buf[t.body];
          // largura e altura são os últimos 8 bytes da caixa (ponto fixo 16.16)
          const w = buf.readUInt32BE(t.end - 8) / 65536;
          const h = buf.readUInt32BE(t.end - 4) / 65536;
          if (w > 0 && h > 0 && v <= 1) {
            width = Math.round(w);
            height = Math.round(h);
          }
        }
      }
    }
  }
  return found ? { seconds, width, height } : null;
}

// ---------------------------------------------------------------- menções (@usuario no título e nos comentários)

/**
 * Avisa quem foi marcado com @usuario (membros do servidor, menos quem escreveu): aviso no app e push no celular.
 * Sem @todos nos clipes, para ninguém usar o feed para chamar o servidor inteiro.
 */
function notifyClipMentions(clip: HighlightRow, authorId: string, text: string, kind: 'title' | 'comment') {
  const names = [...new Set([...text.matchAll(/(^|\s)@([a-zA-Z0-9_.]{3,32})/g)].map((m) => m[2].toLowerCase()))];
  if (!names.length) return;
  const members = all<{ id: string; username: string }>('SELECT u.id, u.username FROM members m JOIN users u ON u.id = m.user_id WHERE m.server_id = ?', clip.server_id);
  const targets = members.filter((m) => m.id !== authorId && names.includes(m.username.toLowerCase())).slice(0, 20);
  if (!targets.length) return;
  const author = get<{ display_name: string; avatar_url: string | null; avatar_color: string }>('SELECT display_name, avatar_url, avatar_color FROM users WHERE id = ?', authorId);
  const server = getServer(clip.server_id);
  const who = author?.display_name ?? 'Alguém';
  const where = kind === 'title' ? 'marcou você num clipe' : 'marcou você num comentário de clipe';
  for (const t of targets) {
    emitToUser(t.id, 'highlights:mention', {
      serverId: clip.server_id,
      serverName: server.name,
      clipId: clip.id,
      kind,
      text,
      author: { displayName: who, avatarUrl: author?.avatar_url ?? null, avatarColor: author?.avatar_color ?? '#1f4fd1' },
    });
    pushTo(t.id, {
      title: `${who} ${where}`,
      body: text,
      tag: `clip-${clip.id}`,
      icon: absoluteUrl(author?.avatar_url ?? null),
      target: { clip: { serverId: clip.server_id, id: clip.id } },
    });
  }
}

// ---------------------------------------------------------------- rotas

export function registerHighlightRoutes(api: Router, authorJson: AuthorJson) {
  const clipJson = (h: HighlightWithAuthor, me: string) => ({
    id: h.id,
    serverId: h.server_id,
    title: h.title,
    url: h.url,
    durationMs: h.duration_ms,
    width: h.width,
    height: h.height,
    likeCount: h.like_count,
    commentCount: h.comment_count,
    liked: !!get('SELECT 1 FROM highlight_likes WHERE highlight_id = ? AND user_id = ?', h.id, me),
    createdAt: h.created_at,
    author: authorJson({ ...h, id: h.author_id }),
  });
  const commentJson = (c: CommentWithAuthor) => ({
    id: c.id,
    clipId: c.highlight_id,
    content: c.content,
    createdAt: c.created_at,
    author: authorJson({ ...c, id: c.author_id }),
  });
  /** Feed do servidor, do mais novo para o mais antigo, aos poucos (?before=<createdAt do último>). */
  api.get('/servers/:id/highlights', (req, res) => {
    const me = uid(res);
    const server = requireFeed(req.params.id, me);
    const before = Number(req.query.before);
    const rows = all<HighlightWithAuthor>(
      `${CLIP_SELECT} WHERE h.server_id = ? AND h.created_at < ? ORDER BY h.created_at DESC LIMIT ?`,
      server.id,
      Number.isFinite(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER,
      PAGE + 1,
    );
    res.json({ items: rows.slice(0, PAGE).map((h) => clipJson(h, me)), more: rows.length > PAGE });
  });

  api.get('/highlights/:id', (req, res) => {
    const me = uid(res);
    const clip = getClip(req.params.id);
    requireFeed(clip.server_id, me);
    res.json(clipJson(get<HighlightWithAuthor>(`${CLIP_SELECT} WHERE h.id = ?`, clip.id)!, me));
  });

  /** Publica um recorte (o corpo é o MP4; o título vai em ?title=). */
  api.post('/servers/:id/highlights', humansOnly, express.raw({ type: () => true, limit: CLIP_MAX_BYTES + 1024 }), (req, res) => {
    const me = uid(res);
    const server = requireFeed(req.params.id, me);
    const perms = serverPermissions(server.id, me);
    if (!has(trustMask(server.id, null, me, perms, perms & P.SEND_MESSAGES), P.SEND_MESSAGES)) fail(403, 'Você não pode publicar neste servidor.');
    const rawTitle = typeof req.query.title === 'string' ? req.query.title : '';
    const title = rawTitle.trim() ? str(rawTitle, 'título', 1, CLIP_TITLE_MAX) : '';
    // só o corpo cru (um JSON ou um ?x[]= não viram vídeo): throw explícito para o tipo ficar garantido daqui em diante
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Envie o vídeo do clipe');
    const info = mp4Info(body) ?? fail(400, 'Não deu para ler o vídeo do clipe. Recorte de novo.');
    if (info.seconds > CLIP_MAX_SECONDS + CLIP_MAX_SECONDS_SLACK) fail(400, `O clipe pode ter até ${CLIP_MAX_SECONDS} segundos`);
    if (info.seconds < 0.5) fail(400, 'O clipe ficou curto demais');
    if (!postRate(me)) fail(429, 'Muitos clipes em pouco tempo. Espere um pouco.');
    // cota do servidor: os anexos e clipes mais antigos saem para caber o novo (ver storage.ts)
    makeRoom(server.id, bytesOf(body));
    const { url, buf } = saveHighlightVideo(me, body);
    const id = randomUUID();
    const t = Date.now();
    run(
      `INSERT INTO highlights (id, server_id, author_id, title, url, size, duration_ms, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      server.id,
      me,
      title,
      url,
      buf.length,
      Math.round(info.seconds * 1000),
      info.width,
      info.height,
      t,
    );
    const clip = clipJson(get<HighlightWithAuthor>(`${CLIP_SELECT} WHERE h.id = ?`, id)!, me);
    // quem está com o feed aberto vê o aviso "clipe novo" (cada um pede o clipe com a própria curtida)
    emitToServer(server.id, 'highlights:new', { serverId: server.id, id, authorId: me });
    if (title) notifyClipMentions(get<HighlightRow>('SELECT * FROM highlights WHERE id = ?', id)!, me, title, 'title');
    res.json(clip);
  });

  api.delete('/highlights/:id', (req, res) => {
    const me = uid(res);
    const clip = getClip(req.params.id);
    requireMember(clip.server_id, me);
    const mine = clip.author_id === me;
    if (!mine && !has(serverPermissions(clip.server_id, me), P.MANAGE_MESSAGES)) fail(403, 'Só quem publicou ou a moderação apaga um clipe');
    run('DELETE FROM highlights WHERE id = ?', clip.id);
    removeUpload(clip.url);
    if (!mine) {
      audit(clip.server_id, me, 'highlight_delete', {
        target: userTarget(clip.author_id),
        changes: change('Clipe', null, clip.title || 'sem título'),
      });
    }
    emitToServer(clip.server_id, 'highlights:removed', { serverId: clip.server_id, id: clip.id });
    res.json({ ok: true });
  });

  api.post('/highlights/:id/like', (req, res) => {
    const me = uid(res);
    const clip = getClip(req.params.id);
    requireFeed(clip.server_id, me);
    const on = req.body?.on !== false;
    if (!likeRate(me)) fail(429, 'Calma: muitas curtidas em pouco tempo.');
    tx(() => {
      if (on) run('INSERT OR IGNORE INTO highlight_likes (highlight_id, user_id, created_at) VALUES (?, ?, ?)', clip.id, me, Date.now());
      else run('DELETE FROM highlight_likes WHERE highlight_id = ? AND user_id = ?', clip.id, me);
      run('UPDATE highlights SET like_count = (SELECT COUNT(*) FROM highlight_likes WHERE highlight_id = ?) WHERE id = ?', clip.id, clip.id);
    });
    const c = counts(clip);
    emitToServer(clip.server_id, 'highlights:counts', c);
    res.json({ liked: on, likeCount: c.likeCount });
  });

  api.get('/highlights/:id/comments', (req, res) => {
    const me = uid(res);
    const clip = getClip(req.params.id);
    requireFeed(clip.server_id, me);
    const rows = all<CommentWithAuthor>(`${COMMENT_SELECT} WHERE c.highlight_id = ? ORDER BY c.created_at LIMIT 500`, clip.id);
    res.json(rows.map(commentJson));
  });

  api.post('/highlights/:id/comments', (req, res) => {
    const me = uid(res);
    const clip = getClip(req.params.id);
    requireFeed(clip.server_id, me);
    const perms = serverPermissions(clip.server_id, me);
    if (!has(trustMask(clip.server_id, null, me, perms, perms & P.SEND_MESSAGES), P.SEND_MESSAGES)) fail(403, 'Você não pode comentar neste servidor.');
    const content = str(req.body?.content, 'comentário', 1, CLIP_COMMENT_MAX);
    if (!commentRate(me)) fail(429, 'Muitos comentários em pouco tempo. Espere um pouco.');
    const id = randomUUID();
    tx(() => {
      run('INSERT INTO highlight_comments (id, highlight_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)', id, clip.id, me, content, Date.now());
      run('UPDATE highlights SET comment_count = comment_count + 1 WHERE id = ?', clip.id);
    });
    const comment = commentJson(get<CommentWithAuthor>(`${COMMENT_SELECT} WHERE c.id = ?`, id)!);
    emitToServer(clip.server_id, 'highlights:counts', { ...counts(clip), comment });
    // quem publicou fica sabendo (sem som: só atualiza o feed, se estiver aberto)
    if (clip.author_id !== me) emitToUser(clip.author_id, 'highlights:commented', { serverId: clip.server_id, id: clip.id, serverName: getServer(clip.server_id).name });
    notifyClipMentions(clip, me, content, 'comment');
    res.json(comment);
  });

  api.delete('/highlight-comments/:id', (req, res) => {
    const me = uid(res);
    const comment = get<HighlightCommentRow>('SELECT * FROM highlight_comments WHERE id = ?', req.params.id) ?? fail(404, 'Comentário não encontrado');
    const clip = getClip(comment.highlight_id);
    requireMember(clip.server_id, me);
    const mine = comment.author_id === me;
    if (!mine && !has(serverPermissions(clip.server_id, me), P.MANAGE_MESSAGES)) fail(403, 'Só quem escreveu ou a moderação apaga um comentário');
    removeClipComment(comment.id);
    if (!mine) {
      audit(clip.server_id, me, 'highlight_comment_delete', {
        target: userTarget(comment.author_id),
        changes: change('No clipe', null, clip.title || 'sem título'),
      });
    }
    res.json({ ok: true });
  });
}
