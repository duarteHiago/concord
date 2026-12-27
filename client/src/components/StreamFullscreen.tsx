// Tela cheia da transmissão para quem não tem a do navegador. O Safari do iPhone não deixa um site pôr um
// elemento em tela cheia (requestFullscreen nem existe lá), e o botão ficava sem fazer nada. Aqui a transmissão
// cobre o app inteiro e, com o celular em pé, aparece deitada: funciona até com a rotação do aparelho travada.
import { Minimize2 } from 'lucide-react';
import type { LocalTrack, RemoteTrack } from 'livekit-client';
import { useEffect, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../lib/backStack';
import { cx } from './ui';

/** quanto tempo o botão de sair fica à vista depois de um toque */
const CONTROLS_MS = 3000;

/** O navegador sabe pôr um elemento da página em tela cheia? */
export function nativeFullscreen(): boolean {
  return document.fullscreenEnabled === true && typeof Element.prototype.requestFullscreen === 'function';
}

// a camada é filha (no React) do quadro que a abriu: sem isto, um toque aqui também valeria lá
const stop = (e: SyntheticEvent) => e.stopPropagation();

export function StreamFullscreen({ track, label, onClose }: { track: LocalTrack | RemoteTrack; label: string; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [portrait, setPortrait] = useState(() => matchMedia('(orientation: portrait)').matches);
  const [tall, setTall] = useState(false);
  const [controls, setControls] = useState(true);
  const [taps, setTaps] = useState(0);
  useBackHandler(true, onClose);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);

  useEffect(() => {
    const q = matchMedia('(orientation: portrait)');
    const onChange = () => setPortrait(q.matches);
    q.addEventListener('change', onChange);
    return () => q.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!controls) return;
    const t = setTimeout(() => setControls(false), CONTROLS_MS);
    return () => clearTimeout(t);
  }, [controls, taps]);

  // uma transmissão em pé (janela estreita, tela de celular) já aproveita melhor o celular em pé
  const rotated = portrait && !tall;
  const readSize = () => {
    const el = video.current;
    if (el?.videoWidth) setTall(el.videoHeight > el.videoWidth);
  };

  // medidas pela própria camada (cqw/cqh), não pela janela: as barras do Safari mudam a altura da janela
  const frame: CSSProperties = rotated
    ? { width: '100cqh', height: '100cqw', transform: 'translate(-50%, -50%) rotate(90deg)' }
    : { width: '100cqw', height: '100cqh', transform: 'translate(-50%, -50%)' };
  // deitada, o topo da imagem fica na lateral direita do aparelho e a direita dela, embaixo
  const corner: CSSProperties = rotated
    ? { top: 'max(16px, env(safe-area-inset-right))', right: 'max(16px, env(safe-area-inset-bottom))' }
    : { top: 'max(16px, env(safe-area-inset-top))', right: 'max(16px, env(safe-area-inset-right))' };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 z-[150] overflow-hidden bg-black select-none"
      style={{ containerType: 'size' }}
      onPointerDown={stop}
      onMouseDown={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onClick={(e) => {
        e.stopPropagation();
        setControls(true);
        setTaps((n) => n + 1);
      }}
    >
      <div className="absolute top-1/2 left-1/2" style={frame}>
        <video ref={video} autoPlay playsInline muted onLoadedMetadata={readSize} onResize={readSize} className="h-full w-full object-contain" />
        <button
          autoFocus
          title="Sair da tela cheia"
          aria-label="Sair da tela cheia"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className={cx(
            'absolute flex h-11 w-11 items-center justify-center rounded-full bg-surface-1/80 text-fg outline-none backdrop-blur transition-opacity focus-visible:opacity-100',
            !controls && 'pointer-events-none opacity-0',
          )}
          style={corner}
        >
          <Minimize2 size={18} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
