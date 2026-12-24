// Login com Discord (server/src/discord.ts), com um Discord de mentira: cadastro com o perfil de lá (nome, @ e
// foto, só se a pessoa marcar e for maior), o token devolvido ao Discord depois de ler a conta, conectar a uma conta
// já existente (com a confirmação na página) e as regras de desconectar.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { Client, signUp, startServer, type TestServer } from './helpers.ts';

// PNG de 1x1 (o suficiente para passar pela checagem de formato do upload)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const HASH = 'a'.repeat(32);

interface FakeUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  banner: string | null;
}

let discord: Server;
let server: TestServer;
const accounts = new Map<string, FakeUser>();
const revoked: string[] = [];

before(async () => {
  // o "Discord": o código é o próprio id da conta; o token é "tok-<id>"
  discord = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (req.method === 'POST' && url.pathname === '/api/oauth2/token') {
        const code = new URLSearchParams(body).get('code') ?? '';
        return accounts.has(code) ? json(200, { access_token: `tok-${code}`, scope: 'identify' }) : json(400, { error: 'invalid_grant' });
      }
      if (req.method === 'POST' && url.pathname === '/api/oauth2/token/revoke') {
        revoked.push(new URLSearchParams(body).get('token') ?? '');
        return json(200, {});
      }
      if (url.pathname === '/api/users/@me') {
        const user = accounts.get((req.headers.authorization ?? '').replace('Bearer tok-', ''));
        return user ? json(200, user) : json(401, { message: '401: Unauthorized' });
      }
      if (url.pathname.startsWith('/cdn/')) {
        res.writeHead(200, { 'content-type': 'image/png' });
        return res.end(PNG);
      }
      json(404, {});
    });
  });
  await new Promise<void>((r) => discord.listen(0, '127.0.0.1', r));
  const port = (discord.address() as { port: number }).port;
  server = await startServer({
    DISCORD_CLIENT_ID: 'cliente-teste',
    DISCORD_CLIENT_SECRET: 'segredo-teste',
    PUBLIC_URL: 'http://concord.teste',
    DISCORD_AUTH_URL: 'http://discord.teste/oauth2/authorize',
    DISCORD_API_URL: `http://127.0.0.1:${port}/api`,
    DISCORD_CDN_URL: `http://127.0.0.1:${port}/cdn`,
  });
});
after(async () => {
  await server.stop();
  discord.close();
});

/** Uma conta do Discord nova, com @, nome, foto e banner. */
function newAccount(over: Partial<FakeUser> = {}): FakeUser {
  const id = String(100000000000000000n + BigInt(Math.floor(Math.random() * 1e15)));
  const u: FakeUser = { id, username: `dc_${randomBytes(3).toString('hex')}`, global_name: 'Gente do Discord', avatar: HASH, banner: HASH, ...over };
  accounts.set(id, u);
  return u;
}

/** Vai do /start até a volta do Discord (com a conta `id`) e devolve a resposta da volta. */
async function viaDiscord(query: string, id: string) {
  const start = await fetch(`${server.url}/api/auth/discord/start?${query}`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get('location')!);
  assert.equal(to.searchParams.get('scope'), 'identify', 'só pede a identidade, sem e-mail');
  const state = to.searchParams.get('state');
  return fetch(`${server.url}/api/auth/discord/callback?state=${state}&code=${encodeURIComponent(id)}`, { redirect: 'manual' });
}

/** Volta do Discord com uma conta sem dono: devolve o ticket do cadastro. */
async function signupTicket(id: string) {
  const back = await viaDiscord('', id);
  const m = /#discord-signup=(.+)$/.exec(back.headers.get('location') ?? '');
  assert.ok(m, `foi para o cadastro (${back.headers.get('location')})`);
  return m[1];
}

describe('cadastro com Discord', () => {
  it('preenche com o perfil do Discord e traz a foto e o banner quando a pessoa marca', async () => {
    const acc = newAccount();
    const ticket = await signupTicket(acc.id);
    // a devolução vai em segundo plano: dá um tempinho para chegar
    for (let i = 0; i < 50 && !revoked.includes(`tok-${acc.id}`); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(revoked.includes(`tok-${acc.id}`), 'o token do Discord foi devolvido depois de ler a conta');

    const anon = new Client(server.url);
    const peek = await anon.get(`/auth/discord/signup/${ticket}`);
    assert.deepEqual(peek.body.profile, { username: acc.username, displayName: 'Gente do Discord', avatar: true, banner: true });
    assert.ok(!JSON.stringify(peek.body).includes('/cdn/'), 'o link da foto no Discord não sai do servidor');

    const res = await anon.post('/auth/discord/signup', { ticket, username: acc.username, displayName: 'Gente do Discord', birthDate: '1990-05-10', copyPhotos: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.user.avatarUrl ?? '', /^\/uploads\/avatars\//);
    assert.equal(res.body.user.discordLinked, true);

    // da próxima vez, entra direto
    const again = await viaDiscord('', acc.id);
    assert.match(again.headers.get('location') ?? '', /^\/#discord-token=/);
  });

  it('sem marcar, não traz foto nenhuma', async () => {
    const acc = newAccount();
    const ticket = await signupTicket(acc.id);
    const res = await new Client(server.url).post('/auth/discord/signup', { ticket, username: acc.username, birthDate: '1990-05-10' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.user.avatarUrl ?? null, null);
  });

  it('menor de 18 não traz a foto, mesmo marcando (escolhe na galeria, como em qualquer envio)', async () => {
    const acc = newAccount();
    const ticket = await signupTicket(acc.id);
    const res = await new Client(server.url).post('/auth/discord/signup', { ticket, username: acc.username, birthDate: '2009-11-01', copyPhotos: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.user.avatarUrl ?? null, null);
  });

  it('não sugere um @ que já tem dono', async () => {
    const taken = await signUp(server, 'ocupado');
    const acc = newAccount({ username: taken.username });
    const ticket = await signupTicket(acc.id);
    assert.equal((await new Client(server.url).get(`/auth/discord/signup/${ticket}`)).body.profile.username, null);
  });

  it('o ticket do Discord não serve no cadastro do Google', async () => {
    const acc = newAccount();
    const ticket = await signupTicket(acc.id);
    const res = await new Client(server.url).post('/auth/google/signup', { ticket, username: `x_${randomBytes(3).toString('hex')}`, birthDate: '1990-05-10' });
    assert.equal(res.status, 400);
    // e continua valendo no Discord
    assert.equal((await new Client(server.url).get(`/auth/discord/signup/${ticket}`)).status, 200);
  });

  it('código que o Discord recusa volta com erro, sem criar nada', async () => {
    const start = await fetch(`${server.url}/api/auth/discord/start`, { redirect: 'manual' });
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const back = await fetch(`${server.url}/api/auth/discord/callback?state=${state}&code=inventado`, { redirect: 'manual' });
    assert.match(back.headers.get('location') ?? '', /#discord-error=/);
  });
});

describe('conectar o Discord a uma conta', () => {
  async function link(c: Client, id: string) {
    const { ticket } = (await c.post('/me/discord/link-ticket')).body;
    const page = await viaDiscord(`link=${ticket}`, id);
    const html = await page.text();
    assert.ok(html.includes(`@${c.username}`), 'a página mostra para qual conta vai');
    const nonce = /name="nonce" value="([^"]+)"/.exec(html)![1];
    return fetch(`${server.url}/api/auth/discord/link-confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `nonce=${encodeURIComponent(nonce)}`,
      redirect: 'manual',
    });
  }

  it('só liga depois de confirmar, e uma conta do Discord vale para uma conta do Concord só', async () => {
    const a = await signUp(server, 'dclink');
    const acc = newAccount();
    assert.equal((await a.get('/me')).body.discordLinked, false);
    const confirmed = await link(a, acc.id);
    assert.equal(confirmed.headers.get('location'), '/#discord-linked=1');
    assert.equal((await a.get('/me')).body.discordLinked, true);

    const b = await signUp(server, 'dclink2');
    const { ticket } = (await b.post('/me/discord/link-ticket')).body;
    const back = await viaDiscord(`link=${ticket}`, acc.id);
    assert.match(decodeURIComponent(back.headers.get('location') ?? ''), /já está ligada a outra conta do Concord/);
  });

  it('com senha, desconecta; só com o Discord, pede uma senha antes', async () => {
    const a = await signUp(server, 'dcunlink');
    await link(a, newAccount().id);
    const off = await a.del('/me/discord');
    assert.equal(off.status, 200);
    assert.equal(off.body.discordLinked, false);

    const acc = newAccount();
    const ticket = await signupTicket(acc.id);
    const created = await new Client(server.url).post('/auth/discord/signup', { ticket, username: acc.username, birthDate: '1990-05-10' });
    const only = new Client(server.url);
    only.token = created.body.token;
    assert.equal((await only.del('/me/discord')).status, 400);
  });
});

describe('conta que já existe', () => {
  /** Conecta pela página de confirmar (com campos a mais no formulário, se quiser). Volta a página e a resposta. */
  async function connect(c: Client, id: string, form = '') {
    const { ticket } = (await c.post('/me/discord/link-ticket')).body;
    const page = await viaDiscord(`link=${ticket}`, id);
    if (page.status === 302) return { html: '', res: page };
    const html = await page.text();
    const nonce = /name="nonce" value="([^"]+)"/.exec(html)![1];
    const res = await fetch(`${server.url}/api/auth/discord/link-confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `nonce=${encodeURIComponent(nonce)}${form}`,
      redirect: 'manual',
    });
    return { html, res };
  }

  it('"Já tenho conta" sem senha: entra de outro jeito e liga o Discord que esperava', async () => {
    const acc = newAccount();
    const ticket = await signupTicket(acc.id);
    const c = await signUp(server, 'dc_google');
    const res = await c.post('/me/discord/link-signup', { ticket });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.discordLinked, true);
    assert.equal((await c.post('/me/discord/link-signup', { ticket })).status, 400, 'o pedido vale uma vez');
    assert.match((await viaDiscord('', acc.id)).headers.get('location') ?? '', /^\/#discord-token=/);
  });

  it('ao conectar, a foto e o banner do Discord vêm só se a pessoa marcar', async () => {
    const plain = await signUp(server, 'dc_semfoto');
    const r = await connect(plain, newAccount().id);
    assert.match(r.html, /name="photos"/, 'a página oferece a foto');
    assert.equal((await plain.get('/me')).body.avatarUrl ?? null, null);

    const withPhotos = await signUp(server, 'dc_comfoto');
    await connect(withPhotos, newAccount().id, '&photos=1');
    const me = (await withPhotos.get('/me')).body;
    assert.match(me.avatarUrl ?? '', /^\/uploads\/avatars\//);
    assert.match(me.bannerUrl ?? '', /^\/uploads\/banners\//);
  });

  it('menor de 18 não vê a opção da foto', async () => {
    const kid = await signUp(server, 'dc_menor', '2011-03-03');
    assert.doesNotMatch((await connect(kid, newAccount().id)).html, /name="photos"/);
  });

  it('trocar de conta do Discord pede para desconectar antes; voltar com a mesma não pede nada', async () => {
    const a = await signUp(server, 'dc_troca');
    const acc = newAccount();
    await connect(a, acc.id);
    const same = await connect(a, acc.id);
    assert.equal(same.res.headers.get('location'), '/#discord-linked=1');
    const other = await connect(a, newAccount().id);
    assert.match(decodeURIComponent(other.res.headers.get('location') ?? ''), /Desconecte a atual/);
  });
});
