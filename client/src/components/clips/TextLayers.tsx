// Textos por cima do clipe: a camada que fica sobre a prévia (arrasta para mover, toque seleciona) e o painel que
// edita o texto escolhido (fonte, tamanho, cor, estilo e emojis). O desenho final é o de lib/clipText.ts; aqui o DOM
// imita as mesmas medidas para a prévia bater com o vídeo.
import { Plus, Smile, Trash2 } from 'lucide-react';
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

const STYLE_ORDER: TextStyle[] = ['outline', 'box', 'shadow'];
const STYLE_LABEL: Record<TextStyle, string> = { outline: 'Contorno', box: 'Caixa', shadow: 'Sombra' };

/** O "A" do botão de estilo, desenhado do jeito que o texto vai ficar. */
function StyleIcon({ style }: { style: TextStyle }) {
  if (style === 'box') return <span className="rounded-[5px] bg-fg px-1 text-[13px] leading-[18px] font-black text-surface-1">A</span>;
  if (style === 'outline') return <span className="text-[17px] font-black text-surface-1 [-webkit-text-stroke:2px_var(--color-fg)] [paint-order:stroke_fill]">A</span>;
  return <span className="text-[17px] font-black [text-shadow:0_2px_4px_rgba(0,0,0,0.45)]">A</span>;
}

const tool = 'grid h-8 min-w-8 shrink-0 place-items-center rounded-full px-1.5 transition hover:bg-surface-4';

/**
 * Painel do texto escolhido, no jeito dos stories: o campo e uma barra de botões. A fonte e o estilo trocam a cada
 * toque; cor e emojis abrem só quando pedidos. Qual texto editar se escolhe tocando nele, na prévia.
 */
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
  const [open, setOpen] = useState<null | 'color' | 'emoji'>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(loadTextFonts, []);
  useEffect(() => {
    setOpen(null);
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

  // com um texto aberto, vira só o "+" no fim da barra
  const addButton =
    layers.length < max &&
    (layer ? (
      <button onClick={add} aria-label="Outro texto" title="Outro texto" className={cx(tool, 'bg-surface-1 ring-1 ring-line')}>
        <Plus size={16} />
      </button>
    ) : (
      <button onClick={add} className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-surface-1 px-3 text-[13px] font-bold ring-1 ring-line transition hover:bg-surface-4">
        <Plus size={15} /> Adicionar texto
      </button>
    ));

  if (!layer) {
    return (
      <div className="flex items-center gap-2">
        {addButton}
        {layers.length > 0 && <span className="text-[12px] text-fg-subtle">Toque num texto na prévia para editar.</span>}
      </div>
    );
  }

  const font = TEXT_FONTS.find((f) => f.id === layer.font) ?? TEXT_FONTS[0];
  const nextFont = TEXT_FONTS[(TEXT_FONTS.indexOf(font) + 1) % TEXT_FONTS.length];
  const nextStyle = STYLE_ORDER[(STYLE_ORDER.indexOf(layer.style) + 1) % STYLE_ORDER.length];

  const insertEmoji = (e: string) => {
    const el = input.current;
    const at = el ? el.selectionStart : layer.text.length;
    const end = el ? el.selectionEnd : layer.text.length;
    onChange({ ...layer, text: (layer.text.slice(0, at) + e + layer.text.slice(end)).slice(0, TEXT_MAX) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + e.length, at + e.length);
    });
  };

  return (
    <div className="space-y-2">
      <textarea
        ref={input}
        value={layer.text}
        onChange={(e) => onChange({ ...layer, text: e.target.value.slice(0, TEXT_MAX) })}
        rows={1}
        maxLength={TEXT_MAX}
        placeholder="Escreva o texto…"
        aria-label="Texto"
        className="field-sizing-content block max-h-28 min-h-10 w-full resize-none rounded-2xl bg-surface-1 px-3.5 py-2 text-[14px] outline-none ring-1 ring-line placeholder:text-fg-subtle focus:ring-2 focus:ring-accent/60"
        style={{ fontFamily: `"Nunito Sans", "${EMOJI_FAMILY}", sans-serif` }}
      />

      <div className="flex items-center gap-1 rounded-full bg-surface-3/70 p-1">
        <button
          onClick={() => onChange({ ...layer, font: nextFont.id })}
          title={`Fonte: ${font.label} (toque para trocar)`}
          aria-label={`Fonte ${font.label}. Trocar para ${nextFont.label}`}
          className={cx(tool, 'px-2.5')}
          style={{ fontFamily: `"${font.family}", sans-serif`, fontWeight: font.weight, fontSize: font.id === 'pixel' ? 9 : 13 }}
        >
          {font.label}
        </button>
        <button
          onClick={() => setOpen((o) => (o === 'color' ? null : 'color'))}
          aria-label="Cor"
          aria-expanded={open === 'color'}
          title="Cor"
          className={cx(tool, open === 'color' && 'bg-surface-4')}
        >
          <span className="h-5 w-5 rounded-full ring-2 ring-white shadow-[0_0_0_1px_rgba(0,0,0,0.2)]" style={{ background: layer.color }} />
        </button>
        <button onClick={() => onChange({ ...layer, style: nextStyle })} title={`Estilo: ${STYLE_LABEL[layer.style]} (toque para trocar)`} aria-label={`Estilo ${STYLE_LABEL[layer.style]}. Trocar para ${STYLE_LABEL[nextStyle]}`} className={tool}>
          <StyleIcon style={layer.style} />
        </button>
        <input
          type="range"
          min={TEXT_SIZE_MIN}
          max={TEXT_SIZE_MAX}
          step={0.005}
          value={layer.size}
          onChange={(e) => onChange({ ...layer, size: Number(e.target.value) })}
          aria-label="Tamanho do texto"
          title="Tamanho"
          className="mx-1 w-0 min-w-14 flex-1 accent-[var(--color-accent)]"
        />
        <button
          onClick={() => setOpen((o) => (o === 'emoji' ? null : 'emoji'))}
          aria-label="Emojis"
          aria-expanded={open === 'emoji'}
          title="Emojis"
          className={cx(tool, open === 'emoji' && 'bg-surface-4')}
        >
          <Smile size={18} />
        </button>
        <button
          onClick={() => {
            onRemove(layer.id);
            onSelect(null);
          }}
          aria-label="Tirar este texto"
          title="Tirar este texto"
          className={cx(tool, 'text-fg-muted hover:text-danger')}
        >
          <Trash2 size={16} />
        </button>
        {addButton}
      </div>

      {open === 'color' && (
        <div className="flex flex-wrap gap-2 px-1" role="group" aria-label="Cor">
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
      )}

      {open === 'emoji' && (
        <div className="grid grid-cols-8 gap-0.5 rounded-2xl bg-surface-1 p-2 ring-1 ring-line sm:grid-cols-12" style={{ fontFamily: `"${EMOJI_FAMILY}", sans-serif` }}>
          {EMOJIS.map((e) => (
            <button key={e} onClick={() => insertEmoji(e)} className="grid aspect-square place-items-center rounded-lg text-[22px] leading-none transition hover:bg-surface-3 active:scale-90">
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
