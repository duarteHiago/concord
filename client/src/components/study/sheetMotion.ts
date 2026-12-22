// Abrir em tela cheia crescendo a partir do cartão da estante (como um app no iPhone) e fechar voltando para ele.
// Usado pela lousa (BoardView.tsx) e pelo leitor de PDF (PdfView.tsx).
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useBackHandler } from '../../lib/backStack';
import { useShelf } from '../../store/shelf';

export const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const OPEN_MS = 480;

/**
 * `settled` só vira true quando a tela terminou de crescer: quem mede a área ao montar (o Excalidraw, o leitor de
 * PDF) não percebe transform depois, e montado no meio da animação acharia que tem o tamanho do cartão.
 * `preload` começa a baixar o código pesado enquanto anima.
 */
export function useSheetMotion(
  origin: { x: number; y: number; w: number; h: number } | null,
  preload?: () => unknown,
  instant = false,
  /** o que fecha de verdade no fim da animação (padrão: a lousa ou o PDF da estante) */
  onDone: () => void = () => useShelf.getState().close(),
) {
  const [shown, setShown] = useState(instant);
  const closing = useRef(false);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [settled, setSettled] = useState(reduced || instant);

  useEffect(() => {
    void preload?.();
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    const t = window.setTimeout(() => setSettled(true), OPEN_MS + 40);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setShown(false);
    window.setTimeout(onDone, reduced ? 0 : OPEN_MS - 80);
  };
  useBackHandler(true, close);

  // no app desktop a tela cheia começa abaixo da barra de título (ver index.css: .study-sheet)
  const top = document.documentElement.classList.contains('has-titlebar') ? 36 : 0;
  const W = window.innerWidth;
  const H = window.innerHeight - top;
  // fechado: do tamanho e no lugar do cartão (cantos redondos proporcionais); aberto: a tela toda
  const from = origin && !reduced ? `translate(${origin.x}px, ${origin.y - top}px) scale(${origin.w / W}, ${origin.h / H})` : 'scale(0.96)';
  const style: CSSProperties = {
    transformOrigin: '0 0',
    transform: shown ? 'none' : from,
    opacity: shown ? 1 : origin ? 0.4 : 0,
    borderRadius: shown ? 0 : 22 * (origin ? W / origin.w : 1),
    // voltando para o cartão, só some no finzinho (senão parece que apaga em vez de encolher)
    transition: reduced
      ? 'none'
      : `transform ${OPEN_MS}ms ${EASE}, border-radius ${OPEN_MS}ms ${EASE}, opacity ${closing.current ? `160ms ease ${OPEN_MS - 240}ms` : `${OPEN_MS * 0.5}ms ease`}`,
  };
  return { style, settled, close };
}
