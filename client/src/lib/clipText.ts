// Texto por cima do clipe (no editor, antes de publicar, e na exportação para Reels, Shorts e afins). O mesmo
// desenho serve para a prévia (DOM, ver components/clips/TextLayers.tsx) e para o vídeo final (canvas, aqui), então
// as medidas são em frações do quadro: a posição é o centro do texto e o tamanho é uma fração do lado menor.
//
// Emojis: Noto Color Emoji (Google, licença aberta), para o clipe sair igual em qualquer aparelho. As fontes vêm
// do Google Fonts, como as do app, e só são baixadas quando a ferramenta de texto abre.

export type TextStyle = 'shadow' | 'outline' | 'box';

export interface TextLayer {
  id: string;
  text: string;
  font: FontId;
  /** fração do lado menor do quadro */
  size: number;
  color: string;
  style: TextStyle;
  /** centro do texto, em frações do quadro */
  x: number;
  y: number;
}

export const TEXT_FONTS = [
  { id: 'concord', label: 'Concord', family: 'Nunito Sans', weight: 800 },
  { id: 'impact', label: 'Impacto', family: 'Anton', weight: 400 },
  { id: 'marker', label: 'Marcador', family: 'Permanent Marker', weight: 400 },
  { id: 'serif', label: 'Elegante', family: 'DM Serif Display', weight: 400 },
  { id: 'script', label: 'Cursiva', family: 'Pacifico', weight: 400 },
  { id: 'pixel', label: 'Gamer', family: 'Press Start 2P', weight: 400 },
] as const;
export type FontId = (typeof TEXT_FONTS)[number]['id'];

/** cores do sistema do iPhone, mais branco e preto */
export const TEXT_COLORS = ['#ffffff', '#000000', '#ffd60a', '#ff3b30', '#ff375f', '#bf5af2', '#0a84ff', '#30d158'];

export const TEXT_SIZE_MIN = 0.04;
export const TEXT_SIZE_MAX = 0.22;
export const LINE_HEIGHT = 1.18;

export const EMOJI_FAMILY = 'Noto Color Emoji';

const fontOf = (id: FontId) => TEXT_FONTS.find((f) => f.id === id) ?? TEXT_FONTS[0];

/** a pilha de fontes do texto: a escolhida e, para os emojis, a Noto (antes da do sistema) */
export const fontFamilyCss = (id: FontId) => `"${fontOf(id).family}", "${EMOJI_FAMILY}", sans-serif`;
export const fontWeight = (id: FontId) => fontOf(id).weight;
const canvasFont = (id: FontId, px: number) => `${fontWeight(id)} ${px}px ${fontFamilyCss(id)}`;

export const newTextLayer = (patch: Partial<TextLayer> = {}): TextLayer => ({
  id: Math.random().toString(36).slice(2, 10),
  text: '',
  font: 'impact',
  size: 0.09,
  color: '#ffffff',
  style: 'outline',
  x: 0.5,
  y: 0.5,
  ...patch,
});

/** texto claro ou escuro por cima de uma cor (o estilo "caixa") */
export function contrastOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#000000' : '#ffffff';
}

let fontsLink: HTMLLinkElement | null = null;

/** Baixa as fontes do texto e os emojis (uma vez). As do app (Nunito Sans) já estão carregadas. */
export function loadTextFonts() {
  if (fontsLink || typeof document === 'undefined') return;
  fontsLink = document.createElement('link');
  fontsLink.rel = 'stylesheet';
  fontsLink.href =
    'https://fonts.googleapis.com/css2?family=Anton&family=DM+Serif+Display&family=Noto+Color+Emoji&family=Pacifico&family=Permanent+Marker&family=Press+Start+2P&display=swap';
  document.head.appendChild(fontsLink);
}

/**
 * Garante que as letras (e os emojis) de cada texto já chegaram antes de desenhar o vídeo: o Noto vem em pedaços,
 * e o canvas usaria a fonte de reserva para o que ainda não baixou.
 */
export async function ensureTextFonts(layers: TextLayer[]) {
  if (!layers.length) return;
  loadTextFonts();
  await Promise.all(
    layers.map((l) =>
      Promise.all([document.fonts.load(canvasFont(l.font, 48), l.text || 'A'), document.fonts.load(`48px "${EMOJI_FAMILY}"`, l.text || 'A')]).catch(() => undefined),
    ),
  );
}

/** Desenha os textos num quadro W x H (o vídeo final). */
export function drawTextLayers(g: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, layers: TextLayer[], W: number, H: number) {
  const unit = Math.min(W, H);
  for (const l of layers) {
    const text = l.text.trim();
    if (!text) continue;
    const px = Math.round(l.size * unit);
    const lines = text.split('\n');
    const lh = px * LINE_HEIGHT;
    const cx = l.x * W;
    const top = l.y * H - (lh * lines.length) / 2;
    g.save();
    g.font = canvasFont(l.font, px);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';

    if (l.style === 'box') {
      // uma caixa arredondada por linha, como nos stories
      const padX = px * 0.32;
      const padY = px * 0.1;
      g.fillStyle = l.color;
      lines.forEach((line, i) => {
        if (!line.trim()) return;
        const w = g.measureText(line).width + padX * 2;
        g.beginPath();
        g.roundRect(cx - w / 2, top + i * lh - padY, w, lh + padY * 2, px * 0.28);
        g.fill();
      });
      g.fillStyle = contrastOn(l.color);
      lines.forEach((line, i) => g.fillText(line, cx, top + i * lh + lh / 2));
    } else {
      if (l.style === 'outline') {
        g.strokeStyle = contrastOn(l.color) === '#000000' ? '#000000' : '#ffffff';
        g.lineWidth = Math.max(2, px * 0.14);
        lines.forEach((line, i) => g.strokeText(line, cx, top + i * lh + lh / 2));
      } else {
        g.shadowColor = 'rgba(0,0,0,0.55)';
        g.shadowBlur = px * 0.18;
        g.shadowOffsetY = px * 0.05;
      }
      g.fillStyle = l.color;
      lines.forEach((line, i) => g.fillText(line, cx, top + i * lh + lh / 2));
    }
    g.restore();
  }
}
