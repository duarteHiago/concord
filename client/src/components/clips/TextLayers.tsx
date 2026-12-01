// Textos por cima do clipe: a camada que fica sobre a prévia (arrasta para mover, toque seleciona) e o painel que
// edita o texto escolhido (fonte, tamanho, cor, estilo e emojis). O desenho final é o de lib/clipText.ts; aqui o DOM
// imita as mesmas medidas para a prévia bater com o vídeo.
import { Plus, Smile, Trash2, Type } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import {
  EMOJI_FAMILY,
  LINE_HEIGHT,
  TEXT_COLORS,
  TEXT_FONTS,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  contrastOn,
  fontFamilyCss,
  fontWeight,
  loadTextFonts,
  newTextLayer,
  type TextLayer,
  type TextStyle,
} from '../../lib/clipText';
import { cx } from '../ui';

export const TEXT_MAX = 120;

/** os emojis mais usados em clipe de jogo (dá para digitar qualquer outro pelo teclado) */
const EMOJIS = [
  '😂', '🤣', '😭', '💀', '🔥', '😎', '🤯', '😱', '😤', '🥶', '🥵', '😈',
  '👀', '🤡', '🫡', '🤝', '👏', '🙏', '💪', '✌️', '👑', '🏆', '🥇', '🎯',
  '💥', '⚡', '✨', '💯', '❤️', '💙', '💔', '⭐', '🎮', '🕹️', '🔫', '🗡️',
  '🛡️', '💣', '🚀', '🏴‍☠️', '⚓', '🦈', '🐐', '🍀', '🍕', '🍺', '🎉', '🎊',
  '😴', '🤔', '🙃', '😏', '🫠', '🥲', '😬', '🤬', '👻', '☠️', '🤖', '👽',
];

function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  // useEffect (não o de layout): o palco costuma ser o pai desta camada, e o ref dele só fica preso depois dos
  // efeitos de layout dos filhos
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** O estilo do texto no DOM, com as mesmas contas do canvas. */
function textCss(l: TextLayer, px: number): CSSProperties {
  const base: CSSProperties = {
    fontFamily: fontFamilyCss(l.font),
    fontWeight: fontWeight(l.font),
    fontSize: px,
    lineHeight: LINE_HEIGHT,
    color: l.color,
    whiteSpace: 'pre',
    textAlign: 'center',
  };
  if (l.style === 'outline') return { ...base, WebkitTextStroke: `${Math.max(2, px * 0.14)}px ${contrastOn(l.color)}`, paintOrder: 'stroke fill' };
  if (l.style === 'shadow') return { ...base, textShadow: `0 ${px * 0.05}px ${px * 0.18}px rgba(0,0,0,0.55)` };
  return base;
}

/**
 * Camada dos textos por cima de um palco do tamanho do quadro final. O palco é o elemento `stage` (posicionado),
 * e a camada ocupa ele inteiro.
 */
export function TextOverlay({
  stage,
  layers,
  selected,
  onSelect,
  onChange,
}: {
  stage: RefObject<HTMLElement | null>;
  layers: TextLayer[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (l: TextLayer) => void;
}) {
  const { w, h } = useSize(stage);
  const unit = Math.min(w, h);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  useEffect(loadTextFonts, []);

  if (!w) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-[inherit]">
      {layers.map((l) => {
        if (!l.text.trim() && l.id !== selected) return null;
        const px = l.size * unit;
        const sel = l.id === selected;
        return (
          <div
            key={l.id}
            role="button"
            tabIndex={0}
            aria-label={`Texto: ${l.text || 'vazio'} (arraste para mover)`}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              const r = stage.current!.getBoundingClientRect();
              drag.current = { id: l.id, dx: (e.clientX - r.left) / r.width - l.x, dy: (e.clientY - r.top) / r.height - l.y };
              onSelect(l.id);
            }}
            onPointerMove={(e) => {
              if (drag.current?.id !== l.id) return;
              const r = stage.current!.getBoundingClientRect();
              const x = Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width - drag.current.dx));
              const y = Math.min(0.98, Math.max(0.02, (e.clientY - r.top) / r.height - drag.current.dy));
              onChange({ ...l, x, y });
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onClick={(e) => e.stopPropagation()}
            className={cx(
              'pointer-events-auto absolute cursor-grab touch-none rounded-lg select-none active:cursor-grabbing',
              sel ? 'outline-2 outline-offset-4 outline-white/90 outline-dashed' : 'hover:outline-1 hover:outline-offset-4 hover:outline-white/50 hover:outline-dashed',
            )}
            style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%`, transform: 'translate(-50%, -50%)' }}
          >
            {l.style === 'box' ? (
              <div style={{ ...textCss(l, px), color: contrastOn(l.color), display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                {(l.text || ' ').split('\n').map((line, i) => (
                  <span key={i} style={{ background: line.trim() ? l.color : 'transparent', padding: `${px * 0.1}px ${px * 0.32}px`, borderRadius: px * 0.28, marginTop: i ? -px * 0.2 : 0 }}>
                    {line || ' '}
                  </span>
                ))}
              </div>
            ) : (
              <div style={textCss(l, px)}>{l.text || ' '}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const STYLES: { id: TextStyle; label: string }[] = [
  { id: 'outline', label: 'Contorno' },
  { id: 'box', label: 'Caixa' },
  { id: 'shadow', label: 'Sombra' },
];

/** Painel do texto escolhido (ou o botão de pôr o primeiro). */
export function TextPanel({
  layers,
  selected,
  onSelect,
  onChange,
  onAdd,
  onRemove,
  max = 5,
}: {
  layers: TextLayer[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (l: TextLayer) => void;
  onAdd: (l: TextLayer) => void;
  onRemove: (id: string) => void;
  max?: number;
}) {
  const layer = layers.find((l) => l.id === selected) ?? null;
  const [emojis, setEmojis] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(loadTextFonts, []);
  useEffect(() => {
    if (layer && !layer.text) input.current?.focus();
    // só quando muda o texto escolhido
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const add = () => {
    // cada texto novo nasce um pouco mais abaixo, para não cair em cima do anterior
    const l = newTextLayer({ y: Math.min(0.85, 0.3 + layers.length * 0.14) });
    onAdd(l);
    onSelect(l.id);
  };

  const insertEmoji = (e: string) => {
    if (!layer) return;
    const el = input.current;
    const at = el ? el.selectionStart : layer.text.length;
    const end = el ? el.selectionEnd : layer.text.length;
    const text = (layer.text.slice(0, at) + e + layer.text.slice(end)).slice(0, TEXT_MAX);
    onChange({ ...layer, text });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + e.length, at + e.length);
    });
  };

  return (
    <div className="rounded-[20px] bg-surface-3/60 p-3 ring-1 ring-line">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-[13px] font-bold">
          <Type size={15} /> Texto
        </span>
        <div className="flex flex-wrap gap-1.5">
          {layers.map((l, i) => (
            <button
              key={l.id}
              onClick={() => onSelect(l.id === selected ? null : l.id)}
              className={cx('max-w-[140px] truncate rounded-full px-2.5 py-1 text-[12px] font-semibold transition', l.id === selected ? 'bg-accent text-on-accent' : 'bg-surface-1 text-fg-muted hover:text-fg')}
              style={{ fontFamily: fontFamilyCss(l.font) }}
            >
              {l.text.trim() || `Texto ${i + 1}`}
            </button>
          ))}
        </div>
        {layers.length < max && (
          <button onClick={add} className="ml-auto flex items-center gap-1 rounded-full bg-surface-1 px-3 py-1.5 text-[12px] font-bold ring-1 ring-line transition hover:bg-surface-4">
            <Plus size={14} /> Adicionar texto
          </button>
        )}
      </div>

      {layer && (
        <div className="mt-3 space-y-3">
          <div className="flex items-start gap-2">
            <textarea
              ref={input}
              value={layer.text}
              onChange={(e) => onChange({ ...layer, text: e.target.value.slice(0, TEXT_MAX) })}
              rows={2}
              maxLength={TEXT_MAX}
              placeholder="Escreva aqui… (Enter quebra a linha)"
              aria-label="Texto"
              className="min-w-0 flex-1 resize-none rounded-2xl bg-surface-1 px-3 py-2 text-[14px] outline-none ring-1 ring-line placeholder:text-fg-subtle focus:ring-2 focus:ring-accent/60"
              style={{ fontFamily: `"Nunito Sans", "${EMOJI_FAMILY}", sans-serif` }}
            />
            <div className="flex flex-col gap-1.5">
              <button
                onClick={() => setEmojis((v) => !v)}
                aria-label="Emojis"
                aria-pressed={emojis}
                title="Emojis"
                className={cx('grid h-9 w-9 place-items-center rounded-full ring-1 ring-line transition', emojis ? 'bg-accent text-on-accent' : 'bg-surface-1 hover:bg-surface-4')}
              >
                <Smile size={17} />
              </button>
              <button
                onClick={() => {
                  onRemove(layer.id);
                  onSelect(null);
                }}
                aria-label="Tirar este texto"
                title="Tirar este texto"
                className="grid h-9 w-9 place-items-center rounded-full bg-surface-1 ring-1 ring-line transition hover:bg-danger hover:text-white"
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>

          {emojis && (
            <div className="grid grid-cols-8 gap-0.5 rounded-2xl bg-surface-1 p-2 ring-1 ring-line sm:grid-cols-12" style={{ fontFamily: `"${EMOJI_FAMILY}", sans-serif` }}>
              {EMOJIS.map((e) => (
                <button key={e} onClick={() => insertEmoji(e)} className="grid aspect-square place-items-center rounded-lg text-[22px] leading-none transition hover:bg-surface-3 active:scale-90">
                  {e}
                </button>
              ))}
            </div>
          )}

          {/* fonte: cada opção escrita nela mesma */}
          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">
            {TEXT_FONTS.map((f) => (
              <button
                key={f.id}
                onClick={() => onChange({ ...layer, font: f.id })}
                aria-pressed={layer.font === f.id}
                className={cx(
                  'shrink-0 rounded-full px-3 py-1.5 text-[13px] whitespace-nowrap transition',
                  layer.font === f.id ? 'bg-fg text-surface-1' : 'bg-surface-1 text-fg ring-1 ring-line hover:bg-surface-4',
                )}
                style={{ fontFamily: `"${f.family}", sans-serif`, fontWeight: f.weight, fontSize: f.id === 'pixel' ? 10 : 13 }}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cor">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => onChange({ ...layer, color: c })}
                  aria-label={`Cor ${c}`}
                  aria-pressed={layer.color === c}
                  className={cx('h-7 w-7 rounded-full ring-1 ring-black/15 transition hover:scale-110', layer.color === c && 'ring-2 ring-accent ring-offset-2 ring-offset-surface-2')}
                  style={{ background: c }}
                />
              ))}
            </div>
            <div className="flex rounded-full bg-surface-1 p-0.5 ring-1 ring-line" role="group" aria-label="Estilo">
              {STYLES.map((s) => (
                <button
                  key={s.id}
                  onClick={() => onChange({ ...layer, style: s.id })}
                  aria-pressed={layer.style === s.id}
                  className={cx('rounded-full px-3 py-1 text-[12px] font-bold transition', layer.style === s.id ? 'bg-accent text-on-accent' : 'text-fg-muted hover:text-fg')}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <label className="flex min-w-[180px] flex-1 items-center gap-2 text-[12px] font-bold text-fg-muted">
              <span className="text-[11px]">A</span>
              <input
                type="range"
                min={TEXT_SIZE_MIN}
                max={TEXT_SIZE_MAX}
                step={0.005}
                value={layer.size}
                onChange={(e) => onChange({ ...layer, size: Number(e.target.value) })}
                aria-label="Tamanho do texto"
                className="min-w-0 flex-1 accent-[var(--color-accent)]"
              />
              <span className="text-[17px]">A</span>
            </label>
          </div>
        </div>
      )}
      {!layers.length && <p className="mt-1.5 text-[12px] text-fg-subtle">Ponha um texto por cima do vídeo: arraste para mover, escolha fonte, cor e emojis.</p>}
    </div>
  );
}
