// Espaço de cada servidor. Todo servidor tem uma cota (1 GB por padrão; a equipe pode dar mais no /admin) e um
// prazo para anexos e clipes (90 dias por padrão; o dono pode encurtar). Contam na cota: anexos das mensagens,
// clipes, stickers, sons e o ícone. Só anexos e clipes saem sozinhos: quando passam do prazo, ou quando a cota
// enche (os mais antigos primeiro). A mensagem fica, com o aviso de que o arquivo expirou.
//
// Arquivos que já existiam quando a regra entrou ganham uma carência (GRACE_DAYS) antes de poder sair: ninguém perde
// tudo de uma vez no primeiro ciclo. Os anexos das mensagens privadas ficam de fora (não são de nenhum servidor).
import { statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { config } from './config.ts';
import { all, get, run, tx } from './db.ts';
import { fail } from './http.ts';
import { removeUpload } from './uploads.ts';

const MB = 1024 * 1024;
const DAY = 24 * 60 * 60_000;
export const RETENTION_CHOICES = [30, 60, 90] as const;
export const GRACE_DAYS = 14;

/** Quando a regra entrou (gravado uma vez no banco): a carência dos arquivos antigos conta a partir daí. */
function ruleStart(): number {
  const row = get<{ value: string }>("SELECT value FROM meta WHERE key = 'storage_rule_start'");
  if (row) return Number(row.value);
  const t = Date.now();
  run("INSERT OR IGNORE INTO meta (key, value) VALUES ('storage_rule_start', ?)", String(t));
  return t;
}

export type StoredKind = 'attachment' | 'clip' | 'sticker' | 'sound' | 'icon' | 'study';
export interface StoredFile {
  kind: StoredKind;
  id: string;
  name: string;
  size: number;
  createdAt: number;
  url: string;
  /** quem enviou (null = não se sabe mais) */
  authorId: string | null;
  /** anexo: a mensagem e o canal onde ele está (material de estudo: só o canal, a sala de estudo) */
  messageId?: string;
  channelId?: string;
  /** quando sai pelo prazo (null = não sai sozinho: sticker, som, ícone) */
  expiresAt: number | null;
}

/** Tamanho de um arquivo de /uploads (0 se não existe mais). */
function diskSize(url: string | null | undefined): number {
  const m = url?.match(/^\/uploads\/([a-z]+)\/([\w.-]+)$/);
  if (!m) return 0;
  return statSync(join(config.uploadsDir, m[1], basename(m[2])), { throwIfNoEntry: false })?.size ?? 0;
}

interface ServerStorageRow {
  id: string;
  icon_url: string | null;
  storage_quota: number | null;
  retention_days: number | null;
  created_at: number;
}
const serverRow = (serverId: string) =>
  get<ServerStorageRow>('SELECT id, icon_url, storage_quota, retention_days, created_at FROM servers WHERE id = ?', serverId) ?? fail(404, 'Servidor não encontrado');

export const quotaOf = (s: Pick<ServerStorageRow, 'storage_quota'>) => s.storage_quota ?? config.storage.quotaMb * MB;
export const retentionOf = (s: Pick<ServerStorageRow, 'retention_days'>) => Math.min(s.retention_days ?? config.storage.retentionDays, config.storage.retentionDays);

/** Quando um anexo ou clipe sai pelo prazo (com a carência dos que já existiam antes da regra). */
const expiry = (createdAt: number, retentionDays: number) => Math.max(createdAt + retentionDays * DAY, ruleStart() + GRACE_DAYS * DAY);

/** Tudo que o servidor guarda em disco. */
export function serverFiles(serverId: string): StoredFile[] {
  const s = serverRow(serverId);
  const days = retentionOf(s);
  const out: StoredFile[] = [];
  for (const a of all<{ id: string; name: string; size: number; created_at: number; url: string; uploader_id: string; message_id: string; channel_id: string }>(
    `SELECT a.id, a.name, a.size, a.created_at, a.url, a.uploader_id, a.message_id, m.channel_id
       FROM attachments a JOIN messages m ON m.id = a.message_id JOIN channels c ON c.id = m.channel_id
      WHERE c.server_id = ?`,
    serverId,
  )) {
    out.push({ kind: 'attachment', id: a.id, name: a.name, size: a.size, createdAt: a.created_at, url: a.url, authorId: a.uploader_id, messageId: a.message_id, channelId: a.channel_id, expiresAt: expiry(a.created_at, days) });
  }
  for (const h of all<{ id: string; title: string; size: number; created_at: number; url: string; author_id: string }>('SELECT id, title, size, created_at, url, author_id FROM highlights WHERE server_id = ?', serverId)) {
    out.push({ kind: 'clip', id: h.id, name: h.title || 'Clipe', size: h.size, createdAt: h.created_at, url: h.url, authorId: h.author_id, expiresAt: expiry(h.created_at, days) });
  }
  for (const st of all<{ id: string; name: string; url: string; uploader_id: string | null; created_at: number }>('SELECT id, name, url, uploader_id, created_at FROM custom_stickers WHERE server_id = ?', serverId)) {
    out.push({ kind: 'sticker', id: st.id, name: st.name, size: diskSize(st.url), createdAt: st.created_at, url: st.url, authorId: st.uploader_id, expiresAt: null });
  }
  for (const so of all<{ id: string; name: string; url: string; uploader_id: string | null; created_at: number }>('SELECT id, name, url, uploader_id, created_at FROM sounds WHERE server_id = ?', serverId)) {
    out.push({ kind: 'sound', id: so.id, name: so.name, size: diskSize(so.url), createdAt: so.created_at, url: so.url, authorId: so.uploader_id, expiresAt: null });
  }
  // imagens das lousas da sala de estudo (e PDFs, depois): a mesma regra dos anexos
  for (const f of all<{ id: string; name: string; size: number; created_at: number; url: string; uploader_id: string | null; channel_id: string }>(
    'SELECT f.id, f.name, f.size, f.created_at, f.url, f.uploader_id, i.channel_id FROM study_files f JOIN study_items i ON i.id = f.item_id WHERE f.server_id = ?',
    serverId,
  )) {
    out.push({ kind: 'study', id: f.id, name: f.name, size: f.size, createdAt: f.created_at, url: f.url, authorId: f.uploader_id, channelId: f.channel_id, expiresAt: expiry(f.created_at, days) });
  }
  if (s.icon_url) out.push({ kind: 'icon', id: s.id, name: 'Ícone do servidor', size: diskSize(s.icon_url), createdAt: s.created_at, url: s.icon_url, authorId: null, expiresAt: null });
  return out;
}

const removable = (f: StoredFile) => f.expiresAt !== null;
/** Sai pela cota só depois da carência (quem já tinha arquivo antes da regra não perde de uma vez). */
const evictable = (f: StoredFile) => removable(f) && (f.createdAt >= ruleStart() || Date.now() >= ruleStart() + GRACE_DAYS * DAY);

let onAttachmentGone: ((messageId: string) => void) | null = null;
/** api.ts avisa o canal (message:update) quando um anexo de uma mensagem expira. */
export const setAttachmentGoneHandler = (fn: (messageId: string) => void) => {
  onAttachmentGone = fn;
};

/** Tira o arquivo do disco. Anexo: a mensagem fica, com o anexo marcado como expirado. Clipe: sai do feed. */
export function removeStoredFile(f: StoredFile) {
  if (f.kind === 'attachment') {
    tx(() => {
      run('DELETE FROM attachments WHERE id = ?', f.id);
      const m = get<{ attachments: string | null }>('SELECT attachments FROM messages WHERE id = ?', f.messageId!);
      if (m?.attachments) {
        try {
          const list = JSON.parse(m.attachments) as { id: string; url: string; expired?: boolean }[];
          const next = list.map((a) => (a.id === f.id ? { ...a, url: '', expired: true } : a));
          run('UPDATE messages SET attachments = ? WHERE id = ?', JSON.stringify(next), f.messageId!);
        } catch {
          // JSON estragado: a mensagem fica como está
        }
      }
    });
    removeUpload(f.url);
    onAttachmentGone?.(f.messageId!);
  } else if (f.kind === 'study') {
    run('DELETE FROM study_files WHERE id = ?', f.id);
    removeUpload(f.url);
  } else if (f.kind === 'clip') {
    run('DELETE FROM highlights WHERE id = ?', f.id);
    removeUpload(f.url);
  }
}

export interface StorageSummary {
  quota: number;
  used: number;
  byKind: Record<StoredKind, number>;
  retentionDays: number;
  retentionChoices: number[];
  /** até quando os arquivos de antes da regra estão protegidos */
  graceUntil: number;
}

export function summarize(serverId: string, files = serverFiles(serverId)): StorageSummary {
  const s = serverRow(serverId);
  const byKind: Record<StoredKind, number> = { attachment: 0, clip: 0, sticker: 0, sound: 0, icon: 0, study: 0 };
  for (const f of files) byKind[f.kind] += f.size;
  return {
    quota: quotaOf(s),
    used: files.reduce((n, f) => n + f.size, 0),
    byKind,
    retentionDays: retentionOf(s),
    retentionChoices: RETENTION_CHOICES.filter((d) => d <= config.storage.retentionDays),
    graceUntil: ruleStart() + GRACE_DAYS * DAY,
  };
}

/**
 * Ordem em que os anexos e clipes vão sair: primeiro os que vencem antes (pelo prazo); é também a ordem em que saem
 * se a cota encher (os mais antigos primeiro).
 */
export const leavingOrder = (files: StoredFile[]) => files.filter(removable).sort((a, b) => a.expiresAt! - b.expiresAt! || a.createdAt - b.createdAt);

/** Tamanho de um corpo de envio (express.raw): só conta se for mesmo um arquivo binário. */
export const bytesOf = (body: unknown): number => (Buffer.isBuffer(body) ? body.byteLength : 0);

/** Abre espaço para `incoming` bytes novos tirando os mais antigos; se nem assim couber, recusa o envio. */
export function makeRoom(serverId: string, incoming: number) {
  const files = serverFiles(serverId);
  const quota = quotaOf(serverRow(serverId));
  let used = files.reduce((n, f) => n + f.size, 0);
  if (used + incoming <= quota) return;
  for (const f of leavingOrder(files)) {
    if (used + incoming <= quota) break;
    if (!evictable(f)) continue;
    removeStoredFile(f);
    used -= f.size;
  }
  if (used + incoming > quota) {
    fail(413, 'O espaço deste servidor está cheio. Quem administra pode liberar espaço em Configurações do servidor → Armazenamento.');
  }
}

/** O ciclo: tira o que passou do prazo e, se o servidor ainda estiver acima da cota, os mais antigos. */
export function sweepStorage() {
  const now = Date.now();
  const ids = all<{ id: string }>(
    `SELECT DISTINCT s.id FROM servers s WHERE EXISTS (SELECT 1 FROM highlights h WHERE h.server_id = s.id)
        OR EXISTS (SELECT 1 FROM attachments a JOIN messages m ON m.id = a.message_id JOIN channels c ON c.id = m.channel_id WHERE c.server_id = s.id)
        OR EXISTS (SELECT 1 FROM study_files f WHERE f.server_id = s.id)`,
  );
  let removed = 0;
  for (const { id } of ids) {
    const files = serverFiles(id);
    const quota = quotaOf(serverRow(id));
    let used = files.reduce((n, f) => n + f.size, 0);
    for (const f of leavingOrder(files)) {
      const due = f.expiresAt! <= now;
      if (!due && (used <= quota || !evictable(f))) continue;
      removeStoredFile(f);
      used -= f.size;
      removed++;
    }
  }
  if (removed) console.log(`[espaço] ${removed} arquivo(s) saíram (prazo ou cota)`);
}

export function startStorageCycle() {
  ruleStart();
  setTimeout(sweepStorage, Math.min(5 * 60_000, config.storage.sweepMs)).unref();
  setInterval(sweepStorage, config.storage.sweepMs).unref();
}
