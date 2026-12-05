// Galeria de fotos de perfil prontas (shared/cosmetics.ts#AVATAR_PRESETS). Quem tem menos de 18 anos escolhe a
// foto aqui, sem enviar imagem própria (o servidor recusa o envio); para os outros, é só mais uma opção.
import { Check } from 'lucide-react';
import { useState } from 'react';
import { AVATAR_PRESETS, avatarPresetUrl } from '../../../shared/cosmetics.ts';
import { api } from '../lib/api';
import { STICKER_NAMES } from '../lib/stickerArt';
import type { Me } from '../lib/types';
import { useApp } from '../store/app';
import { toast } from '../store/toast';
import { cx } from './ui';

export function AvatarGallery({ onDone }: { onDone?: () => void }) {
  const me = useApp((s) => s.me)!;
  const setMe = useApp((s) => s.setMe);
  const [busy, setBusy] = useState<string | null>(null);

  async function pick(id: string) {
    setBusy(id);
    try {
      setMe(await api.put<Me>('/me/avatar-preset', { id }));
      onDone?.();
    } catch (err) {
      toast.error(err);
    }
    setBusy(null);
  }

  return (
    <div className="grid grid-cols-6 gap-2 sm:grid-cols-11" role="listbox" aria-label="Fotos prontas">
      {AVATAR_PRESETS.map((id) => {
        const url = avatarPresetUrl(id);
        const on = me.avatarUrl === url;
        return (
          <button
            key={id}
            role="option"
            aria-selected={on}
            title={STICKER_NAMES[id]}
            disabled={!!busy}
            onClick={() => void pick(id)}
            className={cx('relative aspect-square overflow-hidden rounded-full ring-2 transition-transform hover:scale-105', on ? 'ring-accent' : 'ring-transparent', busy === id && 'opacity-60')}
          >
            <img src={url} alt={STICKER_NAMES[id]} className="h-full w-full" draggable={false} />
            {on && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white">
                <Check size={18} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
