import type { Release } from './index';

export default {
  id: '2026-12-24-1846',
  title: 'Transmitir pesa menos em notebooks',
  highlights: [],
  also: [
    'Em PCs com placa de vídeo integrada, a transmissão de tela começa em 720p a 30 quadros, que pesa bem menos. Se quiser mais qualidade, é só escolher na hora de transmitir.',
  ],
  fixes: [
    'O computador engasgava ao abrir a escolha de tela para transmitir: a lista de janelas só carrega quando você abre a aba Janelas.',
  ],
} satisfies Release;
