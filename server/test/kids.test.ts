// Servidores baixinho: só adolescentes de 13 a 17 entram (adulto nem por convite), quem tem menos de 16 precisa de
// um responsável que autorizou pelo e-mail, sem câmera nem gravação, e quem deixa de poder sai sozinho.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client, signUp, startServer, type TestServer } from './helpers.ts';

// "Brevo" de mentira: guarda os e-mails
const mails: { to: string; subject: string; text: string }[] = [];
let brevo: Server;

const dir = mkdtempSync(join(tmpdir(), 'concord-kids-'));
const DB_PATH = join(dir, 'concord.db');
let server: TestServer;
let equipe: Client;

before(async () => {
  brevo = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const m = JSON.parse(body) as { to: { email: string }[]; subject: string; textContent: string };
      mails.push({ to: m.to[0].email, subject: m.subject, text: m.textContent });
      res.writeHead(201, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((r) => brevo.listen(0, '127.0.0.1', r));
  const env = {
    DB_PATH,
    REQUIRE_EMAIL: 'false',
    BREVO_API_KEY: 'xkeysib-teste',
    MAIL_FROM: 'nao-responda@concord.test',
    PUBLIC_URL: 'http://concord.test',
    BREVO_API_URL: `http://127.0.0.1:${(brevo.address() as AddressInfo).port}`,
  };
  // a conta da equipe precisa existir antes de entrar em ADMIN_USERS
  const first = await startServer(env);
  assert.equal((await new Client(first.url).post('/auth/register', { username: 'equipe_kids', password: 'senha-forte-123', birthDate: '1990-01-01' })).status, 200);
  await first.stop();
  server = await startServer({ ...env, ADMIN_USERS: 'equipe_kids' });
  equipe = new Client(server.url);
  equipe.token = (await equipe.post('/auth/login', { username: 'equipe_kids', password: 'senha-forte-123' })).body.token;
});
after(async () => {
  await server.stop();
  brevo.close();
  rmSync(dir, { recursive: true, force: true });
});

function bornYearsAgo(years: number) {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const adult = () => signUp(server, 'adulto', bornYearsAgo(30));
const teen = () => signUp(server, 'teen', bornYearsAgo(16));
const young = () => signUp(server, 'novinho', bornYearsAgo(14));

let mailSeq = 0;
/** O link do último e-mail para `to`, apontando para o servidor de teste. */
function linkFor(to: string, kind: 'confirm' | 'revoke') {
  const m = [...mails].reverse().find((x) => x.to === to) ?? assert.fail(`nenhum e-mail para ${to}`);
  const links = [...m.text.matchAll(/http:\/\/concord\.test(\/api\/guardian\/[A-Za-z0-9-]+\/[A-Za-z0-9_-]+(?:\/revoke)?)/g)].map((x) => x[1]);
  const link = kind === 'revoke' ? links.find((l) => l.endsWith('/revoke')) : links.find((l) => !l.endsWith('/revoke'));
  return `${server.url}${link ?? assert.fail(`sem link de ${kind} no e-mail`)}`;
}

/** Responsável autoriza pelo e-mail: abre a página e clica no botão. */
async function authorize(kid: Client) {
  const email = `responsavel${process.pid}_${++mailSeq}@gmail.com`;
  assert.equal((await kid.post('/me/guardian', { email })).status, 200);
  const url = linkFor(email, 'confirm');
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Autorizar/);
  // só abrir o link não autoriza (antivírus de e-mail abrem links sozinhos)
  assert.equal((await kid.get('/me')).body.guardian.confirmed, false);
  const done = await fetch(`${url}/confirm`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.equal(done.status, 200);
  assert.equal((await kid.get('/me')).body.guardian.confirmed, true);
  return email;
}

async function kidsServer(owner: Client) {
  const res = await owner.post('/servers', { name: 'Galera', kids: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.kids, true);
  const code = (await owner.post(`/servers/${res.body.id}/invites`, {})).body.code as string;
  return { id: res.body.id as string, code };
}

const members = async (c: Client, serverId: string) =>
  ((await c.get(`/servers/${serverId}`)).body.members as { id: string }[]).map((m) => m.id);

describe('criar servidor baixinho', () => {
  it('adulto e conta sem idade não criam; adolescente de 16 cria; de 14 só com responsável', async () => {
    assert.equal((await (await adult()).post('/servers', { name: 'XX', kids: true })).status, 403);
    assert.equal((await (await signUp(server, 'semidade', null)).post('/servers', { name: 'XX', kids: true })).status, 403);
    await kidsServer(await teen());
    const y = await young();
    const blocked = await y.post('/servers', { name: 'XX', kids: true });
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /responsável/);
    await authorize(y);
    await kidsServer(y);
  });

  it('sem gravação nem clipes', async () => {
    const owner = await teen();
    const { id } = await kidsServer(owner);
    const detail = (await owner.get(`/servers/${id}`)).body;
    assert.equal(detail.recording, false);
    assert.equal(detail.highlights, false);
  });
});

describe('entrar num servidor baixinho', () => {
  it('adulto não entra nem com convite; conta sem idade também não', async () => {
    const { code } = await kidsServer(await teen());
    const a = await adult();
    const res = await a.post(`/invites/${code}`);
    assert.equal(res.status, 403);
    assert.match(res.body.error, /13 a 17/);
    assert.equal((await (await signUp(server, 'semidade', null)).post(`/invites/${code}`)).status, 403);
  });

  it('menos de 16 entra só com responsável, que recebe um aviso', async () => {
    const { id, code } = await kidsServer(await teen());
    const y = await young();
    assert.equal((await y.post(`/invites/${code}`)).status, 403);
    const email = await authorize(y);
    const before = mails.filter((m) => m.to === email).length;
    assert.equal((await y.post(`/invites/${code}`)).status, 200);
    assert.ok((await members(y, id)).includes(y.id));
    const notice = mails.filter((m) => m.to === email);
    assert.equal(notice.length, before + 1);
    assert.match(notice.at(-1)!.subject, /entrou no servidor "Galera"/);
  });

  it('o responsável retira a autorização pelo e-mail e o adolescente sai na hora', async () => {
    const owner = await teen();
    const { id, code } = await kidsServer(owner);
    const y = await young();
    const email = await authorize(y);
    // o link do primeiro e-mail (o do pedido) continua valendo depois dos avisos de entrada
    const revoke = linkFor(email, 'revoke');
    assert.equal((await y.post(`/invites/${code}`)).status, 200);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(linkFor(email, 'revoke'), revoke);
    assert.match(await (await fetch(revoke)).text(), /Retirar a autorização/);
    assert.ok((await members(owner, id)).includes(y.id), 'só abrir o link não tira ninguém');
    const done = await fetch(revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '' });
    assert.equal(done.status, 200);
    assert.ok(!(await members(owner, id)).includes(y.id));
    assert.equal((await y.get('/me')).body.guardian, null);
  });

  it('o próprio e-mail não vale como responsável; adulto não cadastra responsável', async () => {
    assert.equal((await (await adult()).post('/me/guardian', { email: 'pai@gmail.com' })).status, 400);
    assert.equal((await (await young()).post('/me/guardian', { email: 'nao-e-email' })).status, 400);
  });

  it('em "Descobrir", servidor baixinho público só aparece para quem pode entrar', async () => {
    const owner = await teen();
    const { id } = await kidsServer(owner);
    assert.equal((await owner.patch(`/servers/${id}`, { public: true })).status, 200);
    const seen = async (c: Client) => ((await c.get('/discover')).body as { id: string }[]).some((s) => s.id === id);
    assert.equal(await seen(await teen()), true);
    assert.equal(await seen(await adult()), false);
    assert.equal((await (await adult()).post(`/servers/${id}/join`)).status, 403);
  });
});

describe('quem deixa de poder sai sozinho', () => {
  it('membro que vira adulto sai; dono que vira adulto passa o servidor para o membro mais antigo', async () => {
    const owner = await teen();
    const { id, code } = await kidsServer(owner);
    const [first, second] = [await teen(), await teen()];
    assert.equal((await first.post(`/invites/${code}`)).status, 200);
    assert.equal((await second.post(`/invites/${code}`)).status, 200);

    const fix = (c: Client) => equipe.post(`/admin/users/${c.id}/birth-date`, { birthDate: bornYearsAgo(19), reason: 'data corrigida pelo suporte' });
    assert.equal((await fix(second)).status, 200);
    assert.ok(!(await members(owner, id)).includes(second.id));

    assert.equal((await fix(owner)).status, 200);
    const detail = (await first.get(`/servers/${id}`)).body;
    assert.equal(detail.server?.ownerId ?? detail.ownerId, first.id);
    assert.ok(!detail.members.some((m: { id: string }) => m.id === owner.id));
  });

  it('servidor sem nenhum adolescente sobrando deixa de ser baixinho', async () => {
    const owner = await teen();
    const { id } = await kidsServer(owner);
    assert.equal((await equipe.post(`/admin/users/${owner.id}/birth-date`, { birthDate: bornYearsAgo(19), reason: 'x' })).status, 200);
    const detail = (await owner.get(`/servers/${id}`)).body;
    assert.equal(detail.server?.kids ?? detail.kids, undefined);
  });
});
