// Lista de telas e janelas do app desktop para os seletores de transmissão. Cada tipo só é pedido quando a
// pessoa abre a aba dele: gerar a miniatura de todas as janelas de uma vez travava PCs mais fracos.
import { useCallback, useEffect, useState } from 'react';
import { desktop, type DesktopSource } from './desktop';

type Kind = DesktopSource['kind'];
type Lists = Partial<Record<Kind, DesktopSource[]>>;

export function useDesktopSources(enabled: boolean) {
  const [kind, setKind] = useState<Kind>('screen');
  const [lists, setLists] = useState<Lists>({});
  const missing = enabled && !!desktop && !lists[kind];

  useEffect(() => {
    if (!missing) return;
    let alive = true;
    const store = (list: DesktopSource[]) => {
      if (!alive) return;
      const of = (k: Kind) => list.filter((s) => s.kind === k);
      const other: Kind = kind === 'screen' ? 'window' : 'screen';
      // apps desktop antigos ignoram o tipo e devolvem tudo: aproveita, em vez de pedir de novo
      setLists((prev) => ({ ...prev, [kind]: of(kind), ...(of(other).length > 0 && { [other]: of(other) }) }));
    };
    desktop!.getSources(kind).then(store, () => store([]));
    return () => {
      alive = false;
    };
  }, [missing, kind]);

  /** Busca de novo (só a aba aberta; a outra, quando a pessoa voltar nela). */
  const refresh = useCallback(() => setLists({}), []);
  return { kind, setKind, sources: lists[kind] ?? null, screens: lists.screen ?? null, refresh };
}
