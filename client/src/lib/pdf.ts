// Leitura de PDF com o pdf.js (da Mozilla). Este módulo só baixa quando alguém envia ou abre um PDF da estante:
// fica fora do cache do service worker junto com o leitor (ver vite.config.ts).
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy };

/** Abre um PDF (endereço ou bytes). Formulários XFA ficam de fora (não precisa para ler). */
export function openPdf(src: string | ArrayBuffer): Promise<PDFDocumentProxy> {
  const params = typeof src === 'string' ? { url: src } : { data: new Uint8Array(src) };
  return getDocument({ ...params, enableXfa: false }).promise;
}

// Páginas já desenhadas, por documento e largura: a virada de página do modo livro e a volta na cascata usam a
// mesma imagem sem desenhar de novo. Guarda as mais recentes (cada uma ocupa alguns MB de memória).
const CACHE_MAX = 18;
const caches = new WeakMap<PDFDocumentProxy, Map<string, Promise<HTMLCanvasElement>>>();

/** A página `n` desenhada na largura pedida (pixels de CSS), nítida em tela retina. */
export function renderPage(doc: PDFDocumentProxy, n: number, cssWidth: number): Promise<HTMLCanvasElement> {
  let cache = caches.get(doc);
  if (!cache) caches.set(doc, (cache = new Map()));
  const key = `${n}@${Math.round(cssWidth)}`;
  const hit = cache.get(key);
  if (hit) {
    // usada agora: vai para o fim da fila
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const job = (async () => {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const viewport = page.getViewport({ scale: (cssWidth / base.width) * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    return canvas;
  })();
  job.catch(() => cache!.delete(key));
  cache.set(key, job);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return job;
}

/** Antes de enviar: quantas páginas tem e a capa (primeira página em JPEG pequeno, para a estante). */
export async function inspectPdf(data: ArrayBuffer): Promise<{ pages: number; thumb: string | null }> {
  // o pdf.js fica com os bytes (transfere para o worker): manda uma cópia
  const doc = await openPdf(data.slice(0));
  try {
    let thumb: string | null = null;
    try {
      const page = await doc.getPage(1);
      const canvas = document.createElement('canvas');
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 320 / base.width });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      // a capa tem limite de tamanho: baixa a qualidade até caber
      for (const q of [0.72, 0.55, 0.4]) {
        const url = canvas.toDataURL('image/jpeg', q);
        if (url.length <= 110_000) {
          thumb = url;
          break;
        }
      }
    } catch {
      // sem capa: a estante mostra o ícone
    }
    return { pages: doc.numPages, thumb };
  } finally {
    void doc.destroy();
  }
}
