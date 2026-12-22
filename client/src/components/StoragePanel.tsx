// Configurações do servidor → Armazenamento: quanto o servidor ocupa, o prazo dos anexos e clipes e o que vai sair
// (regras em server/src/storage.ts). Só quem gerencia o servidor vê; quem pode apagar mensagens libera espaço aqui.
import { ChevronDown, Clapperboard, File, Image, Music2, Sticker, Trash2, BookOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { P, has } from '../../../shared/permissions.ts';
import { api } from '../lib/api';
import type { ServerDetail } from '../lib/types';
import { toast } from '../store/toast';
import { formatSize } from './Attachments';
import { Button, Spinner, cx } from './ui';

type Kind = 'attachment' | 'clip' | 'sticker' | 'sound' | 'icon' | 'study';
interface StoredFile {
  kind: Kind;
  id: string;
  name: string;
  size: number;
  createdAt: number;
  expiresAt: number | null;
  channelId: string | null;
  author: string | null;
}
interface Storage {
  quota: number;
  used: number;
  byKind: Record<Kind, number>;
  retentionDays: number;
  retentionChoices: number[];
  graceUntil: number;
  leaving: StoredFile[];
  largest: StoredFile[];
}

const KINDS: { id: Kind; label: string; color: string; icon: typeof File }[] = [
  { id: 'attachment', label: 'Anexos', color: 'var(--color-accent)', icon: Image },
  { id: 'clip', label: 'Clipes', color: '#f4a261', icon: Clapperboard },
  { id: 'sticker', label: 'Stickers', color: '#2a9d8f', icon: Sticker },
  { id: 'sound', label: 'Sons', color: '#9b5de5', icon: Music2 },
  { id: 'study', label: 'Estudo', color: '#FF9500', icon: BookOpen },
  { id: 'icon', label: 'Ícone', color: 'var(--color-fg-subtle)', icon: File },
];
const kindInfo = (k: Kind) => KINDS.find((x) => x.id === k)!;

const DAY = 24 * 60 * 60_000;
function whenLeaves(f: StoredFile) {
  if (f.expiresAt === null) return 'fica até alguém apagar';
  const days = Math.ceil((f.expiresAt - Date.now()) / DAY);
  if (days <= 0) return 'sai na próxima passada';
  return days === 1 ? 'sai amanhã' : `sai em ${days} dias`;
}

export function StoragePanel({ detail }: { detail: ServerDetail }) {
  const serverId = detail.server.id;
  const canRemove = has(detail.permissions, P.MANAGE_MESSAGES);
  const [data, setData] = useState<Storage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const channelName = (id: string | null) => (id ? detail.channels.find((c) => c.id === id)?.name : null);

  const load = () => api.get<Storage>(`/servers/${serverId}/storage`).then(setData, toast.error);
  useEffect(() => {
    void load();
  }, [serverId]); // load muda a cada render; só o servidor importa

  if (!data) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }

  const pct = Math.min(100, (data.used / data.quota) * 100);
  const full = pct >= 90;

  async function setRetention(days: number) {
    try {
      await api.patch(`/servers/${serverId}/storage`, { retentionDays: days });
      toast.success(`Anexos e clipes agora ficam ${days} dias.`);
      await load();
    } catch (err) {
      toast.error(err);
    }
  }

  async function remove(f: StoredFile) {
    setBusy(f.id);
    try {
      await api.del(`/servers/${serverId}/storage/${f.kind}/${f.id}`);
      toast.success(`"${f.name}" saiu e liberou ${formatSize(f.size)}.`);
      await load();
    } catch (err) {
      toast.error(err);
    }
    setBusy(null);
  }

  const row = (f: StoredFile, extra: string) => {
    const k = kindInfo(f.kind);
    // anexo que não é imagem (vídeo, zip, pdf...): ícone de arquivo
    const Icon = f.kind === 'attachment' && !/\.(png|jpe?g|gif|webp)$/i.test(f.name) ? File : k.icon;
    const ch = channelName(f.channelId);
    return (
      <li key={`${f.kind}:${f.id}`} className="flex items-center gap-3 px-4 py-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `color-mix(in srgb, ${k.color} 18%, transparent)`, color: k.color }}>
          <Icon size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{f.name}</span>
          <span className="block truncate text-xs text-fg-muted">
            {formatSize(f.size)}
            {f.author && ` · ${f.author}`}
            {ch && ` · #${ch}`} · {extra}
          </span>
        </span>
        {canRemove && (f.kind === 'attachment' || f.kind === 'clip' || f.kind === 'study') && (
          <button
            title="Apagar agora"
            aria-label={`Apagar ${f.name}`}
            disabled={busy === f.id}
            onClick={() => void remove(f)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-muted hover:bg-danger/15 hover:text-danger disabled:opacity-40"
          >
            <Trash2 size={15} />
          </button>
        )}
      </li>
    );
  };

  return (
    <section className="space-y-8">
      <div>
        <h2 className="text-xl font-bold">Armazenamento</h2>
        <p className="mt-1 text-sm text-fg-muted">
          O espaço deste servidor e o que vai sair. Anexos e clipes saem sozinhos depois do prazo ou, se o espaço encher, os mais antigos
          primeiro; a mensagem fica, com o aviso de que o arquivo expirou. Stickers, sons e o ícone só saem se alguém apagar.
        </p>
      </div>

      <div className="space-y-3 rounded-3xl bg-surface-0 p-5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-display text-2xl font-bold tabular-nums">
            {formatSize(data.used)} <span className="text-base font-semibold text-fg-muted">de {formatSize(data.quota)}</span>
          </span>
          <span className={cx('text-sm font-bold tabular-nums', full ? 'text-danger' : 'text-fg-muted')}>{Math.round(pct)}%</span>
        </div>
        <div className="flex h-3 overflow-hidden rounded-full bg-surface-3" role="img" aria-label={`${Math.round(pct)}% do espaço usado`}>
          {KINDS.map((k) => {
            const w = (data.byKind[k.id] / data.quota) * 100;
            return w > 0 ? <span key={k.id} style={{ width: `${Math.min(100, w)}%`, background: k.color }} className="border-r-2 border-surface-0 last:border-0" /> : null;
          })}
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-fg-muted">
          {KINDS.filter((k) => data.byKind[k.id] > 0).map((k) => (
            <li key={k.id} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: k.color }} /> {k.label} <b className="text-fg tabular-nums">{formatSize(data.byKind[k.id])}</b>
            </li>
          ))}
        </ul>
        {full && <p className="text-sm text-danger">Quase cheio: os anexos e clipes mais antigos vão sair para caber os novos.</p>}
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">Por quanto tempo anexos e clipes ficam</h3>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Prazo">
          {data.retentionChoices.map((d) => (
            <Button key={d} variant={d === data.retentionDays ? 'primary' : 'secondary'} className="h-9 px-4" role="radio" aria-checked={d === data.retentionDays} onClick={() => d !== data.retentionDays && void setRetention(d)}>
              {d} dias
            </Button>
          ))}
        </div>
        {data.graceUntil > Date.now() && (
          <p className="text-xs text-fg-muted">
            Os arquivos que já existiam quando o prazo começou a valer só saem a partir de {new Date(data.graceUntil).toLocaleDateString('pt-BR')}.
          </p>
        )}
      </div>

      <FileList title="Vão sair primeiro" files={data.leaving} empty="Nenhum anexo nem clipe por enquanto." render={(f) => row(f, whenLeaves(f))} />
      <FileList title="O que mais ocupa" files={data.largest} empty="Nada guardado ainda." render={(f) => row(f, whenLeaves(f))} />
    </section>
  );
}

const PAGE = 5;

/**
 * Lista que começa fechada (só o título, quantos arquivos e quanto ocupam); aberta, mostra 5 por vez. Fechada, as
 * linhas nem são desenhadas.
 */
function FileList({ title, files, empty, render }: { title: string; files: StoredFile[]; empty: string; render: (f: StoredFile) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const total = files.reduce((n, f) => n + f.size, 0);
  return (
    <div className="rounded-3xl ring-1 ring-line">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        disabled={!files.length}
        className="flex w-full items-center gap-3 rounded-3xl px-4 py-3 text-left hover:bg-surface-3/50 disabled:cursor-default disabled:hover:bg-transparent"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          <span className="block text-xs text-fg-muted">{files.length ? `${files.length} arquivo(s) · ${formatSize(total)}` : empty}</span>
        </span>
        {files.length > 0 && <ChevronDown size={18} className={cx('shrink-0 text-fg-muted transition-transform', open && 'rotate-180')} />}
      </button>
      {open && (
        <>
          <ul className="divide-y divide-line border-t border-line">{files.slice(0, shown).map(render)}</ul>
          {shown < files.length && (
            <button onClick={() => setShown((n) => n + PAGE * 2)} className="w-full border-t border-line py-2.5 text-sm font-semibold text-accent hover:bg-surface-3/50">
              Mostrar mais ({files.length - shown})
            </button>
          )}
        </>
      )}
    </div>
  );
}
