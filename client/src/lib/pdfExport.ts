// "Baixar com as anotações": desenha os grifos, os post-its e os marcadores no próprio PDF (pdf-lib), na posição em
// que estão na tela. Fica num pedaço separado do app: só baixa quando alguém pede.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { PdfMark } from '../../../shared/study.ts';

const hex = (c: string) => {
  const n = parseInt(c.replace('#', ''), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/** As fontes padrão do PDF não têm todo caractere (emoji, por exemplo): o que não cabe vira "?". */
function safe(font: PDFFont, s: string) {
  let out = '';
  for (const ch of s.replace(/\r/g, '')) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += ch === '\n' ? '\n' : '?';
    }
  }
  return out;
}

function wrap(font: PDFFont, text: string, size: number, max: number) {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(tryLine, size) <= max) line = tryLine;
      else {
        if (line) lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Caixinha de post-it com o nome de quem escreveu e o texto, presa no ponto (x, y) da página. */
function noteBox(page: PDFPage, font: PDFFont, bold: PDFFont, m: PdfMark, author: string, px: number, py: number) {
  const { width, height } = page.getSize();
  const size = 8;
  const boxW = Math.min(170, width * 0.4);
  const lines = wrap(font, safe(font, m.text || ''), size, boxW - 12).slice(0, 14);
  const boxH = 18 + lines.length * (size + 2);
  const x = Math.min(Math.max(4, px), width - boxW - 4);
  const y = Math.min(Math.max(4, py - boxH), height - boxH - 4);
  page.drawRectangle({ x: x + 1.5, y: y - 1.5, width: boxW, height: boxH, color: rgb(0, 0, 0), opacity: 0.12 });
  page.drawRectangle({ x, y, width: boxW, height: boxH, color: hex(m.color) });
  page.drawText(safe(bold, author), { x: x + 6, y: y + boxH - 11, size: 7, font: bold, color: rgb(0.2, 0.2, 0.2) });
  lines.forEach((l, i) => page.drawText(l, { x: x + 6, y: y + boxH - 22 - i * (size + 2), size, font, color: rgb(0.1, 0.1, 0.1) }));
}

export async function exportAnnotated(url: string, marks: PdfMark[], nameOf: (id: string) => string): Promise<Blob> {
  const bytes = await (await fetch(url)).arrayBuffer();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  for (const m of marks) {
    const page = pages[m.page - 1];
    // página girada: as frações da tela não batem com o papel; fica sem a marca
    if (!page || page.getRotation().angle % 360 !== 0) continue;
    const { width, height } = page.getSize();
    const { x: ox, y: oy } = page.getCropBox();
    const at = (fx: number, fy: number) => ({ x: ox + fx * width, y: oy + height - fy * height });
    if (m.type === 'highlight') {
      for (const r of m.rects ?? []) {
        const p = at(r.x, r.y + r.h);
        page.drawRectangle({ x: p.x, y: p.y, width: r.w * width, height: r.h * height, color: hex(m.color), opacity: 0.4 });
      }
      const last = m.rects?.[m.rects.length - 1];
      if (m.text && last) {
        const p = at(Math.min(1, last.x + last.w), last.y);
        noteBox(page, font, bold, m, nameOf(m.by), p.x - 4, p.y + 2);
      }
    } else if (m.type === 'note') {
      const p = at(m.x ?? 0, m.y ?? 0);
      noteBox(page, font, bold, m, nameOf(m.by), p.x, p.y);
    } else {
      // marcador: fitinha no alto da página
      const x = ox + width - 34;
      const top = oy + height;
      page.drawRectangle({ x, y: top - 26, width: 14, height: 26, color: hex(m.color) });
    }
  }
  const out = await doc.save();
  return new Blob([out as BlobPart], { type: 'application/pdf' });
}
