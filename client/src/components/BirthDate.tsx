// Data de nascimento (ECA Digital, regras em shared/age.ts): o campo do cadastro, o aviso que pede a data às contas
// de antes da regra e o resumo em Configurações > Conta.
import { Cake, ShieldCheck, UserCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { MIN_AGE, UNDERAGE_MESSAGE, ageOn, parseBirthDate } from '../../../shared/age.ts';
import { api } from '../lib/api';
import type { Me } from '../lib/types';
import { useApp } from '../store/app';
import { toast } from '../store/toast';
import { Button, Input, Modal } from './ui';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// quem informou menos de 13 anos neste aparelho não tenta de novo com outra data logo em seguida
const UNDER13_KEY = 'concord.under13';
const UNDER13_HOLD = 24 * 60 * 60_000;
export const underageHold = () => Date.now() - Number(localStorage.getItem(UNDER13_KEY) || 0) < UNDER13_HOLD;

/**
 * Confere a data antes de mandar: devolve a mensagem de erro (ou null se está tudo certo). Abaixo de 13 anos,
 * marca o aparelho (ver underageHold).
 */
export function birthDateError(value: string): string | null {
  if (underageHold()) return UNDERAGE_MESSAGE;
  const date = parseBirthDate(value);
  if (!date) return 'Informe uma data de nascimento válida.';
  if (ageOn(date) < MIN_AGE) {
    localStorage.setItem(UNDER13_KEY, String(Date.now()));
    return UNDERAGE_MESSAGE;
  }
  return null;
}

export function BirthDateInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Input
      label="Data de nascimento"
      type="date"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      min="1900-01-01"
      max={todayIso()}
      required
      hint="Ninguém vê. Serve para ligar as proteções certas para a sua idade."
    />
  );
}

// o aviso aparece no máximo uma vez por abertura do app
let promptChecked = false;

/**
 * Conta de antes da regra de idade: o aviso pedindo a data aparece toda vez que o app abre, até ela informar.
 * Fechar só adia para a próxima abertura. Até lá a conta segue como antes (ver shared/age.ts).
 */
export function useBirthDatePrompt() {
  const me = useApp((s) => s.me);
  const modal = useApp((s) => s.modal);
  const openModal = useApp((s) => s.openModal);
  useEffect(() => {
    if (promptChecked || !me?.birthDateRequired || modal) return;
    // espera o app terminar de carregar; abre antes do aviso do e-mail (1,5 s)
    const t = window.setTimeout(() => {
      const s = useApp.getState();
      if (promptChecked || !s.me?.birthDateRequired || s.modal) return;
      promptChecked = true;
      openModal({ type: 'birthDatePrompt' });
    }, 1000);
    return () => window.clearTimeout(t);
  }, [me, modal, openModal]);
}

export function BirthDatePromptModal() {
  const close = useApp((s) => s.closeModal);
  const setMe = useApp((s) => s.setMe);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    // a conta já existe: quem decide a idade é o servidor (abaixo de 13, ele suspende a conta)
    if (!parseBirthDate(value)) return setError('Informe uma data de nascimento válida.');
    setError('');
    setLoading(true);
    try {
      setMe(await api.post<Me>('/me/birth-date', { birthDate: value }));
      close();
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  }

  return (
    <Modal
      title="Quando você nasceu?"
      subtitle="Pela lei brasileira de proteção de crianças e adolescentes na internet (ECA Digital), o Concord precisa saber a idade de cada conta para ligar as proteções certas. Você só informa uma vez."
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Depois
          </Button>
          <Button type="submit" form="birth-date-form" loading={loading} disabled={!value}>
            Salvar
          </Button>
        </>
      }
    >
      <form id="birth-date-form" onSubmit={submit} className="space-y-4">
        <BirthDateInput value={value} onChange={setValue} />
        <p className="flex gap-2 rounded-2xl bg-surface-3 px-4 py-3 text-xs text-fg-muted">
          <ShieldCheck size={16} className="shrink-0 text-ok" />
          Guardamos só a data, nada de documento ou foto, e ela não aparece para ninguém. Depois de informada, só a equipe do
          Concord consegue corrigir. Enquanto você não informar, este aviso aparece toda vez que abrir o Concord.
        </p>
        {error && <p className="rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-red-300">{error}</p>}
      </form>
    </Modal>
  );
}

/** Configurações > Conta: a data informada e o que ela liga (ou o botão para informar, se ainda não informou). */
export function BirthDateSection() {
  const me = useApp((s) => s.me)!;
  const openModal = useApp((s) => s.openModal);
  if (!me.birthDate) {
    if (!me.birthDateRequired) return null;
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface-0 p-4">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 font-semibold">
            <Cake size={16} /> Data de nascimento
          </h3>
          <p className="text-sm text-fg-muted">Ainda não informada. Ninguém vê; serve para ligar as proteções certas para a sua idade.</p>
        </div>
        <Button variant="secondary" className="h-9" onClick={() => openModal({ type: 'birthDatePrompt' })}>
          Informar
        </Button>
      </div>
    );
  }
  const [y, m, d] = me.birthDate.split('-');
  return (
    <div className="space-y-2 rounded-2xl bg-surface-0 p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <Cake size={16} /> Data de nascimento
      </h3>
      <p className="text-sm text-fg-muted">
        <b className="text-fg">
          {d}/{m}/{y}
        </b>{' '}
        · só você vê.{' '}
        {me.ageBand === 'minor'
          ? 'Como você tem menos de 18 anos, só amigos e outras pessoas da sua idade conseguem te mandar mensagem privada, e adultos só te pedem amizade se estiverem num servidor com você.'
          : 'Para corrigir, fale com a equipe do Concord.'}
      </p>
    </div>
  );
}

/** Abaixo desta idade, servidor só para adolescentes pede um responsável (igual ao server/src/kids.ts). */
const GUARDIAN_AGE = 16;

/**
 * Configurações > Conta, para quem tem menos de 16: o e-mail do responsável, que autoriza a entrada nos
 * servidores só para adolescentes. Ele recebe um link para autorizar e, depois, um aviso a cada servidor novo.
 */
export function GuardianSection() {
  const me = useApp((s) => s.me)!;
  const setMe = useApp((s) => s.setMe);
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  if (!me.birthDate || ageOn(me.birthDate) >= GUARDIAN_AGE) return null;
  const g = me.guardian;
  const refresh = async () => setMe(await api.get<Me>('/me'));

  async function send(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await api.post('/me/guardian', { email: email.trim() });
      await refresh();
      setEditing(false);
      setEmail('');
      toast.success('Mandamos o pedido. Seu responsável precisa abrir o e-mail e clicar em "Autorizar".');
    } catch (err) {
      toast.error(err);
    }
    setLoading(false);
  }

  async function remove() {
    try {
      await api.del('/me/guardian');
      await refresh();
      toast.success('Responsável removido.');
    } catch (err) {
      toast.error(err);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl bg-surface-0 p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <UserCheck size={16} /> Responsável
      </h3>
      <p className="text-sm text-fg-muted">
        Para entrar em servidores só para adolescentes, quem tem menos de 16 anos precisa da autorização de um responsável. Ele recebe um e-mail
        para autorizar e, depois, um aviso quando você entrar num desses servidores. Ele não vê as suas mensagens.
      </p>
      {g && !editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className={g.confirmed ? 'text-sm font-semibold text-ok' : 'text-sm font-semibold text-warn'}>
            {g.email} · {g.confirmed ? 'autorizou' : 'esperando a autorização'}
          </span>
          <Button variant="secondary" className="h-9" onClick={() => setEditing(true)}>
            Trocar
          </Button>
          <Button variant="ghost" className="h-9" onClick={() => void remove()}>
            Remover
          </Button>
        </div>
      ) : (
        <form onSubmit={send} className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input label="E-mail do responsável" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <Button type="submit" loading={loading} disabled={!email.includes('@')}>
            Pedir autorização
          </Button>
          {editing && (
            <Button variant="ghost" onClick={() => setEditing(false)}>
              Cancelar
            </Button>
          )}
        </form>
      )}
    </div>
  );
}
