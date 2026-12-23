import type { Release } from './index';

export default {
  id: '2026-12-22-2241',
  title: 'Transmitir jogo pesa menos',
  highlights: [],
  also: [],
  fixes: [
    'O jogo perdia desempenho enquanto você transmitia a tela no modo Fluidez: a placa de vídeo fazia a transmissão duas vezes. Agora faz uma só e sobra mais placa para o jogo.',
  ],
} satisfies Release;
