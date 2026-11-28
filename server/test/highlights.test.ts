// Clipes do servidor: o recorte do replay sobe como MP4, o servidor confere a duração lendo o arquivo, e o feed tem
// curtidas e comentários. Liberado onde a gravação está (RECORDING_SERVERS).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mp4Info } from '../src/highlights.ts';
import { signUp, startServer, type Client, type TestServer } from './helpers.ts';

const box = (type: string, body: Buffer) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};

/** MP4 mínimo: ftyp + moov (mvhd com a duração, tkhd com o tamanho). Só o cabeçalho, sem vídeo de verdade. */
function fakeMp4(seconds: number, width = 1280, height = 720) {
  const ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isomavc1', 'latin1'));
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12); // timescale
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 16); // duração
  const tkhd = Buffer.alloc(84);
  tkhd.writeUInt32BE(width * 65536, 76);
  tkhd.writeUInt32BE(height * 65536, 80);
  return Buffer.concat([ftyp, box('moov', Buffer.concat([box('mvhd', mvhd), box('trak', box('tkhd', tkhd))]))]);
}

async function upload(server: TestServer, c: Client, serverId: string, body: Buffer, title = '') {
  const res = await fetch(`${server.url}/api/servers/${serverId}/highlights?title=${encodeURIComponent(title)}`, {
    method: 'POST',
    headers: { 'content-type': 'video/mp4', authorization: `Bearer ${c.token}` },
    body: new Uint8Array(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('clipes: leitura do MP4', () => {
  it('pega a duração e o tamanho do cabeçalho', () => {
    assert.deepEqual(mp4Info(fakeMp4(12.5, 1920, 1080)), { seconds: 12.5, width: 1920, height: 1080 });
  });
  it('arquivo sem moov não passa', () => {
    assert.equal(mp4Info(Buffer.from('nada a ver com mp4')), null);
  });
});

describe('clipes: feed do servidor', () => {
  let server: TestServer;
  let owner: Client;
  let friend: Client;
  let stranger: Client;
  let serverId: string;
  before(async () => {
    server = await startServer();
    owner = await signUp(server, 'dono');
    friend = await signUp(server, 'amigo');
    stranger = await signUp(server, 'estranho');
    serverId = (await owner.post('/servers', { name: 'Clipes' })).body.id;
    const code = (await owner.post(`/servers/${serverId}/invites`, {})).body.code;
    await friend.post(`/invites/${code}`);
  });
  after(() => server.stop());

  it('o servidor avisa que os clipes estão liberados', async () => {
    assert.equal((await owner.get(`/servers/${serverId}`)).body.highlights, true);
  });

  it('publica, lista, curte, comenta e apaga', async () => {
    const up = await upload(server, friend, serverId, fakeMp4(15), 'que lance');
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.equal(up.body.title, 'que lance');
    assert.equal(up.body.durationMs, 15000);
    assert.match(up.body.url, /^\/uploads\/highlights\/.+\.mp4$/);
    const id = up.body.id as string;

    const feed = await owner.get(`/servers/${serverId}/highlights`);
    assert.equal(feed.body.items.length, 1);
    assert.equal(feed.body.items[0].id, id);

    const like = await owner.post(`/highlights/${id}/like`, { on: true });
    assert.deepEqual(like.body, { liked: true, likeCount: 1 });
    assert.equal((await owner.get(`/highlights/${id}`)).body.liked, true);
    assert.equal((await friend.get(`/highlights/${id}`)).body.liked, false);
    assert.equal((await owner.post(`/highlights/${id}/like`, { on: false })).body.likeCount, 0);

    const comment = await owner.post(`/highlights/${id}/comments`, { content: 'kkkkk' });
    assert.equal(comment.status, 200);
    assert.equal((await friend.get(`/highlights/${id}/comments`)).body[0].content, 'kkkkk');
    assert.equal((await friend.get(`/highlights/${id}`)).body.commentCount, 1);
    // comentário de outra pessoa: só quem escreveu ou a moderação apaga
    assert.equal((await friend.del(`/highlight-comments/${comment.body.id}`)).status, 403);
    assert.equal((await owner.del(`/highlight-comments/${comment.body.id}`)).status, 200);

    // o dono do servidor (moderação) apaga o clipe de outra pessoa
    assert.equal((await owner.del(`/highlights/${id}`)).status, 200);
    assert.equal((await owner.get(`/servers/${serverId}/highlights`)).body.items.length, 0);
  });

  it('recusa clipe de mais de 20 s e arquivo que não é MP4', async () => {
    assert.equal((await upload(server, friend, serverId, fakeMp4(45))).status, 400);
    assert.equal((await upload(server, friend, serverId, Buffer.from('<html>oi</html> e mais uns bytes'))).status, 400);
  });

  it('quem não é do servidor não vê nem publica', async () => {
    assert.equal((await stranger.get(`/servers/${serverId}/highlights`)).status, 404);
    assert.equal((await upload(server, stranger, serverId, fakeMp4(5))).status, 404);
  });
});

describe('clipes: só nos servidores da lista', () => {
  let server: TestServer;
  before(async () => {
    server = await startServer({ RECORDING_SERVERS: 'servidor-que-nao-existe' });
  });
  after(() => server.stop());

  it('fora da lista, o feed fica fechado', async () => {
    const owner = await signUp(server, 'dono');
    const id = (await owner.post('/servers', { name: 'Fora da lista' })).body.id as string;
    assert.equal((await owner.get(`/servers/${id}`)).body.highlights, false);
    assert.equal((await owner.get(`/servers/${id}/highlights`)).status, 403);
    assert.equal((await upload(server, owner, id, fakeMp4(5))).status, 403);
  });
});

describe('clipes: marcar alguém', () => {
  let server: TestServer;
  before(async () => {
    server = await startServer({ PUSH_DRY_RUN: '1' });
  });
  after(() => server.stop());

  it('quem é marcado no título ou num comentário recebe o aviso; quem não é do servidor, não', async () => {
    const owner = await signUp(server, 'dono');
    const friend = await signUp(server, 'amigo');
    const outsider = await signUp(server, 'fora');
    const serverId = (await owner.post('/servers', { name: 'Marcar' })).body.id as string;
    const code = (await owner.post(`/servers/${serverId}/invites`, {})).body.code;
    await friend.post(`/invites/${code}`);
    const sub = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/clip-${n}-${Math.random()}`, keys: { p256dh: 'BKey' + n, auth: 'auth' + n } });
    await friend.post('/push/subscribe', { subscription: sub(1) });
    await outsider.post('/push/subscribe', { subscription: sub(2) });
    const sent = async (c: Client) => (await c.get('/push/_sent')).body as { title: string; body: string; target: { clip?: { serverId: string; id: string } } }[];

    const up = await upload(server, owner, serverId, fakeMp4(8), `olha isso @${friend.username} e @${outsider.username}`);
    assert.equal(up.status, 200);
    let got = await sent(friend);
    assert.equal(got.length, 1);
    assert.match(got[0].title, /marcou você num clipe/);
    assert.deepEqual(got[0].target.clip, { serverId, id: up.body.id });
    assert.equal((await sent(outsider)).length, 0);

    await owner.post(`/highlights/${up.body.id}/comments`, { content: `@${friend.username} kkkk` });
    got = await sent(friend);
    assert.equal(got.length, 2);
    assert.match(got[1].title, /comentário/);
  });
});
