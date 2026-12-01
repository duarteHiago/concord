// Recorte com câmeras em camadas (editor de clipes): o replay novo guarda o vídeo da sala sem as câmeras e cada
// câmera à parte. Aqui, no aparelho, o trecho escolhido é desenhado de novo quadro a quadro: o vídeo da sala de
// fundo e cada câmera no lugar, no tamanho e no formato que a pessoa arrumou (fixo no clipe todo). O vídeo é
// codificado de novo (placa de vídeo, quando tem); o áudio da sala é copiado como está, sem perder qualidade.
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  CanvasSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  VideoSampleSink,
  type VideoSample,
} from 'mediabunny';
import { drawTextLayers, ensureTextFonts, type TextLayer } from './clipText';

/** Lugar de uma câmera no quadro, em frações: x/y do canto de cima à esquerda, w da largura do quadro. */
export interface CamPlacement {
  x: number;
  y: number;
  w: number;
  shape: 'rect' | 'circle';
}

export interface ComposeScreen {
  blob: Blob;
  offset: number;
  name: string;
}

/**
 * Onde fica cada tela (em px de um quadro W x H): lado a lado, com a mesma margem do vídeo da sala. As telas que
 * estão no ar dividem o quadro; tirar uma faz as outras crescerem.
 */
export function screenSlots(n: number, W: number, H: number): { x: number; y: number; w: number; h: number }[] {
  if (!n) return [];
  const m = 28 * (H / 1080);
  const w = (W - m * (n + 1)) / n;
  return Array.from({ length: n }, (_, i) => ({ x: m + i * (w + m), y: m, w, h: H - 2 * m }));
}

export interface ComposeCam {
  blob: Blob;
  /** onde a câmera começa, em segundos do replay */
  offset: number;
  place: CamPlacement;
}

/** Altura da câmera em fração da ALTURA do quadro (retângulo 16:9; círculo com o mesmo diâmetro). */
export const camHeight = (p: CamPlacement, frameW: number, frameH: number) => (p.w * frameW * (9 / 16)) / frameH;
/** Largura real em fração da largura do quadro (o círculo é quadrado). */
export const camWidth = (p: CamPlacement) => (p.shape === 'circle' ? p.w * (9 / 16) : p.w);

/** Segue uma câmera quadro a quadro junto com o vídeo da sala (sem voltar no arquivo a cada quadro). */
class CamCursor {
  private it: AsyncGenerator<VideoSample, void, unknown>;
  private cur: VideoSample | null = null;
  private next: VideoSample | null = null;
  private done = false;

  constructor(
    sink: VideoSampleSink,
    private offset: number,
    from: number,
  ) {
    this.it = sink.samples(Math.max(0, from - offset));
  }

  /** O quadro da câmera no instante `t` do replay (null: a câmera não estava ligada ali). */
  async at(t: number): Promise<VideoSample | null> {
    const local = t - this.offset;
    if (local < -0.05) return null;
    if (!this.next && !this.done) await this.pull();
    while (this.next && this.next.timestamp <= local) {
      this.cur?.close();
      this.cur = this.next;
      this.next = null;
      await this.pull();
    }
    // buraco (a câmera desligou) ou o arquivo acabou: não desenha um quadro congelado
    if (!this.cur || local - (this.cur.timestamp + this.cur.duration) > 0.4) return null;
    return this.cur;
  }

  private async pull() {
    const r = await this.it.next();
    if (r.done) this.done = true;
    else this.next = r.value;
  }

  close() {
    this.cur?.close();
    this.next?.close();
    void this.it.return(undefined);
  }
}

/** Desenha uma câmera (cobre o espaço, corta o excesso), com sombra e canto arredondado ou em círculo. */
function drawCam(g: OffscreenCanvasRenderingContext2D, f: VideoSample, p: CamPlacement, W: number, H: number) {
  const h = camHeight(p, W, H) * H;
  const w = camWidth(p) * W;
  const x = p.x * W;
  const y = p.y * H;
  const fw = f.displayWidth;
  const fh = f.displayHeight;
  const k = Math.max(w / fw, h / fh);
  const sw = w / k;
  const sh = h / k;
  const s = H / 1080;
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.5)';
  g.shadowBlur = 24 * s;
  g.shadowOffsetY = 6 * s;
  g.beginPath();
  if (p.shape === 'circle') g.arc(x + w / 2, y + h / 2, h / 2, 0, Math.PI * 2);
  else g.roundRect(x, y, w, h, 18 * s);
  g.fillStyle = '#000';
  g.fill();
  g.restore();
  g.save();
  g.beginPath();
  if (p.shape === 'circle') g.arc(x + w / 2, y + h / 2, h / 2, 0, Math.PI * 2);
  else g.roundRect(x, y, w, h, 18 * s);
  g.clip();
  f.draw(g, (fw - sw) / 2, (fh - sh) / 2, sw, sh, x, y, w, h);
  g.restore();
}

/** "Tela de Fulano" no canto da tela (o mesmo selo do vídeo da sala). */
function screenLabel(g: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, s: number) {
  g.save();
  g.font = `700 ${Math.round(24 * s)}px "Nunito Sans", system-ui, sans-serif`;
  const pad = 12 * s;
  const w = Math.min(g.measureText(text).width, 600 * s) + pad * 2;
  const h = 38 * s;
  g.fillStyle = 'rgba(10,12,18,0.72)';
  g.beginPath();
  g.roundRect(x, y, w, h, h / 2);
  g.fill();
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, x + pad, y + h / 2, 600 * s);
  g.restore();
}

export async function composeClip(
  base: Blob,
  cams: ComposeCam[],
  start: number,
  end: number,
  onProgress?: (p: number) => void,
  screens: ComposeScreen[] = [],
  /** textos por cima de tudo (ver clipText.ts) */
  texts: TextLayer[] = [],
): Promise<Blob> {
  const inputs: Input[] = [];
  const cursors: { cursor: CamCursor; place: CamPlacement }[] = [];
  const screenCursors: { cursor: CamCursor; name: string }[] = [];
  try {
    const input = new Input({ source: new BlobSource(base), formats: ALL_FORMATS });
    inputs.push(input);
    const vtrack = await input.getPrimaryVideoTrack();
    if (!vtrack) throw new Error('Este replay não tem vídeo.');
    const atrack = await input.getPrimaryAudioTrack();
    const W = vtrack.displayWidth;
    const H = vtrack.displayHeight;
    const canvas = new OffscreenCanvas(W, H);
    const g = canvas.getContext('2d', { alpha: false })!;

    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const video = new CanvasSource(canvas, { codec: 'avc', bitrate: H >= 1080 ? 7_000_000 : 4_000_000, keyFrameInterval: 1 });
    output.addVideoTrack(video, { frameRate: 30 });
    const audioCodec = atrack?.codec ?? null;
    const audio = atrack && audioCodec ? new EncodedAudioPacketSource(audioCodec) : null;
    if (audio) output.addAudioTrack(audio);
    await output.start();
    await ensureTextFonts(texts);

    for (const c of cams) {
      const ci = new Input({ source: new BlobSource(c.blob), formats: ALL_FORMATS });
      inputs.push(ci);
      const t = await ci.getPrimaryVideoTrack();
      if (t) cursors.push({ cursor: new CamCursor(new VideoSampleSink(t), c.offset, start), place: c.place });
    }

    for (const sc of screens) {
      const si = new Input({ source: new BlobSource(sc.blob), formats: ALL_FORMATS });
      inputs.push(si);
      const t = await si.getPrimaryVideoTrack();
      if (t) screenCursors.push({ cursor: new CamCursor(new VideoSampleSink(t), sc.offset, start), name: sc.name });
    }

    // vídeo: cada quadro da sala no trecho, com as telas e as câmeras por cima
    const sink = new VideoSampleSink(vtrack);
    const len = end - start;
    for await (const frame of sink.samples(start, end)) {
      const t = frame.timestamp;
      if (t + frame.duration <= start) {
        frame.close();
        continue;
      }
      frame.draw(g, 0, 0, W, H);
      // telas que estão no ar neste instante, lado a lado (a tela já vem com as faixas pretas no tamanho do quadro)
      const live: { f: VideoSample; name: string }[] = [];
      for (const sc of screenCursors) {
        const f = await sc.cursor.at(t);
        if (f) live.push({ f, name: sc.name });
      }
      const s = H / 1080;
      screenSlots(live.length, W, H).forEach((slot, i) => {
        const { f, name } = live[i];
        const k = Math.min(slot.w / f.displayWidth, slot.h / f.displayHeight);
        const dw = f.displayWidth * k;
        const dh = f.displayHeight * k;
        g.save();
        g.beginPath();
        g.roundRect(slot.x, slot.y, slot.w, slot.h, 18 * s);
        g.clip();
        g.fillStyle = '#000';
        g.fillRect(slot.x, slot.y, slot.w, slot.h);
        f.draw(g, slot.x + (slot.w - dw) / 2, slot.y + (slot.h - dh) / 2, dw, dh);
        g.restore();
        screenLabel(g, `Tela de ${name}`, slot.x + 16 * s, slot.y + 16 * s, s);
      });
      for (const c of cursors) {
        const f = await c.cursor.at(t);
        if (f) drawCam(g, f, c.place, W, H);
      }
      drawTextLayers(g, texts, W, H);
      const out = Math.max(0, t - start);
      const dur = frame.duration || 1 / 30;
      frame.close();
      await video.add(out, dur);
      onProgress?.(Math.min(0.98, out / len));
    }

    // áudio: copiado como está, no mesmo relógio
    if (audio && atrack) {
      const packets = new EncodedPacketSink(atrack);
      const first = (await packets.getPacket(start)) ?? (await packets.getFirstPacket());
      const decoderConfig = await atrack.getDecoderConfig();
      let sentFirst = false;
      if (first) {
        for await (const p of packets.packets(first)) {
          if (p.timestamp >= end) break;
          if (p.timestamp < start) continue;
          await audio.add(p.clone({ timestamp: p.timestamp - start }), !sentFirst && decoderConfig ? { decoderConfig } : undefined);
          sentFirst = true;
        }
      }
    }

    await output.finalize();
    onProgress?.(1);
    const buf = output.target.buffer;
    if (!buf) throw new Error('O recorte saiu vazio. Tente de novo.');
    return new Blob([buf], { type: 'video/mp4' });
  } finally {
    for (const c of [...cursors, ...screenCursors]) c.cursor.close();
    for (const i of inputs) i.dispose();
  }
}
