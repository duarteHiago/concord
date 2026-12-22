// Sala de estudo (canal 'study'): a biblioteca do servidor, no jeito dos apps do iPhone (título grande, listas em
// grupo, controle segmentado, folhas que sobem de baixo). Três telas: a Biblioteca (meu lugar, mesas e quem está
// estudando), os Recados (o chat do canal) e a Mesa em que estou (a tela de voz de sempre).
import { BellOff, ChevronRight, Mic, MicOff, Lock, PenLine, Phone, Plus, Settings2, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { P, has } from '../../../../shared/permissions.ts';
import { TABLE_MAX, TOPIC_MAX, type StudyPerson, type StudySubject, type StudyTable } from '../../../../shared/study.ts';
import { memberName, type Channel, type Member, type ServerDetail, type VoiceState } from '../../lib/types';
import { useActiveDetail, useApp } from '../../store/app';
import { api } from '../../lib/api';
import { useShelf } from '../../store/shelf';
import { readStatus, useMyTable, useStudy, voiceChannelOf } from '../../store/study';
import { toast } from '../../store/toast';
import { useVoice } from '../../store/voice';
import { Composer, MessageFeed } from '../ChatView';
import { MobileBackButton } from '../MobileNav';
import { Avatar, AvatarStack, Button, Spinner, Toggle, cx } from '../ui';
import { VoiceView } from '../VoiceView';
import { BoardOverlay, EmbeddedBoard } from './BoardView';
import { Shelf } from './Shelf';
import { PomodoroPill } from './Pomodoro';
import { SubjectIcon } from './SubjectIcon';
import { NewTableSheet, SubjectPickerSheet, SubjectsEditorSheet } from './StudySheets';

type View = 'library' | 'chat' | 'table';

/** Relógio que anda sozinho (para "há 12 min" e o pomodoro). */
export function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

export function elapsed(ms: number) {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest}` : `${h} h`;
}

export function StudyView({ channel }: { channel: Channel }) {
  const detail = useActiveDetail()!;
  const serverId = detail.server.id;
  const state = useStudy((s) => s.states[channel.id]);
  const myTable = useMyTable();
  const tableHere = myTable?.studyId === channel.id ? myTable.table : null;
  const [view, setView] = useState<View>(tableHere ? 'table' : 'library');

  useEffect(() => {
    void useStudy.getState().load(channel.id);
  }, [channel.id]);

  // entrei numa mesa desta biblioteca: a tela vai para ela; saí: volta para a biblioteca
  const lastTable = useRef(tableHere?.id ?? null);
  useEffect(() => {
    const id = tableHere?.id ?? null;
    if (id && id !== lastTable.current) setView('table');
    if (!id && lastTable.current) setView((v) => (v === 'table' ? 'library' : v));
    lastTable.current = id;
  }, [tableHere?.id]);

  // a lousa aberta da estante não sobrevive a sair da sala
  useEffect(() => () => useShelf.getState().close(), [channel.id]);

  if (view === 'table' && tableHere) {
    const synthetic = voiceChannelOf(detail, tableHere.id);
    if (synthetic) return <TableRoom channel={synthetic} table={tableHere} members={detail.members} onBack={() => setView('library')} />;
  }

  return (
    <main className="panel flex min-w-0 flex-1 flex-col overflow-hidden">
      <BoardOverlay members={detail.members} />
      <Header channel={channel} view={view} setView={setView} hasTable={!!tableHere} />
      {view === 'chat' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <MessageFeed channel={channel} />
          <Composer channel={channel} />
        </div>
      ) : !state ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : (
        <Library detail={detail} channel={channel} serverId={serverId} tableHere={tableHere} openTable={() => setView('table')} />
      )}
    </main>
  );
}

// ------------------------------------------------------------------ mesa

/**
 * A mesa em que estou: a tela de voz de sempre e, quando alguém abre a lousa da mesa, ela aparece no palco para
 * todo mundo de lá (cada um pode voltar para a galera e abrir de novo pelo botão).
 */
function TableRoom({ channel, table, members, onBack }: { channel: Channel; table: StudyTable; members: Member[]; onBack: () => void }) {
  const [hidden, setHidden] = useState(false);
  const [opening, setOpening] = useState(false);
  const itemId = table.itemId;
  // lousa nova na mesa: aparece para todo mundo, mesmo quem tinha voltado para a galera
  const last = useRef(itemId);
  useEffect(() => {
    if (itemId && itemId !== last.current) setHidden(false);
    last.current = itemId;
  }, [itemId]);

  const toggle = async () => {
    if (itemId) return setHidden((h) => !h);
    if (opening) return;
    setOpening(true);
    try {
      await api.post(`/study/tables/${table.id}/board`, {});
      setHidden(false);
    } catch (err) {
      toast.error(err);
    } finally {
      setOpening(false);
    }
  };

  return (
    <VoiceView
      channel={channel}
      onBack={onBack}
      board={{
        open: !!itemId && !hidden,
        onToggle: () => void toggle(),
        render: (bubbles) => <EmbeddedBoard key={itemId} itemId={itemId!} members={members} overlay={bubbles} onGone={() => setHidden(true)} />,
      }}
    />
  );
}

// ------------------------------------------------------------------ cabeçalho

function Header({ channel, view, setView, hasTable }: { channel: Channel; view: View; setView: (v: View) => void; hasTable: boolean }) {
  const state = useStudy((s) => s.states[channel.id]);
  const seated = useStudy((s) => s.seated?.channelId === channel.id);
  const [editing, setEditing] = useState(false);
  const canManage = has(channel.permissions, P.MANAGE_CHANNELS);
  const people = state?.people.length ?? 0;
  const tables = state?.tables.length ?? 0;
  const subtitle = people
    ? `${people} ${people === 1 ? 'pessoa estudando' : 'pessoas estudando'}${tables ? ` · ${tables} ${tables === 1 ? 'mesa' : 'mesas'}` : ''}`
    : tables
      ? `${tables} ${tables === 1 ? 'mesa aberta' : 'mesas abertas'}`
      : 'Ninguém estudando agora';
  const segments: [View, string][] = [['library', 'Biblioteca'], ['chat', 'Recados'], ...(hasTable ? ([['table', 'Minha mesa']] as [View, string][]) : [])];

  return (
    <header className="shrink-0 px-4 pt-4 md:px-8 md:pt-6">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-start gap-3">
          <MobileBackButton />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[28px] leading-tight font-extrabold tracking-tight md:text-[34px]">{channel.name}</h1>
            <p className="mt-0.5 flex items-center gap-1.5 text-[15px] text-fg-muted">
              {people > 0 && <span className="h-2 w-2 rounded-full bg-ok" />}
              {subtitle}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 pt-1">
            {state && <PomodoroPill channelId={channel.id} pomodoro={state.pomodoro} offset={state.offset} canControl={seated} />}
            {canManage && (
              <button
                onClick={() => setEditing(true)}
                title="Matérias da sala"
                aria-label="Matérias da sala"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-3 text-fg-muted transition-colors hover:text-fg"
              >
                <Settings2 size={18} />
              </button>
            )}
          </div>
        </div>
        {/* controle segmentado do iOS: um trilho cinza e o escolhido em branco, com sombra */}
        <div role="tablist" className="mt-4 mb-1 flex rounded-[10px] bg-surface-4/70 p-[3px]">
          {segments.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id)}
              className={cx(
                'h-8 flex-1 rounded-[8px] text-[13px] font-semibold transition-all',
                view === id ? 'bg-surface-2 text-fg shadow-[0_3px_8px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.04)]' : 'text-fg-muted hover:text-fg',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {editing && state && <SubjectsEditorSheet channelId={channel.id} subjects={state.subjects} onClose={() => setEditing(false)} />}
    </header>
  );
}

// ------------------------------------------------------------------ biblioteca

function Library({
  detail,
  channel,
  serverId,
  tableHere,
  openTable,
}: {
  detail: ServerDetail;
  channel: Channel;
  serverId: string;
  tableHere: StudyTable | null;
  openTable: () => void;
}) {
  const state = useStudy((s) => s.states[channel.id])!;
  const voiceStates = useApp((s) => s.voiceStates[serverId]) ?? [];
  const me = useApp((s) => s.me?.id);
  const now = useNow(30_000) + state.offset;
  const [newTable, setNewTable] = useState(false);
  const canConnect = has(channel.permissions, P.CONNECT);
  const subjectOf = (id: string | null) => state.subjects.find((s) => s.id === id) ?? null;
  const memberOf = (id: string) => detail.members.find((m) => m.id === id);
  const atTable = useMemo(() => {
    const m = new Map<string, StudyTable>();
    for (const v of voiceStates) {
      const t = state.tables.find((x) => x.id === v.channelId);
      if (t) m.set(v.userId, t);
    }
    return m;
  }, [voiceStates, state.tables]);
  // eu primeiro, depois quem chegou antes
  const people = [...state.people].sort((a, b) => (a.userId === me ? -1 : b.userId === me ? 1 : a.since - b.since));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-[max(2rem,env(safe-area-inset-bottom))] md:px-8">
      <div className="mx-auto max-w-3xl space-y-7">
        {tableHere && (
          <button onClick={openTable} className="flex w-full items-center gap-3 rounded-[18px] bg-ok/12 p-3 text-left transition-colors hover:bg-ok/18">
            <SubjectIcon subject={subjectOf(tableHere.subjectId)} size={36} />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold">Você está na {tableHere.name}</div>
              <div className="text-[13px] text-fg-muted">Toque para voltar à mesa</div>
            </div>
            <ChevronRight size={18} className="text-fg-subtle" />
          </button>
        )}

        <MySeat channel={channel} serverId={serverId} subjects={state.subjects} now={now} />

        <Section
          title="Mesas"
          action={
            canConnect && (
              <button onClick={() => setNewTable(true)} className="flex items-center gap-1 text-[15px] font-semibold text-accent hover:opacity-80">
                <Plus size={17} strokeWidth={2.5} /> Nova mesa
              </button>
            )
          }
          footer={state.tables.length ? null : 'Uma mesa é um cantinho com voz e tela para estudar junto. Ela some sozinha quando todo mundo sai.'}
        >
          {state.tables.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {state.tables.map((t) => (
                <TableCard
                  key={t.id}
                  table={t}
                  subject={subjectOf(t.subjectId)}
                  inside={voiceStates.filter((v) => v.channelId === t.id)}
                  members={detail.members}
                  mine={tableHere?.id === t.id}
                  canConnect={canConnect}
                  onJoin={() => (tableHere?.id === t.id ? openTable() : void useStudy.getState().joinTable(serverId, t.id))}
                />
              ))}
            </div>
          )}
        </Section>

        <Shelf
          channelId={channel.id}
          subjects={state.subjects}
          canCreate={has(channel.permissions, P.SEND_MESSAGES)}
          canModerate={has(channel.permissions, P.MANAGE_MESSAGES)}
          now={now}
          header={(title, action, footer, body) => (
            <Section title={title} action={action} footer={footer}>
              {body}
            </Section>
          )}
        />

        <Section
          title={`Na biblioteca${people.length ? ` · ${people.length}` : ''}`}
          footer={people.length ? null : 'Quando alguém sentar, aparece aqui com o que está estudando.'}
        >
          {people.length > 0 && (
            <Group>
              {people.map((p) => (
                <PersonRow
                  key={p.userId}
                  person={p}
                  member={memberOf(p.userId)}
                  subject={subjectOf(p.subjectId)}
                  table={atTable.get(p.userId) ?? null}
                  isMe={p.userId === me}
                  now={now}
                  canCall={canConnect}
                  onCall={() => void useStudy.getState().call(serverId, channel.id, p.userId)}
                />
              ))}
            </Group>
          )}
        </Section>
      </div>
      {newTable && (
        <NewTableSheet
          subjects={state.subjects}
          initialSubject={readStatus(channel.id).subjectId}
          onClose={() => setNewTable(false)}
          onCreate={(subjectId, name) => {
            setNewTable(false);
            void useStudy.getState().createTable(serverId, channel.id, subjectId, name);
          }}
        />
      )}
    </div>
  );
}

/** Seção de lista do iOS: título pequeno em cima, conteúdo e uma nota cinza embaixo. */
function Section({ title, action, footer, children }: { title: string; action?: ReactNode; footer?: ReactNode; children?: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-end justify-between px-1">
        <h2 className="text-[13px] font-semibold tracking-wide text-fg-subtle uppercase">{title}</h2>
        {action}
      </div>
      {children}
      {footer && <p className="mt-2 px-1 text-[13px] leading-snug text-fg-subtle">{footer}</p>}
    </section>
  );
}

/** Lista agrupada ("inset grouped"): um cartão com as linhas separadas por um fio que começa depois do ícone. */
function Group({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-[18px] bg-surface-3 [&>*+*]:border-t [&>*+*]:border-line">{children}</div>;
}

function Row({ icon, children, onClick, trailing }: { icon?: ReactNode; children: ReactNode; onClick?: () => void; trailing?: ReactNode }) {
  const body = (
    <>
      {icon}
      <div className="min-w-0 flex-1">{children}</div>
      {trailing}
    </>
  );
  return onClick ? (
    <button
      onClick={onClick}
      className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-surface-4/50 active:bg-surface-4"
    >
      {body}
    </button>
  ) : (
    <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">{body}</div>
  );
}

// ------------------------------------------------------------------ meu lugar

function MySeat({ channel, serverId, subjects, now }: { channel: Channel; serverId: string; subjects: StudySubject[]; now: number }) {
  const seated = useStudy((s) => s.seated?.channelId === channel.id);
  const since = useStudy((s) => s.states[channel.id]?.people.find((p) => p.userId === useApp.getState().me?.id)?.since);
  const [status, setLocal] = useState(() => readStatus(channel.id));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [topic, setTopic] = useState(status.topic);
  useEffect(() => {
    const st = readStatus(channel.id);
    setLocal(st);
    setTopic(st.topic);
  }, [channel.id]);
  const subject = subjects.find((s) => s.id === status.subjectId) ?? null;

  // a base é sempre o que está guardado (o assunto chega com atraso e não pode desfazer a matéria escolhida antes)
  const update = (patch: Partial<typeof status>) => {
    setLocal({ ...readStatus(channel.id), ...patch });
    useStudy.getState().setStatus(channel.id, patch);
  };

  // o assunto vai ao servidor só quando para de digitar
  useEffect(() => {
    if (topic === status.topic) return;
    const t = window.setTimeout(() => update({ topic: topic.trim() }), 700);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic]);

  const sit = async () => {
    setBusy(true);
    useStudy.getState().setStatus(channel.id, { topic: topic.trim() });
    await useStudy.getState().enter(serverId, channel.id);
    setBusy(false);
  };

  return (
    <Section title="Meu lugar" footer={seated ? null : 'Sentar mostra para a galera que você está estudando. Você escolhe se conta o quê.'}>
      <Group>
        <Row
          icon={<SubjectIcon subject={subject} size={30} />}
          onClick={() => setPicking(true)}
          trailing={
            <span className="flex items-center gap-1 text-[15px] text-fg-subtle">
              {subject?.name ?? 'Escolher'}
              <ChevronRight size={17} />
            </span>
          }
        >
          <span className="text-[15px]">Matéria</span>
        </Row>
        <Row>
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value.slice(0, TOPIC_MAX))}
            placeholder="O que está estudando? (ex.: integrais)"
            className="w-full bg-transparent text-[15px] outline-none placeholder:text-fg-subtle"
          />
        </Row>
        <Row trailing={<Toggle checked={!status.hidden} onChange={(v) => update({ hidden: !v })} />}>
          <div className="text-[15px]">Mostrar o que estudo</div>
          <div className="text-[13px] text-fg-subtle">{status.hidden ? 'A galera vê só "Estudando"' : 'A matéria e o assunto aparecem para a galera'}</div>
        </Row>
        <Row trailing={<Toggle checked={!status.dnd} onChange={(v) => update({ dnd: !v })} />}>
          <div className="text-[15px]">Aceitar chamados</div>
          <div className="text-[13px] text-fg-subtle">{status.dnd ? 'Ninguém consegue te chamar para conversar' : 'Alguém pode te chamar para uma mesa'}</div>
        </Row>
      </Group>
      <div className="mt-3 flex items-center gap-3 px-1">
        {seated ? (
          <>
            <span className="flex-1 text-[13px] text-fg-subtle">{since ? `Estudando há ${elapsed(now - since)}` : 'Sentado'}</span>
            <Button variant="secondary" onClick={() => useStudy.getState().leave()}>
              Levantar
            </Button>
          </>
        ) : (
          <Button className="h-12 w-full text-[15px]" loading={busy} onClick={() => void sit()}>
            Sentar na biblioteca
          </Button>
        )}
      </div>
      {picking && (
        <SubjectPickerSheet
          subjects={subjects}
          value={status.subjectId}
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false);
            update({ subjectId: id });
          }}
        />
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ mesas e pessoas

function TableCard({
  table,
  subject,
  inside,
  members,
  mine,
  canConnect,
  onJoin,
}: {
  table: StudyTable;
  subject: StudySubject | null;
  inside: VoiceState[];
  members: Member[];
  mine: boolean;
  canConnect: boolean;
  onJoin: () => void;
}) {
  const speaking = useVoice((s) => (s.channelId === table.id ? s.speaking : null));
  const people = inside.flatMap((v) => {
    const m = members.find((x) => x.id === v.userId);
    return m
      ? [
          {
            id: m.id,
            name: memberName(m),
            color: m.avatarColor,
            src: m.avatarUrl,
            frame: m.frame,
            speaking: !!speaking?.[m.id],
          },
        ]
      : [];
  });
  const full = inside.length >= TABLE_MAX && !mine;
  const streaming = inside.some((v) => v.streaming);
  return (
    <div className={cx('flex flex-col gap-3 rounded-[22px] bg-surface-3 p-4', mine && 'ring-2 ring-ok/60')}>
      <div className="flex items-center gap-3">
        <SubjectIcon subject={subject} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[17px] leading-tight font-semibold">{table.name}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-fg-subtle">
            {subject?.name ?? 'Sem matéria'}
            {streaming && <span className="rounded-full bg-live/15 px-1.5 text-[11px] font-bold text-live">tela</span>}
            {table.itemId && (
              <span className="flex items-center gap-0.5 rounded-full bg-accent/12 px-1.5 text-[11px] font-bold text-accent">
                <PenLine size={10} strokeWidth={2.6} /> lousa
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3">
        {people.length ? (
          <AvatarStack people={people} size={28} max={5} />
        ) : (
          <span className="flex items-center gap-1.5 text-[13px] text-fg-subtle">
            <Users size={14} /> Mesa vazia
          </span>
        )}
        <span className="flex-1 text-right text-[13px] text-fg-subtle tabular-nums">
          {inside.length}/{TABLE_MAX}
        </span>
        <button
          disabled={(!canConnect || full) && !mine}
          onClick={onJoin}
          className={cx(
            'h-8 shrink-0 rounded-full px-4 text-[14px] font-semibold transition-all active:scale-95 disabled:opacity-40',
            mine ? 'bg-ok text-white' : 'bg-accent text-on-accent hover:bg-accent-hover',
          )}
        >
          {mine ? 'Abrir' : full ? 'Cheia' : 'Sentar'}
        </button>
      </div>
    </div>
  );
}

function PersonRow({
  person,
  member,
  subject,
  table,
  isMe,
  now,
  canCall,
  onCall,
}: {
  person: StudyPerson;
  member: Member | undefined;
  subject: StudySubject | null;
  table: StudyTable | null;
  isMe: boolean;
  now: number;
  canCall: boolean;
  onCall: () => void;
}) {
  const name = member ? memberName(member) : 'Alguém';
  const line = person.hidden ? 'Estudando' : [subject?.name, person.topic].filter(Boolean).join(' · ') || 'Estudando';
  return (
    <Row
      icon={
        <div className="relative">
          <Avatar name={name} color={member?.avatarColor ?? '#888'} src={member?.avatarUrl} frame={member?.frame} size={40} />
          {!person.hidden && subject && <SubjectIcon subject={subject} size={18} className="absolute -right-1 -bottom-1 ring-2 ring-surface-3" />}
        </div>
      }
      trailing={
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[13px] text-fg-subtle tabular-nums">{elapsed(now - person.since)}</span>
          {/* em silêncio (só sentado) ou em call numa mesa: dá para ver de longe quem está conversando */}
          {table ? (
            <span title={`Em call na ${table.name}`} aria-label={`Em call na ${table.name}`} className="flex h-6 w-6 items-center justify-center rounded-full bg-ok/15 text-ok">
              <Mic size={13} strokeWidth={2.4} />
            </span>
          ) : (
            <span title="Estudando em silêncio" aria-label="Estudando em silêncio" className="flex h-6 w-6 items-center justify-center rounded-full bg-surface-4 text-fg-subtle">
              <MicOff size={13} strokeWidth={2.4} />
            </span>
          )}
          {!isMe &&
            (person.dnd ? (
              <span title="Prefere não ser chamado agora" className="flex h-8 w-8 items-center justify-center rounded-full text-fg-subtle">
                <BellOff size={16} />
              </span>
            ) : (
              canCall && (
                <button
                  onClick={onCall}
                  title={`Chamar ${name} para conversar`}
                  aria-label={`Chamar ${name} para conversar`}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-accent/12 text-accent transition-all hover:bg-accent/20 active:scale-90"
                >
                  <Phone size={15} />
                </button>
              )
            ))}
        </div>
      }
    >
      <div className="truncate text-[15px] font-semibold">
        {name}
        {isMe && <span className="ml-1.5 font-normal text-fg-subtle">(você)</span>}
      </div>
      <div className="flex items-center gap-1 truncate text-[13px] text-fg-subtle">
        {person.hidden && <Lock size={11} className="shrink-0" />}
        <span className="truncate">{table ? `${line} · na ${table.name}` : line}</span>
      </div>
    </Row>
  );
}
