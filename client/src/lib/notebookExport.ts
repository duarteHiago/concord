// Baixar o caderno de lousas em PDF: a capa de caderno de redação, a página de rosto e as lousas como fotos coladas
// no papel pautado (duas por página, legenda à mão embaixo). Cada lousa é desenhada de novo a partir da cena, em alta
// resolução (a foto do caderno é só a miniatura); a que foi apagada da estante sai com a última foto. Cada página é
// desenhada num canvas (a letra de mão e os acentos saem iguais à tela) e vira uma página do PDF.
import { exportToBlob } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFileData, BinaryFiles } from '@excalidraw/excalidraw/types';
import { PDFDocument } from 'pdf-lib';
import type { NotebookSlot, StudyNotebook } from '../../../shared/study.ts';
import { coverTexture } from '../components/study/NotebookCover';
import { useShelf } from '../store/shelf';
import { getSocket } from './socket';

// A4 a ~200 dpi
const W = 1654;
const H = 2339;
const HAND = '"Concord Hand", "Segoe Print", cursive';
const INK = '#1d3a8f';

interface OpenAck {
  ok: boolean;
  elements?: ExcalidrawElement[];
  files?: { key: string; url: string; mime: string }[];
}

function emitAck<T>(event: string, data: unknown): Promise<T | null> {
  const socket = getSocket();
  if (!socket?.connected) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 15_000);
    socket.emit(event, data, (r: T) => {
      clearTimeout(timer);
      resolve(r);
    });
  });
}

const blobToDataURL = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(b);
  });

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** A lousa inteira, desenhada da cena (com as imagens coladas nela). Sem dar: a foto do caderno. */
async function boardImage(slot: NotebookSlot): Promise<HTMLImageElement | null> {
  if (!slot.gone && !slot.hidden) {
    const r = await emitAck<OpenAck>('board:open', { itemId: slot.itemId });
    // se a lousa está aberta aqui mesmo (tela cheia), não sai da sala dela
    if (useShelf.getState().open?.itemId !== slot.itemId) getSocket()?.emit('board:close', { itemId: slot.itemId });
    const elements = (r?.elements ?? []).filter((e) => !e.isDeleted);
    if (r?.ok && elements.length) {
      try {
        const files: BinaryFiles = {};
        await Promise.all(
          (r.files ?? []).map(async (f) => {
            try {
              const dataURL = await blobToDataURL(await (await fetch(f.url)).blob());
              files[f.key] = { id: f.key, dataURL, mimeType: f.mime, created: Date.now() } as BinaryFileData;
            } catch {
              // imagem que não baixou: fica de fora
            }
          }),
        );
        const blob = await exportToBlob({
          elements,
          appState: { exportBackground: true, exportWithDarkMode: false, viewBackgroundColor: '#ffffff' },
          files,
          mimeType: 'image/png',
          exportPadding: 32,
          maxWidthOrHeight: 1600,
        });
        return await loadImage(URL.createObjectURL(blob));
      } catch {
        // cai para a miniatura
      }
    }
  }
  return slot.thumb && !slot.hidden ? loadImage(slot.thumb).catch(() => null) : null;
}

function paper(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#fbf8f0';
  ctx.fillRect(0, 0, W, H);
  const line = Math.round(H / 34);
  ctx.strokeStyle = 'rgba(96,140,210,0.35)';
  ctx.lineWidth = 2;
  for (let y = Math.round(H * 0.09); y < H; y += line) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(226,80,80,0.55)';
  ctx.beginPath();
  ctx.moveTo(W * 0.13, 0);
  ctx.lineTo(W * 0.13, H);
  ctx.stroke();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

async function coverPage(nb: StudyNotebook) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = nb.cover.color;
  ctx.fillRect(0, 0, W, H);
  const url = coverTexture(nb.cover).slice(5, -2); // url("…")
  try {
    const tex = await loadImage(url);
    const scale = nb.cover.pattern === 'marble' ? 3 : 2;
    const tile = document.createElement('canvas');
    tile.width = tex.width * scale;
    tile.height = tex.height * scale;
    tile.getContext('2d')!.drawImage(tex, 0, 0, tile.width, tile.height);
    ctx.fillStyle = ctx.createPattern(tile, 'repeat')!;
    ctx.fillRect(0, 0, W, H);
  } catch {
    // sem textura: fica a cor
  }
  // lombada
  const spine = ctx.createLinearGradient(0, 0, W * 0.12, 0);
  spine.addColorStop(0, '#0b0b0d');
  spine.addColorStop(0.7, '#17171b');
  spine.addColorStop(1, 'rgba(0,0,0,0.6)');
  ctx.fillStyle = spine;
  ctx.fillRect(0, 0, W * 0.12, H);
  // etiqueta
  const lx = W * 0.23;
  const ly = H * 0.17;
  const lw = W * 0.66;
  const lh = H * 0.2;
  ctx.fillStyle = '#fdfcf8';
  ctx.fillRect(lx, ly, lw, lh);
  ctx.fillStyle = '#444';
  ctx.font = `${Math.round(W * 0.034)}px Georgia, serif`;
  ctx.fillText('caderno de lousas', lx + lw * 0.06, ly + lh * 0.2);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 2;
  for (const f of [0.52, 0.78]) {
    ctx.beginPath();
    ctx.moveTo(lx + lw * 0.06, ly + lh * f);
    ctx.lineTo(lx + lw * 0.94, ly + lh * f);
    ctx.stroke();
  }
  ctx.fillStyle = INK;
  ctx.font = `${Math.round(W * 0.07)}px ${HAND}`;
  ctx.fillText(fitText(ctx, nb.title, lw * 0.86), lx + lw * 0.07, ly + lh * 0.49);
  if (nb.cover.label) {
    ctx.font = `${Math.round(W * 0.045)}px ${HAND}`;
    ctx.fillText(fitText(ctx, nb.cover.label, lw * 0.86), lx + lw * 0.07, ly + lh * 0.75);
  }
  ctx.fillStyle = '#777';
  ctx.font = `${Math.round(W * 0.022)}px system-ui, sans-serif`;
  ctx.fillText(`${nb.slots.length} ${nb.slots.length === 1 ? 'lousa' : 'lousas'} · Concord`, lx + lw * 0.06, ly + lh * 0.93);
  return c;
}

function photosPage(slots: { slot: NotebookSlot; img: HTMLImageElement | null }[], n: number, author: (id: string) => string) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  paper(ctx);
  const fw = W * 0.64;
  const fh = fw * 0.75;
  slots.forEach(({ slot, img }, i) => {
    const cx = W / 2;
    const top = H * (i === 0 ? 0.06 : 0.53);
    ctx.save();
    ctx.translate(cx, top + fh / 2);
    ctx.rotate(((i ? 1 : -1) * 1.2 * Math.PI) / 180);
    // moldura branca com sombra
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#fff';
    ctx.fillRect(-fw / 2, -fh / 2, fw, fh);
    ctx.shadowColor = 'transparent';
    const pad = fw * 0.035;
    if (img) {
      const bw = fw - pad * 2;
      const bh = fh - pad * 2;
      const s = Math.min(bw / img.width, bh / img.height);
      ctx.drawImage(img, -img.width * s * 0.5, -img.height * s * 0.5, img.width * s, img.height * s);
    } else {
      ctx.fillStyle = '#999';
      ctx.font = `${Math.round(W * 0.025)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(slot.hidden ? 'lousa pessoal escondida' : 'lousa sem desenho', 0, 0);
      ctx.textAlign = 'left';
    }
    // cantoneiras
    const k = fw * 0.08;
    ctx.fillStyle = 'rgba(43,43,49,0.92)';
    const corners: [number, number, number, number, number, number][] = [
      [-fw / 2 - k * 0.2, -fh / 2 - k * 0.2, -fw / 2 + k, -fh / 2 - k * 0.2, -fw / 2 - k * 0.2, -fh / 2 + k],
      [fw / 2 + k * 0.2, -fh / 2 - k * 0.2, fw / 2 - k, -fh / 2 - k * 0.2, fw / 2 + k * 0.2, -fh / 2 + k],
      [-fw / 2 - k * 0.2, fh / 2 + k * 0.2, -fw / 2 + k, fh / 2 + k * 0.2, -fw / 2 - k * 0.2, fh / 2 - k],
      [fw / 2 + k * 0.2, fh / 2 + k * 0.2, fw / 2 - k, fh / 2 + k * 0.2, fw / 2 + k * 0.2, fh / 2 - k],
    ];
    for (const [ax, ay, bx, by, qx, qy] of corners) {
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(qx, qy);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // legenda à mão
    ctx.fillStyle = INK;
    ctx.textAlign = 'center';
    ctx.font = `${Math.round(W * 0.04)}px ${HAND}`;
    ctx.fillText(fitText(ctx, slot.caption || slot.title, fw), cx, top + fh + H * 0.05);
    ctx.font = `${Math.round(W * 0.022)}px ${HAND}`;
    ctx.globalAlpha = 0.6;
    ctx.fillText(`colada por ${author(slot.addedBy)} em ${new Date(slot.addedAt).toLocaleDateString('pt-BR')}`, cx, top + fh + H * 0.08);
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  });
  ctx.fillStyle = 'rgba(29,58,143,0.6)';
  ctx.font = `${Math.round(W * 0.03)}px ${HAND}`;
  ctx.fillText(String(n), W * 0.92, H * 0.975);
  return c;
}

async function canvasJpeg(c: HTMLCanvasElement) {
  const blob = await new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/jpeg', 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}

export async function exportNotebook(nb: StudyNotebook, author: (id: string) => string) {
  await document.fonts.load(`40px ${HAND}`).catch(() => {});
  const pdf = await PDFDocument.create();
  pdf.setTitle(nb.title);
  pdf.setCreator('Concord');
  const add = async (c: HTMLCanvasElement) => {
    const jpg = await pdf.embedJpg(await canvasJpeg(c));
    const page = pdf.addPage([595.28, 841.89]);
    page.drawImage(jpg, { x: 0, y: 0, width: 595.28, height: 841.89 });
  };
  await add(await coverPage(nb));
  for (let i = 0; i < nb.slots.length; i += 2) {
    const pair = nb.slots.slice(i, i + 2);
    const imgs = await Promise.all(pair.map(boardImage));
    await add(photosPage(pair.map((slot, j) => ({ slot, img: imgs[j] })), 1 + i / 2, author));
  }
  const bytes = await pdf.save();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  a.download = `${nb.title}.pdf`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
