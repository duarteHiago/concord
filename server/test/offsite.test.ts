// Espelho dos uploads no bucket: o que sumiu do bucket por fora (regra de ciclo de vida sem o prefixo db/, nov/2026)
// volta a ser mandado na conferência diária, que lista o bucket inteiro, página por página.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'concord-offsite-'));
const uploads = join(dir, 'uploads');
const backups = join(dir, 'backups');

// o "S3": guarda os objetos num Map e lista de 2 em 2 (para passar pela paginação)
const objects = new Map<string, Buffer>();
const requests: { method: string; url: string; auth: string }[] = [];
let s3: Server;

before(async () => {
  s3 = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      requests.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization ?? '') });
      const url = new URL(req.url!, 'http://s3');
      const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/'));
      if (req.method === 'PUT') objects.set(key, Buffer.concat(chunks));
      else if (req.method === 'DELETE') objects.delete(key);
      else if (req.method === 'GET' && !key) {
        const prefix = url.searchParams.get('prefix') ?? '';
        const all = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        const start = Number(url.searchParams.get('continuation-token') ?? 0);
        const page = all.slice(start, start + 2);
        const more = start + 2 < all.length;
        res.setHeader('content-type', 'application/xml');
        return res.end(
          `<?xml version="1.0"?><ListBucketResult>${page.map((k) => `<Contents><Key>${k.replace(/&/g, '&amp;')}</Key></Contents>`).join('')}` +
            `<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ''}</ListBucketResult>`,
        );
      }
      res.end();
    });
  });
  await new Promise<void>((r) => s3.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    DB_PATH: join(dir, 'concord.db'),
    UPLOADS_DIR: uploads,
    BACKUP_DIR: backups,
    BACKUP_S3_ENDPOINT: `http://127.0.0.1:${(s3.address() as { port: number }).port}`,
    BACKUP_S3_BUCKET: 'concord-backups',
    BACKUP_S3_ACCESS_KEY: 'chave',
    BACKUP_S3_SECRET: 'segredo',
  });
});
after(() => {
  s3.close();
  rmSync(dir, { recursive: true, force: true });
});

function file(rel: string) {
  const full = join(uploads, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, rel);
}

describe('espelho dos uploads', () => {
  it('manda de novo o que sumiu do bucket, uma vez por dia', async () => {
    const { syncUploads } = await import('../src/offsite.ts');
    for (const f of ['avatars/a.webp', 'avatars/b&c.gif', 'icons/s.png', 'attachments/x.bin', 'attachments/y.bin']) file(f);

    const first = await syncUploads();
    assert.equal(first.sent, 5);
    assert.equal(objects.size, 5);

    // a regra de ciclo de vida apaga dois arquivos por fora; logo em seguida, a conferência ainda não roda
    objects.delete('uploads/avatars/a.webp');
    objects.delete('uploads/avatars/b&c.gif');
    assert.deepEqual(await syncUploads(), { sent: 0, deleted: 0, lost: 0 });

    // um dia depois, a conferência lista o bucket (3 páginas) e manda os dois de novo
    const old = new Date(Date.now() - 25 * 60 * 60_000);
    utimesSync(join(backups, '.uploads-checked'), old, old);
    requests.length = 0;
    const later = await syncUploads();
    assert.equal(later.lost, 2);
    assert.equal(later.sent, 2);
    assert.ok(objects.has('uploads/avatars/a.webp'));
    assert.ok(objects.has('uploads/avatars/b&c.gif'));

    const lists = requests.filter((r) => r.method === 'GET');
    assert.equal(lists.length, 2, 'duas páginas (o bucket tinha 3 arquivos)');
    // a query vai em ordem alfabética e assinada, como o S3 pede
    assert.match(lists[0].url, /^\/concord-backups\?list-type=2&prefix=uploads%2F$/);
    assert.match(lists[1].url, /^\/concord-backups\?continuation-token=2&list-type=2&prefix=uploads%2F$/);
    assert.match(lists[0].auth, /^AWS4-HMAC-SHA256 Credential=chave\//);
  });
});
