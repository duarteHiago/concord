// Gravação da sala no próprio aparelho: nada da gravação vai para o servidor (só o aviso de que alguém está
// gravando, para todos verem o selo). Grava o áudio que já chega até você pelo LiveKit:
// - "Tudo junto": todas as vozes misturadas num arquivo;
// - "Uma faixa por pessoa": um arquivo por participante, todos no mesmo relógio (para editar, como podcast).
// Os arquivos vão sendo gravados no disco aos pedaços (a cada poucos segundos), então uma call longa não
// enche a memória e, se o app fechar no meio, perde no máximo os últimos segundos.
import { Track, type Room } from 'livekit-client';
import { FastRoomVideo, RoomVideo, canRecordVideoFast, type PersonInfo, type VideoQuality } from './callVideo';
import { SourceRecorder, canRecordSources, type LiveSource } from './callSources';
import { fixMp4Duration } from './mp4Duration';

export type RecordMode = 'mixed' | 'tracks' | 'both';

export interface RecordOptions {
  mode: RecordMode;
  /** incluir o áudio das transmissões de tela (vídeos, jogos) */
  streamAudio: boolean;
  /** pasta escolhida (File System Access) ou a pasta temporária do navegador (ver `temp`) */
  dir: FileSystemDirectoryHandle | null;
  /** `dir` é a pasta temporária do navegador (OPFS): ao parar, os arquivos baixam e a pasta é limpa depois */
  temp: boolean;
  roomName: string;
  /** nome de exibição de cada pessoa (identidade do LiveKit = id do usuário) */
  nameOf: (identity: string) => string;
  /** nome, cor e foto (para o vídeo da sala) */
  infoOf: (identity: string) => PersonInfo;
  myIdentity: string;
  /** gravar também o vídeo da sala (tela e câmeras), com o áudio misturado */
  video: VideoQuality | null;
  /**
   * Gravar por fonte: as telas e câmeras escolhidas ("<id>:screen", "<id>:camera"), cada uma num arquivo.
   * Quando o navegador suporta, vale no lugar de `video` (que fica como reserva).
   */
  sources: string[] | null;
  /**
   * Replay (clipes): nada vai para o disco; o vídeo da sala com as vozes fica num anel com os últimos N segundos,
   * e `snapshot()` devolve um MP4 com eles. Só pelo caminho leve (worker + placa de vídeo).
   */
  replay?: number;
}

export interface RecordingSummary {
  folder: string | null;
  files: string[];
  seconds: number;
}

/** Dá para gravar neste navegador? (o iOS e navegadores antigos não têm MediaRecorder de áudio) */
export const canRecord = () => typeof window !== 'undefined' && 'MediaRecorder' in window && 'AudioContext' in window;
/** Dá para escolher uma pasta e gravar direto nela? (Chrome, Edge, app desktop) */
export const canPickFolder = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

/**
 * Dá para gravar no armazenamento privado do navegador (OPFS)? Fica no disco, sem pedir permissão, e funciona
 * onde não dá para escolher pasta (Brave, Firefox, app desktop): grava aos pedaços e baixa ao parar.
 */
export const canUseTempStorage = () =>
  typeof navigator !== 'undefined' &&
  typeof navigator.storage?.getDirectory === 'function' &&
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype;

const TEMP_DIR = 'concord-gravacoes';

/** Pasta temporária para uma gravação nova. Apaga as anteriores (já baixadas na gravação passada). */
export async function tempRecordingDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(TEMP_DIR, { create: true });
  const old: string[] = [];
  for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) old.push(name);
  await Promise.all(old.map((n) => dir.removeEntry(n, { recursive: true }).catch(() => {})));
  return dir;
}

function download(file: Blob, name: string) {
  // o arquivo vem do disco (OPFS): o navegador baixa sem carregar tudo na memória
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}

/** Formato: MP4/AAC abre em qualquer editor; WebM/Opus é a reserva. */
function pickFormat(): { mime: string; ext: string } {
  for (const [mime, ext] of [
    ['audio/mp4;codecs=mp4a.40.2', 'm4a'],
    ['audio/mp4', 'm4a'],
    ['audio/webm;codecs=opus', 'webm'],
    ['audio/webm', 'webm'],
  ] as const) {
    if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  }
  return { mime: '', ext: 'webm' };
}

/** Vídeo: MP4 (H.264 + AAC) abre em qualquer editor e player; WebM é a reserva. */
function pickVideoFormat(): { mime: string; ext: string } {
  for (const [mime, ext] of [
    ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'mp4'],
    ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'],
    ['video/webm;codecs=vp8,opus', 'webm'],
  ] as const) {
    if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  }
  return { mime: '', ext: 'webm' };
}

const safeName = (s: string) =>
  s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'sem-nome';

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}h${pad(d.getMinutes())}`;
const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};

// ---------------------------------------------------------------- destino dos arquivos

interface Sink {
  name: string;
  push(chunk: Blob): void;
  /** escreve numa posição do arquivo (o empacotador de MP4 pode voltar e corrigir um trecho) */
  pushAt(chunk: Blob, position: number): void;
  /** grava no disco o que acumulou (a pasta escolhida vai sendo atualizada durante a gravação) */
  flush(): Promise<void>;
  /** fecha e devolve o arquivo final (null quando já foi baixado) */
  finish(): Promise<File | null>;
}

/**
 * Arquivo numa pasta: durante a gravação vai para "<nome>.parte" (acrescenta no fim e fecha a cada flush, então
 * o que foi fechado já está salvo; se o app cair, o .parte toca no VLC). Ao terminar, escreve o arquivo final
 * com a duração consertada (ver mp4Duration.ts) e apaga o .parte.
 */
function fileSink(dir: FileSystemDirectoryHandle, name: string): Sink {
  const partName = `${name}.parte`;
  let handle: FileSystemFileHandle | null = null;
  let size = 0;
  /** pedaços a gravar; `at` = posição fixa (senão, no fim) */
  let pending: { blob: Blob; at?: number }[] = [];
  let queued = 0; // tamanho do arquivo contando o que ainda está na fila
  let writing = Promise.resolve();
  const flush = () => {
    writing = writing.then(async () => {
      if (!pending.length) return;
      const items = pending;
      pending = [];
      handle ??= await dir.getFileHandle(partName, { create: true });
      const w = await handle.createWritable({ keepExistingData: true });
      // pedaços seguidos no fim viram uma escrita só
      let run: Blob[] = [];
      const writeRun = async () => {
        if (!run.length) return;
        const blob = new Blob(run);
        run = [];
        await w.seek(size);
        await w.write(blob);
        size += blob.size;
      };
      for (const it of items) {
        if (it.at === undefined || it.at === size + run.reduce((n, b) => n + b.size, 0)) run.push(it.blob);
        else {
          await writeRun();
          await w.seek(it.at);
          await w.write(it.blob);
          size = Math.max(size, it.at + it.blob.size);
        }
      }
      await writeRun();
      await w.close();
    });
    return writing;
  };
  const finish = async () => {
    await flush();
    if (!handle) return null;
    const part = await handle.getFile();
    const fixed = /\.(m4a|mp4)$/.test(name) ? await fixMp4Duration(part) : null;
    const final = await dir.getFileHandle(name, { create: true });
    const w = await final.createWritable();
    await w.write(fixed?.blob ?? part);
    await w.close();
    await dir.removeEntry(partName);
    return final.getFile();
  };
  return {
    name,
    push: (c) => {
      pending.push({ blob: c });
      queued += c.size;
    },
    pushAt: (c, position) => {
      pending.push({ blob: c, at: position });
      queued = Math.max(queued, position + c.size);
    },
    flush,
    finish,
  };
}

/** Sem pasta (Firefox, Safari): junta na memória e baixa ao parar. */
function downloadSink(name: string, mime: string): Sink {
  const chunks: Blob[] = [];
  return {
    name,
    push: (c) => chunks.push(c),
    // na memória só cabe o que vem em ordem (o vídeo sempre grava no disco)
    pushAt: (c) => chunks.push(c),
    flush: async () => {},
    finish: async () => {
      if (!chunks.length) return null;
      const raw = new Blob(chunks, { type: mime });
      const fixed = /\.(m4a|mp4)$/.test(name) ? await fixMp4Duration(raw) : null;
      download(fixed?.blob ?? raw, name);
      return null;
    },
  };
}

/** Replay: não grava arquivo nenhum (o vídeo fica no anel do worker). */
function nullSink(name: string): Sink {
  return { name, push: () => {}, pushAt: () => {}, flush: async () => {}, finish: async () => null };
}

// ---------------------------------------------------------------- gravação

interface Lane {
  /** destino de áudio onde as vozes são ligadas (faixas de áudio); o vídeo usa a mistura */
  dest: MediaStreamAudioDestinationNode | null;
  sink: Sink;
  /** para de gravar e espera o último pedaço */
  stop: () => Promise<void>;
}

interface Person {
  name: string;
  joinedAtMs: number;
  lane: Lane | null;
}

export class CallRecorder {
  private ctx: AudioContext;
  private mix: GainNode;
  private compressor: DynamicsCompressorNode;
  private mixLane: Lane | null = null;
  private videoLane: Lane | null = null;
  /** codificador do vídeo (caminho leve): para mostrar e diagnosticar */
  videoInfo: { codec: string; hardware: string; audio: string | null } | null = null;
  private roomVideo: RoomVideo | null = null;
  private fast: FastRoomVideo | null = null;
  private sourceRec: SourceRecorder | null = null;
  private sourceSinks: Sink[] = [];
  private people = new Map<string, Person>();
  /** fonte ligada por id da faixa do navegador (MediaStreamTrack): quando a faixa muda, religa */
  private sources = new Map<string, { node: MediaStreamAudioSourceNode; identity: string }>();
  private format = pickFormat();
  private folder: FileSystemDirectoryHandle | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  readonly startedAt = Date.now();

  private constructor(
    private room: Room,
    private opts: RecordOptions,
    ctx: AudioContext,
  ) {
    this.ctx = ctx;
    // barramento da mistura com um compressor leve: várias pessoas falando juntas não estouram
    this.mix = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 3;
    this.mix.connect(comp);
    this.compressor = comp;
  }

  /**
   * Crie o `ctx` direto no clique da pessoa (o navegador só libera áudio com um gesto) e passe para cá.
   */
  static async start(room: Room, opts: RecordOptions, ctx: AudioContext): Promise<CallRecorder> {
    // o navegador pode segurar o áudio para sempre sem gesto: não fica esperando
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 2000))]);
    if (ctx.state !== 'running') {
      void ctx.close();
      throw new Error('O navegador não liberou o áudio. Clique em "Começar a gravar" de novo.');
    }
    const r = new CallRecorder(room, opts, ctx);
    if (opts.dir) r.folder = await opts.dir.getDirectoryHandle(safeName(`Concord - ${opts.roomName} - ${stamp()}`), { create: true });
    if (opts.replay) {
      const audio = r.ctx.createMediaStreamDestination();
      r.compressor.connect(audio);
      try {
        r.videoLane = await r.fastVideoLane(audio);
      } catch (err) {
        void ctx.close();
        throw err;
      }
      if (!r.videoLane) {
        void ctx.close();
        throw new Error('Este navegador não consegue guardar o replay. Use o Chrome, o Edge ou o app do Concord.');
      }
      r.sync();
      r.timers.push(setInterval(() => r.sync(), 1500));
      return r;
    }
    if (opts.mode !== 'tracks') {
      const dest = r.ctx.createMediaStreamDestination();
      r.compressor.connect(dest);
      r.mixLane = r.lane(dest.stream, `sala-completa.${r.format.ext}`, r.format.mime, null);
      r.mixLane.dest = dest;
    }
    if (opts.sources && canRecordSources()) {
      // por fonte: cada tela ou câmera escolhida num arquivo, com as vozes misturadas
      const audio = r.ctx.createMediaStreamDestination();
      r.compressor.connect(audio);
      const label = (s: LiveSource) => `${s.kind === 'screen' ? 'tela' : 'camera'} - ${safeName(opts.nameOf(s.identity))}`;
      r.sourceRec = await SourceRecorder.start(
        room,
        r.startedAt,
        audio.stream.getAudioTracks()[0],
        opts.sources,
        (name) => {
          const sink = r.folder ? fileSink(r.folder, name) : downloadSink(name, 'video/mp4');
          r.sourceSinks.push(sink);
          return sink;
        },
        label,
        (message) => console.warn('[gravação]', message),
      );
    } else if (opts.video) {
      // vídeo da sala + a mistura de todas as vozes, num arquivo só. Primeiro o caminho leve (worker + placa de
      // vídeo); sem ele, o canvas com MediaRecorder.
      const audio = r.ctx.createMediaStreamDestination();
      r.compressor.connect(audio);
      r.videoLane = await r.fastVideoLane(audio);
      if (!r.videoLane) {
        r.roomVideo = new RoomVideo(room, opts.video, opts.infoOf);
        const vf = pickVideoFormat();
        const stream = new MediaStream([r.roomVideo.stream(), ...audio.stream.getAudioTracks()]);
        r.videoLane = r.lane(stream, `sala-video.${vf.ext}`, vf.mime, r.roomVideo.bitrate);
      }
    }
    r.sync();
    // a cada 1,5 s: entra gente, sai gente, alguém liga o microfone ou troca de efeito (a faixa muda)
    r.timers.push(setInterval(() => r.sync(), 1500));
    // a cada 4 s: grava no disco o que acumulou
    r.timers.push(setInterval(() => void r.flushAll(), 4000));
    return r;
  }

  private lane(stream: MediaStream, fileName: string, mime: string, videoBps: number | null): Lane {
    const sink = this.folder ? fileSink(this.folder, fileName) : downloadSink(fileName, mime);
    const recorder = new MediaRecorder(stream, {
      ...(mime ? { mimeType: mime } : {}),
      audioBitsPerSecond: 128_000,
      ...(videoBps ? { videoBitsPerSecond: videoBps } : {}),
    });
    recorder.ondataavailable = (e) => e.data.size && sink.push(e.data);
    recorder.start(1000);
    const stop = () =>
      new Promise<void>((resolve) => {
        if (recorder.state === 'inactive') return resolve();
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.stop();
      });
    return { dest: null, sink, stop };
  }

  /**
   * Vídeo pelo caminho leve: worker + placa de vídeo (ver FastRoomVideo). null se o navegador não tiver ou se o
   * codificador não abrir neste PC; aí fica o caminho do canvas.
   */
  private async fastVideoLane(audio: MediaStreamAudioDestinationNode): Promise<Lane | null> {
    if (!canRecordVideoFast() || !this.opts.video) return null;
    const name = 'sala-video.mp4';
    const sink = this.opts.replay ? nullSink(name) : this.folder ? fileSink(this.folder, name) : downloadSink(name, 'video/mp4');
    try {
      const v = await FastRoomVideo.start(
        this.room,
        this.opts.video,
        this.opts.infoOf,
        audio.stream.getAudioTracks()[0],
        (data, position) => sink.pushAt(new Blob([data as Uint8Array<ArrayBuffer>]), position),
        (message) => console.warn('[gravação]', message),
        this.opts.replay,
      );
      this.fast = v;
      this.videoInfo = v.info;
      return { dest: null, sink, stop: async () => void (await v.stop()) };
    } catch (err) {
      console.warn('[gravação] caminho leve indisponível, usando o canvas:', (err as Error).message);
      return null;
    }
  }

  /** Faixas de áudio que estão chegando agora (e o seu microfone), por pessoa. */
  private currentTracks(): { identity: string; track: MediaStreamTrack }[] {
    const out: { identity: string; track: MediaStreamTrack }[] = [];
    const wanted = (source: Track.Source) => source === Track.Source.Microphone || (this.opts.streamAudio && source === Track.Source.ScreenShareAudio);
    for (const p of this.room.remoteParticipants.values()) {
      for (const pub of p.audioTrackPublications.values()) {
        const t = pub.track?.mediaStreamTrack;
        if (pub.isSubscribed && t && t.readyState === 'live' && wanted(pub.source)) out.push({ identity: p.identity, track: t });
      }
    }
    const local = this.room.localParticipant;
    for (const pub of local.audioTrackPublications.values()) {
      // a faixa publicada já vem com a redução de ruído e o efeito de voz: grava o que os outros ouvem
      const t = pub.track?.mediaStreamTrack;
      if (t && t.readyState === 'live' && wanted(pub.source)) out.push({ identity: local.identity, track: t });
    }
    return out;
  }

  private person(identity: string): Person {
    let p = this.people.get(identity);
    if (!p) {
      p = { name: this.opts.nameOf(identity), joinedAtMs: Date.now() - this.startedAt, lane: null };
      if (this.opts.mode !== 'mixed') {
        const dest = this.ctx.createMediaStreamDestination();
        // nomes repetidos ganham número, para um arquivo não sobrescrever o outro
        const used = new Set([...this.people.values()].map((x) => x.lane?.sink.name));
        let file = `${safeName(p.name)}.${this.format.ext}`;
        for (let i = 2; used.has(file); i++) file = `${safeName(p.name)} (${i}).${this.format.ext}`;
        p.lane = this.lane(dest.stream, file, this.format.mime, null);
        p.lane.dest = dest;
      }
      this.people.set(identity, p);
    }
    return p;
  }

  private sync() {
    const live = this.currentTracks();
    const ids = new Set(live.map((l) => l.track.id));
    for (const [id, s] of this.sources) {
      if (!ids.has(id)) {
        s.node.disconnect();
        this.sources.delete(id);
      }
    }
    for (const { identity, track } of live) {
      if (this.sources.has(track.id)) continue;
      const node = this.ctx.createMediaStreamSource(new MediaStream([track]));
      if (this.mixLane || this.videoLane || this.sourceRec) node.connect(this.mix);
      const lane = this.person(identity).lane;
      if (lane?.dest) node.connect(lane.dest);
      this.sources.set(track.id, { node, identity });
    }
  }

  private lanes(): Lane[] {
    return [this.videoLane, this.mixLane, ...[...this.people.values()].map((p) => p.lane)].filter((l): l is Lane => !!l);
  }

  private flushAll() {
    return Promise.all([...this.lanes().map((l) => l.sink), ...this.sourceSinks].map((s) => s.flush()));
  }

  get trackCount() {
    return this.lanes().length + (this.sourceRec?.files.filter((f) => f.startMs !== null).length ?? 0);
  }

  /** Gravando por fonte (dá para escolher e trocar as fontes)? */
  get bySource() {
    return !!this.sourceRec;
  }

  /** Replay: MP4 com os últimos segundos da sala. */
  snapshot() {
    if (!this.fast || !this.opts.replay) return Promise.reject(new Error('O replay não está ligado.'));
    return this.fast.snapshot();
  }

  /** Troca as fontes gravadas no meio da gravação. */
  setSources(keys: string[]) {
    this.sourceRec?.setWanted(keys);
  }

  async stop(): Promise<RecordingSummary> {
    this.timers.forEach(clearInterval);
    const lanes = this.lanes();
    // espera o último pedaço de cada gravador antes de fechar os arquivos
    await Promise.all(lanes.map((l) => l.stop()));
    this.roomVideo?.stop();
    await this.sourceRec?.stop();
    // fontes que chegaram a gravar alguma coisa (uma tela escolhida que nunca transmitiu não vira arquivo)
    const recorded = this.sourceRec?.files.filter((f) => f.startMs !== null) ?? [];
    const sinks = [...lanes.map((l) => l.sink), ...this.sourceSinks.filter((s) => recorded.some((f) => f.name === s.name))];
    const finals = await Promise.all(sinks.map((s) => s.finish()));
    for (const s of this.sources.values()) s.node.disconnect();
    const seconds = Math.round((Date.now() - this.startedAt) / 1000);
    const files = sinks.map((s) => s.name);
    void this.ctx.close();
    if (this.opts.temp) {
      // pasta temporária: baixa cada arquivo (um pouco espaçados, para o navegador não barrar)
      const prefix = safeName(`Concord - ${this.opts.roomName} - ${stamp(new Date(this.startedAt))}`);
      for (const [i, f] of finals.entries()) {
        if (!f) continue;
        download(f, `${prefix} - ${files[i]}`);
        await new Promise((r) => setTimeout(r, 400));
      }
      return { folder: null, files, seconds };
    }
    if (this.folder) await this.writeReadme(files, seconds);
    return { folder: this.folder?.name ?? null, files, seconds };
  }

  private async writeReadme(files: string[], seconds: number) {
    const lines = [
      `Gravação da sala "${this.opts.roomName}" no Concord`,
      `Começou em ${new Date(this.startedAt).toLocaleString('pt-BR')} · duração ${clock(seconds * 1000)}`,
      '',
      'Arquivos:',
      ...files.map((f) => `- ${f}`),
    ];
    const late = [...this.people.values()].filter((p) => p.lane && p.joinedAtMs > 3000);
    if (late.length) {
      lines.push('', 'Quem entrou depois do começo (a faixa da pessoa começa nesse ponto da gravação):');
      for (const p of late) lines.push(`- ${p.lane!.sink.name} (${p.name}): começa em ${clock(p.joinedAtMs)}`);
    }
    const lateVideo = (this.sourceRec?.files ?? []).filter((f) => f.startMs !== null && f.startMs > 3000);
    if (lateVideo.length) {
      lines.push('', 'Vídeos que começaram depois (o arquivo começa nesse ponto da gravação):');
      for (const f of lateVideo) lines.push(`- ${f.name}: começa em ${clock(f.startMs!)}`);
    }
    lines.push('', 'A gravação ficou só neste computador: nada dela foi enviado para o Concord.');
    const h = await this.folder!.getFileHandle('LEIA-ME.txt', { create: true });
    const w = await h.createWritable();
    await w.write(lines.join('\n'));
    await w.close();
  }
}
