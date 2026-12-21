// Novidades do Concord: cada arquivo desta pasta é a nota de um PR (AAAA-MM-DD-HHMM-assunto.tsx; as duas
// primeiras, de antes dessa regra, são só AAAA-MM-DD.tsx). A página junta as notas do mesmo dia numa edição.
// A apresentação abre sozinha uma vez para quem ainda não viu, e tudo fica em "Novidades" na fileira de servidores.
// Como escrever: .claude/skills/novidades/SKILL.md (e a regra no CLAUDE.md).
import type { ComponentType } from 'react';
import { useApp } from '../store/app';

export interface Highlight {
  /** rótulo curto da área do app ("Chat", "Transmissão"...) */
  kicker: string;
  title: string;
  text: string;
  /** "foto" do recurso, feita com os tokens do tema (ver components/modals/OnboardingArt.tsx) */
  art: ComponentType;
  /** leva a pessoa direto até o recurso */
  action?: { label: string; run: () => void };
  /** aponta o botão de verdade na interface (precisa de data-tour="<target>" nele) */
  spotlight?: { target: string; title: string; tip: string; /** quando o botão não está na tela */ fallback: string };
}

export interface Release {
  /** quando entrou (AAAA-MM-DD-HHMM, hora de Brasília); também é a ordem e o que conta como "já vi" */
  id: string;
  title: string;
  /** recursos que mudam como a pessoa usa o app: cada um vira um passo da apresentação */
  highlights: Highlight[];
  /** melhorias visíveis que não precisam de explicação */
  also?: string[];
  /** escritos do ponto de vista de quem sofria com o problema */
  fixes?: string[];
  /**
   * só para parte das pessoas: 'plaza' = quem está num servidor com a Praça, 'highlights' = num servidor com os
   * clipes, 'study' = num servidor com a sala de estudo (enquanto não são de todos)
   */
  audience?: 'plaza' | 'highlights' | 'study';
}

/** A pessoa está em algum servidor com a Praça? */
function hasPlaza() {
  const s = useApp.getState();
  return s.servers.some((x) => x.plaza) || Object.values(s.details).some((d) => !!d.plaza);
}

/** A pessoa está em algum servidor com os clipes? */
function hasHighlights() {
  const s = useApp.getState();
  return s.servers.some((x) => x.highlights) || Object.values(s.details).some((d) => !!d.highlights);
}

/** A pessoa está em algum servidor com a sala de estudo? */
function hasStudy() {
  const s = useApp.getState();
  return s.servers.some((x) => x.study) || Object.values(s.details).some((d) => !!d.study);
}

/** A nota é para esta pessoa? (as da Praça, dos clipes e da sala de estudo só para quem tem em algum servidor) */
export const releaseVisible = (r: Release) =>
  r.audience === 'plaza' ? hasPlaza() : r.audience === 'highlights' ? hasHighlights() : r.audience === 'study' ? hasStudy() : true;

const modules = import.meta.glob<{ default: Release }>('./*.tsx', { eager: true });

/** Mais recente primeiro. */
export const RELEASES: Release[] = Object.values(modules)
  .map((m) => m.default)
  .sort((a, b) => b.id.localeCompare(a.id));

export const LATEST_RELEASE = RELEASES[0]?.id;

/** O dia de uma nota (AAAA-MM-DD). */
export const releaseDay = (id: string) => id.slice(0, 10);

/** Notas agrupadas por dia, do mais recente ao mais antigo: é assim que a página mostra. */
export const RELEASE_DAYS: { day: string; releases: Release[] }[] = RELEASES.reduce<{ day: string; releases: Release[] }[]>((days, r) => {
  const day = releaseDay(r.id);
  const last = days.at(-1);
  if (last?.day === day) last.releases.push(r);
  else days.push({ day, releases: [r] });
  return days;
}, []);

/** Notas que a pessoa ainda não viu. Quem nunca viu nenhuma (contas de antes desta função) recebe só o último dia. */
export function unseenReleases(lastSeen: string | undefined): Release[] {
  if (!lastSeen) return (RELEASE_DAYS[0]?.releases ?? []).filter(releaseVisible);
  return RELEASES.filter((r) => r.id > lastSeen && releaseVisible(r));
}

export function useUnseenReleases(): Release[] {
  const lastSeen = useApp((s) => s.me?.settings.lastSeenRelease);
  // a lista de servidores decide se as notas da Praça aparecem: refaz quando ela chega
  useApp((s) => s.servers);
  return unseenReleases(lastSeen);
}

export function markReleasesSeen() {
  const { me, saveSettings } = useApp.getState();
  if (!me || !LATEST_RELEASE || me.settings.lastSeenRelease === LATEST_RELEASE) return;
  void saveSettings({ lastSeenRelease: LATEST_RELEASE });
}

/** "23 de outubro" (ou "23 de outubro de 2025" quando não é deste ano) */
export function releaseDate(id: string): string {
  const d = new Date(`${releaseDay(id)}T12:00:00`);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}
