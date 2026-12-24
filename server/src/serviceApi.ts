// API de serviço da equipe, para um agente de IA (o conector MCP em tools/concord-mcp): uma chave em vez de uma pessoa
// logada. Lê os feedbacks e muda a situação deles, e lê os números do painel e da VPS. De propósito, menos que o portal:
// - nada de quem mandou o feedback (sem id, @nome ou nome de exibição): o texto vai para um serviço de IA de fora;
// - nada de prints (podem mostrar conversas de outras pessoas), só quantos são;
// - não escreve a anotação do feedback (a pessoa vê em "Meus envios") e não apaga nada;
// - painel e VPS só em números agregados, nada de conta nenhuma.
// Cada uso fica em service_api_log, que a equipe vê no portal (Feedback → Uso pelo agente).
import { createHash, timingSafeEqual } from 'node:crypto';
import { statfsSync, statSync } from 'node:fs';
import os from 'node:os';
import { dirname } from 'node:path';
import type { NextFunction, Request, Response, Router } from 'express';
import { isFeedbackKind, isFeedbackStatus } from '../../shared/feedback.ts';
import { overviewStats, SERVICE_LOG_DAYS } from './admin.ts';
import { lastOffsite, listBackups } from './backup.ts';
import { config } from './config.ts';
import { all, get, run } from './db.ts';
import { updateFeedback, type FeedbackRow } from './feedback.ts';
import { fail } from './http.ts';
import { clientIp, limiter } from './recovery.ts';

const PAGE = 50;

// a chave é uma só: o limite vale para ela inteira
const allowCall = limiter(120, 60_000, { name: 'service-api-call' });
// chave errada: no máximo 10 por hora de cada rede (no banco, sobrevive a um reinício)
const allowWrongKey = limiter(10, 3_600_000, 'service-api-wrong-key');

/** Quem chamou: 'chave' (a chave de serviço) ou o acesso do conector remoto ('claude.ai · @fulano', ver mcp.ts). */
export function serviceLog(actor: string, action: string, target: string | null = null, detail = '') {
  run('INSERT INTO service_api_log (at, action, target, detail, actor) VALUES (?, ?, ?, ?, ?)', Date.now(), action, target, detail, actor);
}
const log = (action: string, target: string | null = null, detail = '') => serviceLog('chave', action, target, detail);

function cleanup() {
  run('DELETE FROM service_api_log WHERE at < ?', Date.now() - SERVICE_LOG_DAYS * 86_400_000);
}
cleanup();
setInterval(cleanup, 6 * 3_600_000).unref();

function keyMatches(given: string) {
  const want = config.serviceApiTokenSha256;
  if (!/^[0-9a-f]{64}$/.test(want)) return false;
  return timingSafeEqual(createHash('sha256').update(given).digest(), Buffer.from(want, 'hex'));
}

function requireServiceKey(req: Request, res: Response, next: NextFunction) {
  // sem a chave configurada, a API nem existe
  if (!config.serviceApiTokenSha256) return res.status(404).json({ error: 'Rota não encontrada' });
  const header = req.headers.authorization ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!given || !keyMatches(given)) {
    if (!allowWrongKey(clientIp(req) || 'local')) fail(429, 'Muitas tentativas. Tente daqui a uma hora.');
    fail(401, 'Chave inválida');
  }
  if (!allowCall('chave')) fail(429, 'Muitas chamadas. Espere um minuto.');
  next();
}

// ---- feedback

const contextOf = (raw: string) => {
  try {
    const c = JSON.parse(raw) as Record<string, unknown>;
    // só o técnico; o que vier a mais no banco não sai daqui
    const pick = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');
    return { commit: pick('commit'), path: pick('path'), userAgent: pick('userAgent'), desktop: pick('desktop'), screen: pick('screen'), area: pick('area') };
  } catch {
    return {};
  }
};

/** O feedback como o agente vê: sem nada de quem mandou. */
const feedbackJson = (f: FeedbackRow) => ({
  id: f.id,
  kind: f.kind,
  body: f.body,
  images: f.images,
  status: f.status,
  teamNote: f.team_note,
  context: contextOf(f.context),
  createdAt: f.created_at,
  updatedAt: f.updated_at,
});

// ---- VPS

/** CPU em uso (0–100%), medida entre duas leituras dos contadores do sistema. */
let lastCpu = os.cpus().map((c) => c.times);
let cpuPercent: number | null = null;
setInterval(() => {
  const now = os.cpus().map((c) => c.times);
  let busy = 0;
  let total = 0;
  now.forEach((t, i) => {
    const p = lastCpu[i];
    if (!p) return;
    const d = (k: keyof typeof t) => t[k] - p[k];
    const all = d('user') + d('nice') + d('sys') + d('irq') + d('idle');
    busy += all - d('idle');
    total += all;
  });
  lastCpu = now;
  cpuPercent = total > 0 ? Math.round((busy / total) * 1000) / 10 : null;
}, 15_000).unref();

const size = (file: string) => {
  try {
    return statSync(file).size;
  } catch {
    return null;
  }
};

/**
 * A máquina vista de dentro do contêiner: CPU, carga e RAM do Linux são as da VPS inteira (o contêiner não tem
 * limite próprio); o disco é o da pasta de dados (o volume, na VPS).
 */
export function systemStats() {
  const disk = (() => {
    try {
      const s = statfsSync(dirname(config.dbPath));
      return { totalBytes: s.blocks * s.bsize, freeBytes: s.bavail * s.bsize };
    } catch {
      return null;
    }
  })();
  const mem = process.memoryUsage();
  const backups = listBackups();
  const last = backups.at(-1);
  return {
    at: Date.now(),
    cpu: { cores: os.cpus().length, percent: cpuPercent, load: os.loadavg().map((n) => Math.round(n * 100) / 100) },
    memory: { totalBytes: os.totalmem(), freeBytes: os.freemem() },
    disk,
    uptimeSeconds: Math.round(os.uptime()),
    app: {
      uptimeSeconds: Math.round(process.uptime()),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      node: process.version,
    },
    database: { bytes: size(config.dbPath), walBytes: size(`${config.dbPath}-wal`) },
    backup: {
      count: backups.length,
      last: last ? { day: last.day, bytes: last.size, at: last.mtimeMs } : null,
      offsite: lastOffsite(),
    },
  };
}

/** A fila, do mais novo ao mais antigo. Filtros: status (ou "abertos"), kind, since (ms) e page. */
export function feedbackList(q: { status?: unknown; kind?: unknown; since?: unknown; page?: unknown }) {
  const where = ['1 = 1'];
  const args: (string | number)[] = [];
  if (isFeedbackStatus(q.status)) where.push('status = ?'), args.push(q.status);
  else if (q.status === 'abertos') where.push("status IN ('novo', 'vendo', 'planejado')");
  if (isFeedbackKind(q.kind)) where.push('kind = ?'), args.push(q.kind);
  const since = Number(q.since);
  if (Number.isFinite(since) && since > 0) where.push('updated_at > ?'), args.push(since);
  const page = Math.max(0, Math.floor(Number(q.page) || 0));
  const rows = all<FeedbackRow>(`SELECT * FROM feedback WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...args, PAGE, page * PAGE);
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM feedback WHERE ${where.join(' AND ')}`, ...args)!.n;
  const counts = Object.fromEntries(all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM feedback GROUP BY status').map((r) => [r.status, r.n]));
  return { items: rows.map(feedbackJson), total, page, pageSize: PAGE, counts };
}

export function feedbackGet(id: string) {
  const f = get<FeedbackRow>('SELECT * FROM feedback WHERE id = ?', id);
  return f ? feedbackJson(f) : null;
}

/** Muda só a situação (quem mandou recebe o aviso de sempre) e registra quem mudou. */
export function feedbackSetStatus(id: string, status: unknown, actor: string) {
  const f = get<FeedbackRow>('SELECT * FROM feedback WHERE id = ?', id) ?? fail(404, 'Feedback não encontrado');
  if (!isFeedbackStatus(status)) fail(400, 'Situação inválida: novo, vendo, planejado, feito ou fechado.');
  if (status !== f.status) {
    updateFeedback(f, status as string, f.team_note);
    serviceLog(actor, 'feedback:situacao', f.id, `${f.status} → ${status}`);
  }
  return { ok: true, status: status as string };
}

export function registerServiceApiRoutes(api: Router) {
  api.use('/service', requireServiceKey);

  api.get('/service/feedback', (req, res) => {
    const r = feedbackList(req.query);
    log('feedback:listar', null, `${r.items.length} de ${r.total}`);
    res.json(r);
  });

  api.get('/service/feedback/:id', (req, res) => {
    const f = feedbackGet(req.params.id) ?? fail(404, 'Feedback não encontrado');
    log('feedback:ler', f.id);
    res.json(f);
  });

  /** Só a situação. Quem mandou recebe o aviso de sempre ("Seu feedback agora está: Feito"). */
  api.patch('/service/feedback/:id', (req, res) => {
    res.json(feedbackSetStatus(req.params.id, req.body?.status, 'chave'));
  });

  /** Os números da Visão geral do portal: contas, servidores, mensagens, online, em voz, séries de 30 dias. */
  api.get('/service/overview', (_req, res) => {
    log('painel');
    res.json(overviewStats());
  });

  /** CPU, RAM, disco, uptime, memória do app, tamanho do banco e backups. */
  api.get('/service/system', (_req, res) => {
    log('vps');
    res.json(systemStats());
  });
}
