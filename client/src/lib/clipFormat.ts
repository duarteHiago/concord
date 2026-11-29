// Exportar um clipe do feed para postar fora: no formato do lugar (Reels, Shorts e TikTok em pé, o feed do Instagram
// em 4:5, quadrado) e com texto por cima. O clipe é deitado (16:9); para caber em pé, ou ele fica inteiro no meio
// com uma cópia borrada preenchendo o resto, ou é cortado, e a pessoa escolhe qual parte aparece.
// Tudo no aparelho: o vídeo é desenhado de novo quadro a quadro e o áudio é copiado como está.
import { ALL_FORMATS, BlobSource, BufferTarget, CanvasSource, EncodedAudioPacketSource, EncodedPacketSink, Input, Mp4OutputFormat, Output, VideoSampleSink } from 'mediabunny';
import { drawTextLayers, ensureTextFonts, type TextLayer } from './clipText';

export const CLIP_FORMATS = [
  { id: 'original', label: 'Original', hint: '16:9', w: 0, h: 0 },
  { id: 'vertical', label: 'Reels, Shorts e TikTok', hint: '9:16', w: 1080, h: 1920 },
  { id: 'portrait', label: 'Feed do Instagram', hint: '4:5', w: 1080, h: 1350 },
  { id: 'square', label: 'Quadrado', hint: '1:1', w: 1080, h: 1080 },
] as const;
export type ClipFormatId = (typeof CLIP_FORMATS)[number]['id'];
export type Fit = 'blur' | 'crop';

export interface ExportOptions {
  format: ClipFormatId;
  fit: Fit;
  /** no corte: qual parte aparece, de 0 (a esquerda) a 1 (a direita) */
  cropX: number;
  texts: TextLayer[];
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Tamanho do quadro final. */
export function frameSize(format: ClipFormatId, srcW: number, srcH: number) {
  const f = CLIP_FORMATS.find((x) => x.id === format) ?? CLIP_FORMATS[0];
  return f.w ? { W: f.w, H: f.h } : { W: even(srcW), H: even(srcH) };
}

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/**
 * Desenha um quadro do clipe num quadro W x H, encaixado como a pessoa escolheu. `blur` é um canvas pequeno
 * reaproveitado entre quadros (o fundo borrado é o vídeo encolhido e esticado de novo, que já sai borrado).
 */
export function drawFormatted(g: Ctx, src: CanvasImageSource, sw: number, sh: number, W: number, H: number, fit: Fit, cropX: number, blur: OffscreenCanvas) {
  if (!sw || !sh) return;
  if (Math.abs(sw / sh - W / H) < 0.01) {
    g.drawImage(src, 0, 0, W, H);
    return;
  }
  const cover = Math.max(W / sw, H / sh);
  if (fit === 'crop') {
    const vw = W / cover;
    const vh = H / cover;
    g.drawImage(src, (sw - vw) * Math.min(1, Math.max(0, cropX)), (sh - vh) / 2, vw, vh, 0, 0, W, H);
    return;
  }
  // fundo: o vídeo cobrindo tudo, bem pequeno, esticado e escurecido
  const b = blur.getContext('2d')!;
  const bw = blur.width;
  const bh = blur.height;
  const bk = Math.max(bw / sw, bh / sh);
  b.drawImage(src, (sw - bw / bk) / 2, (sh - bh / bk) / 2, bw / bk, bh / bk, 0, 0, bw, bh);
  g.save();
  g.imageSmoothingQuality = 'high';
  g.filter = `blur(${Math.round(Math.min(W, H) / 60)}px)`;
  // um pouco maior que o quadro, para a borda do borrão não aparecer
  const m = Math.min(W, H) * 0.06;
  g.drawImage(blur, -m, -m, W + m * 2, H + m * 2);
  g.restore();
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.fillRect(0, 0, W, H);
  // o vídeo inteiro no meio
  const k = Math.min(W / sw, H / sh);
  const dw = sw * k;
  const dh = sh * k;
  g.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

export const blurCanvasFor = (W: number, H: number) => new OffscreenCanvas(Math.max(8, Math.round(W / 24)), Math.max(8, Math.round(H / 24)));

/** O original sem texto não precisa ser desenhado de novo: baixa como está. */
export const needsRender = (o: ExportOptions) => o.format !== 'original' || o.texts.some((t) => t.text.trim());

export async function exportClip(file: Blob, opts: ExportOptions, onProgress?: (p: number) => void): Promise<Blob> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const vtrack = await input.getPrimaryVideoTrack();
    if (!vtrack) throw new Error('Este clipe não tem vídeo.');
    const atrack = await input.getPrimaryAudioTrack();
    const sw = vtrack.displayWidth;
    const sh = vtrack.displayHeight;
    const { W, H } = frameSize(opts.format, sw, sh);
    const canvas = new OffscreenCanvas(W, H);
    const g = canvas.getContext('2d', { alpha: false })!;
    const blur = blurCanvasFor(W, H);
    const duration = await input.computeDuration();

    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const video = new CanvasSource(canvas, { codec: 'avc', bitrate: W * H >= 1_900_000 ? 8_000_000 : 5_000_000, keyFrameInterval: 1 });
    output.addVideoTrack(video, { frameRate: 30 });
    const audioCodec = atrack?.codec ?? null;
    const audio = atrack && audioCodec ? new EncodedAudioPacketSource(audioCodec) : null;
    if (audio) output.addAudioTrack(audio);
    await output.start();
    await ensureTextFonts(opts.texts);

    for await (const frame of new VideoSampleSink(vtrack).samples()) {
      const src = frame.toCanvasImageSource();
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
      drawFormatted(g, src, sw, sh, W, H, opts.fit, opts.cropX, blur);
      drawTextLayers(g, opts.texts, W, H);
      const t = frame.timestamp;
      const dur = frame.duration || 1 / 30;
      frame.close();
      await video.add(Math.max(0, t), dur);
      if (duration) onProgress?.(Math.min(0.98, t / duration));
    }

    if (audio && atrack) {
      const packets = new EncodedPacketSink(atrack);
      const first = await packets.getFirstPacket();
      const decoderConfig = await atrack.getDecoderConfig();
      let sentFirst = false;
      if (first) {
        for await (const p of packets.packets(first)) {
          await audio.add(p, !sentFirst && decoderConfig ? { decoderConfig } : undefined);
          sentFirst = true;
        }
      }
    }

    await output.finalize();
    onProgress?.(1);
    const buf = output.target.buffer;
    if (!buf) throw new Error('A exportação saiu vazia. Tente de novo.');
    return new Blob([buf], { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}
