// Pedacinhos usados pelo feed, pelo editor e pela entrada dos clipes.
import { getToken } from '../../lib/api';
import type { Highlight } from '../../lib/types';

export function timeAgo(t: number) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 30) return `há ${Math.floor(s / 86400)} d`;
  return new Date(t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** 0:07 · 1:42 (com décimo quando pedir: 0:07,4) */
export function clock(sec: number, tenths = false) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const whole = Math.floor(rest);
  const base = `${m}:${String(whole).padStart(2, '0')}`;
  return tenths ? `${base},${Math.floor((rest - whole) * 10)}` : base;
}

export const compact = (n: number) => (n < 1000 ? String(n) : n < 10_000 ? `${(n / 1000).toFixed(1).replace('.', ',')} mil` : `${Math.floor(n / 1000)} mil`);

/** Publica o recorte no feed do servidor, com o andamento do envio. */
export function uploadClip(serverId: string, file: Blob, title: string, onProgress: (p: number) => void): Promise<Highlight> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/servers/${serverId}/highlights?title=${encodeURIComponent(title)}`);
    xhr.setRequestHeader('Content-Type', 'video/mp4');
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: { error?: string } & Partial<Highlight> = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // resposta sem JSON
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as Highlight);
      else reject(new Error(data.error ?? (xhr.status === 413 ? 'O clipe ficou grande demais. Recorte um trecho menor.' : `Erro ${xhr.status}`)));
    };
    xhr.onerror = () => reject(new Error('Sem conexão com o Concord. Tente de novo.'));
    xhr.send(file);
  });
}
