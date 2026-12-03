// Idade da conta (ECA Digital): data de nascimento no cadastro, menos de 13 anos não entra, contas antigas informam
// a data uma vez só, e entre faixas de idade diferentes (adulto x menor) a conversa privada e o pedido de amizade
// de desconhecidos ficam fechados.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client, signUp, startServer, type TestServer } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'concord-age-'));
const DB_PATH = join(dir, 'concord.db');
let server: TestServer;
let equipe: Client;

before(async () => {
  // a conta da equipe precisa existir antes de entrar em ADMIN_USERS (nome da lista sem conta fica reservado)
  const first = await startServer({ DB_PATH });
  const c = new Client(first.url);
  assert.equal((await c.post('/auth/register', { username: 'equipe_idade', password: 'senha-forte-123', birthDate: '1990-01-01' })).status, 200);
  await first.stop();
  server = await startServer({ DB_PATH, ADMIN_USERS: 'equipe_idade' });
  equipe = new Client(server.url);
  equipe.token = (await equipe.post('/auth/login', { username: 'equipe_idade', password: 'senha-forte-123' })).body.token;
});
after(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** "AAAA-MM-DD" de quem faz `years` anos hoje menos um dia (ou seja, tem `years` anos completos). */
function bornYearsAgo(years: number) {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const ADULT = bornYearsAgo(30);
const MINOR = bornYearsAgo(15);
const CHILD = bornYearsAgo(10);

const adult = (name = 'adulto') => signUp(server, name, ADULT);
const minor = (name = 'menor') => signUp(server, name, MINOR);

/** Um servidor de `owner` com os `members` dentro. */
async function serverWith(owner: Client, ...members: Client[]) {
  const id = (await owner.post('/servers', { name: 'Servidor' })).body.id as string;
  const code = (await owner.post(`/servers/${id}/invites`, {})).body.code as string;
  for (const m of members) assert.equal((await m.post(`/invites/${code}`)).status, 200);
  return id;
}

async function befriend(a: Client, b: Client) {
  assert.equal((await a.post('/friends', { userId: b.id })).status, 200);
  assert.equal((await b.post(`/friends/${a.id}/accept`)).status, 200);
}

describe('data de nascimento no cadastro', () => {
  it('menos de 13 anos não cria conta; data impossível também não', async () => {
    const c = new Client(server.url);
    const base = { password: 'senha-forte-123' };
    const kid = await c.post('/auth/register', { ...base, username: `crianca_${process.pid}`, birthDate: CHILD });
    assert.equal(kid.status, 400);
    assert.match(kid.body.error, /13 anos/);
    assert.equal((await c.post('/auth/register', { ...base, username: `data_${process.pid}`, birthDate: '2010-02-31' })).status, 400);
    assert.equal((await c.post('/auth/register', { ...base, username: `futuro_${process.pid}`, birthDate: '2999-01-01' })).status, 400);
  });

  it('a conta sabe a própria faixa e não precisa informar de novo', async () => {
    const m = await minor();
    const me = (await m.get('/me')).body;
    assert.equal(me.ageBand, 'minor');
    assert.equal(me.birthDate, MINOR);
    assert.equal(me.birthDateRequired, false);
    assert.equal((await m.post('/me/birth-date', { birthDate: ADULT })).status, 409);
    assert.equal((await (await adult()).get('/me')).body.ageBand, 'adult');
  });

  it('a data não aparece para os outros', async () => {
    const [a, m] = [await adult(), await minor()];
    await serverWith(a, m);
    const res = await a.get(`/users/${m.id}/profile`);
    assert.equal(res.status, 200);
    const text = JSON.stringify(res.body);
    assert.doesNotMatch(text, new RegExp(MINOR));
    assert.doesNotMatch(text, /ageBand|birthDate/);
    const profile = res.body;
    assert.equal(profile.birthDate, undefined);
    assert.equal(profile.ageBand, undefined);
  });
});

describe('contas de antes da regra', () => {
  it('informam a data uma vez só', async () => {
    const old = await signUp(server, 'antiga', null);
    assert.equal((await old.get('/me')).body.birthDateRequired, true);
    assert.equal((await old.post('/me/birth-date', { birthDate: 'ontem' })).status, 400);
    const res = await old.post('/me/birth-date', { birthDate: ADULT });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ageBand, 'adult');
    assert.equal(res.body.birthDateRequired, false);
    assert.equal((await old.post('/me/birth-date', { birthDate: MINOR })).status, 409);
  });

  it('menos de 13 anos: a conta fica suspensa e o login explica o motivo', async () => {
    const old = await signUp(server, 'pequena', null);
    const res = await old.post('/me/birth-date', { birthDate: CHILD });
    assert.equal(res.status, 403);
    assert.equal((await old.get('/me')).status, 401);
    const login = await new Client(server.url).post('/auth/login', { username: old.username, password: 'senha-forte-123' });
    assert.equal(login.status, 403);
    assert.match(login.body.error, /13 anos/);
  });
});

describe('conversa privada entre faixas de idade', () => {
  it('adulto e menor no mesmo servidor não abrem DM; mesma faixa abre', async () => {
    const [a, a2, m, m2] = [await adult(), await adult(), await minor(), await minor()];
    await serverWith(a, a2, m, m2);
    const blocked = await a.post('/dms', { userId: m.id });
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /amizade/);
    // nem do lado do menor
    assert.equal((await m.post('/dms', { userId: a.id })).status, 403);
    assert.equal((await a.post('/dms', { userId: a2.id })).status, 200);
    assert.equal((await m.post('/dms', { userId: m2.id })).status, 200);
  });

  it('amigos conversam; desfeita a amizade, a conversa para', async () => {
    const [a, m] = [await adult(), await minor()];
    await serverWith(a, m);
    await befriend(m, a);
    const dm = await a.post('/dms', { userId: m.id });
    assert.equal(dm.status, 200);
    assert.equal((await a.post(`/dms/${dm.body.id}/messages`, { content: 'oi' })).status, 200);
    assert.equal((await a.del(`/friends/${m.id}`)).status, 200);
    assert.equal((await a.post(`/dms/${dm.body.id}/messages`, { content: 'oi de novo' })).status, 403);
    assert.equal((await m.post(`/dms/${dm.body.id}/messages`, { content: 'oi' })).status, 403);
  });

  it('conta sem idade informada segue como antes, menos com quem se declarou menor', async () => {
    const [a, m, old] = [await adult(), await minor(), await signUp(server, 'semidade', null)];
    await serverWith(a, m, old);
    assert.equal((await a.post('/dms', { userId: old.id })).status, 200);
    assert.equal((await old.post('/friends', { userId: a.id })).status, 200);
    // senão um adulto escaparia da regra só deixando de informar a data
    assert.equal((await old.post('/dms', { userId: m.id })).status, 403);
    assert.equal((await m.post('/dms', { userId: old.id })).status, 403);
  });
});

describe('pedido de amizade para menor', () => {
  it('de um adulto desconhecido: recusado; com servidor em comum: chega', async () => {
    const [a, m] = [await adult(), await minor()];
    const stranger = await a.post('/friends', { userId: m.id });
    assert.equal(stranger.status, 403);
    assert.match(stranger.body.error, /servidor em comum/);
    await serverWith(a, m);
    assert.equal((await a.post('/friends', { userId: m.id })).status, 200);
  });

  it('o menor pode pedir amizade a quem quiser, e entre menores vale tudo', async () => {
    const [a, m, m2] = [await adult(), await minor(), await minor()];
    assert.equal((await m.post('/friends', { userId: a.id })).status, 200);
    assert.equal((await m.post('/friends', { userId: m2.id })).status, 200);
  });

  it('no máximo 5 por dia de um adulto para menores', async () => {
    const a = await adult();
    const kids = [];
    for (let i = 0; i < 6; i++) kids.push(await minor());
    await serverWith(a, ...kids);
    for (const k of kids.slice(0, 5)) assert.equal((await a.post('/friends', { userId: k.id })).status, 200);
    assert.equal((await a.post('/friends', { userId: kids[5].id })).status, 429);
    // para adultos continua normal
    const a2 = await adult();
    await serverWith(a, a2);
    assert.equal((await a.post('/friends', { userId: a2.id })).status, 200);
  });
});

describe('portal da equipe', () => {
  it('corrige a data (com motivo), e apagar faz o app pedir de novo', async () => {
    const m = await minor();
    assert.equal((await equipe.get(`/admin/users/${m.id}`)).body.age.band, 'minor');
    assert.equal((await equipe.post(`/admin/users/${m.id}/birth-date`, { birthDate: ADULT })).status, 400);
    assert.equal((await equipe.post(`/admin/users/${m.id}/birth-date`, { birthDate: CHILD, reason: 'x' })).status, 400);
    assert.equal((await equipe.post(`/admin/users/${m.id}/birth-date`, { birthDate: ADULT, reason: 'documento enviado ao suporte' })).status, 200);
    assert.equal((await m.get('/me')).body.ageBand, 'adult');
    const log = (await equipe.get(`/admin/users/${m.id}`)).body.actions[0];
    assert.equal(log.action, 'birth_date');
    assert.doesNotMatch(log.reason, new RegExp(ADULT));
    assert.equal((await equipe.post(`/admin/users/${m.id}/birth-date`, { birthDate: null, reason: 'pediu para refazer' })).status, 200);
    assert.equal((await m.get('/me')).body.birthDateRequired, true);
  });

  it('quem não é da equipe não mexe na idade de ninguém', async () => {
    const [a, m] = [await adult(), await minor()];
    assert.equal((await a.post(`/admin/users/${m.id}/birth-date`, { birthDate: ADULT, reason: 'x' })).status, 404);
  });
});
