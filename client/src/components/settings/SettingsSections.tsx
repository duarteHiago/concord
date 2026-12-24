import { Bell, BellOff, Check, ImagePlus, LogOut, RotateCcw, Trash2, Volume2, Zap } from 'lucide-react';
import { notifySettings, receiveNudge } from '../../lib/nudge';
import { STATUSES, STATUS_INFO, asStatus } from '../../lib/status';
import { currentSubscription, disablePush, enablePush, needsInstallForPush, pushSupported } from '../../lib/push';
import { closeAskDisabled, setCloseAsk } from '../../lib/closeGuard';
import { deliverNotice } from '../../lib/notify';
import { playNotify } from '../../lib/sounds';
import { clipSettings } from '../../lib/clip';
import { NOISE_LABEL, NOISE_MODES, canVoiceIsolation, micLevels, preloadDfn, startMicTest, type ActiveNotice, type GateMode, type MicLevel, type MicTestHandle } from '../../lib/voiceEffects';
import { systemReducesMotion } from '../../lib/motion';
import { CardPreview, StyleTab } from '../modals/StyleTab';
import { ExternalAccountSection } from '../ExternalLogin';
import { BirthDateSection, GuardianSection } from '../BirthDate';
import { AvatarGallery } from '../AvatarGallery';
import { EmailSection } from '../EmailRecovery';
import { TwoFactorCodeInput, TwoFactorSection } from '../TwoFactor';
import { SessionsSection } from '../Sessions';
import { TrustCard } from '../TrustRules';
import { LocalRecordControls } from '../RecordControls';
import { useEffect, useRef, useState } from 'react';
import { api, setToken } from '../../lib/api';
import { getSocket } from '../../lib/socket';
import { desktop, desktopInfo, openDiagnosticsWindow, type UpdateState } from '../../lib/desktop';
import { DEFAULT_THEME, PRESETS, normalizeTheme } from '../../lib/theme';
import { brandIconUrl } from '../../lib/brandIcon';
import { memberName, type Activity, type Me, type ThemeSettings } from '../../lib/types';
import { pickImage, prepareImage, uploadImage } from '../../lib/upload';
import { useApp } from '../../store/app';
import { toast } from '../../store/toast';
import { useVoice, type AudioSettings } from '../../store/voice';
import { Avatar, Button, Input, Toggle, cx } from '../ui';

const COLORS = ['#5865f2', '#7c5cff', '#3ba55c', '#1abc9c', '#00b0f4', '#faa61a', '#e67e22', '#ed4245', '#eb459e', '#9b59b6'];

export type { SettingsTab } from '../../store/app';

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <span className="mb-2 block text-xs font-bold tracking-wide text-fg-muted uppercase">{children}</span>;
}

// ------------------------------------------------------------------ Perfil

/** Meu perfil: quem você é (foto, capa, nome, status, bio) e o visual (moldura, fundo do mini perfil, patches,
 * página do perfil), com a prévia do mini perfil ao lado mudando enquanto você edita. */
export function MyProfile() {
  const me = useApp((s) => s.me)!;
  const setMe = useApp((s) => s.setMe);
  const openProfile = useApp((s) => s.openProfile);
  const [name, setName] = useState(me.displayName);
  const [color, setColor] = useState(me.avatarColor);
  const [banner, setBanner] = useState<string | null>(me.bannerColor);
  const [bio, setBio] = useState(me.bio);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const saveSettings = useApp((s) => s.saveSettings);
  const [customStatus, setCustomStatus] = useState(me.settings.customStatus ?? '');
  const dirty =
    name !== me.displayName || color !== me.avatarColor || banner !== me.bannerColor || bio !== me.bio || customStatus !== (me.settings.customStatus ?? '');

  async function changeBanner() {
    const file = await pickImage();
    if (!file) return;
    setUploadingBanner(true);
    try {
      setMe(await uploadImage<Me>('/me/banner', await prepareImage(file, 1200, 3)));
      toast.success('Capa atualizada');
    } catch (err) {
      toast.error(err);
    }
    setUploadingBanner(false);
  }

  // quem tem menos de 18 escolhe a foto na galeria pronta (o servidor não aceita imagem enviada)
  const minor = me.ageBand === 'minor';
  const [gallery, setGallery] = useState(false);

  async function changeAvatar() {
    if (minor) return setGallery((g) => !g);
    const file = await pickImage();
    if (!file) return;
    setUploading(true);
    try {
      setMe(await uploadImage<Me>('/me/avatar', await prepareImage(file, 512, true)));
      toast.success('Foto de perfil atualizada');
    } catch (err) {
      toast.error(err);
    }
    setUploading(false);
  }

  async function save() {
    setSaving(true);
    try {
      setMe(await api.patch<Me>('/me', { displayName: name, avatarColor: color, bannerColor: banner, bio }));
      if (customStatus !== (me.settings.customStatus ?? '')) await saveSettings({ customStatus: customStatus.trim() });
      toast.success('Perfil atualizado');
    } catch (err) {
      toast.error(err);
    }
    setSaving(false);
  }

  return (
    <div className="grid gap-10 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-10">
        <section className="space-y-5">
          <SectionTitle>Quem você é</SectionTitle>
          <div className="flex flex-wrap items-center gap-4">
            <button onClick={changeAvatar} className="group relative rounded-full" title="Trocar foto (quadrada; GIF animado vale)">
              <Avatar name={name || me.username} color={color} src={me.avatarUrl} frame={me.frame} size={72} />
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
                {uploading ? '…' : <ImagePlus size={20} />}
              </span>
            </button>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" className="h-9 px-4" onClick={changeAvatar} loading={uploading}>
                Trocar foto
              </Button>
              {!minor && (
                <Button variant="secondary" className="h-9 px-4" onClick={changeBanner} loading={uploadingBanner} title="Faixa larga (3:1); GIF animado vale">
                  {me.bannerUrl ? 'Trocar capa' : 'Adicionar capa'}
                </Button>
              )}
              {!minor && (
                <Button variant="ghost" className="h-9 px-3" onClick={() => setGallery((g) => !g)}>
                  Fotos prontas
                </Button>
              )}
              {me.avatarUrl && (
                <Button variant="ghost" className="h-9 px-3" onClick={() => void api.del<Me>('/me/avatar').then(setMe, toast.error)}>
                  Tirar foto
                </Button>
              )}
              {me.bannerUrl && (
                <Button variant="ghost" className="h-9 px-3" onClick={() => void api.del<Me>('/me/banner').then(setMe, toast.error)}>
                  Tirar capa
                </Button>
              )}
            </div>
          </div>
          {(gallery || minor) && (
            <div className="space-y-2">
              {minor && (
                <p className="text-xs text-fg-muted">
                  Para a sua segurança, quem tem menos de 18 anos escolhe a foto aqui, sem enviar imagem. A capa fica com a cor que você escolher em
                  "Cores quando não tem foto ou capa".
                </p>
              )}
              <AvatarGallery onDone={() => setGallery(false)} />
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Nome de exibição" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} />
            <Input label="Status" value={customStatus} maxLength={80} placeholder="Ex.: volto às 22h" onChange={(e) => setCustomStatus(e.target.value)} />
          </div>
          <label className="block">
            <span className="mb-1.5 flex justify-between text-xs font-bold text-fg-muted">
              Sobre mim <span className="font-normal text-fg-subtle tabular-nums">{bio.length}/190</span>
            </span>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={190}
              rows={3}
              placeholder="Conte algo sobre você"
              className="w-full resize-none rounded-2xl border border-transparent bg-surface-3 p-3 text-sm outline-none focus:border-accent"
            />
          </label>
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-fg-muted hover:text-fg">Cores quando não tem foto ou capa</summary>
            <div className="mt-3 grid gap-5 sm:grid-cols-2">
              <div>
                <span className="mb-2 block text-xs font-bold text-fg-muted">Foto</span>
                <Swatches value={color} onChange={(c) => c && setColor(c)} />
              </div>
              <div>
                <span className="mb-2 block text-xs font-bold text-fg-muted">Capa</span>
                <Swatches value={banner} onChange={setBanner} allowNone />
              </div>
            </div>
          </details>
          <div className="flex items-center gap-3">
            <Button loading={saving} disabled={!dirty} onClick={() => void save()}>
              Salvar
            </Button>
            {dirty && <span className="text-xs text-fg-subtle">Alterações não salvas</span>}
          </div>
        </section>

        <section className="space-y-5">
          <SectionTitle>Visual</SectionTitle>
          <StyleTab embedded />
          <div className="flex items-center gap-4 border-t border-line pt-5">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-bold">Página do perfil</div>
              <div className="text-[13px] text-fg-muted">A capa, os jogos em destaque e a cor ficam na própria página.</div>
            </div>
            <Button variant="secondary" className="h-9 shrink-0 px-4" onClick={() => openProfile(me.id)}>
              Abrir e personalizar
            </Button>
          </div>
        </section>
      </div>

      {/* prévia ao vivo: o mini perfil com o que está sendo editado, antes de salvar */}
      <aside className="hidden xl:block">
        <div className="sticky top-0 space-y-2">
          <CardPreview me={{ ...me, displayName: name, avatarColor: color, bannerColor: banner, bio, settings: { ...me.settings, customStatus } }} />
          <p className="text-xs text-fg-subtle">Muda enquanto você edita. Salve para valer.</p>
        </div>
      </aside>
    </div>
  );
}

/** Privacidade: o que os outros veem de você sem você dizer (atividade) e quem não pode chamar sua atenção. */
export function Privacy() {
  const me = useApp((s) => s.me)!;
  const details = useApp((s) => s.details);
  const saveSettings = useApp((s) => s.saveSettings);
  const muted = me.settings.mutedNudges ?? [];
  const nameOf = (id: string) => {
    for (const d of Object.values(details)) {
      const m = d.members.find((x) => x.id === id);
      if (m) return memberName(m);
    }
    return 'Pessoa de outro servidor';
  };

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <SectionTitle>Atividade</SectionTitle>
        {desktop ? (
          <>
            <div className="flex items-center justify-between gap-6">
              <div>
                <div className="text-[15px] font-bold">Mostrar o que estou jogando e ouvindo</div>
                <div className="text-[13px] text-fg-muted">O app detecta o jogo aberto e a música tocando no Spotify.</div>
              </div>
              <Toggle checked={me.settings.shareActivity !== false} onChange={(v) => void saveSettings({ shareActivity: v })} />
            </div>
            <DetectedActivity />
          </>
        ) : (
          <p className="text-[13px] text-fg-muted">Mostrar o que você está jogando e ouvindo funciona no app para Windows.</p>
        )}
      </section>

      <section className="space-y-3">
        <SectionTitle>Pessoas silenciadas</SectionTitle>
        {muted.length === 0 ? (
          <p className="text-[13px] text-fg-muted">Ninguém. Para silenciar alguém, abra o perfil da pessoa e toque no sininho.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {muted.map((id) => (
              <span key={id} className="inline-flex items-center gap-2 rounded-full bg-surface-3 py-1 pr-1 pl-3 text-sm font-semibold">
                <BellOff size={14} className="text-danger" /> {nameOf(id)}
                <button
                  aria-label={`Reativar ${nameOf(id)}`}
                  onClick={() => void saveSettings({ mutedNudges: muted.filter((x) => x !== id) })}
                  className="rounded-full px-2 py-0.5 text-xs font-bold text-fg-muted hover:bg-surface-4 hover:text-fg"
                >
                  Reativar
                </button>
              </span>
            ))}
          </div>
        )}
        <p className="text-xs text-fg-subtle">Quem você silencia não fica sabendo: para essa pessoa, o chamado parece ter sido entregue.</p>
      </section>
    </div>
  );
}

function DetectedActivity() {
  const [activities, setActivities] = useState<Activity[] | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const supported = !!desktop?.refreshActivity;

  useEffect(() => {
    if (!desktop?.getActivity) return;
    void desktop.getActivity().then((a) => setActivities((a as Activity[] | null) ?? []));
    return desktop.onActivity?.((a) => setActivities((a as Activity[] | null) ?? []));
  }, []);

  if (!supported) return <p className="text-xs text-fg-subtle">Atualize o app desktop para ver o que está sendo detectado.</p>;

  const label = (a: Activity) => (a.type === 'playing' ? `Jogando ${a.name}` : `Ouvindo ${a.details}`);

  return (
    <div className="flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
      <span className="min-w-0 truncate text-fg-muted">
        Detectado agora:{' '}
        <b className="text-fg">{activities === undefined ? '…' : activities.length ? activities.map(label).join(' · ') : 'nada'}</b>
      </span>
      <Button
        variant="secondary"
        className="h-8 shrink-0 px-3 text-xs"
        loading={checking}
        onClick={async () => {
          setChecking(true);
          setActivities(((await desktop!.refreshActivity!()) as Activity[] | null) ?? []);
          setChecking(false);
        }}
      >
        Verificar agora
      </Button>
    </div>
  );
}

function Swatches({ value, onChange, allowNone }: { value: string | null; onChange: (c: string | null) => void; allowNone?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {allowNone && (
        <button
          title="Automático"
          onClick={() => onChange(null)}
          className={cx('flex h-7 w-7 items-center justify-center rounded-full border-2 bg-surface-4 text-[10px] font-bold', value === null ? 'border-fg' : 'border-transparent')}
        >
          A
        </button>
      )}
      {COLORS.map((c) => (
        <button
          key={c}
          onClick={() => onChange(c)}
          className={cx('h-7 w-7 rounded-full border-2 transition-transform hover:scale-110', value === c ? 'border-fg' : 'border-transparent')}
          style={{ background: c }}
        />
      ))}
      <input
        type="color"
        value={value ?? '#7c5cff'}
        onChange={(e) => onChange(e.target.value)}
        className="color-swatch h-7 w-7 cursor-pointer rounded-full border-2 border-line-strong bg-transparent p-0"
        title="Cor personalizada"
      />
    </div>
  );
}

// ------------------------------------------------------------------ Aparência

/** Animações: o Windows costuma pedir "reduzir movimento" sem a pessoa saber, então o padrão é ligado. */
function MotionSetting() {
  const motion = useApp((s) => s.me?.settings.motion) ?? 'full';
  const saveSettings = useApp((s) => s.saveSettings);
  const options = [
    ['full', 'Sempre ligadas'],
    ['system', 'Seguir o sistema'],
    ['reduce', 'Reduzidas'],
  ] as const;
  return (
    <div>
      <SectionTitle>Animações</SectionTitle>
      <div role="radiogroup" aria-label="Animações" className="flex flex-wrap gap-1.5">
        {options.map(([id, label]) => (
          <button
            key={id}
            role="radio"
            aria-checked={motion === id}
            onClick={() => void saveSettings({ motion: id })}
            className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', motion === id ? 'bg-accent text-on-accent' : 'bg-surface-3 text-fg-muted hover:text-fg')}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-fg-subtle">
        Tremida, roleta, dados, moeda, reações, molduras e brilho dos stickers.
        {systemReducesMotion() && ' Seu sistema está pedindo menos movimento (efeitos de animação desligados no Windows).'}
      </p>
    </div>
  );
}

export function Appearance() {
  // o seletor devolve o objeto guardado (estável); normalizar dentro dele criaria um objeto novo a cada render
  const stored = useApp((s) => s.me?.settings?.theme);
  const saveTheme = useApp((s) => s.saveTheme);
  const [theme, setTheme] = useState<ThemeSettings>(() => normalizeTheme(stored));
  const saved = theme;
  const [css, setCss] = useState(saved.customCss);
  const [bgUrl, setBgUrl] = useState(saved.background.url ?? '');
  const [uploading, setUploading] = useState(false);

  const update = (patch: Partial<ThemeSettings>) => {
    const next = { ...theme, ...patch };
    setTheme(next);
    saveTheme(next);
  };
  const updateBg = (patch: Partial<ThemeSettings['background']>) => update({ background: { ...theme.background, ...patch } });

  async function uploadBackground() {
    const file = await pickImage();
    if (!file) return;
    setUploading(true);
    try {
      const { url } = await uploadImage<{ url: string }>('/me/background', await prepareImage(file, 2560, false));
      setBgUrl(url);
      updateBg({ url });
    } catch (err) {
      toast.error(err);
    }
    setUploading(false);
  }

  return (
    <div className="space-y-6">
      <MotionSetting />
      <div>
        <SectionTitle>Tema</SectionTitle>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => update({ preset: p.id })}
              className={cx(
                'overflow-hidden rounded-xl border-2 text-left transition-all',
                theme.preset === p.id ? 'border-accent' : 'border-line hover:border-line-strong',
              )}
            >
              <div className="relative flex h-14" style={{ background: p.palette['surface-0'] }}>
                {p.icon && <img src={brandIconUrl(p.icon)} alt="" className="absolute top-1.5 right-1.5 h-6 w-6" />}
                <div className="w-4" style={{ background: p.palette['surface-0'] }} />
                <div className="w-8" style={{ background: p.palette['surface-1'] }} />
                <div className="flex flex-1 flex-col justify-end gap-1 p-1.5" style={{ background: p.palette['surface-2'] }}>
                  <div className="h-1.5 w-3/4 rounded-full" style={{ background: p.palette['fg-subtle'] }} />
                  <div className="h-2 w-1/2 rounded-full" style={{ background: p.palette.accent }} />
                </div>
              </div>
              <div className="flex items-center justify-between bg-surface-0 px-2 py-1.5 text-xs font-semibold">
                {p.name}
                {theme.preset === p.id && <Check size={13} className="text-accent" />}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div>
        <SectionTitle>Cor de destaque</SectionTitle>
        <Swatches value={theme.accent} onChange={(accent) => update({ accent })} allowNone />
        <p className="mt-1 text-xs text-fg-subtle">"A" usa a cor do tema escolhido.</p>
      </div>

      <div>
        <SectionTitle>Imagem de fundo</SectionTitle>
        <div className="flex gap-2">
          <Input value={bgUrl} onChange={(e) => setBgUrl(e.target.value)} placeholder="https://… (link de uma imagem)" className="flex-1" />
          <Button variant="secondary" onClick={() => updateBg({ url: bgUrl.trim() || null })}>
            Usar link
          </Button>
          <Button variant="secondary" onClick={uploadBackground} loading={uploading}>
            <ImagePlus size={16} /> Enviar
          </Button>
          {theme.background.url && (
            <Button variant="ghost" title="Remover fundo" onClick={() => { setBgUrl(''); updateBg({ url: null }); }}>
              <Trash2 size={16} />
            </Button>
          )}
        </div>
        {theme.background.url && (
          <div className="mt-3 grid grid-cols-2 gap-4">
            <Slider label="Desfoque" value={theme.background.blur} min={0} max={24} step={1} format={(v) => `${v}px`} onChange={(blur) => updateBg({ blur })} />
            <Slider label="Escurecer" value={theme.background.dim} min={0} max={0.85} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(dim) => updateBg({ dim })} />
          </div>
        )}
      </div>

      <Slider label="Tamanho da interface" value={theme.scale} min={0.8} max={1.25} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(scale) => update({ scale })} />

      <div>
        <SectionTitle>CSS personalizado</SectionTitle>
        <textarea
          value={css}
          onChange={(e) => setCss(e.target.value)}
          rows={6}
          spellCheck={false}
          placeholder={':root {\n  --color-accent: #ff6b6b;\n}\n.avatar img { border-radius: 30%; }'}
          className="w-full rounded-lg border border-line bg-surface-0 p-3 font-mono text-xs outline-none focus:border-accent"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="text-xs text-fg-subtle">
            Use as variáveis <code>--color-surface-0…4</code>, <code>--color-fg</code>, <code>--color-accent</code> etc. Vale para todos os seus dispositivos.
          </p>
          <Button variant="secondary" className="h-8 shrink-0 px-3 text-xs" onClick={() => update({ customCss: css })}>
            Aplicar CSS
          </Button>
        </div>
      </div>

      <Button
        variant="ghost"
        onClick={() => {
          setCss('');
          setBgUrl('');
          update(DEFAULT_THEME);
        }}
      >
        <RotateCcw size={16} /> Restaurar aparência padrão
      </Button>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex justify-between text-xs font-bold tracking-wide text-fg-muted uppercase">
        {label} <span className="font-mono normal-case">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
    </label>
  );
}

// ------------------------------------------------------------------ Notificações

export function Notifications() {
  const me = useApp((s) => s.me)!;
  const saveSettings = useApp((s) => s.saveSettings);
  const prefs = notifySettings(me);
  const status = asStatus(me.settings.status);
  const clips = clipSettings(me);
  const [permission, setPermission] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');

  const set = (patch: Partial<typeof prefs>) => void saveSettings({ notifications: { ...prefs, ...patch } });

  const row = (title: string, hint: string, checked: boolean, onChange: (v: boolean) => void, disabled = false) => (
    <div className="flex items-center justify-between gap-4 p-4">
      <div>
        <div className="text-sm font-semibold">{title}</div>
        <div className="text-xs text-fg-muted">{hint}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <SectionTitle>Status</SectionTitle>
        <div className="grid grid-cols-2 gap-2">
          {STATUSES.map((value) => (
            <button
              key={value}
              onClick={() => void saveSettings({ status: value })}
              className={cx(
                'flex items-start gap-3 rounded-2xl border-2 p-3 text-left transition-colors',
                status === value ? 'border-accent bg-accent/10' : 'border-transparent bg-surface-0 hover:bg-surface-3',
              )}
            >
              <span className={cx('mt-1 h-3 w-3 shrink-0 rounded-full', STATUS_INFO[value].dot)} />
              <span>
                <span className="block text-sm font-bold">{STATUS_INFO[value].label}</span>
                <span className="block text-xs text-fg-muted">{STATUS_INFO[value].hint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <SectionTitle>Chamar atenção</SectionTitle>
          <Button
            variant="secondary"
            className="h-8 px-3 text-xs"
            onClick={() =>
              receiveNudge({ from: { ...me, nickname: null }, serverId: '', serverName: 'teste', channelId: null, at: Date.now() })
            }
          >
            <Zap size={14} /> Testar em mim
          </Button>
        </div>
        <div className="divide-y divide-line rounded-2xl bg-surface-0">
          {row('Receber chamadas de atenção', 'Amigos podem fazer sua tela tremer para chamar você.', prefs.nudges, (nudges) => set({ nudges }))}
          {row('Tremer a tela', 'A interface chacoalha. No app para Windows, a tela inteira treme.', prefs.shake, (shake) => set({ shake }), !prefs.nudges)}
          {row('Tocar som', 'Um trinado curto, diferente dos sons da sala.', prefs.sound, (sound) => set({ sound }), !prefs.nudges)}
          {row(
            'Notificação do sistema',
            desktop ? 'Aparece na central de notificações do Windows.' : 'Aparece quando a aba do Concord não está visível.',
            prefs.nudgeDesktop,
            (v) => set({ nudgeDesktop: v }),
            !prefs.nudges,
          )}
        </div>
        {!desktop && (prefs.nudgeDesktop || prefs.mentionDesktop) && permission !== 'granted' && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-warn/10 p-3 text-sm text-warn">
            {permission === 'denied' ? 'O navegador está bloqueando notificações deste site. Libere no cadeado ao lado do endereço.' : 'Falta permitir as notificações neste navegador.'}
            {permission === 'default' && (
              <Button variant="secondary" className="h-8 shrink-0 px-3 text-xs" onClick={() => void Notification.requestPermission().then(setPermission)}>
                Permitir
              </Button>
            )}
          </div>
        )}
      </div>

      {!desktop && <PushDeviceSection />}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <SectionTitle>Mensagens e menções</SectionTitle>
          <Button
            variant="secondary"
            className="h-8 px-3 text-xs"
            onClick={() =>
              deliverNotice(
                {
                  who: me.displayName,
                  where: 'teste de aviso',
                  text: `@${me.username} é assim que um aviso de menção aparece.`,
                  avatar: { url: me.avatarUrl, color: me.avatarColor },
                  mention: true,
                  target: { friends: true },
                },
                'mention',
              )
            }
          >
            <Bell size={14} /> Testar aviso
          </Button>
        </div>
        <div className="divide-y divide-line rounded-2xl bg-surface-0">
          {row(
            'Avisar quando te mencionarem',
            'Vale para @menção, resposta e mensagem direta. Cada servidor começa em "só menções": troque no menu do servidor ou no sininho do canal.',
            prefs.mentions,
            (mentions) => set({ mentions }),
          )}
          {row('Tocar som', 'Uma gota para mensagem e um acorde curto para menção.', prefs.chatSound, (chatSound) => set({ chatSound }), !prefs.mentions)}
          <div className={cx('flex flex-wrap items-center gap-3 p-4', (!prefs.mentions || !prefs.chatSound) && 'opacity-50')}>
            <label htmlFor="notify-volume" className="text-sm font-semibold">
              Volume
            </label>
            <input
              id="notify-volume"
              type="range"
              min={0}
              max={100}
              value={prefs.volume}
              disabled={!prefs.mentions || !prefs.chatSound}
              onChange={(e) => set({ volume: Number(e.target.value) })}
              onPointerUp={() => playNotify('mention', prefs.volume)}
              className="w-40 accent-accent"
            />
            <span className="w-10 text-xs text-fg-muted tabular-nums">{prefs.volume}%</span>
            <div className="flex gap-2">
              <Button variant="secondary" className="h-8 px-3 text-xs" disabled={!prefs.mentions || !prefs.chatSound} onClick={() => playNotify('message', prefs.volume)}>
                <Volume2 size={14} /> Mensagem
              </Button>
              <Button variant="secondary" className="h-8 px-3 text-xs" disabled={!prefs.mentions || !prefs.chatSound} onClick={() => playNotify('mention', prefs.volume)}>
                <Volume2 size={14} /> Menção
              </Button>
            </div>
          </div>
          {row(
            'Avisar fora do Concord',
            // independente da notificação de "chamar atenção" ali em cima: uma não liga/desliga a outra
            desktop ? 'Com o Concord minimizado ou atrás de outra janela.' : 'Quando a aba do Concord não está visível.',
            prefs.mentionDesktop,
            (v) => set({ mentionDesktop: v }),
            !prefs.mentions,
          )}
          {desktop &&
            row(
              'Aviso do Concord por cima de tudo',
              'O mesmo cartão de dentro do app, no canto da tela. Desligado, usa a notificação do Windows (que respeita o "Não perturbe" dele).',
              prefs.overlay,
              (overlay) => set({ overlay }),
              !prefs.mentions || !prefs.mentionDesktop,
            )}
        </div>
      </div>

      <div>
        <SectionTitle>Código compartilhado</SectionTitle>
        <div className="divide-y divide-line rounded-2xl bg-surface-0">
          {row(
            'Receber códigos da sala',
            desktop ? 'Aparece por cima de qualquer tela, até do jogo, para copiar com Ctrl+C. No "Não perturbe" não aparece.' : 'Aparece no topo do Concord para copiar com Ctrl+C. No "Não perturbe" não aparece.',
            clips.receive,
            (receive) => void saveSettings({ clips: { ...clips, receive } }),
          )}
          {row(
            'Copiar sozinho ao chegar',
            'O código já vai para a área de transferência: é só dar Ctrl+V no jogo.',
            clips.autoCopy,
            (autoCopy) => void saveSettings({ clips: { ...clips, autoCopy } }),
            !clips.receive,
          )}
        </div>
        <p className="mt-2 text-xs text-fg-subtle">O código também fica no papo da sala, com botão de copiar.</p>
      </div>

    </div>
  );
}

// ------------------------------------------------------------------ Áudio

function CameraSettings({ cameras }: { cameras: MediaDeviceInfo[] }) {
  const settings = useVoice((s) => s.audioSettings);
  const setAudioSettings = useVoice((s) => s.setAudioSettings);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const deviceId = settings.videoInputId || cameras[0]?.deviceId || '';

  // prévia: abre a câmera só enquanto o botão estiver ligado, e fecha ao sair da aba
  useEffect(() => {
    if (!preview) return;
    let stream: MediaStream | null = null;
    let cancelled = false;
    setError('');
    navigator.mediaDevices
      .getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId }, width: 1280, height: 720 } : true })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (videoRef.current) videoRef.current.srcObject = s;
      })
      .catch((e: Error) => setError(e.name === 'NotAllowedError' ? 'Permissão da câmera negada.' : `Não foi possível abrir a câmera: ${e.message}`));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [preview, deviceId]);

  return (
    <div className="space-y-3">
      <label className="block">
        <SectionTitle>Câmera</SectionTitle>
        <select
          value={deviceId}
          onChange={(e) => void setAudioSettings({ videoInputId: e.target.value })}
          className="h-11 w-full rounded-2xl bg-surface-3 px-3 text-sm outline-none"
        >
          {cameras.length === 0 && <option value="">Nenhuma câmera encontrada</option>}
          {cameras.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || 'Câmera sem nome'}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-2">
        {(['720p', '1080p'] as const).map((q) => (
          <button
            key={q}
            onClick={() => void setAudioSettings({ cameraQuality: q })}
            className={cx(
              'h-9 rounded-full px-4 text-sm font-bold transition-colors',
              settings.cameraQuality === q ? 'bg-accent text-on-accent' : 'bg-surface-3 text-fg-muted hover:text-fg',
            )}
          >
            {q}
          </button>
        ))}
        <span className="text-xs text-fg-subtle">1080p usa mais internet de quem envia.</span>
      </div>
      <div className="overflow-hidden rounded-2xl bg-surface-0">
        {preview ? (
          <video ref={videoRef} autoPlay playsInline muted className="aspect-video w-full -scale-x-100 bg-black object-cover" />
        ) : (
          <div className="flex aspect-video items-center justify-center">
            <Button variant="secondary" disabled={cameras.length === 0} onClick={() => setPreview(true)}>
              Testar câmera
            </Button>
          </div>
        )}
      </div>
      {preview && (
        <Button variant="ghost" onClick={() => setPreview(false)}>
          Desligar prévia
        </Button>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

export function Audio() {
  const settings = useVoice((s) => s.audioSettings);
  const setAudioSettings = useVoice((s) => s.setAudioSettings);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        let devices = await navigator.mediaDevices.enumerateDevices();
        // sem permissão os rótulos vêm vazios: pede acesso uma vez
        if (devices.every((d) => !d.label)) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((t) => t.stop());
          devices = await navigator.mediaDevices.enumerateDevices();
        }
        setInputs(devices.filter((d) => d.kind === 'audioinput'));
        setOutputs(devices.filter((d) => d.kind === 'audiooutput'));
        setCameras(devices.filter((d) => d.kind === 'videoinput'));
      } catch {
        toast.error('Não foi possível listar os dispositivos de áudio.');
      }
    })();
  }, []);

  const select = (label: string, value: string, list: MediaDeviceInfo[], onChange: (v: string) => void) => (
    <label className="block">
      <SectionTitle>{label}</SectionTitle>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-10 w-full rounded-lg border border-line bg-surface-0 px-2 text-sm outline-none">
        {list.length === 0 && <option value="default">Padrão</option>}
        {list.map((d) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || 'Dispositivo sem nome'}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      {select('Microfone', settings.inputId, inputs, (inputId) => void setAudioSettings({ inputId }))}
      {outputs.length > 0 && select('Saída de áudio', settings.outputId, outputs, (outputId) => void setAudioSettings({ outputId }))}
      <MicTest />
      <CameraSettings cameras={cameras} />
      <div>
        <SectionTitle>Supressão de ruído</SectionTitle>
        <div className="grid gap-2 sm:grid-cols-2">
          {NOISE_MODES.filter((m) => (!m.lab || settings.labNoise) && (m.id !== 'browser-iso' || canVoiceIsolation())).map((m) => (
            <button
              key={m.id}
              onClick={() => {
                if (m.id === 'dfn' || m.id === 'dfn-auto') preloadDfn();
                void setAudioSettings({ noiseMode: m.id });
              }}
              aria-pressed={settings.noiseMode === m.id}
              className={cx(
                'rounded-2xl border-2 p-3 text-left transition-colors',
                settings.noiseMode === m.id ? 'border-accent bg-accent/10' : 'border-transparent bg-surface-0 hover:bg-surface-3',
              )}
            >
              <span className="block text-sm font-bold">
                {m.label}
                {m.lab && <span className="ml-1.5 rounded-full bg-warn/20 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide uppercase">experimental</span>}
              </span>
              <span className="block text-xs text-fg-muted">{m.hint}</span>
            </button>
          ))}
        </div>
        <ActiveNoiseNote />
        <label className="mt-2 flex items-center gap-3 rounded-xl bg-surface-0 p-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Modos experimentais</span>
            <span className="block text-xs text-fg-muted">
              Libera supressões e um portão de voz que ainda estamos testando com a comunidade. Podem mudar ou sair. Conte para a gente o que achou.
            </span>
          </span>
          <Toggle
            checked={settings.labNoise}
            onChange={(v) => {
              const patch: Partial<AudioSettings> = { labNoise: v };
              // desligou: volta para um modo normal se estava num experimental
              if (!v && NOISE_MODES.find((m) => m.id === settings.noiseMode)?.lab) patch.noiseMode = 'gtcrn';
              if (!v && settings.gate.mode === 'smart') patch.gate = { ...settings.gate, mode: 'auto' };
              void setAudioSettings(patch);
            }}
          />
        </label>
      </div>
      {settings.noiseMode === 'dfn' && <NoiseStrength />}
      <MicSensitivity />
      <div className="divide-y divide-line rounded-xl bg-surface-0">
        <div className="flex items-center justify-between p-3">
          <div>
            <div className="text-sm font-semibold">Nivelar o volume da voz</div>
            <div className="text-xs text-fg-muted">Deixa sua voz com volume uniforme (fala baixa sobe, grito não estoura). Com a IA ligada, age depois da limpeza, sem aumentar o ruído.</div>
          </div>
          <Toggle checked={settings.autoGain} onChange={(v) => void setAudioSettings({ autoGain: v })} />
        </div>
        <div className="flex items-center justify-between p-3">
          <div>
            <div className="text-sm font-semibold">Cancelamento de eco</div>
            <div className="text-xs text-fg-muted">Evita que o som dos alto-falantes volte pelo microfone.</div>
          </div>
          <Toggle checked={settings.echoCancellation} onChange={(v) => void setAudioSettings({ echoCancellation: v })} />
        </div>
      </div>
    </div>
  );
}

/** O que está valendo de fato no microfone agora, quando difere do escolhido (o modelo não carregou e outro entrou). */
function ActiveNoiseNote() {
  const chosen = useVoice((s) => s.audioSettings.noiseMode);
  const active = useVoice((s) => s.activeNoise);
  const micOn = useVoice((s) => s.micOn);
  if (!micOn || !active || active === chosen) return null;
  return (
    <p className="mt-2 rounded-xl bg-warn/12 px-3 py-2 text-xs">
      <b>Valendo agora: {NOISE_LABEL[active]}.</b> A opção "{NOISE_LABEL[chosen]}" não carregou nesta chamada; o Concord tenta de novo sozinho daqui a alguns minutos ou quando você religar o microfone.
    </p>
  );
}

/** Testa o microfone sem entrar em nenhuma sala — reage ao vivo aos ajustes desta aba (modelo, força, sensibilidade). */
function MicTest() {
  const settings = useVoice((s) => s.audioSettings);
  const status = useVoice((s) => s.status);
  const toggleMic = useVoice((s) => s.toggleMic);
  const toggleDeafen = useVoice((s) => s.toggleDeafen);
  const [testing, setTesting] = useState(false);
  const [active, setActive] = useState<ActiveNotice | null>(null);
  const [level, setLevel] = useState<MicLevel | null>(null);
  const [monitorVolume, setMonitorVolume] = useState(1);
  const [error, setError] = useState('');
  const handleRef = useRef<MicTestHandle | null>(null);
  // guarda como a pessoa estava (mic/surdo) antes do teste, pra devolver do mesmo jeito ao parar
  const priorRef = useRef<{ micOn: boolean; deafened: boolean } | null>(null);

  // reage ao vivo às mudanças de modelo, força e sensibilidade feitas ali em cima, sem precisar reiniciar o teste
  useEffect(() => {
    handleRef.current?.update({ noise: settings.noiseMode, strength: settings.noiseStrength, gate: settings.gate, level: settings.autoGain });
  }, [settings.noiseMode, settings.noiseStrength, settings.gate, settings.autoGain]);

  async function stop() {
    handleRef.current?.stop();
    handleRef.current = null;
    setTesting(false);
    setLevel(null);
    const prior = priorRef.current;
    priorRef.current = null;
    if (prior) {
      if (prior.micOn && !useVoice.getState().micOn) await toggleMic();
      if (!prior.deafened && useVoice.getState().deafened) await toggleDeafen();
    }
  }

  useEffect(() => () => void stop(), []); // eslint-disable-line react-hooks/exhaustive-deps -- só ao desmontar

  async function start() {
    setError('');
    try {
      // enquanto testa, ninguém mais ouve (silenciado) e você não ouve a sala por cima do teste (surdo)
      if (status === 'connected') {
        const { micOn, deafened } = useVoice.getState();
        priorRef.current = { micOn, deafened };
        if (micOn) await toggleMic();
        if (!deafened) await toggleDeafen();
      }
      const handle = await startMicTest(
        settings.inputId,
        settings.outputId,
        { noise: settings.noiseMode, strength: settings.noiseStrength, gate: settings.gate, level: settings.autoGain },
        setLevel,
        setActive,
      );
      handle.setMonitorVolume(monitorVolume);
      handleRef.current = handle;
      setTesting(true);
    } catch (err) {
      setError(err instanceof Error && err.name === 'NotAllowedError' ? 'Permissão do microfone negada.' : 'Não foi possível abrir o microfone.');
    }
  }

  const pct = (db: number) => Math.min(100, Math.max(0, ((db + 80) / 70) * 100));

  return (
    <div className="rounded-2xl bg-surface-0 p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Testar microfone</div>
          <div className="text-xs text-fg-muted">
            Fale e se ouça com os ajustes desta página aplicados, como as outras pessoas ouviriam. Use fones — pela caixa de som pode causar eco.
          </div>
        </div>
        <Button variant={testing ? 'danger' : 'secondary'} onClick={() => void (testing ? stop() : start())}>
          {testing ? 'Parar teste' : 'Testar'}
        </Button>
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {testing && active && active.active !== active.wanted && (
        <p className="mt-2 text-xs text-fg-muted">
          Você está ouvindo a supressão <b>{NOISE_LABEL[active.active]}</b>: a "{NOISE_LABEL[active.wanted]}" não carregou{active.reason ? ` (${active.reason})` : ''}.
        </p>
      )}
      {testing && (
        <div className="mt-3 space-y-2">
          <div className="h-2 overflow-hidden rounded-full bg-surface-3">
            <div
              className={cx('h-full rounded-full transition-[width]', level?.open ? 'bg-accent' : 'bg-fg-subtle')}
              style={{ width: `${pct(level?.level ?? -80)}%` }}
            />
          </div>
          <div className="flex items-center gap-3">
            <Volume2 size={16} className="shrink-0 text-fg-muted" />
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={monitorVolume}
              aria-label="Volume do teste"
              onChange={(e) => {
                const v = Number(e.target.value);
                setMonitorVolume(v);
                handleRef.current?.setMonitorVolume(v);
              }}
              className="min-w-0 flex-1"
            />
            <span className="w-9 shrink-0 text-right text-xs text-fg-muted">{Math.round(monitorVolume * 100)}%</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Intensidade da IA máxima: mais forte tira mais ruído, mais natural preserva mais a voz. */
function NoiseStrength() {
  const strength = useVoice((s) => s.audioSettings.noiseStrength);
  const setAudioSettings = useVoice((s) => s.setAudioSettings);
  const [value, setValue] = useState(strength);
  useEffect(() => setValue(strength), [strength]);
  const label = value >= 80 ? 'Máxima' : value >= 45 ? 'Forte' : value >= 30 ? 'Equilibrada' : 'Natural';
  return (
    <div>
      <SectionTitle>Intensidade da supressão</SectionTitle>
      <div className="rounded-2xl bg-surface-0 p-3">
        <div className="flex items-center gap-3">
          <span className="text-xs text-fg-muted">Voz mais natural</span>
          <input
            type="range"
            min={15}
            max={100}
            step={5}
            value={value}
            aria-label="Intensidade da supressão de ruído"
            // aplica na hora, sem reiniciar o microfone
            onChange={(e) => {
              setValue(Number(e.target.value));
              void setAudioSettings({ noiseStrength: Number(e.target.value) });
            }}
            className="min-w-0 flex-1"
          />
          <span className="text-xs text-fg-muted">Menos ruído</span>
        </div>
        <p className="mt-1.5 text-xs text-fg-subtle">
          {label} ({value} dB). Se sua voz ficar abafada, puxe para a esquerda; se ainda passar barulho, para a direita.
        </p>
      </div>
    </div>
  );
}

/** Sensibilidade do microfone (portão de voz), com medidor ao vivo como no Discord. */
function MicSensitivity() {
  const gate = useVoice((s) => s.audioSettings.gate);
  const setAudioSettings = useVoice((s) => s.setAudioSettings);
  const inRoom = useVoice((s) => s.status === 'connected' && s.micOn);
  const [level, setLevel] = useState<MicLevel | null>(null);

  useEffect(() => {
    const onLevel = (e: Event) => setLevel((e as CustomEvent<MicLevel>).detail);
    micLevels.addEventListener('level', onLevel);
    return () => micLevels.removeEventListener('level', onLevel);
  }, []);

  // -80 dB (silêncio) a -10 dB (bem alto) → 0 a 100%
  const pct = (db: number) => Math.min(100, Math.max(0, ((db + 80) / 70) * 100));
  const threshold = gate.mode === 'manual' ? gate.threshold : (level?.threshold ?? -50);
  const labNoise = useVoice((s) => s.audioSettings.labNoise);
  const modes: [GateMode, string][] = [
    ['auto', 'Automática'],
    ['manual', 'Manual'],
    ['off', 'Desligada'],
    ...(labNoise || gate.mode === 'smart' ? ([['smart', 'Guiada pela IA (experimental)']] as [GateMode, string][]) : []),
  ];

  return (
    <div>
      <SectionTitle>Sensibilidade do microfone</SectionTitle>
      <div className="rounded-2xl bg-surface-0 p-3">
        <div role="radiogroup" aria-label="Sensibilidade do microfone" className="mb-2 flex flex-wrap gap-1.5">
          {modes.map(([id, label]) => (
            <button
              key={id}
              role="radio"
              aria-checked={gate.mode === id}
              onClick={() => void setAudioSettings({ gate: { ...gate, mode: id } })}
              className={cx('rounded-full px-4 py-1.5 text-sm font-semibold', gate.mode === id ? 'bg-accent text-on-accent' : 'bg-surface-3 text-fg-muted hover:text-fg')}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="mb-3 text-xs text-fg-muted">
          {gate.mode === 'auto'
            ? 'O microfone só abre quando você fala; nas pausas ninguém ouve o barulho de fundo. O limite se ajusta sozinho ao ambiente.'
            : gate.mode === 'manual'
              ? 'Arraste a linha: abaixo dela o microfone fica fechado.'
              : gate.mode === 'smart'
                ? 'A própria IA de supressão decide: o microfone abre quando ela reconhece voz e fecha quando o que sobrou era só ruído. Precisa de uma supressão por IA ligada; sem ela, vale como a automática.'
                : 'O microfone fica sempre aberto (só a supressão de ruído atua).'}
        </p>
        {gate.mode !== 'off' && (
          <>
            <div className="relative h-3 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
              <div
                className={cx('absolute inset-y-0 left-0 rounded-full transition-[width] duration-75', level?.open ? 'bg-ok' : 'bg-fg-subtle')}
                style={{ width: `${level && inRoom ? pct(level.level) : 0}%` }}
              />
              <div className="absolute inset-y-0 w-0.5 bg-warn" style={{ left: `${pct(threshold)}%` }} />
            </div>
            {gate.mode === 'manual' && (
              <input
                type="range"
                min={-80}
                max={-10}
                step={1}
                value={gate.threshold}
                aria-label="Limite de sensibilidade (dB)"
                onChange={(e) => void setAudioSettings({ gate: { ...gate, threshold: Number(e.target.value) } })}
                className="mt-2 w-full"
              />
            )}
            <p className="mt-1.5 text-[11px] text-fg-subtle">
              {inRoom
                ? `Verde = microfone aberto. ${gate.mode === 'manual' ? `Limite: ${gate.threshold} dB` : 'A linha amarela é o limite automático.'}`
                : 'Entre numa sala de voz para ver o medidor ao vivo.'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Conta

function RecoverySection() {
  const hasCode = useApp((s) => !!s.me?.hasRecoveryCode);
  const noPassword = useApp((s) => s.me?.hasPassword === false);
  const openModal = useApp((s) => s.openModal);
  const twoFactor = useApp((s) => !!s.me?.twoFactor);
  const [password, setPassword] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [loading, setLoading] = useState(false);

  async function generate() {
    setLoading(true);
    try {
      const { code } = await api.post<{ code: string }>('/me/recovery-code', { password, twoFactorCode });
      setPassword('');
      setTwoFactorCode('');
      openModal({ type: 'recoveryCode', code, next: { type: 'userSettings' } });
    } catch (err) {
      toast.error(err);
    }
    setLoading(false);
  }

  return (
    <div className={cx('space-y-3 rounded-2xl p-4', hasCode ? 'bg-surface-0' : 'bg-warn/10 ring-1 ring-warn/40')}>
      <h3 className="font-semibold">Código de recuperação</h3>
      <p className="text-sm text-fg-muted">
        {hasCode
          ? 'Você já tem um código. Gerar outro invalida o anterior.'
          : 'Você ainda não tem um código. Sem ele, se esquecer a senha, só quem administra o servidor consegue redefini-la.'}
      </p>
      <div className="flex items-end gap-2">
        {noPassword ? (
          <span className="flex-1" />
        ) : (
          <Input label="Senha atual" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="flex-1" />
        )}
        <Button
          variant={hasCode ? 'secondary' : 'primary'}
          disabled={(!password && !noPassword) || (twoFactor && !twoFactorCode)}
          loading={loading}
          onClick={generate}
          className="h-11 shrink-0"
        >
          {hasCode ? 'Gerar novo código' : 'Gerar código'}
        </Button>
      </div>
      <TwoFactorCodeInput value={twoFactorCode} onChange={setTwoFactorCode} />
    </div>
  );
}

function DesktopServer() {
  const [server, setServer] = useState('');
  const [version, setVersion] = useState('');
  useEffect(() => {
    void desktopInfo().then((i) => {
      setServer(i.server);
      setVersion(i.version);
    });
  }, []);
  return (
    <div className="space-y-3 rounded-xl bg-surface-0 p-4">
      <h3 className="font-semibold">App desktop {version && <span className="text-xs font-normal text-fg-subtle">v{version}</span>}</h3>
      <div className="flex gap-2">
        <Input label="Servidor" value={server} onChange={(e) => setServer(e.target.value)} className="flex-1" hint="Endereço do Concord que este app abre." />
      </div>
      <Button variant="secondary" onClick={() => void desktop!.setServer(server).catch(toast.error)}>
        Conectar a este servidor
      </Button>
      <UpdateRow />
      <AskBeforeClose />
    </div>
  );
}

/** "Fechar o Concord?" numa call ou na Praça (ver lib/closeGuard.ts): quem marcou "Não perguntar novamente" volta aqui. */
function AskBeforeClose() {
  const [ask, setAsk] = useState(() => !closeAskDisabled());
  return (
    <div className="flex items-center justify-between gap-4 border-t border-line pt-3">
      <div>
        <div className="text-sm font-semibold">Perguntar antes de fechar</div>
        <div className="text-xs text-fg-muted">Ao fechar o app durante uma call ou na Praça, o Concord confirma antes.</div>
      </div>
      <Toggle
        checked={ask}
        onChange={(v) => {
          setCloseAsk(v);
          setAsk(v);
        }}
      />
    </div>
  );
}

function UpdateRow() {
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => {
    if (!desktop?.updateState) return;
    void desktop.updateState().then(setS);
    return desktop.onUpdateState?.(setS);
  }, []);
  if (!desktop?.checkForUpdates) {
    return <p className="text-xs text-fg-subtle">Esta versão do app não tem atualização automática. Baixe a mais recente no site.</p>;
  }
  const text: Record<UpdateState['state'], string> = {
    idle: 'Atualização automática ativada.',
    dev: 'Modo desenvolvimento: sem atualização automática.',
    checking: 'Procurando…',
    latest: 'Você está na versão mais recente.',
    downloading: `Baixando a versão ${s?.version ?? ''}… ${s?.progress ?? 0}%`,
    verifying: `Conferindo a assinatura da versão ${s?.version ?? ''}…`,
    ready: `Versão ${s?.version ?? ''} pronta. Reinicie para instalar.`,
    error: `Não foi possível verificar: ${s?.error ?? ''}`,
  };
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
      <span className={cx('text-sm', s?.state === 'error' ? 'text-danger' : 'text-fg-muted')}>{text[s?.state ?? 'idle']}</span>
      {s?.state === 'ready' ? (
        <Button className="h-9 shrink-0 px-4 text-xs" onClick={() => void desktop!.installUpdate?.()}>
          Reiniciar agora
        </Button>
      ) : (
        <Button
          variant="secondary"
          className="h-9 shrink-0 px-4 text-xs"
          loading={s?.state === 'checking'}
          disabled={s?.state === 'downloading' || s?.state === 'verifying'}
          onClick={() => void desktop!.checkForUpdates!().then(setS)}
        >
          Procurar atualizações
        </Button>
      )}
    </div>
  );
}

export function Account() {
  const logout = useApp((s) => s.logout);
  const me = useApp((s) => s.me)!;
  const setMe = useApp((s) => s.setMe);
  const noPassword = me.hasPassword === false;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [saving, setSaving] = useState(false);
  return (
    <div className="space-y-5">
      {desktop && <DesktopServer />}
      <TrustCard />
      <TwoFactorSection />
      <SessionsSection />
      <ExternalAccountSection provider="google" />
      <ExternalAccountSection provider="discord" />
      <EmailSection />
      <BirthDateSection />
      <GuardianSection />
      <RecoverySection />
      <div className="space-y-3">
        <h3 className="font-semibold">{noPassword ? 'Criar senha' : 'Alterar senha'}</h3>
        {noPassword ? (
          <p className="text-sm text-fg-muted">Você entra pelo Google. Criando uma senha, também dá para entrar com usuário e senha.</p>
        ) : (
          <Input label="Senha atual" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        )}
        <Input label="Nova senha" type="password" value={next} onChange={(e) => setNext(e.target.value)} hint="Mínimo de 6 caracteres" />
        <TwoFactorCodeInput value={twoFactorCode} onChange={setTwoFactorCode} />
        <Button
          loading={saving}
          disabled={(!current && !noPassword) || next.length < 6 || (!!me.twoFactor && !twoFactorCode)}
          onClick={async () => {
            setSaving(true);
            try {
              // o servidor devolve um token novo: os outros aparelhos saem da conta, este continua
              const { token, ...updated } = await api.patch<Me & { token?: string }>('/me', {
                currentPassword: current,
                newPassword: next,
                twoFactorCode,
                socketId: getSocket()?.id,
              });
              if (token) setToken(token);
              setMe(updated);
              toast.success(noPassword ? 'Senha criada' : 'Senha alterada. Os outros aparelhos saíram da conta.');
              setCurrent('');
              setNext('');
              setTwoFactorCode('');
            } catch (err) {
              toast.error(err);
            }
            setSaving(false);
          }}
        >
          {noPassword ? 'Criar senha' : 'Alterar senha'}
        </Button>
      </div>
      <div className="h-px bg-line" />
      <Button variant="danger" onClick={logout}>
        <LogOut size={16} /> Sair da conta
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ Modo desenvolvedor

export function DevTab() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        Abre uma janela separada mostrando o que está acontecendo dentro do Concord em tempo real — ambiente, conexão com o servidor, áudio/vídeo ativo, CPU, GPU e rede — com gráficos que
        atualizam enquanto você usa o app normalmente na janela principal. Nada daqui sai da sua máquina.
      </p>
      <Button onClick={openDiagnosticsWindow}>Abrir janela de diagnóstico</Button>
      <div className="h-px bg-line" />
      <div className="space-y-2">
        <h3 className="font-semibold">Gravação de diagnóstico</h3>
        <p className="text-sm text-fg-muted">
          Grava os mesmos dados da janela de diagnóstico, sem precisar deixá-la aberta. Enquanto grava, um aviso aparece embaixo da tela. Use o atalho "Marcar momento" (em Atalhos) para marcar
          a hora exata de um problema, até com o jogo aberto. Ao parar, um arquivo .json é salvo para anexar numa issue.
        </p>
        <LocalRecordControls className="rounded-2xl bg-surface-0 p-3" />
      </div>
    </div>
  );
}

/** Push neste aparelho: ligar/desligar as notificações do sistema com o Concord fechado (ver lib/push.ts). */
function PushDeviceSection() {
  const [state, setState] = useState<'loading' | 'on' | 'off' | 'denied' | 'unsupported'>('loading');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pushSupported()) return setState('unsupported');
    if (Notification.permission === 'denied') return setState('denied');
    void currentSubscription().then((s) => setState(s && Notification.permission === 'granted' ? 'on' : 'off'));
  }, []);

  async function toggle(on: boolean) {
    setBusy(true);
    try {
      if (on) {
        const r = await enablePush();
        setState(r === 'ok' ? 'on' : r === 'denied' ? 'denied' : 'unsupported');
      } else {
        await disablePush();
        setState('off');
      }
    } catch (err) {
      toast.error(err);
    }
    setBusy(false);
  }

  return (
    <div>
      <SectionTitle>Neste aparelho</SectionTitle>
      <div className="rounded-2xl bg-surface-0">
        {state === 'unsupported' && needsInstallForPush() ? (
          <div className="space-y-1 p-4">
            <div className="text-sm font-semibold">Notificações com o Concord fechado</div>
            <p className="text-xs text-fg-muted">
              No iPhone, elas funcionam com o Concord na Tela de Início: no Safari, toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.
              Abra o Concord por lá e ligue aqui.
            </p>
          </div>
        ) : state === 'unsupported' ? (
          <p className="p-4 text-xs text-fg-muted">Este navegador não recebe notificações com o Concord fechado.</p>
        ) : (
          <div className="flex items-center justify-between gap-4 p-4">
            <div>
              <div className="text-sm font-semibold">Receber notificações neste aparelho</div>
              <div className="text-xs text-fg-muted">
                {state === 'denied'
                  ? 'As notificações estão bloqueadas para o Concord. Libere nos ajustes do celular (ou do navegador) e volte aqui.'
                  : 'Menções, mensagens diretas e respostas nas suas threads, mesmo com o Concord fechado ou a tela bloqueada.'}
              </div>
            </div>
            <Toggle checked={state === 'on'} onChange={(v) => void toggle(v)} disabled={busy || state === 'loading' || state === 'denied'} />
          </div>
        )}
      </div>
    </div>
  );
}
