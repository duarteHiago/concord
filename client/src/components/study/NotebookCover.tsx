// A capa do caderno de lousas, no jeito do caderno de redação americano dos filmes: mármore preto e branco (ou na cor
// escolhida), lombada de pano escura e a etiqueta branca com o nome escrito à mão. E a folha para montar a capa.
import './notebook.css';
import { useMemo, useState } from 'react';
import { COVER_COLORS, NOTEBOOK_TITLE_MAX, type CoverPattern, type NotebookCover } from '../../../../shared/study.ts';
import { Button, Input, Modal, cx } from '../ui';

/** Textura da capa como imagem SVG: veios de mármore (ruído fractal cortado em faixas), liso com trama ou quadriculado. */
export function coverTexture(cover: NotebookCover) {
  const c = cover.color;
  if (cover.pattern === 'grid') {
    return `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'><rect width='16' height='16' fill='${c}'/><path d='M16 0H0V16' fill='none' stroke='white' stroke-opacity='.28' stroke-width='1'/></svg>`,
    )}")`;
  }
  if (cover.pattern === 'plain') {
    return `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' stitchTiles='stitch' baseFrequency='.9' numOctaves='2' seed='3'/><feColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .09 0'/></filter><rect width='160' height='160' fill='${c}'/><rect width='160' height='160' filter='url(#n)'/></svg>`,
    )}")`;
  }
  // mármore: o ruído vira alfa e uma tabela deixa só as faixas finas (os veios brancos do caderno de redação)
  return `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='260' height='260'><filter id='m' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' stitchTiles='stitch' baseFrequency='.028' numOctaves='5' seed='11'/><feColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 1 0 0 0 0'/><feComponentTransfer><feFuncA type='table' tableValues='0 0 .95 0 0 .95 0 .95 0 0 .95 0'/></feComponentTransfer></filter><rect width='260' height='260' fill='${c}'/><rect width='260' height='260' filter='url(#m)'/></svg>`,
  )}")`;
}

export function CoverArt({
  cover,
  title,
  count,
  className,
  size = 'md',
}: {
  cover: NotebookCover;
  title: string;
  count?: number;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const texture = useMemo(() => coverTexture(cover), [cover]);
  const big = size === 'lg';
  return (
    <div
      className={cx('relative aspect-[3/4] overflow-hidden rounded-[4px_12px_12px_4px]', className)}
      style={{
        backgroundColor: cover.color,
        backgroundImage: texture,
        backgroundSize: cover.pattern === 'marble' ? (big ? '420px' : size === 'sm' ? '180px' : '260px') : undefined,
        // as folhas aparecendo na borda e a sombra no chão
        boxShadow: '1px 1px 0 #efe9dc, 2px 2px 0 #d8d0bf, 3px 3px 0 #efe9dc, 4px 4px 0 #cfc6b3, 10px 14px 26px rgb(0 0 0 / 0.28)',
      }}
    >
      {/* lombada de pano */}
      <div
        className="absolute inset-y-0 left-0 w-[12%]"
        style={{
          background: `linear-gradient(90deg, color-mix(in srgb, ${cover.color} 22%, #0b0b0d), color-mix(in srgb, ${cover.color} 35%, #121215) 70%, rgb(0 0 0 / 0.55))`,
        }}
      >
        <div className="absolute inset-y-0 right-0 w-px bg-white/10" />
      </div>
      {/* brilho de capa dura */}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,rgb(255_255_255/0.14),transparent_35%,transparent_70%,rgb(0_0_0/0.18))]" />
      {/* etiqueta */}
      <div
        className="absolute top-[17%] right-[11%] left-[23%] rounded-[3px] bg-[#fdfcf8] text-neutral-800 shadow-[0_1px_2px_rgb(0_0_0/0.35)]"
        style={{ padding: big ? '14px 16px 12px' : size === 'sm' ? '5px 6px 4px' : '8px 9px 7px' }}
      >
        <div className={cx('font-serif leading-none tracking-tight text-neutral-700', big ? 'text-[15px]' : size === 'sm' ? 'text-[6.5px]' : 'text-[9px]')}>caderno de lousas</div>
        <div className={cx('border-b border-neutral-400/70', big ? 'mt-2.5 pb-0.5' : 'mt-1')}>
          <div className={cx('nb-hand truncate leading-tight text-[#1d3a8f]', big ? 'text-[26px]' : size === 'sm' ? 'text-[10px]' : 'text-[15px]')}>{title || 'Caderno'}</div>
        </div>
        <div className={cx('border-b border-neutral-400/70', big ? 'mt-1.5 min-h-[30px]' : size === 'sm' ? 'min-h-[11px]' : 'mt-0.5 min-h-[17px]')}>
          <div className={cx('nb-hand truncate leading-tight text-[#1d3a8f]', big ? 'text-[18px]' : size === 'sm' ? 'text-[7.5px]' : 'text-[11px]')}>{cover.label}</div>
        </div>
        <div className={cx('mt-1 flex justify-between text-neutral-500', big ? 'text-[11px]' : size === 'sm' ? 'text-[5px]' : 'text-[7px]')}>
          <span>{count === undefined ? '' : `${count} ${count === 1 ? 'lousa' : 'lousas'}`}</span>
          <span>Concord</span>
        </div>
      </div>
    </div>
  );
}

const PATTERNS: [CoverPattern, string][] = [
  ['marble', 'Mármore'],
  ['plain', 'Liso'],
  ['grid', 'Quadriculado'],
];

/** Montar a capa (e o nome) de um caderno novo ou de um que já existe. */
export function CoverSheet({
  initial,
  initialTitle,
  initialLocked = false,
  canLock = true,
  creating,
  onClose,
  onSave,
}: {
  initial?: NotebookCover;
  initialTitle?: string;
  initialLocked?: boolean;
  /** quem criou (ou a moderação): escolhe se todo mundo cola ou só ela */
  canLock?: boolean;
  creating: boolean;
  onClose: () => void;
  onSave: (title: string, cover: NotebookCover, locked: boolean) => Promise<unknown> | void;
}) {
  const [title, setTitle] = useState(initialTitle ?? '');
  const [locked, setLocked] = useState(initialLocked);
  const [cover, setCover] = useState<NotebookCover>(initial ?? { color: COVER_COLORS[0], pattern: 'marble', label: '' });
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={creating ? 'Novo caderno' : 'Capa do caderno'}
      subtitle={creating ? 'Um álbum para colar as lousas de cada sessão. É da biblioteca: todo mundo daqui vê.' : undefined}
      onClose={onClose}
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await onSave(title.trim() || 'Caderno', cover, locked);
              setBusy(false);
            }}
          >
            {creating ? 'Criar caderno' : 'Salvar'}
          </Button>
        </>
      }
    >
      <div className="flex gap-5 max-sm:flex-col max-sm:items-center">
        <div className="w-[170px] shrink-0 py-2" style={{ perspective: 900 }}>
          <div className="transition-transform duration-500 [transform:rotateY(-14deg)_rotateX(4deg)] hover:[transform:rotateY(-4deg)]">
            <CoverArt cover={cover} title={title} />
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-4">
          <Input label="Nome" value={title} maxLength={NOTEBOOK_TITLE_MAX} placeholder="CCNA" onChange={(e) => setTitle(e.target.value)} autoFocus />
          <Input
            label="Na etiqueta (opcional)"
            value={cover.label}
            maxLength={NOTEBOOK_TITLE_MAX}
            placeholder="Exame 200-301"
            onChange={(e) => setCover({ ...cover, label: e.target.value })}
          />
          <div>
            <div className="mb-1.5 text-xs font-bold text-fg-muted">Cor</div>
            <div className="flex flex-wrap gap-2">
              {COVER_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setCover({ ...cover, color: c })}
                  aria-label="Cor da capa"
                  aria-pressed={cover.color === c}
                  className={cx('h-8 w-8 rounded-full transition-transform active:scale-90', cover.color === c ? 'scale-110 ring-2 ring-fg ring-offset-2 ring-offset-surface-2' : 'hover:scale-110')}
                  style={{ background: c }}
                />
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-bold text-fg-muted">Estampa</div>
            <div role="radiogroup" className="flex rounded-[10px] bg-surface-4/70 p-[3px]">
              {PATTERNS.map(([id, label]) => (
                <button
                  key={id}
                  role="radio"
                  aria-checked={cover.pattern === id}
                  onClick={() => setCover({ ...cover, pattern: id })}
                  className={cx(
                    'h-8 flex-1 rounded-[8px] text-[13px] font-semibold transition-all',
                    cover.pattern === id ? 'bg-surface-2 text-fg shadow-[0_3px_8px_rgb(0_0_0/0.12)]' : 'text-fg-muted hover:text-fg',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {canLock && (
            <div>
              <div className="mb-1.5 text-xs font-bold text-fg-muted">Quem cola lousas</div>
              <div role="radiogroup" className="flex rounded-[10px] bg-surface-4/70 p-[3px]">
                {(
                  [
                    [false, 'Todo mundo'],
                    [true, 'Só eu'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={label}
                    role="radio"
                    aria-checked={locked === value}
                    onClick={() => setLocked(value)}
                    className={cx(
                      'h-8 flex-1 rounded-[8px] text-[13px] font-semibold transition-all',
                      locked === value ? 'bg-surface-2 text-fg shadow-[0_3px_8px_rgb(0_0_0/0.12)]' : 'text-fg-muted hover:text-fg',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[12px] text-fg-subtle">
                {locked ? 'Os outros veem e baixam, mas só você (e a moderação) cola e escreve.' : 'Quem usa a biblioteca cola lousas e escreve as legendas.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
