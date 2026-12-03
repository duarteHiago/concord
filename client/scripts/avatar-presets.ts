// Gera a galeria de fotos de perfil prontas (client/public/avatar-presets/*.svg) a partir da arte dos stickers.
// Rodar de novo só quando a arte ou a lista (shared/cosmetics.ts#AVATAR_PRESETS) mudar:
//   node scripts/avatar-presets.ts   (dentro de client/)
import { mkdirSync, writeFileSync } from 'node:fs';
import { AVATAR_PRESETS } from '../../shared/cosmetics.ts';
import { presetStickerUrl } from '../src/lib/stickerArt.ts';

// fundos claros e alegres, um por foto (dá para reconhecer a pessoa pela cor também)
const BACKGROUNDS = ['#ffd166', '#8ecae6', '#b8f2a6', '#ffadad', '#cdb4db', '#fdffb6', '#a0c4ff', '#ffc6ff', '#caffbf', '#ffd6a5', '#9bf6ff'];

const dir = new URL('../public/avatar-presets/', import.meta.url);
mkdirSync(dir, { recursive: true });
AVATAR_PRESETS.forEach((id, i) => {
  const art = decodeURIComponent(presetStickerUrl(id)!.split(',')[1]).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="${BACKGROUNDS[i % BACKGROUNDS.length]}"/><g transform="translate(22 22) scale(0.78)">${art}</g></svg>\n`;
  writeFileSync(new URL(`${id}.svg`, dir), svg);
});
console.log(`${AVATAR_PRESETS.length} fotos em public/avatar-presets/`);
