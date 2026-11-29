// Replays salvos no aparelho: cada "salvar replay" vira um MP4 de até 2 min guardado no disco privado do navegador
// (OPFS), sem subir nada. Dali a pessoa abre o editor, recorta um trecho e, se quiser, publica nos clipes do
// servidor. Fica só um punhado (os mais velhos saem) para não encher o disco; quem quiser guardar baixa o arquivo.
// Sem OPFS (navegador antigo), os replays ficam só na memória até fechar o app.

/** Câmera guardada à parte (camada do editor): arquivo `<id>-cam<n>.mp4`. */
export interface ReplayCam {
  identity: string;
  name: string;
  color: string;
  /** onde a câmera começa, em segundos do replay */
  offset: number;
  rect: { x: number; y: number; w: number; h: number } | null;
  file: string;
}

/** Tela transmitida guardada à parte (camada do editor): arquivo `<id>-scr<n>.mp4`. */
export interface ReplayScreen {
  identity: string;
  name: string;
  offset: number;
  file: string;
}

export interface ReplayMeta {
  id: string;
  serverId: string;
  serverName: string;
  roomName: string;
  createdAt: number;
  seconds: number;
  size: number;
  /** câmeras separadas (replays novos); sem isso, as câmeras estão desenhadas no vídeo */
  cams?: ReplayCam[];
  /** telas separadas (replays a partir das telas em camadas); sem isso, as telas estão desenhadas no vídeo */
  screens?: ReplayScreen[];
  mode?: 'screen' | 'grid';
}

/** quantos replays ficam guardados */
export const REPLAY_KEEP = 6;
const DIR = 'concord-replays';
const memory = new Map<string, { meta: ReplayMeta; blob: Blob }>();
const camMemory = new Map<string, Blob>();

const hasOpfs = () => typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function' && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;

async function dir(): Promise<FileSystemDirectoryHandle | null> {
  if (!hasOpfs()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(DIR, { create: true });
  } catch {
    return null;
  }
}

async function write(d: FileSystemDirectoryHandle, name: string, data: Blob | string) {
  const h = await d.getFileHandle(name, { create: true });
  const w = await h.createWritable();
  await w.write(data);
  await w.close();
}

export async function listReplays(): Promise<ReplayMeta[]> {
  const d = await dir();
  const out: ReplayMeta[] = [...memory.values()].map((x) => x.meta);
  if (d) {
    for await (const name of (d as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (!name.endsWith('.json')) continue;
      try {
        const meta = JSON.parse(await (await (await d.getFileHandle(name)).getFile()).text()) as ReplayMeta;
        out.push(meta);
      } catch {
        // metadado quebrado: ignora
      }
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveReplay(
  data: Blob,
  meta: Omit<ReplayMeta, 'id' | 'size' | 'cams' | 'screens'>,
  cams: (Omit<ReplayCam, 'file'> & { data: Blob })[] = [],
  screens: (Omit<ReplayScreen, 'file'> & { data: Blob })[] = [],
): Promise<ReplayMeta> {
  const id = `${meta.createdAt}-${Math.random().toString(36).slice(2, 8)}`;
  const camMeta: ReplayCam[] = cams.map(({ data: _d, ...c }, i) => ({ ...c, file: `${id}-cam${i}.mp4` }));
  const screenMeta: ReplayScreen[] = screens.map(({ data: _d, ...c }, i) => ({ ...c, file: `${id}-scr${i}.mp4` }));
  const extra = [...cams, ...screens].reduce((n, c) => n + c.data.size, 0);
  const full: ReplayMeta = { ...meta, id, size: data.size + extra, ...(camMeta.length ? { cams: camMeta } : {}), ...(screenMeta.length ? { screens: screenMeta } : {}) };
  const d = await dir();
  const keepInMemory = () => {
    memory.set(full.id, { meta: full, blob: data });
    cams.forEach((c, i) => camMemory.set(camMeta[i].file, c.data));
    screens.forEach((c, i) => camMemory.set(screenMeta[i].file, c.data));
  };
  if (d) {
    try {
      await write(d, `${full.id}.mp4`, data);
      for (const [i, c] of cams.entries()) await write(d, camMeta[i].file, c.data);
      for (const [i, c] of screens.entries()) await write(d, screenMeta[i].file, c.data);
      await write(d, `${full.id}.json`, JSON.stringify(full));
    } catch {
      // disco cheio ou sem permissão: fica na memória
      keepInMemory();
    }
  } else keepInMemory();
  // os mais velhos saem
  const all = await listReplays();
  for (const old of all.slice(REPLAY_KEEP)) await removeReplay(old.id);
  return full;
}

export async function replayFile(id: string): Promise<Blob | null> {
  const mem = memory.get(id);
  if (mem) return mem.blob;
  const d = await dir();
  if (!d) return null;
  try {
    return await (await d.getFileHandle(`${id}.mp4`)).getFile();
  } catch {
    return null;
  }
}

/** O vídeo de uma câmera separada de um replay. */
export async function replayCamFile(file: string): Promise<Blob | null> {
  const mem = camMemory.get(file);
  if (mem) return mem;
  const d = await dir();
  if (!d) return null;
  try {
    return await (await d.getFileHandle(file)).getFile();
  } catch {
    return null;
  }
}

export async function removeReplay(id: string) {
  const meta = memory.get(id)?.meta ?? (await listReplays()).find((m) => m.id === id);
  memory.delete(id);
  const files = [...(meta?.cams ?? []), ...(meta?.screens ?? [])].map((c) => c.file);
  for (const f of files) camMemory.delete(f);
  const d = await dir();
  if (!d) return;
  await d.removeEntry(`${id}.mp4`).catch(() => {});
  for (const f of files) await d.removeEntry(f).catch(() => {});
  await d.removeEntry(`${id}.json`).catch(() => {});
}

/** Baixa um arquivo (do disco: o navegador não carrega tudo na memória). */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}

const pad = (n: number) => String(n).padStart(2, '0');
export const replayFileName = (m: Pick<ReplayMeta, 'roomName' | 'createdAt'>, suffix = '') => {
  const d = new Date(m.createdAt);
  const room = m.roomName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 40) || 'sala';
  return `Concord - ${room} - ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}h${pad(d.getMinutes())}m${pad(d.getSeconds())}${suffix}.mp4`;
};
