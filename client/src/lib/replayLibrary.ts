// Replays salvos no aparelho: cada "salvar replay" vira um MP4 de até 2 min guardado no disco privado do navegador
// (OPFS), sem subir nada. Dali a pessoa abre o editor, recorta um trecho e, se quiser, publica nos clipes do
// servidor. Fica só um punhado (os mais velhos saem) para não encher o disco; quem quiser guardar baixa o arquivo.
// Sem OPFS (navegador antigo), os replays ficam só na memória até fechar o app.

export interface ReplayMeta {
  id: string;
  serverId: string;
  serverName: string;
  roomName: string;
  createdAt: number;
  seconds: number;
  size: number;
}

/** quantos replays ficam guardados */
export const REPLAY_KEEP = 6;
const DIR = 'concord-replays';
const memory = new Map<string, { meta: ReplayMeta; blob: Blob }>();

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

export async function saveReplay(data: Blob, meta: Omit<ReplayMeta, 'id' | 'size'>): Promise<ReplayMeta> {
  const full: ReplayMeta = { ...meta, id: `${meta.createdAt}-${Math.random().toString(36).slice(2, 8)}`, size: data.size };
  const d = await dir();
  if (d) {
    try {
      await write(d, `${full.id}.mp4`, data);
      await write(d, `${full.id}.json`, JSON.stringify(full));
    } catch {
      // disco cheio ou sem permissão: fica na memória
      memory.set(full.id, { meta: full, blob: data });
    }
  } else memory.set(full.id, { meta: full, blob: data });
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

export async function removeReplay(id: string) {
  memory.delete(id);
  const d = await dir();
  if (!d) return;
  await d.removeEntry(`${id}.mp4`).catch(() => {});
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
