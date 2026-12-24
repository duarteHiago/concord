// O que o comando `concord` da VPS (deploy/concord.py) lê do app, pela porta das métricas (127.0.0.1:9464, que não
// passa pelo Caddy nem pela Cloudflare). Mesmo assim pede uma chave: o arquivo data/.console-token, que só o
// root da VPS e o app leem. Sem ela, nada (os bloqueios trazem IPs).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { listBlocks, releaseBlock } from './blocks.ts';
import { config } from './config.ts';
import { get } from './db.ts';

let token: Buffer | null = null;

/** Cria a chave na primeira vez (fica em data/, que sobrevive aos deploys). */
function consoleToken(): Buffer {
  if (token) return token;
  const file = join(dirname(config.dbPath), '.console-token');
  if (!existsSync(file)) writeFileSync(file, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // em alguns sistemas de arquivos não dá; o diretório data/ já é só do app e do root
  }
  token = Buffer.from(readFileSync(file, 'utf8').trim());
  return token;
}

function authorized(req: IncomingMessage) {
  const given = Buffer.from(String(req.headers['x-concord-token'] ?? ''));
  const want = consoleToken();
  return given.length === want.length && timingSafeEqual(given, want);
}

const json = (res: ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));

/** Atende /concord/*; devolve false se o caminho não é dele. */
export function handleConsole(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? '/', 'http://x');
  if (!url.pathname.startsWith('/concord/')) return false;
  if (!authorized(req)) {
    json(res, 401, { error: 'chave do console errada (data/.console-token)' });
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/concord/blocks') {
    json(res, 200, listBlocks({ active: url.searchParams.get('ativos') === '1', limit: Number(url.searchParams.get('limite') ?? 200) }));
    return true;
  }
  const release = /^\/concord\/blocks\/(\d+)\/liberar$/.exec(url.pathname);
  if (req.method === 'POST' && release) {
    json(res, releaseBlock(Number(release[1])) ? 200 : 404, { ok: true });
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/concord/resumo') {
    const day = Date.now() - 86_400_000;
    const count = (sql: string, ...args: number[]) => get<{ n: number }>(sql, ...args)?.n ?? 0;
    json(res, 200, {
      contasNovas24h: count('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', day),
      mensagens24h: count('SELECT COUNT(*) AS n FROM messages WHERE created_at > ?', day),
      servidoresNovos24h: count('SELECT COUNT(*) AS n FROM servers WHERE created_at > ?', day),
      bloqueiosAtivos: listBlocks({ active: true, limit: 2_000 }).length,
      bloqueios24h: count('SELECT COUNT(*) AS n FROM ip_blocks WHERE first_at > ?', day),
    });
    return true;
  }
  json(res, 404, { error: 'não encontrado' });
  return true;
}

/** Cria a chave ao subir o app, para o comando concord já poder ler. */
export function prepareConsole() {
  try {
    consoleToken();
  } catch (err) {
    console.warn(`[console] não deu para criar data/.console-token: ${(err as Error).message}`);
  }
}
