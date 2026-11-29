import type { Release } from './index';

export default {
  id: '2026-11-27-1457',
  title: 'Transmissão da tela inteira sem túnel',
  highlights: [],
  fixes: [
    'Transmitindo a tela inteira, a sua prévia não vira mais um túnel infinito, com mouses repetidos e, em tela cheia, a imagem esverdeando e o mouse deixando rastro. Ela começa escondida, e dá para mostrar mesmo assim.',
  ],
} satisfies Release;
