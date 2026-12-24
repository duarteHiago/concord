import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useApp, type Modal } from '../../store/app';
import { DiscordLogo, useDiscordImportEnabled } from '../ExternalLogin';

/**
 * Chegada do Discord: o perfil passa do cartão do Discord para o do Concord, como a migração de um celular pro outro.
 * - cadastro: o cartão do Concord começa vazio e ganha a foto, o banner, o nome e o @;
 * - vincular: o cartão do Concord já é a conta, e o selo do Discord voa até a foto.
 * Tudo em CSS (index.css, classes arr-*): a barra enche de 0,3 s a 2,9 s, a troca acontece aos 2,8 s.
 */

const DISCORD_BANNER = 'linear-gradient(120deg, var(--color-accent-2), #5865F2)';

const ICONS = {
  foto: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  nome: 'M4 19 9 5h1l5 14M6 14h7M17 19v-6a2 2 0 0 1 4 0v6',
  arroba: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1',
  corrente: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  chave: 'M14 10a4 4 0 1 0-3.5 4L5 19.5V21h3v-2h2v-2h2l1.5-1.5',
};

const delay = (s: number): CSSProperties => ({ animationDelay: `${s}s` });
// cada coisa cai quando a ponta da barra chega nela
const dropAt = (x: number) => 0.3 + x * 2.6 - 0.54;

export function ArrivalSheet({ mode, next }: Extract<Modal, { type: 'externalArrival' }>) {
  const me = useApp((s) => s.me);
  const [run, setRun] = useState(0);
  const finish = () => useApp.setState({ modal: next ?? null });
  const importOn = useDiscordImportEnabled();
  // trazer um servidor: o código de recuperação (se houver) vem antes, ele só aparece uma vez
  const toImport = () =>
    useApp.setState({ modal: next?.type === 'recoveryCode' ? { ...next, next: { type: 'discordImport' } } : { type: 'discordImport' } });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && useApp.setState({ modal: next ?? null });
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next]);

  if (!me) return null;
  const signup = mode === 'signup';
  const first = me.displayName.split(/\s+/)[0] || me.displayName;
  const drops: [keyof typeof ICONS, number][] = signup
    ? [['foto', 0.2], ['nome', 0.5], ['arroba', 0.8]]
    : [['corrente', 0.3], ['chave', 0.7]];
  const banner = me.bannerUrl
    ? `center / cover no-repeat url("${me.bannerUrl}")`
    : me.bannerColor ?? (signup ? DISCORD_BANNER : 'linear-gradient(120deg, var(--color-accent), #4a76ff)');

  const photo = (
    <Face name={me.displayName} color={me.avatarColor} src={me.avatarUrl} />
  );

  return (
    <div className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-fg/30 p-4 backdrop-blur-xl backdrop-saturate-150">
      <div
        key={run}
        role="dialog"
        aria-modal="true"
        aria-label={signup ? 'Entrando com o Discord' : 'Conectando o Discord'}
        className="arr-sobe w-full max-w-[480px] rounded-[28px] bg-surface-1 px-5 pt-7 pb-4 shadow-2xl ring-1 ring-line sm:px-7"
      >
        {/* os dois cartões e a seta */}
        <div className="flex items-center justify-center gap-2 sm:gap-3">
          <Card banner={signup ? banner : DISCORD_BANNER} tag="Discord" tagClass="text-[#4752c4]" dot="#5865F2">
            {signup ? photo : <Face name="Discord" color="#5865F2" icon={<DiscordLogo color="#fff" size={22} />} />}
            <Name>{signup ? me.displayName : 'Sua conta'}</Name>
            <Handle>{signup ? `@${me.username}` : 'do Discord'}</Handle>
          </Card>

          {/* a seta trabalha enquanto a barra enche; no fim vira o check verde */}
          <span aria-hidden="true" className="relative grid shrink-0 place-items-center">
            <span className="arr-sai flex items-center [grid-area:1/1]">
              <span className="arr-brilho h-[3px] w-6 rounded-full sm:w-10" />
              <svg viewBox="0 0 12 12" width="12" height="12" className="-ml-0.5 text-accent">
                <path d="M3 1.5 9 6l-6 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="arr-pop grid h-8 w-8 place-items-center rounded-full bg-ok shadow-[0_4px_14px_-4px_var(--color-ok)] [grid-area:1/1]" style={delay(3)}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                <path className="arr-risca" d="M5 12.5l4.5 4.5L19 7.5" style={delay(3.15)} />
              </svg>
            </span>
          </span>

          <Card
            banner={signup ? 'var(--color-surface-4)' : banner}
            paint={signup ? banner : undefined}
            tag="Concord"
            tagClass="text-accent"
            dot="var(--color-accent)"
          >
            <span className="relative block h-12 w-12">
              {signup ? (
                <>
                  <span aria-hidden="true" className="arr-onda absolute inset-0 rounded-full border-[3px] border-accent" style={delay(2.8)} />
                  <span className="arr-sai absolute inset-0 rounded-full border-[3px] border-surface-2 bg-surface-4" />
                  <span className="arr-pop absolute inset-0" style={delay(2.8)}>{photo}</span>
                </>
              ) : (
                <>
                  {photo}
                  <span
                    aria-hidden="true"
                    className="arr-voa absolute -right-1 -bottom-0.5 grid h-5 w-5 place-items-center rounded-full border-2 border-surface-2 bg-[#5865F2]"
                    style={delay(2.8)}
                  >
                    <DiscordLogo color="#fff" size={11} />
                  </span>
                </>
              )}
            </span>
            <div className="relative mt-1.5 h-[19px] font-display text-base leading-tight font-bold whitespace-nowrap">
              {signup ? (
                <>
                  <span className="arr-sai absolute left-0 text-fg-subtle">Seu perfil</span>
                  <span className="absolute left-0 max-w-full truncate" aria-label={me.displayName}>
                    {[...me.displayName].slice(0, 18).map((ch, i) => (
                      <span key={i} aria-hidden="true" className="arr-letra" style={delay(2.9 + i * 0.07)}>
                        {ch === ' ' ? ' ' : ch}
                      </span>
                    ))}
                  </span>
                </>
              ) : (
                <span className="block truncate">{me.displayName}</span>
              )}
            </div>
            <div className="h-4 truncate text-xs text-fg-subtle">
              <span className={signup ? 'arr-vem inline-block' : undefined} style={signup ? delay(3.1) : undefined}>
                @{me.username}
              </span>
            </div>
          </Card>
        </div>

        {/* a barra, com o que vem caindo nela */}
        <div aria-hidden="true" className="relative mx-auto mt-3.5 h-11 w-full max-w-[340px]">
          {drops.map(([icon, x]) => (
            <span
              key={icon}
              className="arr-cai absolute bottom-2.5 -ml-[11px] grid h-[22px] w-[22px] place-items-center rounded-[7px] bg-surface-2 shadow-md text-accent"
              style={{ left: `${x * 100}%`, ...delay(dropAt(x)) }}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d={ICONS[icon]} />
              </svg>
            </span>
          ))}
          <div className="absolute inset-x-0 bottom-0 h-1.5 overflow-hidden rounded-full bg-surface-4">
            <div className="arr-enche h-full rounded-full bg-accent" />
          </div>
        </div>

        {/* o texto troca no mesmo lugar */}
        <div className="mt-4 grid text-center">
          <div className="arr-sai [grid-area:1/1]">
            <h2 className="font-display text-[22px] font-bold">{signup ? 'Trazendo o seu perfil' : 'Conectando a sua conta'}</h2>
            <p className="mt-1 text-[13px] leading-snug text-fg-muted">
              {signup ? 'O nome, o @ e a foto que você usa no Discord.' : 'Sua conta do Discord vai abrir esta conta do Concord.'}
            </p>
          </div>
          <div className="arr-vem [grid-area:1/1]" style={delay(3.1)}>
            <h2 className="font-display text-[22px] font-bold">{signup ? `Tudo certo, ${first}` : 'Discord conectado'}</h2>
            <p className="mx-auto mt-1 max-w-[360px] text-[13px] leading-snug text-fg-muted">
              {signup
                ? me.avatarUrl
                  ? 'Seu nome, seu @ e sua foto vieram do Discord. Dá pra mudar depois, no perfil.'
                  : 'Seu nome e seu @ vieram do Discord. Dá pra mudar depois, no perfil.'
                : 'Daqui pra frente, "Entrar com Discord" abre esta conta.'}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-0.5">
          <button
            type="button"
            autoFocus
            onClick={finish}
            className="arr-vem h-12 rounded-[14px] bg-accent font-extrabold text-on-accent transition hover:bg-accent-hover"
            style={delay(3.3)}
          >
            Continuar
          </button>
          {signup && importOn && (
            <button
              type="button"
              onClick={toImport}
              className="arr-vem mt-1.5 flex h-11 items-center justify-center gap-2 rounded-[14px] bg-surface-2 text-sm font-extrabold text-fg ring-1 ring-line transition hover:bg-surface-3"
              style={delay(3.4)}
            >
              <DiscordLogo size={16} />
              Trazer um servidor seu de lá
            </button>
          )}
          <button
            type="button"
            onClick={() => setRun((n) => n + 1)}
            className="h-9 text-sm font-bold text-accent hover:underline"
          >
            Ver de novo
          </button>
        </div>
      </div>
    </div>
  );
}

function Card({
  banner,
  paint,
  tag,
  tagClass,
  dot,
  children,
}: {
  banner: string;
  /** cadastro: o banner novo "pinta" por cima do vazio na hora da troca */
  paint?: string;
  tag: string;
  tagClass: string;
  dot: string;
  children: ReactNode;
}) {
  return (
    <div className="w-[150px] min-w-0 shrink overflow-hidden rounded-[18px] bg-surface-2 shadow-[0_6px_20px_-10px_rgb(15_27_61/0.3)]">
      <div className="relative h-10" style={{ background: banner }}>
        {paint && <div className="arr-pinta absolute inset-0" style={{ background: paint, ...delay(2.7) }} />}
      </div>
      <div className="relative -mt-6 px-3 pb-3">
        {children}
        <div className={`mt-2 inline-flex items-center gap-1.5 text-[11px] font-extrabold ${tagClass}`}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />
          {tag}
        </div>
      </div>
    </div>
  );
}

function Face({ name, color, src, icon }: { name: string; color: string; src?: string | null; icon?: ReactNode }) {
  return (
    <span
      className="grid h-12 w-12 place-items-center overflow-hidden rounded-full border-[3px] border-surface-2 font-display text-xl font-extrabold text-white"
      style={{ background: color }}
    >
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : icon ?? name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

const Name = ({ children }: { children: ReactNode }) => (
  <div className="mt-1.5 truncate font-display text-base leading-tight font-bold">{children}</div>
);
const Handle = ({ children }: { children: ReactNode }) => <div className="h-4 truncate text-xs text-fg-subtle">{children}</div>;
