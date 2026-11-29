import type { Release } from './index';

export default {
  id: '2026-11-29-1649',
  title: 'Clipes no celular',
  audience: 'highlights',
  highlights: [],
  fixes: [
    'No celular, o clipe ocupa a tela toda e os comentários aparecem inteiros, sem ficar numa caixinha cortada.',
    'Exportar e recortar no celular abrem em tela cheia: a prévia não cobre mais os botões, e o botão de baixar fica sempre à mão embaixo.',
    'O botão de abrir o clipe em tela cheia agora aparece no toque.',
  ],
} satisfies Release;
