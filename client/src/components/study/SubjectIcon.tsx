// Ícone de matéria à moda dos ícones do iPhone: quadradinho de cantos bem redondos (o "squircle"), cor cheia com
// um brilho de cima para baixo e o símbolo branco no meio.
import {
  Atom,
  BookOpen,
  Brain,
  Briefcase,
  Calculator,
  ChartLine,
  Code,
  Cpu,
  Dna,
  FlaskConical,
  Globe,
  GraduationCap,
  Landmark,
  Languages,
  Leaf,
  Music,
  Palette,
  PenLine,
  Scale,
  Sigma,
  Stethoscope,
  type LucideIcon,
} from 'lucide-react';
import type { StudyIcon, StudySubject } from '../../../../shared/study.ts';
import { cx } from '../ui';

export const ICONS: Record<StudyIcon, LucideIcon> = {
  book: BookOpen,
  calculator: Calculator,
  sigma: Sigma,
  flask: FlaskConical,
  atom: Atom,
  dna: Dna,
  leaf: Leaf,
  stethoscope: Stethoscope,
  brain: Brain,
  scale: Scale,
  landmark: Landmark,
  globe: Globe,
  languages: Languages,
  pen: PenLine,
  code: Code,
  cpu: Cpu,
  chart: ChartLine,
  briefcase: Briefcase,
  palette: Palette,
  music: Music,
  graduation: GraduationCap,
};

/** Sem matéria (ou escondida): cinza com o livro. */
const NONE = { icon: 'book' as StudyIcon, color: '#8E8E93' };

export function SubjectIcon({
  subject,
  icon,
  color,
  size = 40,
  className,
}: {
  subject?: Pick<StudySubject, 'icon' | 'color'> | null;
  icon?: StudyIcon;
  color?: string;
  size?: number;
  className?: string;
}) {
  const ic = icon ?? subject?.icon ?? NONE.icon;
  const c = color ?? subject?.color ?? NONE.color;
  const Glyph = ICONS[ic] ?? BookOpen;
  return (
    <span
      aria-hidden="true"
      className={cx('inline-flex shrink-0 items-center justify-center text-white', className)}
      style={{
        width: size,
        height: size,
        // 22,5% é o raio dos ícones do iOS; o gradiente imita a luz de cima
        borderRadius: size * 0.225,
        background: `linear-gradient(180deg, color-mix(in srgb, ${c} 72%, white) 0%, ${c} 100%)`,
        boxShadow: `inset 0 0 0 0.5px rgb(0 0 0 / 0.08), 0 1px 2px rgb(0 0 0 / 0.12)`,
      }}
    >
      <Glyph size={Math.round(size * 0.56)} strokeWidth={2.2} />
    </span>
  );
}
