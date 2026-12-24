// Webhooks de entrada: outro app (Grafana, Uptime Kuma, um script) manda mensagem num canal por um endereço
// secreto, sem login: POST /api/webhooks/:id/:token.
//
// O corpo segue o formato de webhook do Discord (content, username, embeds e arquivos em multipart), para as
// ferramentas que já falam com o Discord funcionarem sem adaptação. Em /slack, o formato do Slack (text e
// attachments). Imagem por link externo (embeds[].image, avatar_url) é ignorada de propósito: o app de quem lê
// buscaria o endereço e entregaria o IP da pessoa a um site qualquer. Imagem entra como arquivo.
//
// Cada webhook tem uma conta escondida (users.is_webhook = 1) que assina as mensagens: não é membro de nada,
// não tem senha que alguém saiba nem token de bot. Só o hash do token fica no banco.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { P, has } from '../../shared/permissions.ts';
import { channelPermissions, getChannel, requireChannelPerm } from './access.ts';
import { config } from './config.ts';
import { all, get, run, tx, type ChannelRow, type MessageRow, type UserRow } from './db.ts';
import { setStatus, threadRoot } from './threads.ts';
import { fail, humansOnly, optStr, str, uid } from './http.ts';
import { limitKeyHash, noteBlock, registerLimit } from './blocks.ts';
import { clientIp, limiter } from './recovery.ts';
import { removeUpload, saveImage } from './uploads.ts';
import { audit, change, userName } from './audit.ts';
import { isKidsServer } from './kids.ts';

export interface WebhookFile {
  name: string;
  buf: Buffer;
}

/** Cartão de uma mensagem de webhook (o "embed" do Discord, ou o "attachment" do Slack). */
export interface WebhookEmbed {
  title?: string;
  url?: string;
  description?: string;
  /** cor da faixa lateral, 0xRRGGBB */
  color?: number;
  author?: string;
  fields?: { name: string; value: string; inline: boolean }[];
  footer?: string;
  /** em ms */
  timestamp?: number;
}

/** O que vai em messages.data numa mensagem de webhook. */
export interface WebhookMessageData {
  webhook: { name?: string };
  embeds?: WebhookEmbed[];
}

interface WebhookRow {
  id: string;
  channel_id: string;
  user_id: string;
  creator_id: string | null;
  token_hash: string;
  created_at: number;
  last_used_at: number | null;
}

interface Deliver {
  deliver: (
    channel: ChannelRow,
    authorId: string,
    content: string,
    files: WebhookFile[],
    data: WebhookMessageData | null,
    root?: MessageRow | null,
  ) => Promise<{ id: string }>;
}

const MAX_CONTENT = 2000;
const MAX_EMBEDS = 10;
const MAX_FIELDS = 25;
const MAX_FILES = 10;
/** soma do texto de todos os cartões de uma mensagem (o mesmo teto do Discord) */
const MAX_EMBED_TOTAL = 6000;
const MAX_PER_CHANNEL = 10;

const hashToken = (token: string) => createHash('sha256').update(token).digest();
const newToken = () => `wh_${randomBytes(32).toString('base64url')}`;

// ------------------------------------------------------------------ o que chega

const clip = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined;
  const s = String(v).trim();
  return s ? s.slice(0, max) : undefined;
};

/** Só http(s): nada de javascript:, data: e afins virando link clicável. */
const safeUrl = (v: unknown): string | undefined => {
  const s = clip(v, 2000);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
};

const SLACK_COLORS: Record<string, number> = { good: 0x2eb67d, warning: 0xecb22e, danger: 0xe01e5a };

function parseColor(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffff) return v;
  if (typeof v !== 'string') return undefined;
  if (SLACK_COLORS[v]) return SLACK_COLORS[v];
  const hex = /^#?([0-9a-f]{6})$/i.exec(v.trim());
  return hex ? parseInt(hex[1], 16) : undefined;
}

function parseTimestamp(v: unknown): number | undefined {
  // ISO (Discord) ou segundos desde 1970 (Slack, "ts")
  const ms = typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) ? Number(v) * 1000 : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : undefined;
}

/** Recorta os cartões dentro dos limites; o que não couber no total fica de fora. */
function finishEmbeds(list: WebhookEmbed[]): WebhookEmbed[] {
  let budget = MAX_EMBED_TOTAL;
  const take = (s: string | undefined) => {
    if (!s || budget <= 0) return undefined;
    const out = s.slice(0, budget);
    budget -= out.length;
    return out;
  };
  const out: WebhookEmbed[] = [];
  for (const e of list.slice(0, MAX_EMBEDS)) {
    const embed: WebhookEmbed = {
      title: take(e.title),
      url: e.url,
      description: take(e.description),
      color: e.color,
      author: take(e.author),
      fields: e.fields
        ?.slice(0, MAX_FIELDS)
        .map((f) => ({ name: take(f.name) ?? '', value: take(f.value) ?? '', inline: f.inline }))
        .filter((f) => f.name || f.value),
      footer: take(e.footer),
      timestamp: e.timestamp,
    };
    if (!embed.fields?.length) delete embed.fields;
    for (const k of Object.keys(embed) as (keyof WebhookEmbed)[]) if (embed[k] === undefined) delete embed[k];
    if (embed.title || embed.description || embed.fields || embed.author || embed.footer) out.push(embed);
  }
  return out;
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Formato do Discord. */
function fromDiscord(body: Record<string, unknown>) {
  const embeds = asArray(body.embeds).map((raw): WebhookEmbed => {
    const e = obj(raw);
    return {
      title: clip(e.title, 256),
      url: safeUrl(e.url),
      description: clip(e.description, 4096),
      color: parseColor(e.color),
      author: clip(obj(e.author).name, 256),
      fields: asArray(e.fields).map((f) => ({ name: clip(obj(f).name, 256) ?? '', value: clip(obj(f).value, 1024) ?? '', inline: obj(f).inline === true })),
      footer: clip(obj(e.footer).text, 2048),
      timestamp: parseTimestamp(e.timestamp),
    };
  });
  return { content: clip(body.content, MAX_CONTENT) ?? '', name: clip(body.username, 80), embeds: finishEmbeds(embeds) };
}

/** O "mrkdwn" do Slack: <url|texto> vira "texto (url)"; <!here>/<!channel> não avisam ninguém aqui. */
function slackText(v: unknown, max: number): string | undefined {
  const s = clip(v, max * 2);
  if (!s) return undefined;
  return s
    .replace(/<((?:https?|mailto):[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<((?:https?|mailto):[^>]+)>/g, '$1')
    .replace(/<!(here|channel|everyone)>/g, '@$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .slice(0, max);
}

/** Formato do Slack (incoming webhook): text e attachments. Os "blocks" ficam de fora (o text é o resumo). */
function fromSlack(body: Record<string, unknown>) {
  const embeds = asArray(body.attachments).map((raw): WebhookEmbed => {
    const a = obj(raw);
    const description = [slackText(a.pretext, 1000), slackText(a.text ?? a.fallback, 4096)].filter(Boolean).join('\n');
    return {
      title: slackText(a.title, 256),
      url: safeUrl(a.title_link),
      description: description || undefined,
      color: parseColor(a.color),
      author: slackText(a.author_name, 256),
      fields: asArray(a.fields).map((f) => ({ name: slackText(obj(f).title, 256) ?? '', value: slackText(obj(f).value, 1024) ?? '', inline: obj(f).short === true })),
      footer: slackText(a.footer, 2048),
      timestamp: parseTimestamp(a.ts),
    };
  });
  return { content: slackText(body.text, MAX_CONTENT) ?? '', name: clip(body.username, 80), embeds: finishEmbeds(embeds) };
}

/** Corpo do pedido: JSON, ou multipart (payload_json + arquivos, como no Discord). */
async function readBody(req: Request): Promise<{ body: Record<string, unknown>; files: WebhookFile[] }> {
  if (!req.is('multipart/form-data')) return { body: obj(req.body), files: [] };
  if (!Buffer.isBuffer(req.body)) fail(400, 'Corpo inválido');
  let form: FormData;
  try {
    form = await new globalThis.Request('http://webhook.local/', {
      method: 'POST',
      headers: { 'content-type': String(req.headers['content-type']) },
      body: new Uint8Array(req.body as Buffer),
    }).formData();
  } catch {
    return fail(400, 'Formulário inválido');
  }
  let body: Record<string, unknown> = {};
  const files: WebhookFile[] = [];
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') {
      if (key === 'payload_json') {
        try {
          body = { ...obj(JSON.parse(value)), ...body };
        } catch {
          fail(400, 'payload_json inválido');
        }
      } else if (key === 'content' || key === 'username') {
        body[key] = value;
      }
    } else {
      if (files.length >= MAX_FILES) fail(400, `Até ${MAX_FILES} arquivos por mensagem`);
      files.push({ name: value.name || 'arquivo', buf: Buffer.from(await value.arrayBuffer()) });
    }
  }
  return { body, files };
}

// ------------------------------------------------------------------ rotas sem login

// token errado: depois de muitas tentativas do mesmo endereço, ele espera (ninguém adivinha 256 bits, mas não
// deixamos tentar à vontade). Token CERTO passa mesmo com o IP bloqueado: senão alguém na mesma saída de rede
// (Grafana Cloud, um NAT de empresa) derrubaria os alertas de todo mundo de lá errando de propósito.
const badTokens = limiter(30, 10 * 60_000, { name: 'webhook-bad-token' });
const blockedIps = new Map<string, number>();
// liberar no comando concord (blocks.ts) também tira o endereço desta espera
registerLimit('webhook-bad-token', (hash) => {
  for (const ip of blockedIps.keys()) if (limitKeyHash('webhook-bad-token', ip) === hash) blockedIps.delete(ip);
});
// por webhook: 30 mensagens por minuto (o mesmo do Discord), para um alerta em loop não afogar o canal
const perWebhook = limiter(30, 60_000, { name: 'webhook-rate' });
// e 60 arquivos por hora: sem isso, quem tem o endereço encheria o disco (30/min x 25 MB)
const filesPerWebhook = limiter(60, 60 * 60_000, { name: 'webhook-files' });

function findWebhook(req: Request<{ id: string; token: string }>): WebhookRow {
  const hook = get<WebhookRow>('SELECT * FROM webhooks WHERE id = ?', String(req.params.id).slice(0, 64));
  const given = hashToken(String(req.params.token));
  if (hook && timingSafeEqual(Buffer.from(hook.token_hash, 'hex'), given)) return hook;
  // sem IP conhecido (atrás de um proxy sem o IP real) não bloqueia: viraria um bloqueio de todo mundo
  const ip = clientIp(req);
  if (ip) {
    const now = Date.now();
    const until = blockedIps.get(ip) ?? 0;
    if (until > now) {
      noteBlock('webhook-bad-token', ip, until);
      fail(429, 'Muitas tentativas com token inválido. Espere alguns minutos.');
    }
    if (!badTokens(ip)) {
      for (const [k, until] of blockedIps) if (until <= now) blockedIps.delete(k);
      blockedIps.set(ip, now + 10 * 60_000);
    }
  }
  return fail(404, 'Webhook não encontrado');
}

/** Nome que aparece como autor: sem quebra de linha, caracteres invisíveis nem inversão de direção do texto. */
const invisible = (c: number) =>
  c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff;

export const cleanName = (s: string | undefined) =>
  [...(s?.replace(/\s+/g, ' ') ?? '')]
    .filter((ch) => !invisible(ch.codePointAt(0)!))
    .join('')
    .trim() || undefined;

const multipartBody = express.raw({ type: 'multipart/form-data', limit: '25mb' });

export function registerPublicWebhookRoutes(api: Router, deps: Deliver) {
  // ferramentas costumam testar o endereço com um GET antes de salvar
  api.get('/webhooks/:id/:token', (req, res) => {
    const hook = findWebhook(req);
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', hook.user_id)!;
    const channel = getChannel(hook.channel_id);
    res.json({ id: hook.id, name: user.display_name, channel_id: channel.id, server_id: channel.server_id });
  });

  // token e limite conferidos antes de ler o arquivo: endereço inventado não faz o servidor receber 25 MB
  const gate = (req: Request<{ id: string; token: string }>, res: Response, next: NextFunction) => {
    const hook = findWebhook(req);
    if (!perWebhook(hook.id)) {
      res.setHeader('Retry-After', '60');
      fail(429, 'Muitas mensagens deste webhook. Espere um minuto.');
    }
    res.locals.webhook = hook;
    next();
  };

  async function post(req: Request<{ id: string; token: string }>, res: Response, format: 'discord' | 'slack') {
    const hook = res.locals.webhook as WebhookRow;
    const { body, files } = await readBody(req);
    const parsed = format === 'slack' ? fromSlack(body) : fromDiscord(body);
    const { content, embeds } = parsed;
    const name = cleanName(parsed.name);
    const channel = getChannel(hook.channel_id);
    // thread: ?thread_id= (como no Discord) ou thread_id no corpo = a mensagem que abriu a thread, neste canal.
    // thread_status "resolved"/"open" muda o status dela (dá para mandar só o status, sem mensagem).
    const rawThread = (typeof req.query.thread_id === 'string' ? req.query.thread_id : undefined) ?? body.thread_id;
    const root = rawThread ? threadRoot(rawThread, channel.id) : null;
    const status = body.thread_status;
    if (status !== undefined && status !== 'resolved' && status !== 'open') fail(400, 'thread_status deve ser "resolved" ou "open"');
    if (status && !root) fail(400, 'thread_status precisa de thread_id');
    const empty = !content && embeds.length === 0 && files.length === 0;
    if (empty && !status) fail(400, 'Mensagem vazia: mande content, embeds ou um arquivo');
    for (let i = 0; i < files.length; i++) {
      if (!filesPerWebhook(hook.id)) fail(429, 'Muitos arquivos deste webhook na última hora. Mande só o texto ou espere.');
    }
    const data: WebhookMessageData = { webhook: name ? { name } : {} };
    if (embeds.length) data.embeds = embeds;
    const msg = empty ? null : await deps.deliver(channel, hook.user_id, content, files, data, root);
    if (status && root) await setStatus(root, status as 'resolved' | 'open', null);
    run('UPDATE webhooks SET last_used_at = ? WHERE id = ?', Date.now(), hook.id);
    if (format === 'slack') return void res.type('text/plain').send('ok');
    // como no Discord: sem ?wait=true, responde 204 sem corpo
    if (req.query.wait === 'true') return void res.json({ id: msg?.id ?? null, channel_id: channel.id, content, thread_id: root?.id ?? null });
    res.status(204).end();
  }

  api.post('/webhooks/:id/:token', gate, multipartBody, (req, res) => post(req, res, 'discord'));
  api.post('/webhooks/:id/:token/slack', gate, (req, res) => post(req, res, 'slack'));
}

// ------------------------------------------------------------------ gestão (quem gerencia o canal)

function webhookJson(hook: WebhookRow) {
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', hook.user_id)!;
  const creator = hook.creator_id ? get<UserRow>('SELECT * FROM users WHERE id = ?', hook.creator_id) : undefined;
  return {
    id: hook.id,
    channelId: hook.channel_id,
    name: user.display_name,
    avatarUrl: user.avatar_url,
    avatarColor: user.avatar_color,
    createdAt: hook.created_at,
    lastUsedAt: hook.last_used_at,
    creator: creator ? { id: creator.id, displayName: creator.display_name } : null,
  };
}

/** Endereço completo do webhook (o token só existe aqui, na hora de criar ou trocar). */
function webhookUrl(req: Request, id: string, token: string) {
  const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
  return `${base}/api/webhooks/${id}/${token}`;
}

function requireWebhook(channelId: string, webhookId: string, me: string) {
  const channel = requireChannelPerm(channelId, me, P.MANAGE_CHANNELS);
  const hook = get<WebhookRow>('SELECT * FROM webhooks WHERE id = ? AND channel_id = ?', webhookId, channel.id) ?? fail(404, 'Webhook não encontrado');
  return { channel, hook };
}

const AVATAR_COLORS = ['#5865f2', '#3ba55c', '#faa61a', '#ed4245', '#eb459e', '#00a8fc'];

// foto do webhook: o mesmo limite da foto de perfil e dos bots
const avatarBody = express.raw({ type: () => true, limit: '9mb' });

// criar/apagar em sequência deixaria contas escondidas acumulando: um teto por pessoa
const createsPerUser = limiter(20, 60 * 60_000, { name: 'webhook-create' });

export function registerWebhookRoutes(api: Router) {
  api.get('/channels/:id/webhooks', humansOnly, (req, res) => {
    const channel = requireChannelPerm(req.params.id, uid(res), P.MANAGE_CHANNELS);
    res.json(all<WebhookRow>('SELECT * FROM webhooks WHERE channel_id = ? ORDER BY created_at', channel.id).map(webhookJson));
  });

  api.post('/channels/:id/webhooks', humansOnly, async (req, res) => {
    const me = uid(res);
    const channel = requireChannelPerm(req.params.id, me, P.MANAGE_CHANNELS);
    if (channel.type === 'forum') fail(400, 'Fóruns não recebem webhooks');
    // servidor baixinho: quem tem o link do webhook falaria com os adolescentes sem conta e sem idade
    if (isKidsServer(channel.server_id)) fail(403, 'Nos servidores só para adolescentes não dá para criar webhooks.');
    // o webhook escreve no canal: quem não pode escrever ali (ex.: #anúncios só leitura) não cria um para escrever por ele
    if (!has(channelPermissions(channel, me), P.SEND_MESSAGES)) fail(403, 'Você precisa poder mandar mensagens neste canal para criar um webhook');
    const name = cleanName(str(req.body?.name, 'nome', 1, 32)) ?? fail(400, 'Nome inválido');
    if (!createsPerUser(me)) fail(429, 'Você criou muitos webhooks agora há pouco. Espere um pouco.');
    const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM webhooks WHERE channel_id = ?', channel.id)!.n;
    if (count >= MAX_PER_CHANNEL) fail(400, `Até ${MAX_PER_CHANNEL} webhooks por canal`);
    const id = randomUUID();
    const userId = randomUUID();
    const token = newToken();
    // ninguém entra com essa conta: a senha é aleatória e descartada, e ela não tem token de bot
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    tx(() => {
      run(
        `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_bot, is_webhook)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1)`,
        userId,
        `webhook_${randomBytes(6).toString('hex')}`,
        name,
        passwordHash,
        AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
        Date.now(),
      );
      run(
        'INSERT INTO webhooks (id, channel_id, user_id, creator_id, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        channel.id,
        userId,
        me,
        hashToken(token).toString('hex'),
        Date.now(),
      );
    });
    audit(channel.server_id, me, 'webhook_create', { target: { type: 'webhook', id, name }, changes: change('Canal', null, `#${channel.name}`) });
    res.json({ webhook: webhookJson(get<WebhookRow>('SELECT * FROM webhooks WHERE id = ?', id)!), url: webhookUrl(req, id, token) });
  });

  api.patch('/channels/:id/webhooks/:wid', humansOnly, (req, res) => {
    const { channel, hook } = requireWebhook(req.params.id, req.params.wid, uid(res));
    const name = cleanName(optStr(req.body?.name, 'nome', 1, 32));
    const before = userName(hook.user_id);
    if (name) run('UPDATE users SET display_name = ? WHERE id = ?', name, hook.user_id);
    audit(channel.server_id, uid(res), 'webhook_update', {
      target: { type: 'webhook', id: hook.id, name: name || before },
      changes: change('Nome', before, name || before),
      ifChanged: true,
    });
    res.json(webhookJson(hook));
  });

  api.post('/channels/:id/webhooks/:wid/avatar', humansOnly, avatarBody, (req, res) => {
    const { channel, hook } = requireWebhook(String(req.params.id), String(req.params.wid), uid(res));
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', hook.user_id)!;
    const url = saveImage('avatars', user.id, req.body);
    run('UPDATE users SET avatar_url = ? WHERE id = ?', url, user.id);
    removeUpload(user.avatar_url);
    audit(channel.server_id, uid(res), 'webhook_update', { target: { type: 'webhook', id: hook.id, name: user.display_name }, changes: change('Foto', null, 'nova') });
    res.json(webhookJson(hook));
  });

  // token vazou: troca, e o endereço antigo para de funcionar na hora
  api.post('/channels/:id/webhooks/:wid/token', humansOnly, (req, res) => {
    const { channel, hook } = requireWebhook(req.params.id, req.params.wid, uid(res));
    const token = newToken();
    run('UPDATE webhooks SET token_hash = ? WHERE id = ?', hashToken(token).toString('hex'), hook.id);
    audit(channel.server_id, uid(res), 'webhook_update', { target: { type: 'webhook', id: hook.id, name: userName(hook.user_id) }, changes: change('Endereço', null, 'trocado (o antigo parou de funcionar)') });
    res.json({ webhook: webhookJson(hook), url: webhookUrl(req, hook.id, token) });
  });

  // as mensagens que ele já mandou ficam (a conta que as assina continua existindo); sem mensagem nenhuma,
  // a conta sai junto
  api.delete('/channels/:id/webhooks/:wid', humansOnly, (req, res) => {
    const { channel, hook } = requireWebhook(req.params.id, req.params.wid, uid(res));
    const user = get<UserRow>('SELECT * FROM users WHERE id = ?', hook.user_id);
    audit(channel.server_id, uid(res), 'webhook_delete', { target: { type: 'webhook', id: hook.id, name: user?.display_name ?? null }, changes: change('Canal', null, `#${channel.name}`) });
    const used = !!get('SELECT 1 FROM messages WHERE author_id = ? LIMIT 1', hook.user_id);
    tx(() => {
      run('DELETE FROM webhooks WHERE id = ?', hook.id);
      if (!used) run('DELETE FROM users WHERE id = ? AND is_webhook = 1', hook.user_id);
    });
    if (!used) removeUpload(user?.avatar_url);
    res.json({ ok: true });
  });
}
