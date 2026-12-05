// Itens visuais do perfil e da sala (iguais no servidor e no cliente).

/** Molduras animadas em volta da foto. */
export const FRAMES = [
  'neon',
  'fire',
  'rainbow',
  'gold',
  'ice',
  'toxic',
  'galaxy',
  'pulse',
  'orbit',
  'glitch',
  'hearts',
  'sakura',
] as const;
export type FrameId = (typeof FRAMES)[number];

/** Patches "costurados" no cartão de perfil. */
export const PATCH_SHAPES = ['circle', 'shield', 'rect', 'hex', 'star', 'banner'] as const;
export type PatchShape = (typeof PATCH_SHAPES)[number];
export const MAX_PATCHES = 6;

export interface Patch {
  id: string;
  shape: PatchShape;
  bg: string;
  border: string;
  fg: string;
  icon: string; // emoji
  text: string;
  image?: string; // imagem enviada (logo do time etc.)
  /** tamanho e posição do desenho (imagem ou emoji) dentro do patch */
  artScale?: number; // 0.4 a 3
  artX?: number; // -40 a 40 (unidades do quadro 100×100)
  artY?: number;
  /** resgatado por um link de presente (id do resgate): não pode virar link de novo */
  drop?: string;
}

export const ART_SCALE = { min: 0.4, max: 3 } as const;
export const ART_OFFSET = 40;

/** Stickers prontos (a arte fica no cliente). */
export const PRESET_STICKERS = [
  'headshot',
  'gg',
  'ace',
  'clutch',
  'sniper',
  'grenade',
  'bomb',
  'rushb',
  'mvp',
  'trophy',
  'sword',
  'pentakill',
  'dragon',
  'bombsite',
  'crosshair',
  'controller',
  'ez',
  'onfire',
  'knife',
  'energy',
  'noob',
  'smoke',
] as const;
export type PresetSticker = (typeof PRESET_STICKERS)[number];

/**
 * Galeria de fotos de perfil prontas (a arte de alguns stickers sobre um fundo colorido), servida em
 * /avatar-presets/<id>.svg. É o que quem tem menos de 18 anos usa no lugar de enviar uma foto (ver server/src/kids.ts).
 * Gerada por client/scripts/avatar-presets.ts. Fora os stickers de arma e o energético.
 */
export const AVATAR_PRESETS = ['gg', 'ace', 'clutch', 'mvp', 'trophy', 'dragon', 'controller', 'ez', 'onfire', 'pentakill', 'noob'] as const satisfies readonly PresetSticker[];
export const avatarPresetUrl = (id: string) => `/avatar-presets/${id}.svg`;

/** Figurinhas e stickers do Concord que valem nos servidores só para adolescentes: os mesmos da galeria (sem armas). */
export const KIDS_STICKERS: readonly PresetSticker[] = AVATAR_PRESETS;

/** Acabamento do sticker, como no CS. */
export const STICKER_FINISHES = ['gloss', 'holo', 'gold', 'glitter'] as const;
export type StickerFinish = (typeof STICKER_FINISHES)[number];

export const MAX_PLACED_STICKERS = 40;
export const MAX_CUSTOM_STICKERS = 60;

/** Figurinhas do chat: packs por pessoa, figurinhas por pack e tamanho de cada uma. */
export const MAX_STICKER_PACKS = 30;
export const MAX_PACK_STICKERS = 120;
export const PACK_STICKER_MAX_BYTES = 1024 * 1024;
