// Trazer um servidor do Discord (server/src/discordImport.ts) e os cargos na chegada (server/src/discordRoles.ts),
// com um Discord de mentira: a leitura pelo bot, a prévia que avisa quando o servidor já foi trazido, a montagem, o
// aviso que o bot posta antes de sair, os cargos de quem entra pelo convite (e de quem já estava, pela faixa), o
// "X de Y já chegaram", o selo "veio do Discord" e o "Já tenho conta" de quem entra sem senha.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { Client, signUp, startServer, type TestServer } from './helpers.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const HASH = 'b'.repeat(32);

// o servidor do Discord: @everyone, um cargo comum e um de moderação (expulsar = manda no servidor)
const GUILD = '900000000000000001';
const VETERANO = '900000000000000010';
const MODERADOR = '900000000000000011';
const CATEGORIA = '900000000000000020';
const GERAL = '900000000000000021';
const VOZ = '900000000000000022';
const guild = {
  id: GUILD,
  name: 'Toca de Teste',
  description: 'um servidor de mentira',
  icon: HASH,
  approximate_member_count: 42,
  afk_channel_id: null,
  afk_timeout: 300,
  roles: [
    { id: GUILD, name: '@everyone', color: 0, hoist: false, position: 0, permissions: String((1 << 1) | (1 << 10) | (1 << 11) | (1 << 20) | (1 << 21) | (1 << 26)), managed: false },
    { id: VETERANO, name: 'Veterano', color: 0x2ecc71, hoist: true, position: 1, permissions: '0', managed: false },
    { id: MODERADOR, name: 'Moderador', color: 0xe74c3c, hoist: true, position: 2, permissions: String(1 << 1), managed: false },
  ],
  emojis: [],
};
const channels = [
  { id: CATEGORIA, type: 4, name: 'Conversa', position: 0, parent_id: null, permission_overwrites: [] },
  { id: GERAL, type: 0, name: 'geral', position: 0, parent_id: CATEGORIA, permission_overwrites: [] },
  { id: VOZ, type: 2, name: 'Sala', position: 1, parent_id: CATEGORIA, permission_overwrites: [] },
];

// outro servidor do Discord, para os testes do dono (a cópia do dono bloqueia as outras)
const GUILD2 = '900000000000000002';
const DONO2 = '300000000000000001';
const guild2 = {
  ...guild,
  id: GUILD2,
  name: 'Clube do Dono',
  owner_id: DONO2,
  roles: [{ ...guild.roles[0], id: GUILD2 }, ...guild.roles.slice(1)],
};
const guilds: Record<string, typeof guild2 | typeof guild> = { [GUILD]: guild, [GUILD2]: guild2 };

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
/** cargos de cada conta no servidor do Discord (quem não está aqui não é membro de lá) */
const members = new Map<string, { roles: string[]; nick: string | null }>();
const posted: { channel: string; body: { content: string; allowed_mentions: { parse: string[] } } }[] = [];
const left: string[] = [];
const scopes: string[] = [];

before(async () => {
  discord = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      const auth = req.headers.authorization ?? '';
      if (req.method === 'POST' && url.pathname === '/api/oauth2/token') {
        const code = new URLSearchParams(body).get('code') ?? '';
        // o bot: o código "bot:<servidor>:<quem autorizou>" devolve o servidor onde ele entrou e um token de quem autorizou
        const bot = /^bot:(\d+):(\d*)$/.exec(code);
        if (bot) return json(200, { access_token: `tok-${bot[2] || 'ninguem'}`, scope: 'bot identify', guild: { id: bot[1] } });
        return accounts.has(code) ? json(200, { access_token: `tok-${code}`, scope: 'identify' }) : json(400, { error: 'invalid_grant' });
      }
      if (req.method === 'POST' && url.pathname === '/api/oauth2/token/revoke') return json(200, {});
      if (url.pathname === '/api/users/@me') {
        const id = auth.replace('Bearer tok-', '');
        const user = accounts.get(id) ?? (id === DONO2 ? { id: DONO2, username: 'dono2', global_name: null, avatar: null, banner: null } : undefined);
        return user ? json(200, user) : json(401, {});
      }
      if (url.pathname === `/api/users/@me/guilds/${GUILD}/member`) {
        const m = members.get(auth.replace('Bearer tok-', ''));
        return m ? json(200, m) : json(404, { message: 'Unknown Guild' });
      }
      const g = /^\/api\/guilds\/(\d+)(\/channels)?$/.exec(url.pathname);
      if (g && guilds[g[1]] && auth.startsWith('Bot ')) return json(200, g[2] ? channels : guilds[g[1]]);
      if (req.method === 'POST' && url.pathname.startsWith('/api/channels/')) {
        posted.push({ channel: url.pathname.split('/')[3], body: JSON.parse(body) });
        return json(200, { id: '1' });
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/api/users/@me/guilds/')) {
        left.push(url.pathname.split('/').pop()!);
        res.writeHead(204).end();
        return;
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
    DISCORD_BOT_TOKEN: 'bot-teste',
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

function newAccount(roles?: string[], nick: string | null = null): FakeUser {
  const id = String(100000000000000000n + BigInt(Math.floor(Math.random() * 1e15)));
  const u: FakeUser = { id, username: `dc_${randomBytes(3).toString('hex')}`, global_name: 'Gente do Discord', avatar: HASH, banner: HASH };
  accounts.set(id, u);
  if (roles) members.set(id, { roles, nick });
  return u;
}

/** O dono autoriza o bot e volta com a prévia (o id dela). */
async function previewId(owner: Client, guildId = GUILD, authorizer = '') {
  const { url } = (await owner.post('/discord/import/start')).body;
  assert.equal(new URL(url).searchParams.get('scope'), 'bot identify');
  const state = new URL(url).searchParams.get('state');
  const back = await fetch(`${server.url}/api/discord/import/callback?state=${state}&code=bot:${guildId}:${authorizer}`, { redirect: 'manual' });
  const m = /#discord-import=(.+)$/.exec(back.headers.get('location') ?? '');
  assert.ok(m, `voltou com a prévia (${back.headers.get('location')})`);
  return decodeURIComponent(m[1]);
}

/** Traz o servidor de mentira inteiro e devolve o resultado da montagem. */
async function importAs(owner: Client, guildId = GUILD, authorizer = '') {
  const id = await previewId(owner, guildId, authorizer);
  const res = await owner.post(`/discord/import/${id}`, {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as { server: { id: string }; invite: string; announce: { id: string; channels: { id: string; name: string }[] } | null };
}

/** Vai do /start até a volta do Discord com a conta `id`. */
async function viaDiscord(query: string, id: string) {
  const start = await fetch(`${server.url}/api/auth/discord/start?${query}`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get('location')!);
  scopes.push(to.searchParams.get('scope') ?? '');
  return fetch(`${server.url}/api/auth/discord/callback?state=${to.searchParams.get('state')}&code=${encodeURIComponent(id)}`, { redirect: 'manual' });
}

/** Cadastro novo pelo Discord a partir do convite (lê os cargos de lá). */
async function signupFromInvite(invite: string, acc: FakeUser) {
  const back = await viaDiscord(`invite=${invite}`, acc.id);
  const ticket = /#discord-signup=(.+)$/.exec(back.headers.get('location') ?? '')![1];
  const res = await new Client(server.url).post('/auth/discord/signup', { ticket, username: acc.username, birthDate: '1990-05-10' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const c = new Client(server.url);
  c.token = res.body.token;
  return c;
}

/** Conecta o Discord a uma conta logada, passando pela página de confirmar. */
async function linkDiscord(c: Client, acc: FakeUser, extra = '', form = '') {
  const { ticket } = (await c.post('/me/discord/link-ticket')).body;
  const page = await viaDiscord(`link=${ticket}${extra}`, acc.id);
  if (page.status === 302) return page; // já era dessa conta: volta direto
  const html = await page.text();
  const nonce = /name="nonce" value="([^"]+)"/.exec(html)![1];
  return Object.assign(
    await fetch(`${server.url}/api/auth/discord/link-confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `nonce=${encodeURIComponent(nonce)}${form}`,
      redirect: 'manual',
    }),
    { html },
  );
}

describe('trazer o servidor do Discord', () => {
  it('monta cargos e canais, conta o dono como chegado e não deixa usar a prévia duas vezes', async () => {
    const owner = await signUp(server, 'imp_dono');
    const id = await previewId(owner);
    const preview = (await owner.get(`/discord/import/${id}`)).body;
    assert.equal(preview.name, 'Toca de Teste');
    assert.deepEqual(preview.existing, []);
    assert.equal(preview.roles.find((r: { name: string }) => r.name === 'Moderador').risky, true);
    assert.match(preview.iconData, /^data:image\/png;base64,/);
    assert.equal(preview.byOwner, false);
    assert.equal(preview.authorizerId, undefined, 'quem autorizou não sai do servidor');
    assert.ok(preview.lost.some((l: string) => /@everyone tinha poderes de moderação/.test(l)));

    const done = await owner.post(`/discord/import/${id}`, {});
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal((await owner.post(`/discord/import/${id}`, {})).status, 404, 'a prévia vale uma vez só');

    const detail = (await owner.get(`/servers/${done.body.server.id}`)).body;
    assert.ok(detail.server.fromDiscord);
    assert.deepEqual(detail.roles.map((r: { name: string }) => r.name).filter((n: string) => n !== '@everyone').sort(), ['Moderador', 'Veterano']);
    assert.ok(detail.channels.some((c: { name: string }) => c.name === 'geral'));
    assert.equal(detail.discordClaim, undefined, 'o dono não vê a faixa de trazer cargos');
    const everyone = detail.roles.find((r: { name: string }) => r.name === '@everyone');
    assert.equal(everyone.permissions & (1 << 9), 0, 'o @everyone não chega podendo expulsar');

    const panel = (await owner.get(`/servers/${done.body.server.id}/discord-roles`)).body;
    assert.equal(panel.memberCount, 42);
    assert.equal(panel.arrived, 1, 'o dono conta como chegado');
  });

  it('avisa quando o mesmo servidor do Discord já foi trazido', async () => {
    const first = await signUp(server, 'imp_prim');
    const made = await importAs(first);

    const again = (await first.get(`/discord/import/${await previewId(first)}`)).body;
    // (os outros testes trazem o mesmo servidor: a cópia mais nova vem primeiro)
    assert.ok(again.existing.length >= 1);
    assert.equal(again.existing[0].mine, true);
    assert.equal(again.existing[0].serverId, made.server.id);

    const other = await signUp(server, 'imp_outro');
    const theirs = (await other.get(`/discord/import/${await previewId(other)}`)).body;
    const e = theirs.existing.find((x: { serverId: string }) => x.serverId === made.server.id);
    assert.equal(e.mine, false);
    assert.equal(e.member, false);
    assert.equal(e.ownerUsername, first.username);
  });

  it('o bot posta o aviso com o convite e sai; não posta duas vezes', async () => {
    const owner = await signUp(server, 'imp_aviso');
    const made = await importAs(owner);
    const invites = (await owner.get(`/servers/${made.server.id}/invites`)).body as { code: string; expiresAt: number }[];
    const inv = invites.find((i) => i.code === made.invite);
    if (inv) assert.ok(inv.expiresAt > Date.now() + 50 * 24 * 3600_000, 'o convite do aviso dura o prazo dos cargos');
    assert.ok(made.announce);
    assert.equal(made.announce!.channels[0].id, GERAL);
    const withLink = await owner.post(`/discord/import/announce/${made.announce!.id}`, { channelId: GERAL, note: 'entra em golpe.com' });
    assert.equal(withLink.status, 400, 'recado com link não vai');
    const res = await owner.post(`/discord/import/announce/${made.announce!.id}`, { channelId: GERAL, everyone: true, note: 'Até lá!' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const msg = posted.at(-1)!;
    assert.equal(msg.channel, GERAL);
    assert.match(msg.body.content, /^@everyone \*\*Toca de Teste agora também está no Concord!\*\*\n/);
    assert.match(msg.body.content, /\n\nAté lá!$/);
    assert.deepEqual(msg.body.allowed_mentions.parse, ['everyone']);
    for (let i = 0; i < 50 && !left.includes(GUILD); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(left.includes(GUILD), 'o bot saiu do servidor');
    assert.equal((await owner.post(`/discord/import/announce/${made.announce!.id}`, { channelId: GERAL, note: 'de novo' })).status, 400);
  });
});

describe('cargos na chegada', () => {
  it('quem entra pelo convite com o Discord chega com os cargos, o apelido e o selo; moderação espera o dono', async () => {
    const owner = await signUp(server, 'imp_cargos');
    const made = await importAs(owner);
    const acc = newAccount([VETERANO, MODERADOR], 'Luna 🌙');
    const luna = await signupFromInvite(made.invite, acc);
    assert.equal(scopes.at(-1), 'identify guilds.members.read', 'pelo convite, pede também os cargos');

    const join = await luna.post(`/invites/${made.invite}`);
    assert.equal(join.status, 200, JSON.stringify(join.body));
    assert.deepEqual(join.body.carried, { granted: ['Veterano'], pending: ['Moderador'] });

    const detail = (await owner.get(`/servers/${made.server.id}`)).body;
    const me = detail.members.find((m: { username: string }) => m.username === acc.username);
    assert.equal(me.fromDiscord, true);
    assert.equal(me.nickname, 'Luna 🌙');
    const dono = detail.members.find((m: { username: string }) => m.username === owner.username);
    assert.equal(dono.fromDiscord, true);

    const panel = (await owner.get(`/servers/${made.server.id}/discord-roles`)).body;
    assert.equal(panel.arrived, 2);
    assert.equal(panel.requests.length, 1);
    const q = panel.requests[0];
    assert.equal(q.roleName, 'Moderador');
    assert.equal((await owner.post(`/servers/${made.server.id}/discord-roles/${q.userId}/${q.roleId}`, { give: true })).status, 200);
    const after = (await owner.get(`/servers/${made.server.id}`)).body.members.find((m: { username: string }) => m.username === acc.username);
    assert.ok(after.roleIds.includes(q.roleId));
  });

  it('quem não estava no servidor do Discord entra sem cargo e sem selo', async () => {
    const owner = await signUp(server, 'imp_fora');
    const made = await importAs(owner);
    const acc = newAccount();
    const stranger = await signupFromInvite(made.invite, acc);
    const join = await stranger.post(`/invites/${made.invite}`);
    assert.equal(join.status, 200);
    assert.equal(join.body.carried, undefined);
    const m = (await owner.get(`/servers/${made.server.id}`)).body.members.find((x: { username: string }) => x.username === acc.username);
    assert.equal(m.fromDiscord, undefined);
  });

  it('quem já estava no servidor traz os cargos depois, pela faixa', async () => {
    const owner = await signUp(server, 'imp_faixa');
    const made = await importAs(owner);
    const bia = await signUp(server, 'imp_bia');
    assert.equal((await bia.post(`/invites/${made.invite}`)).status, 200);
    assert.equal((await bia.get(`/servers/${made.server.id}`)).body.discordClaim, true, 'vê a faixa');
    assert.equal((await bia.post(`/servers/${made.server.id}/discord-roles/claim`)).status, 400, 'sem passar pelo Discord, nada');

    const acc = newAccount([VETERANO]);
    const linked = await linkDiscord(bia, acc, `&server=${made.server.id}`);
    assert.equal(linked.headers.get('location'), '/#discord-linked=1');
    assert.equal(scopes.at(-1), 'identify guilds.members.read');
    const claim = await bia.post(`/servers/${made.server.id}/discord-roles/claim`);
    assert.equal(claim.status, 200, JSON.stringify(claim.body));
    assert.deepEqual(claim.body.carried, { granted: ['Veterano'], pending: [] });
    assert.equal((await bia.get(`/servers/${made.server.id}`)).body.discordClaim, undefined, 'a faixa some');

    // com o Discord já conectado, a volta não pede confirmação de novo
    const again = await linkDiscord(bia, acc, `&server=${made.server.id}`);
    assert.equal(again.headers.get('location'), '/#discord-linked=1');
  });

  it('quem não é membro não usa o servidor para ler cargos', async () => {
    const owner = await signUp(server, 'imp_naomembro');
    const made = await importAs(owner);
    const x = await signUp(server, 'imp_x');
    await linkDiscord(x, newAccount([VETERANO]), `&server=${made.server.id}`);
    assert.equal(scopes.at(-1), 'identify');
  });
});

describe('regras dos cargos', () => {
  it('se o cargo chega sozinho é decidido na entrega: cargo que ganhou poder depois espera o dono', async () => {
    const owner = await signUp(server, 'imp_poder');
    const made = await importAs(owner);
    const detail = (await owner.get(`/servers/${made.server.id}`)).body;
    const vet = detail.roles.find((r: { name: string }) => r.name === 'Veterano');
    // o dono dá "gerenciar canais" ao Veterano depois de trazer
    const up = await owner.patch(`/roles/${vet.id}`, { permissions: vet.permissions | (1 << 10) });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const c = await signupFromInvite(made.invite, newAccount([VETERANO]));
    const join = await c.post(`/invites/${made.invite}`);
    assert.deepEqual(join.body.carried, { granted: [], pending: ['Veterano'] });
  });

  it('traz uma vez só: cargo tirado ou pedido recusado não voltam', async () => {
    const owner = await signUp(server, 'imp_umavez');
    const made = await importAs(owner);
    const acc = newAccount([VETERANO, MODERADOR]);
    const c = await signupFromInvite(made.invite, acc);
    await c.post(`/invites/${made.invite}`);
    const q = (await owner.get(`/servers/${made.server.id}/discord-roles`)).body.requests[0];
    await owner.post(`/servers/${made.server.id}/discord-roles/${q.userId}/${q.roleId}`, { give: false });
    // volta pelo Discord e tenta de novo, pelo convite e pela faixa
    await viaDiscord(`invite=${made.invite}`, acc.id);
    const again = await c.post(`/invites/${made.invite}`);
    assert.equal(again.body.carried, undefined);
    await viaDiscord(`invite=${made.invite}`, acc.id);
    const claim = await c.post(`/servers/${made.server.id}/discord-roles/claim`);
    assert.equal(claim.status, 400);
    assert.match(claim.body.error, /já trouxe/);
    assert.equal((await owner.get(`/servers/${made.server.id}/discord-roles`)).body.requests.length, 0, 'o pedido recusado não volta');
  });

  it('a mesma conta do Discord não traz cargos pra duas contas do Concord', async () => {
    const owner = await signUp(server, 'imp_troca');
    const made = await importAs(owner);
    const acc = newAccount([VETERANO]);
    const a = await signUp(server, 'imp_troca_a');
    await a.post(`/invites/${made.invite}`);
    await linkDiscord(a, acc, `&server=${made.server.id}`);
    assert.equal((await a.post(`/servers/${made.server.id}/discord-roles/claim`)).status, 200);

    // trocar direto pra outra conta do Discord não deixa
    const other = await linkDiscord(a, newAccount([VETERANO]));
    assert.match(decodeURIComponent(other.headers.get('location') ?? ''), /Desconecte a atual/);

    // desconecta, conecta a mesma conta do Discord em outra conta do Concord: os cargos não vêm de novo
    assert.equal((await a.del('/me/discord')).status, 200);
    const b = await signUp(server, 'imp_troca_b');
    await b.post(`/invites/${made.invite}`);
    await linkDiscord(b, acc, `&server=${made.server.id}`);
    const claim = await b.post(`/servers/${made.server.id}/discord-roles/claim`);
    assert.equal(claim.status, 400);
    assert.match(claim.body.error, /outra conta do Concord/);
  });
});

describe('o dono do servidor no Discord', () => {
  it('a cópia do dono é a oficial: quem não é o dono não monta outra', async () => {
    const intruso = await signUp(server, 'imp_antes');
    const antes = (await intruso.get(`/discord/import/${await previewId(intruso, GUILD2)}`)).body;
    assert.equal(antes.byOwner, false);
    assert.equal(antes.blocked, false, 'antes do dono trazer, dá (com aviso)');

    const dono = await signUp(server, 'imp_dono2');
    const id = await previewId(dono, GUILD2, DONO2);
    const p = (await dono.get(`/discord/import/${id}`)).body;
    assert.equal(p.byOwner, true);
    assert.equal(p.blocked, false);
    assert.equal((await dono.post(`/discord/import/${id}`, {})).status, 200);

    const outro = await signUp(server, 'imp_depois');
    const id2 = await previewId(outro, GUILD2);
    const p2 = (await outro.get(`/discord/import/${id2}`)).body;
    assert.equal(p2.blocked, true);
    assert.equal(p2.existing[0].name, null, 'o nome da cópia só aparece pra quem está nela');
    const res = await outro.post(`/discord/import/${id2}`, {});
    assert.equal(res.status, 409);
    assert.match(res.body.error, new RegExp(`@${dono.username}`));
  });
});
