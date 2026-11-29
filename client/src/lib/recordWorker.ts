// Worker do vídeo da sala (gravação local). Fica fora da linha da interface, para o app e os jogos não
// travarem: recebe os quadros de cada tela/câmera direto do navegador (MediaStreamTrackProcessor), monta a cena
// num canvas fora da tela, codifica com o WebCodecs pedindo a placa de vídeo (como o OBS faz) e empacota em MP4
// junto com o áudio. Se o codificador atrasar, descarta o quadro em vez de acumular fila (o vídeo perde um
// quadro, mas o PC não engasga).
//
// Modo replay (clipes): em vez de ir para o disco, os pedaços já codificados ficam num anel com os últimos minutos
// (ver `replay`). "Salvar replay" monta um MP4 com o que está no anel, sem recodificar nada.
import { ArrayBufferTarget, Muxer, StreamTarget } from 'mp4-muxer';

interface Person {
  identity: string;
  name: string;
  color: string;
  speaking: boolean;
}

interface Source {
  identity: string;
  kind: 'camera' | 'screen';
  frame: VideoFrame | null;
  reader: ReadableStreamDefaultReader<VideoFrame>;
  /** relógio da captura desta fonte -> relógio do worker (ver RecentMin) */
  clock: RecentMin;
}

/**
 * Para passar um relógio de captura (o do quadro ou do áudio) para o relógio do worker: guarda, em baldes de 1 s,
 * o menor (chegada - momento da captura) dos últimos segundos. A chegada nunca é antes da captura, então o menor
 * atraso visto é o mais perto do real; o primeiro pedaço, que costuma chegar depois de uma fila, não serve.
 * A janela curta acompanha a diferença de ritmo entre os relógios (a placa de som e o computador) em sessões longas.
 */
class RecentMin {
  private buckets: { sec: number; v: number }[] = [];
  push(nowUs: number, v: number) {
    const sec = Math.floor(nowUs / 1e6);
    const last = this.buckets[this.buckets.length - 1];
    if (last && last.sec === sec) last.v = Math.min(last.v, v);
    else {
      this.buckets.push({ sec, v });
      if (this.buckets.length > 10) this.buckets.shift();
    }
  }
  get(): number | null {
    if (!this.buckets.length) return null;
    let m = Infinity;
    for (const b of this.buckets) m = Math.min(m, b.v);
    return m;
  }
}

/** agora, no relógio do worker (µs desde `started`) */
const nowUs = () => Math.round((performance.now() - started) * 1000);

type In =
  | { type: 'init'; width: number; height: number; fps: number; bitrate: number; audio: { sampleRate: number; channels: number } | null; replay?: number }
  | { type: 'source'; id: string; identity: string; kind: 'camera' | 'screen'; readable: ReadableStream<VideoFrame> }
  | { type: 'remove'; id: string }
  | { type: 'audio'; readable: ReadableStream<AudioData> }
  | { type: 'scene'; people: Person[]; avatars?: [string, ImageBitmap][] }
  | { type: 'snapshot'; id: number }
  | { type: 'stop' };

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

let W = 1280;
let H = 720;
let FPS = 30;
let canvas: OffscreenCanvas;
let g: OffscreenCanvasRenderingContext2D;
let muxer: Muxer<StreamTarget> | null = null;
let video: VideoEncoder;
let audio: AudioEncoder | null = null;
let ticker: ReturnType<typeof setInterval> | undefined;
let started = 0;
let frameNo = 0;
let dropped = 0;
let people: Person[] = [];
const sources = new Map<string, Source>();
const avatars = new Map<string, ImageBitmap>();
let audioReader: ReadableStreamDefaultReader<AudioData> | null = null;

// ---------------------------------------------------------------- replay: anel dos últimos minutos

interface Packet {
  data: Uint8Array;
  key: boolean;
  ts: number;
  dur: number;
}
/** segundos guardados (0 = gravação comum, direto para o disco) */
let replayUs = 0;
const buffered = { video: [] as Packet[], audio: [] as Packet[] };
let videoMeta: EncodedVideoChunkMetadata | undefined;
let audioMeta: EncodedAudioChunkMetadata | undefined;
let acodecName: 'aac' | 'opus' | null = null;
/**
 * O áudio chega com o relógio da captura e o vídeo usa o do worker (desde `started`). O anel guarda o tempo da
 * captura e a conversão é feita na hora de usar, com a melhor estimativa até ali (antes era medida só no primeiro
 * pedaço, que chega depois de uma fila: a voz ficava um pouco atrasada em relação às câmeras).
 */
const audioClock = new RecentMin();
const audioTs = (p: Packet) => p.ts + (audioClock.get() ?? 0);

const packetOf = (chunk: EncodedVideoChunk | EncodedAudioChunk): Packet => {
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  return { data, key: chunk.type === 'key', ts: chunk.timestamp, dur: chunk.duration ?? 0 };
};

/** Joga fora o começo do anel, sempre de quadro-chave em quadro-chave (o vídeo tem que começar num). */
function prune() {
  const v = buffered.video;
  if (!v.length) return;
  const cutoff = v[v.length - 1].ts - replayUs;
  // procura o último quadro-chave que ainda deixa a janela inteira dentro do anel
  let drop = 0;
  for (let i = 1; i < v.length && v[i].ts <= cutoff; i++) if (v[i].key) drop = i;
  if (drop) v.splice(0, drop);
  const start = v[0].ts;
  let a = 0;
  while (a < buffered.audio.length && audioTs(buffered.audio[a]) < start) a++;
  if (a) buffered.audio.splice(0, a);
}

// ---------------------------------------------------------------- replay: câmeras separadas (camadas do editor)
// No replay a câmera de cada pessoa não é desenhada no vídeo da sala: vai para um anel próprio, em 480x270, e o
// editor de clipes monta de novo, com as câmeras onde a pessoa quiser (mover, aumentar, tirar). O vídeo da sala
// guarda só onde cada câmera estaria (`camRects`), para o editor começar igual ao de sempre.

const CAM_W = 480;
const CAM_H = 270;

interface CamLayer {
  /** tamanho do quadro codificado (câmera 480x270; tela no tamanho do replay) */
  w: number;
  h: number;
  encoder: VideoEncoder;
  canvas: OffscreenCanvas;
  g: OffscreenCanvasRenderingContext2D;
  ring: Packet[];
  meta?: EncodedVideoChunkMetadata;
  frames: number;
  /** último quadro mandado (para forçar quadro-chave depois de um buraco, quando a câmera volta) */
  lastTs: number;
  /** o mesmo quadro da fonte não é codificado duas vezes (a câmera pode ter menos quadros que o replay) */
  lastSrcTs: number;
}

/**
 * Quando o quadro foi capturado, no relógio do worker. Assim a câmera e a tela ficam no mesmo tempo do áudio, e não
 * no do tique do gravador (que vem até um quadro depois). Se o relógio da fonte parecer estranho, usa o tique.
 */
function captureTs(src: Source, tickTs: number): number {
  const shift = src.clock.get();
  const f = src.frame!;
  if (shift === null) return tickTs;
  const ts = f.timestamp + shift;
  return Math.abs(ts - tickTs) > 1e6 ? tickTs : Math.min(ts, tickTs);
}

let camConfig: VideoEncoderConfig | null = null;
const camLayers = new Map<string, CamLayer>();
// telas transmitidas também em camadas: no editor dá para tirar a tela de alguém e as outras se arrumam
let screenConfig: VideoEncoderConfig | null = null;
const screenLayers = new Map<string, CamLayer>();
/** no máximo tantas telas em camadas (cada uma é um codificador do tamanho do replay) */
const MAX_SCREEN_LAYERS = 3;
/** onde cada câmera estaria no vídeo da sala (frações do quadro), no último quadro desenhado */
let camRects = new Map<string, { x: number; y: number; w: number; h: number }>();
let sceneMode: 'screen' | 'grid' = 'grid';

async function pickCamConfig(): Promise<VideoEncoderConfig | null> {
  for (const hw of ['prefer-hardware', 'no-preference'] as const) {
    for (const codec of ['avc1.42E01E', 'avc1.4D401E', 'avc1.64001E']) {
      const c: VideoEncoderConfig = { codec, width: CAM_W, height: CAM_H, bitrate: 700_000, framerate: FPS, hardwareAcceleration: hw, latencyMode: 'realtime', bitrateMode: 'variable', avc: { format: 'avc' } };
      try {
        if ((await VideoEncoder.isConfigSupported(c)).supported) return c;
      } catch {
        // tenta o próximo
      }
    }
  }
  return null;
}

function camLayer(identity: string): CamLayer | null {
  return makeLayer(camLayers, identity, camConfig, CAM_W, CAM_H, 'Câmera');
}

function screenLayer(identity: string): CamLayer | null {
  if (!screenLayers.has(identity) && screenLayers.size >= MAX_SCREEN_LAYERS) return null;
  return makeLayer(screenLayers, identity, screenConfig, W, H, 'Tela');
}

function makeLayer(map: Map<string, CamLayer>, identity: string, config: VideoEncoderConfig | null, w: number, h: number, what: string): CamLayer | null {
  let l = map.get(identity);
  if (l || !config) return l ?? null;
  const c = new OffscreenCanvas(w, h);
  const ring: Packet[] = [];
  const layer: CamLayer = {
    w,
    h,
    canvas: c,
    g: c.getContext('2d', { alpha: false })!,
    ring,
    frames: 0,
    lastTs: -Infinity,
    lastSrcTs: NaN,
    encoder: new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig) layer.meta = meta;
        ring.push(packetOf(chunk));
        pruneRing(ring);
      },
      error: (e) => post({ type: 'error', message: `${what}: ${e.message}` }),
    }),
  };
  layer.encoder.configure(config);
  map.set(identity, layer);
  l = layer;
  return l;
}

/** Mesmo corte do anel da sala, para um anel de câmera. */
function pruneRing(ring: Packet[]) {
  if (ring.length < 2) return;
  const cutoff = ring[ring.length - 1].ts - replayUs - 2e6;
  let drop = 0;
  for (let i = 1; i < ring.length && ring[i].ts <= cutoff; i++) if (ring[i].key) drop = i;
  if (drop) ring.splice(0, drop);
}

/** Codifica o quadro atual de cada câmera no anel dela (chamado a cada quadro do replay). */
function encodeCams(ts: number) {
  const seen = new Set<string>();
  for (const src of sources.values()) {
    if (src.kind !== 'camera' || !src.frame || seen.has(src.identity)) continue;
    seen.add(src.identity);
    const l = camLayer(src.identity);
    if (!l || l.encoder.state !== 'configured' || l.encoder.encodeQueueSize > 3) continue;
    const f = src.frame;
    if (f.timestamp === l.lastSrcTs) continue;
    const at = captureTs(src, ts);
    if (at <= l.lastTs) continue;
    const k = Math.max(CAM_W / (f.displayWidth || CAM_W), CAM_H / (f.displayHeight || CAM_H));
    const w = (f.displayWidth || CAM_W) * k;
    const h = (f.displayHeight || CAM_H) * k;
    l.g.drawImage(f, (CAM_W - w) / 2, (CAM_H - h) / 2, w, h);
    const frame = new VideoFrame(l.canvas, { timestamp: at, duration: Math.round(1e6 / FPS) });
    const gap = at - l.lastTs > 1e6;
    l.encoder.encode(frame, { keyFrame: gap || l.frames % FPS === 0 });
    frame.close();
    l.frames++;
    l.lastTs = at;
    l.lastSrcTs = f.timestamp;
  }
}

/** Codifica o quadro atual de cada tela transmitida no anel dela (inteira, com faixas pretas se precisar). */
function encodeScreens(ts: number) {
  const seen = new Set<string>();
  for (const src of sources.values()) {
    if (src.kind !== 'screen' || !src.frame || seen.has(src.identity)) continue;
    seen.add(src.identity);
    const l = screenLayer(src.identity);
    if (!l || l.encoder.state !== 'configured' || l.encoder.encodeQueueSize > 3) continue;
    const f = src.frame;
    if (f.timestamp === l.lastSrcTs) continue;
    const at = captureTs(src, ts);
    if (at <= l.lastTs) continue;
    const k = Math.min(l.w / (f.displayWidth || l.w), l.h / (f.displayHeight || l.h));
    const w = (f.displayWidth || l.w) * k;
    const h = (f.displayHeight || l.h) * k;
    l.g.fillStyle = '#000';
    l.g.fillRect(0, 0, l.w, l.h);
    l.g.drawImage(f, (l.w - w) / 2, (l.h - h) / 2, w, h);
    const frame = new VideoFrame(l.canvas, { timestamp: at, duration: Math.round(1e6 / FPS) });
    const gap = at - l.lastTs > 1e6;
    l.encoder.encode(frame, { keyFrame: gap || l.frames % FPS === 0 });
    frame.close();
    l.frames++;
    l.lastTs = at;
    l.lastSrcTs = f.timestamp;
  }
}

/** MP4 (só vídeo) de uma câmera ou tela, a partir do começo do replay. `offset`: onde ela começa, em segundos. */
function camSnapshot(l: CamLayer, start: number): { data: ArrayBuffer; offset: number } | null {
  const first = l.ring.findIndex((p) => p.key && p.ts >= start);
  if (first < 0 || !l.meta) return null;
  const packets = l.ring.slice(first);
  const out = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: l.w, height: l.h, frameRate: FPS },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  packets.forEach((p, i) => out.addVideoChunkRaw(p.data, p.key ? 'key' : 'delta', p.ts, p.dur, i === 0 ? l.meta : undefined));
  out.finalize();
  return { data: out.target.buffer, offset: (packets[0].ts - start) / 1e6 };
}

interface CamShot {
  identity: string;
  name: string;
  color: string;
  data: ArrayBuffer;
  offset: number;
  rect: { x: number; y: number; w: number; h: number } | null;
}

interface ScreenShot {
  identity: string;
  name: string;
  data: ArrayBuffer;
  offset: number;
}

/** Monta um MP4 com o que está no anel agora. */
function snapshot(): { data: ArrayBuffer; seconds: number; cams: CamShot[]; screens: ScreenShot[]; mode: 'screen' | 'grid' } | null {
  const v = buffered.video;
  const first = v.findIndex((p) => p.key);
  if (first < 0 || !videoMeta) return null;
  const packets = v.slice(first);
  const start = packets[0].ts;
  const shift = audioClock.get() ?? 0;
  const audio = buffered.audio.filter((p) => p.ts + shift >= start);
  const out = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: FPS },
    ...(acodecName && audioMeta && audio.length ? { audio: { codec: acodecName, sampleRate: audioMeta.decoderConfig?.sampleRate ?? 48000, numberOfChannels: audioMeta.decoderConfig?.numberOfChannels ?? 2 } } : {}),
    fastStart: 'in-memory',
    // tira o mesmo tanto das duas faixas: o áudio continua junto com o vídeo
    firstTimestampBehavior: 'cross-track-offset',
  });
  packets.forEach((p, i) => out.addVideoChunkRaw(p.data, p.key ? 'key' : 'delta', p.ts, p.dur, i === 0 ? videoMeta : undefined));
  if (acodecName && audioMeta && audio.length) audio.forEach((p, i) => out.addAudioChunkRaw(p.data, 'key', p.ts + shift, p.dur, i === 0 ? audioMeta : undefined));
  out.finalize();
  const last = packets[packets.length - 1];
  const cams: CamShot[] = [];
  for (const [identity, l] of camLayers) {
    const shot = camSnapshot(l, start);
    if (!shot) continue;
    const p = people.find((x) => x.identity === identity);
    cams.push({ identity, name: p?.name ?? 'Alguém', color: p?.color ?? '#5865f2', data: shot.data, offset: shot.offset, rect: camRects.get(identity) ?? null });
  }
  const screens: ScreenShot[] = [];
  for (const [identity, l] of screenLayers) {
    const shot = camSnapshot(l, start);
    if (!shot) continue;
    screens.push({ identity, name: people.find((x) => x.identity === identity)?.name ?? 'Alguém', data: shot.data, offset: shot.offset });
  }
  return { data: out.target.buffer, seconds: (last.ts + last.dur - start) / 1e6, cams, screens, mode: sceneMode };
}

async function pickVideoConfig(bitrate: number): Promise<VideoEncoderConfig> {
  // nível do H.264: 4.2 para 1080p60, 4.0 para o resto
  const level = H >= 1080 && FPS > 30 ? '2A' : '28';
  const tries: VideoEncoderConfig[] = [];
  for (const hw of ['prefer-hardware', 'no-preference'] as const) {
    for (const codec of [`avc1.6400${level}`, `avc1.4D40${level}`, 'avc1.42E01F']) {
      tries.push({ codec, width: W, height: H, bitrate, framerate: FPS, hardwareAcceleration: hw, latencyMode: 'realtime', bitrateMode: 'variable', avc: { format: 'avc' } });
    }
  }
  for (const c of tries) {
    try {
      if ((await VideoEncoder.isConfigSupported(c)).supported) return c;
    } catch {
      // tenta o próximo
    }
  }
  throw new Error('Este computador não consegue codificar vídeo H.264 no navegador.');
}

async function pickAudioCodec(sampleRate: number, channels: number): Promise<'aac' | 'opus'> {
  try {
    const aac = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate: 128_000 });
    if (aac.supported) return 'aac';
  } catch {
    // sem AAC: Opus
  }
  return 'opus';
}

async function init(m: Extract<In, { type: 'init' }>) {
  W = m.width;
  H = m.height;
  FPS = m.fps;
  canvas = new OffscreenCanvas(W, H);
  g = canvas.getContext('2d', { alpha: false })!;
  const vconf = await pickVideoConfig(m.bitrate);
  if (m.replay) screenConfig = vconf;
  const acodec = m.audio ? await pickAudioCodec(m.audio.sampleRate, m.audio.channels) : null;
  acodecName = acodec;
  replayUs = (m.replay ?? 0) * 1e6;
  // replay: câmeras em camadas separadas (sem codificador pequeno, ficam desenhadas no vídeo, como antes)
  if (replayUs) camConfig = await pickCamConfig();

  if (!replayUs) muxer = new Muxer({
    target: new StreamTarget({
      onData: (data: Uint8Array, position: number) => {
        const copy = data.slice();
        post({ type: 'chunk', data: copy.buffer, position }, [copy.buffer]);
      },
    }),
    video: { codec: 'avc', width: W, height: H, frameRate: FPS },
    ...(m.audio && acodec ? { audio: { codec: acodec, sampleRate: m.audio.sampleRate, numberOfChannels: m.audio.channels } } : {}),
    // fragmentado: vai para o disco aos pedaços e, se o app cair, o que já foi gravado toca
    fastStart: 'fragmented',
    firstTimestampBehavior: 'offset',
    minFragmentDuration: 1,
  });

  let lastPrune = 0;
  video = new VideoEncoder({
    output: (chunk, meta) => {
      if (muxer) return muxer.addVideoChunk(chunk, meta);
      // replay: guarda no anel (a configuração do codificador vem junto do primeiro pedaço)
      if (meta?.decoderConfig) videoMeta = meta;
      buffered.video.push(packetOf(chunk));
      if (chunk.timestamp - lastPrune > 1e6) {
        lastPrune = chunk.timestamp;
        prune();
      }
    },
    error: (e) => post({ type: 'error', message: `Vídeo: ${e.message}` }),
  });
  video.configure(vconf);

  if (m.audio && acodec) {
    audio = new AudioEncoder({
      output: (chunk, meta) => {
        if (muxer) return muxer.addAudioChunk(chunk, meta);
        if (meta?.decoderConfig) audioMeta = meta;
        buffered.audio.push(packetOf(chunk));
      },
      error: (e) => post({ type: 'error', message: `Áudio: ${e.message}` }),
    });
    audio.configure(
      acodec === 'aac'
        ? { codec: 'mp4a.40.2', sampleRate: m.audio.sampleRate, numberOfChannels: m.audio.channels, bitrate: 128_000 }
        : { codec: 'opus', sampleRate: m.audio.sampleRate, numberOfChannels: m.audio.channels, bitrate: 128_000 },
    );
  }

  started = performance.now();
  ticker = setInterval(tick, 1000 / FPS);
  post({ type: 'ready', codec: vconf.codec, hardware: vconf.hardwareAcceleration, audio: acodec });
}

async function readSource(id: string, src: Source) {
  try {
    for (;;) {
      const { value, done } = await src.reader.read();
      if (done || !value) break;
      if (started) src.clock.push(nowUs(), nowUs() - value.timestamp);
      // guarda só o quadro mais novo de cada fonte
      src.frame?.close();
      src.frame = value;
    }
  } catch {
    // a faixa acabou
  }
  if (sources.get(id) === src) {
    src.frame?.close();
    sources.delete(id);
  }
}

async function readAudio(readable: ReadableStream<AudioData>) {
  audioReader = readable.getReader();
  try {
    for (;;) {
      const { value, done } = await audioReader.read();
      if (done || !value) break;
      // o pedaço só chega depois de terminado: a captura dele começou pelo menos `duration` antes
      if (replayUs && started) audioClock.push(nowUs(), nowUs() - value.duration - value.timestamp);
      if (audio && audio.state === 'configured') audio.encode(value);
      value.close();
    }
  } catch {
    // parou
  }
}

function tick() {
  if (!video || video.state !== 'configured') return;
  // o codificador está atrasado: descarta este quadro em vez de acumular fila
  if (video.encodeQueueSize > 3) {
    dropped++;
    return;
  }
  draw();
  const ts = Math.round((performance.now() - started) * 1000);
  if (replayUs && camConfig) encodeCams(ts);
  if (replayUs && screenConfig) encodeScreens(ts);
  const frame = new VideoFrame(canvas, { timestamp: ts, duration: Math.round(1e6 / FPS) });
  // replay: quadro-chave a cada segundo, para o recorte começar perto de onde a pessoa escolheu
  video.encode(frame, { keyFrame: frameNo % (replayUs ? FPS : FPS * 2) === 0 });
  frame.close();
  frameNo++;
}

async function stop() {
  clearInterval(ticker);
  try {
    await audioReader?.cancel();
  } catch {
    // ok
  }
  for (const s of sources.values()) {
    void s.reader.cancel().catch(() => {});
    s.frame?.close();
  }
  sources.clear();
  try {
    await video?.flush();
    await audio?.flush();
    muxer?.finalize();
    buffered.video = [];
    buffered.audio = [];
    for (const l of [...camLayers.values(), ...screenLayers.values()]) if (l.encoder.state !== 'closed') l.encoder.close();
    camLayers.clear();
    screenLayers.clear();
  } catch (e) {
    post({ type: 'error', message: (e as Error).message });
  }
  video?.close();
  audio?.close();
  post({ type: 'done', frames: frameNo, dropped });
}

self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data;
  switch (m.type) {
    case 'init':
      init(m).catch((err) => post({ type: 'error', message: (err as Error).message, fatal: true }));
      break;
    case 'source': {
      const src: Source = { identity: m.identity, kind: m.kind, frame: null, reader: m.readable.getReader(), clock: new RecentMin() };
      sources.get(m.id)?.reader.cancel().catch(() => {});
      sources.set(m.id, src);
      void readSource(m.id, src);
      break;
    }
    case 'remove': {
      const s = sources.get(m.id);
      if (s) {
        void s.reader.cancel().catch(() => {});
        s.frame?.close();
        sources.delete(m.id);
      }
      break;
    }
    case 'audio':
      void readAudio(m.readable);
      break;
    case 'scene':
      people = m.people;
      for (const [id, bmp] of m.avatars ?? []) {
        avatars.get(id)?.close();
        avatars.set(id, bmp);
      }
      break;
    case 'snapshot': {
      try {
        const shot = snapshot();
        if (shot) post({ type: 'snapshot', id: m.id, data: shot.data, seconds: shot.seconds, cams: shot.cams, screens: shot.screens, mode: shot.mode }, [shot.data, ...shot.cams.map((c) => c.data), ...shot.screens.map((c) => c.data)]);
        else post({ type: 'snapshot', id: m.id, error: 'O replay ainda não guardou nada. Espere uns segundos.' });
      } catch (e) {
        post({ type: 'snapshot', id: m.id, error: (e as Error).message });
      }
      break;
    }
    case 'stop':
      void stop();
      break;
  }
};

// ---------------------------------------------------------------- desenho (mesmo layout de callVideo.ts)

function round(x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function drawFrame(f: VideoFrame, x: number, y: number, w: number, h: number, r: number, fit: 'cover' | 'contain') {
  const vw = f.displayWidth;
  const vh = f.displayHeight;
  g.save();
  round(x, y, w, h, r);
  g.clip();
  g.fillStyle = '#000';
  g.fillRect(x, y, w, h);
  if (vw && vh) {
    const k = fit === 'cover' ? Math.max(w / vw, h / vh) : Math.min(w / vw, h / vh);
    g.drawImage(f, x + (w - vw * k) / 2, y + (h - vh * k) / 2, vw * k, vh * k);
  }
  g.restore();
}

function ring(x: number, y: number, w: number, h: number, r: number, s: number) {
  g.save();
  g.lineWidth = 5 * s;
  g.strokeStyle = '#3ba55c';
  round(x, y, w, h, r);
  g.stroke();
  g.restore();
}

function dot(p: Person, cx: number, cy: number, r: number, s: number, withRing = true) {
  g.save();
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = p.color;
  g.fill();
  const img = avatars.get(p.identity);
  if (img) {
    g.clip();
    g.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  } else {
    g.fillStyle = '#fff';
    g.font = `800 ${Math.round(r * 0.9)}px "Nunito Sans", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText((p.name.trim()[0] ?? '?').toUpperCase(), cx, cy + r * 0.04);
  }
  g.restore();
  if (p.speaking && withRing) {
    g.save();
    g.lineWidth = 4 * s;
    g.strokeStyle = '#3ba55c';
    g.beginPath();
    g.arc(cx, cy, r + 5 * s, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
}

function label(text: string, x: number, y: number, s: number, anchor: 'top' | 'bottom') {
  g.save();
  g.font = `700 ${Math.round(24 * s)}px "Nunito Sans", system-ui, sans-serif`;
  const pad = 12 * s;
  const w = Math.min(g.measureText(text).width, 600 * s) + pad * 2;
  const h = 38 * s;
  const top = anchor === 'top' ? y : y - h;
  g.fillStyle = 'rgba(10,12,18,0.72)';
  round(x, top, w, h, h / 2);
  g.fill();
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, x + pad, top + h / 2, 600 * s);
  g.restore();
}

function draw() {
  const s = H / 1080;
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0d1018');
  bg.addColorStop(1, '#151a26');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  const all = [...sources.values()].filter((x) => x.frame);
  const screens = all.filter((x) => x.kind === 'screen');
  const cams = new Map(all.filter((x) => x.kind === 'camera').map((x) => [x.identity, x]));
  // replay com camadas: a câmera fica de fora do vídeo da sala (o editor desenha por cima) e só guardamos o lugar
  const layered = replayUs > 0 && !!camConfig;
  const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
  const rect = (id: string, x: number, y: number, w: number, h: number) => rects.set(id, { x: x / W, y: y / H, w: w / W, h: h / H });
  sceneMode = screens.length ? 'screen' : 'grid';
  const name = (id: string) => people.find((p) => p.identity === id)?.name ?? 'Alguém';
  const m = 28 * s;

  if (screens.length) {
    const w = (W - m * (screens.length + 1)) / screens.length;
    screens.forEach((src, i) => {
      const x = m + i * (w + m);
      if (replayUs > 0 && screenLayers.has(src.identity)) return;
      drawFrame(src.frame!, x, m, w, H - 2 * m, 18 * s, 'contain');
      label(`Tela de ${name(src.identity)}`, x + 16 * s, m + 16 * s, s, 'top');
    });
    const bh = Math.round(H * 0.2);
    const bw = Math.round(bh * (16 / 9));
    let x = W - m - 12 * s - bw;
    for (const p of people) {
      const cam = cams.get(p.identity);
      if (!cam) continue;
      const y = H - m - 12 * s - bh;
      if (layered) rect(p.identity, x, y, bw, bh);
      else {
        g.save();
        g.shadowColor = 'rgba(0,0,0,0.55)';
        g.shadowBlur = 24 * s;
        g.shadowOffsetY = 6 * s;
        drawFrame(cam.frame!, x, y, bw, bh, 16 * s, 'cover');
        g.restore();
        if (p.speaking) ring(x, y, bw, bh, 16 * s, s);
        label(p.name, x + 10 * s, y + bh - 10 * s, s * 0.8, 'bottom');
      }
      x -= bw + 14 * s;
      if (x < W * 0.35) break;
    }
    let cx = m + 22 * s;
    const r = 30 * s;
    for (const p of people) {
      if (cams.has(p.identity)) continue;
      dot(p, cx + r, H - m - 22 * s - r, r, s);
      cx += r * 2 + 14 * s;
      if (cx > W * 0.4) break;
    }
    camRects = rects;
    return;
  }

  const n = Math.max(1, people.length);
  const cols = Math.ceil(Math.sqrt(n * (W / H) * (9 / 16)));
  const rows = Math.ceil(n / cols);
  const gap = 18 * s;
  const tw = (W - m * 2 - gap * (cols - 1)) / cols;
  const th = Math.min((H - m * 2 - gap * (rows - 1)) / rows, (tw * 9) / 16);
  const top = (H - (th * rows + gap * (rows - 1))) / 2;
  people.forEach((p, i) => {
    const r = Math.floor(i / cols);
    const inRow = Math.min(cols, n - r * cols);
    const left = (W - (tw * inRow + gap * (inRow - 1))) / 2;
    const x = left + (i % cols) * (tw + gap);
    const y = top + r * (th + gap);
    const cam = cams.get(p.identity);
    if (cam && layered) {
      // a câmera vem por cima no editor: o quadro fica vazio aqui (mover a câmera não deixa um "fantasma" da pessoa)
      rect(p.identity, x, y, tw, th);
      return;
    }
    if (cam) drawFrame(cam.frame!, x, y, tw, th, 22 * s, 'cover');
    else {
      round(x, y, tw, th, 22 * s);
      g.fillStyle = '#1c2230';
      g.fill();
      dot(p, x + tw / 2, y + th / 2, Math.min(tw, th) * 0.2, s, false);
    }
    if (p.speaking) ring(x, y, tw, th, 22 * s, s);
    label(p.name, x + 14 * s, y + th - 14 * s, s, 'bottom');
  });
  camRects = rects;
}
