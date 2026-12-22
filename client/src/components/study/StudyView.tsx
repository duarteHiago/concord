// Sala de estudo (canal 'study'): a biblioteca do servidor, no jeito dos apps do iPhone (título grande, listas em
// grupo, controle segmentado, folhas que sobem de baixo). Três telas: a Biblioteca (meu lugar, mesas e quem está
// estudando), os Recados (o chat do canal) e a Mesa em que estou (a tela de voz de sempre).
import { BellOff, ChevronRight, Ellipsis, Eye, Lock, Mic, MicOff, PenLine, Phone, Settings2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { Avatar, AvatarStack, Button, Modal, Spinner, Toggle, cx } from '../ui';
import { VoiceView } from '../VoiceView';
import { BoardOverlay, EmbeddedBoard } from './BoardView';
import { AddTile, Rail, tint } from './Rails';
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
      <Header channel={channel} view={view} setView={setView} />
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

function Header({ channel, view, setView }: { channel: Channel; view: View; setView: (v: View) => void }) {
  const detail = useActiveDetail()!;
  const state = useStudy((s) => s.states[channel.id]);
  const seated = useStudy((s) => s.seated?.channelId === channel.id);
  const [editing, setEditing] = useState(false);
  const canManage = has(channel.permissions, P.MANAGE_CHANNELS);
  const people = state?.people ?? [];
  const tables = state?.tables.length ?? 0;
  const faces = people.flatMap((p) => {
    const m = detail.members.find((x) => x.id === p.userId);
    return m ? [{ id: m.id, name: memberName(m), color: m.avatarColor, src: m.avatarUrl, frame: m.frame }] : [];
  });
  const parts = [people.length && `${people.length} ${people.length === 1 ? 'estudando' : 'estudando'}`, tables && `${tables} ${tables === 1 ? 'mesa' : 'mesas'}`].filter(Boolean);

  return (
    <header className="shrink-0 px-4 pt-4 md:px-8 md:pt-6">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-start gap-3">
          <MobileBackButton />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[28px] leading-tight font-extrabold tracking-tight md:text-[34px]">{channel.name}</h1>
            <div className="mt-1 flex h-6 items-center gap-2 text-[15px] text-fg-muted">
              {faces.length > 0 && <AvatarStack people={faces} size={22} max={5} />}
              {parts.length ? parts.join(' · ') : 'Ninguém por aqui ainda'}
            </div>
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
          {(
            [
              ['library', 'Biblioteca'],
              ['chat', 'Recados'],
            ] as const
          ).map(([id, label]) => (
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
  const [person, setPerson] = useState<string | null>(null);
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
  // a minha mesa vem primeiro na fileira
  const tables = [...state.tables].sort((a, b) => (a.id === tableHere?.id ? -1 : b.id === tableHere?.id ? 1 : 0));
  const selected = person ? state.people.find((p) => p.userId === person) : undefined;

  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-3 pb-[max(2rem,env(safe-area-inset-bottom))] md:px-8">
      <div className="mx-auto max-w-3xl space-y-7">
        <NowCard channel={channel} serverId={serverId} subjects={state.subjects} now={now} table={tableHere} openTable={openTable} />

        <Rail title="Mesas" count={tables.length}>
          {tables.map((t) => (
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
          {canConnect && (
            <AddTile label="Nova mesa" hint={tables.length ? undefined : 'voz e tela para estudar junto'} onClick={() => setNewTable(true)} className="h-[176px] w-[176px]" />
          )}
        </Rail>

        <Shelf
          channelId={channel.id}
          subjects={state.subjects}
          canCreate={has(channel.permissions, P.SEND_MESSAGES)}
          canModerate={has(channel.permissions, P.MANAGE_MESSAGES)}
          now={now}
        />

        <section>
          <h2 className="mb-3 px-1 text-[20px] leading-none font-bold tracking-tight">
            Na biblioteca
            {people.length > 0 && <span className="ml-1.5 text-[15px] font-semibold text-fg-subtle tabular-nums">{people.length}</span>}
          </h2>
          {people.length ? (
            <div className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-4 md:grid-cols-5">
              {people.map((p) => (
                <PersonTile
                  key={p.userId}
                  person={p}
                  member={memberOf(p.userId)}
                  subject={subjectOf(p.subjectId)}
                  table={atTable.get(p.userId) ?? null}
                  isMe={p.userId === me}
                  now={now}
                  onOpen={() => setPerson(p.userId)}
                />
              ))}
            </div>
          ) : (
            <EmptySeats />
          )}
        </section>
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
      {selected && (
        <PersonSheet
          person={selected}
          member={memberOf(selected.userId)}
          subject={subjectOf(selected.subjectId)}
          table={atTable.get(selected.userId) ?? null}
          isMe={selected.userId === me}
          now={now}
          canCall={canConnect}
          onCall={() => {
            setPerson(null);
            void useStudy.getState().call(serverId, channel.id, selected.userId);
          }}
          onBoard={(from) => {
            setPerson(null);
            if (selected.board) useShelf.getState().show(channel.id, selected.board, from);
          }}
          onClose={() => setPerson(null)}
        />
      )}
    </div>
  );
}

/** Ninguém sentado: cadeiras vazias em vez de um parágrafo. */
function EmptySeats() {
  return (
    <div className="flex items-center gap-4 rounded-[22px] bg-surface-3/60 px-5 py-4">
      <div className="flex -space-x-2">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-10 w-10 rounded-full border-2 border-dashed border-line bg-surface-2" style={{ opacity: 1 - i * 0.25 }} />
        ))}
      </div>
      <span className="text-[15px] text-fg-muted">Ninguém sentado ainda</span>
    </div>
  );
}

// ------------------------------------------------------------------ cartão do topo

/**
 * O meu momento na biblioteca, num cartão só: em pé, escolhe a matéria e o assunto e senta; sentado, mostra há
 * quanto tempo, e a mesa em que estou (com o atalho para voltar). As preferências ficam na folha do "⋯".
 */
function NowCard({
  channel,
  serverId,
  subjects,
  now,
  table,
  openTable,
}: {
  channel: Channel;
  serverId: string;
  subjects: StudySubject[];
  now: number;
  table: StudyTable | null;
  openTable: () => void;
}) {
  const seated = useStudy((s) => s.seated?.channelId === channel.id);
  const since = useStudy((s) => s.states[channel.id]?.people.find((p) => p.userId === useApp.getState().me?.id)?.since);
  const showing = useStudy((s) => !!s.states[channel.id]?.people.find((p) => p.userId === useApp.getState().me?.id)?.board);
  const [status, setLocal] = useState(() => readStatus(channel.id));
  const [picking, setPicking] = useState(false);
  const [prefs, setPrefs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [topic, setTopic] = useState(status.topic);
  useEffect(() => {
    const st = readStatus(channel.id);
    setLocal(st);
    setTopic(st.topic);
  }, [channel.id]);
  const subject = subjects.find((s) => s.id === status.subjectId) ?? null;
  const tableSubject = table ? (subjects.find((s) => s.id === table.subjectId) ?? null) : null;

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
    <div className="relative overflow-hidden rounded-[26px] bg-surface-3 p-4 transition-[background] duration-500 md:p-5" style={tint(subject?.color)}>
      <div className="flex items-center gap-3.5">
        <button onClick={() => setPicking(true)} title="Escolher a matéria" className="shrink-0 transition-transform active:scale-90">
          <SubjectIcon subject={subject} size={56} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-fg-muted">
            {seated ? (
              <>
                <span className="h-2 w-2 animate-pulse rounded-full bg-ok" />
                Estudando · {since ? elapsed(now - since) : 'agora'}
              </>
            ) : (
              <button onClick={() => setPicking(true)} className="flex items-center gap-0.5 hover:text-fg">
                {subject?.name ?? 'Escolha a matéria'}
                <ChevronRight size={14} />
              </button>
            )}
            {status.hidden && <Lock size={12} className="text-fg-subtle" aria-label="Só aparece 'Estudando'" />}
            {status.dnd && <BellOff size={12} className="text-fg-subtle" aria-label="Não aceita chamados" />}
          </div>
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value.slice(0, TOPIC_MAX))}
            placeholder={seated ? 'O que está estudando?' : 'O que você vai estudar?'}
            className="mt-0.5 w-full bg-transparent text-[20px] leading-tight font-bold tracking-tight outline-none placeholder:text-fg-subtle/80"
          />
        </div>
        <button
          onClick={() => setPrefs(true)}
          title="Preferências"
          aria-label="Preferências"
          className="flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-full bg-surface-1/60 text-fg-muted backdrop-blur transition-colors hover:text-fg"
        >
          <Ellipsis size={18} />
        </button>
      </div>

      <div className="mt-4 flex items-center gap-2">
        {seated ? (
          <button
            onClick={() => useStudy.getState().leave()}
            className="h-11 rounded-full bg-surface-1/70 px-5 text-[15px] font-semibold backdrop-blur transition-all hover:bg-surface-1 active:scale-95"
          >
            Levantar
          </button>
        ) : (
          <Button className="h-11 rounded-full px-6 text-[15px]" loading={busy} onClick={() => void sit()}>
            Sentar
          </Button>
        )}
        {/* a lousa pessoal: rascunho só meu, que posso mostrar para a biblioteca */}
        <button
          onClick={(e) => void useShelf.getState().openMine(channel.id, e.currentTarget)}
          title={showing ? 'Minha lousa (a biblioteca pode ver)' : 'Minha lousa (só você vê)'}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-surface-1/70 px-4 text-[15px] font-semibold backdrop-blur transition-all hover:bg-surface-1 active:scale-95"
        >
          <PenLine size={16} className="text-accent" />
          <span className={cx(table && 'hidden sm:inline')}>Minha lousa</span>
          {showing && <Eye size={14} className="text-accent" aria-label="A biblioteca pode ver" />}
        </button>
        {table && (
          <button
            onClick={openTable}
            className="ml-auto flex h-11 min-w-0 items-center gap-2 rounded-full bg-ok py-1 pr-4 pl-1.5 text-[15px] font-semibold text-white shadow-sm transition-all hover:brightness-105 active:scale-95"
          >
            <SubjectIcon subject={tableSubject} size={32} />
            <span className="truncate">{table.name}</span>
            <ChevronRight size={17} className="shrink-0" />
          </button>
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
      {prefs && (
        <Modal title="Preferências" onClose={() => setPrefs(false)}>
          <div className="overflow-hidden rounded-[18px] bg-surface-3 [&>*+*]:border-t [&>*+*]:border-line">
            <label className="flex min-h-[56px] items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[15px]">Mostrar o que estudo</div>
                <div className="text-[13px] text-fg-subtle">{status.hidden ? 'A galera vê só "Estudando"' : 'A matéria e o assunto aparecem'}</div>
              </div>
              <Toggle checked={!status.hidden} onChange={(v) => update({ hidden: !v })} />
            </label>
            <label className="flex min-h-[56px] items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[15px]">Aceitar chamados</div>
                <div className="text-[13px] text-fg-subtle">{status.dnd ? 'Ninguém te chama para conversar' : 'Podem te chamar para uma mesa'}</div>
              </div>
              <Toggle checked={!status.dnd} onChange={(v) => update({ dnd: !v })} />
            </label>
          </div>
        </Modal>
      )}
    </div>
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
    return m ? [{ id: m.id, name: memberName(m), color: m.avatarColor, src: m.avatarUrl, frame: m.frame, speaking: !!speaking?.[m.id] }] : [];
  });
  const full = inside.length >= TABLE_MAX && !mine;
  const streaming = inside.some((v) => v.streaming);
  const disabled = (!canConnect || full) && !mine;
  return (
    <button
      onClick={onJoin}
      disabled={disabled}
      className={cx(
        'relative flex h-[176px] w-[176px] shrink-0 snap-start flex-col rounded-[22px] bg-surface-3 p-3.5 text-left transition-all hover:brightness-[1.03] active:scale-[0.97] disabled:opacity-50',
        mine && 'ring-2 ring-ok',
      )}
      style={tint(subject?.color ?? '#8E8E93')}
    >
      <div className="flex items-start justify-between">
        <SubjectIcon subject={subject} size={46} />
        <div className="flex flex-col items-end gap-1">
          {mine && <span className="rounded-full bg-ok px-2 py-0.5 text-[11px] font-bold text-white">Você</span>}
          {streaming && <span className="rounded-full bg-live/15 px-1.5 text-[11px] font-bold text-live">tela</span>}
          {table.itemId && (
            <span className="flex items-center gap-0.5 rounded-full bg-accent/12 px-1.5 text-[11px] font-bold text-accent">
              <PenLine size={10} strokeWidth={2.6} /> lousa
            </span>
          )}
        </div>
      </div>
      <div className="mt-auto">
        <div className="line-clamp-2 text-[16px] leading-tight font-bold">{table.name}</div>
        <div className="mt-2 flex h-7 items-center justify-between gap-2">
          {people.length ? <AvatarStack people={people} size={26} max={4} /> : <span className="text-[13px] text-fg-subtle">Vazia</span>}
          <span className="text-[13px] font-semibold text-fg-muted tabular-nums">{full ? 'Cheia' : `${inside.length}/${TABLE_MAX}`}</span>
        </div>
      </div>
    </button>
  );
}

/** Quem está na biblioteca: a foto com a matéria no canto e o microfone (em call numa mesa ou em silêncio). */
function PersonTile({
  person,
  member,
  subject,
  table,
  isMe,
  now,
  onOpen,
}: {
  person: StudyPerson;
  member: Member | undefined;
  subject: StudySubject | null;
  table: StudyTable | null;
  isMe: boolean;
  now: number;
  onOpen: () => void;
}) {
  const name = member ? memberName(member) : 'Alguém';
  const line = person.hidden ? 'Estudando' : person.topic || subject?.name || 'Estudando';
  return (
    <button onClick={onOpen} className="flex min-w-0 flex-col items-center gap-1.5 rounded-2xl p-1 text-center transition-transform active:scale-95">
      <div className="relative">
        <Avatar name={name} color={member?.avatarColor ?? '#888'} src={member?.avatarUrl} frame={member?.frame} size={60} />
        {!person.hidden && subject && <SubjectIcon subject={subject} size={24} className="absolute -right-1 -bottom-1 ring-[3px] ring-surface-1" />}
        {person.board && !isMe && (
          <span
            title="Mostrando a lousa"
            className="absolute -bottom-1 -left-1 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-white ring-[3px] ring-surface-1"
          >
            <PenLine size={11} strokeWidth={2.6} />
          </span>
        )}
        <span
          title={table ? `Em call na ${table.name}` : 'Estudando em silêncio'}
          className={cx(
            'absolute -top-0.5 -right-1 flex h-6 w-6 items-center justify-center rounded-full ring-[3px] ring-surface-1',
            table ? 'bg-ok text-white' : 'bg-surface-4 text-fg-subtle',
          )}
        >
          {table ? <Mic size={12} strokeWidth={2.6} /> : <MicOff size={12} strokeWidth={2.6} />}
        </span>
      </div>
      <div className="w-full min-w-0">
        <div className="truncate text-[13px] font-semibold">{isMe ? 'Você' : name.split(' ')[0]}</div>
        <div className="flex items-center justify-center gap-0.5 truncate text-[12px] text-fg-subtle">
          {person.hidden && <Lock size={10} className="shrink-0" />}
          <span className="truncate">{line}</span>
        </div>
        <div className="text-[11px] text-fg-subtle/80 tabular-nums">{elapsed(now - person.since)}</div>
      </div>
    </button>
  );
}

/** Tocar numa pessoa: o que ela estuda, onde está e o botão de chamar. */
function PersonSheet({
  person,
  member,
  subject,
  table,
  isMe,
  now,
  canCall,
  onCall,
  onBoard,
  onClose,
}: {
  person: StudyPerson;
  member: Member | undefined;
  subject: StudySubject | null;
  table: StudyTable | null;
  isMe: boolean;
  now: number;
  canCall: boolean;
  onCall: () => void;
  onBoard: (from: Element) => void;
  onClose: () => void;
}) {
  const name = member ? memberName(member) : 'Alguém';
  return (
    <Modal onClose={onClose} width={380}>
      <div className="flex flex-col items-center gap-3 pt-2 text-center">
        <Avatar name={name} color={member?.avatarColor ?? '#888'} src={member?.avatarUrl} frame={member?.frame} size={84} />
        <div>
          <div className="text-[22px] font-bold tracking-tight">{isMe ? 'Você' : name}</div>
          <div className="text-[15px] text-fg-muted">Estudando há {elapsed(now - person.since)}</div>
        </div>
        {person.hidden ? (
          <div className="flex items-center gap-1.5 rounded-full bg-surface-3 px-3 py-1.5 text-[14px] text-fg-muted">
            <Lock size={13} /> Prefere não contar o quê
          </div>
        ) : (
          <div className="flex items-center gap-2.5 rounded-[18px] bg-surface-3 px-3 py-2 text-left" style={tint(subject?.color)}>
            <SubjectIcon subject={subject} size={36} />
            <div>
              <div className="text-[15px] font-semibold">{subject?.name ?? 'Sem matéria'}</div>
              {person.topic && <div className="text-[13px] text-fg-muted">{person.topic}</div>}
            </div>
          </div>
        )}
        <div className="flex items-center gap-1.5 text-[14px] text-fg-muted">
          {table ? <Mic size={14} className="text-ok" /> : <MicOff size={14} />}
          {table ? `Em call na ${table.name}` : 'Estudando em silêncio'}
        </div>
        {person.board && !isMe && (
          <button
            onClick={(e) => onBoard(e.currentTarget)}
            className="mt-1 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-surface-3 text-[15px] font-semibold text-accent transition-all hover:bg-surface-4 active:scale-[0.98]"
          >
            <PenLine size={17} /> Ver lousa
          </button>
        )}
        {!isMe &&
          (person.dnd ? (
            <div className="flex items-center gap-1.5 text-[14px] text-fg-subtle">
              <BellOff size={14} /> Prefere não ser chamado agora
            </div>
          ) : (
            canCall && (
              <Button className="mt-1 h-12 w-full rounded-full text-[15px]" onClick={onCall}>
                <Phone size={17} /> Chamar para uma mesa
              </Button>
            )
          ))}
      </div>
    </Modal>
  );
}
