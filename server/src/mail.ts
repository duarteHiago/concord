// E-mails do Concord (código do cadastro, confirmar o endereço e recuperar a senha), enviados pela API
// transacional do Brevo. Sem BREVO_API_KEY e MAIL_FROM, o e-mail some do app e o cadastro não pede e-mail.
import { config } from './config.ts';
import { all, run } from './db.ts';

// (o endereço só muda nos testes, para não mandar e-mail de verdade)
const API_URL = process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email';

export const mailEnabled = () => !!(config.mail.brevoKey && config.mail.from && config.publicUrl);

/** Formato básico; a confirmação de verdade é o link que chega na caixa de entrada. */
export const isEmail = (s: string) => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/** "fulano@gmail.com" -> "fu•••@gmail.com" (para avisos, sem expor o endereço inteiro). */
export function maskEmail(email: string) {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 2)}•••@${domain}`;
}

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface Mail {
  subject: string;
  lines: string[];
  button?: { label: string; url: string };
  footer: string;
}

function html({ subject, lines, button, footer }: Mail) {
  const p = (t: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#3b3442">${escapeHtml(t)}</p>`;
  const btn = button
    ? `<p style="margin:22px 0"><a href="${escapeHtml(button.url)}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#1f4fd1;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none">${escapeHtml(button.label)}</a></p>
<p style="margin:0 0 14px;font-size:12px;line-height:1.5;color:#7a7183">Se o botão não abrir, copie este endereço no navegador:<br><span style="word-break:break-all">${escapeHtml(button.url)}</span></p>`
    : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f4f1f6;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px 28px">
<img src="${escapeHtml(config.mail.logoUrl || `${config.publicUrl}/brand/concord-logo.png`)}" alt="Concord" height="32" style="display:block;height:32px;margin-bottom:24px">
<h1 style="margin:0 0 16px;font-size:20px;color:#1d1722">${escapeHtml(subject)}</h1>
${lines.map(p).join('\n')}
${btn}
<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #ece7ef;font-size:12px;line-height:1.5;color:#7a7183">${escapeHtml(footer)}</p>
</div></body></html>`;
}

const text = ({ lines, button, footer }: Mail) => [...lines, ...(button ? [`${button.label}: ${button.url}`] : []), '', footer].join('\n\n');

/** Tipo de cada e-mail, para a contagem por dia (o painel mostra o que mais gasta o limite). */
export type MailKind = 'signup' | 'verify' | 'reset' | 'password' | 'email-changed' | 'guardian';

const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

function count(kind: MailKind, ok: boolean) {
  try {
    run(
      `INSERT INTO mail_stats (day, kind, sent, failed) VALUES (?, ?, ?, ?)
       ON CONFLICT(day, kind) DO UPDATE SET sent = sent + excluded.sent, failed = failed + excluded.failed`,
      utcDay(),
      kind,
      ok ? 1 : 0,
      ok ? 0 : 1,
    );
  } catch {
    // contagem é só para o painel: nunca atrapalha o envio
  }
}

/** Os últimos `days` dias (UTC), do mais antigo para hoje: enviados e falhas de cada tipo. */
export function mailStats(days = 30) {
  const since = utcDay(Date.now() - (days - 1) * 86_400_000);
  const rows = all<{ day: string; kind: MailKind; sent: number; failed: number }>('SELECT day, kind, sent, failed FROM mail_stats WHERE day >= ? ORDER BY day', since);
  return Array.from({ length: days }, (_, i) => {
    const day = utcDay(Date.now() - (days - 1 - i) * 86_400_000);
    const of = rows.filter((r) => r.day === day);
    const byKind: Partial<Record<MailKind, number>> = {};
    for (const r of of) byKind[r.kind] = r.sent;
    return { day, sent: of.reduce((n, r) => n + r.sent, 0), failed: of.reduce((n, r) => n + r.failed, 0), byKind };
  });
}

// O que o próprio Brevo diz do plano (créditos que sobram). Consultado no máximo a cada 10 minutos.
// (com BREVO_API_URL trocado, como nos testes, só consulta se BREVO_ACCOUNT_URL também for dado: nunca manda a
// chave de mentira para o Brevo de verdade)
const ACCOUNT_URL = process.env.BREVO_ACCOUNT_URL || (process.env.BREVO_API_URL ? '' : 'https://api.brevo.com/v3/account');
let account: { at: number; data: { plan: string; credits: number | null; creditsType: string | null } | null } = { at: 0, data: null };
export async function brevoPlan() {
  if (!config.mail.brevoKey || !ACCOUNT_URL) return null;
  if (Date.now() - account.at < 10 * 60_000) return account.data;
  try {
    const res = await fetch(ACCOUNT_URL, { signal: AbortSignal.timeout(5000), headers: { 'api-key': config.mail.brevoKey, Accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { plan?: { type?: string; credits?: number; creditsType?: string }[] };
    const p = body.plan?.find((x) => x.creditsType === 'sendLimit') ?? body.plan?.[0];
    account = { at: Date.now(), data: p ? { plan: p.type ?? '?', credits: typeof p.credits === 'number' ? p.credits : null, creditsType: p.creditsType ?? null } : null };
  } catch {
    account = { at: Date.now(), data: null };
  }
  return account.data;
}

async function send(to: string, mail: Mail, kind: MailKind) {
  try {
    await deliver(to, mail);
    count(kind, true);
  } catch (err) {
    count(kind, false);
    throw err;
  }
}

async function deliver(to: string, mail: Mail) {
  const res = await fetch(API_URL, {
    signal: AbortSignal.timeout(10_000),
    method: 'POST',
    headers: { 'api-key': config.mail.brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: config.mail.fromName, email: config.mail.from },
      to: [{ email: to }],
      subject: mail.subject,
      htmlContent: html(mail),
      textContent: text(mail),
    }),
  });
  if (!res.ok) throw new Error(`Brevo respondeu ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
}

const NOT_YOU = 'Se não foi você, pode ignorar este e-mail: nada muda na sua conta.';

export const sendVerifyEmail = (to: string, username: string, url: string) =>
  send(to, {
    subject: 'Confirme seu e-mail no Concord',
    lines: [`Oi, @${username}! Este e-mail foi cadastrado na sua conta do Concord para recuperar a senha se você esquecer.`, 'Confirme clicando no botão abaixo. O link vale por 24 horas.'],
    button: { label: 'Confirmar e-mail', url },
    footer: NOT_YOU,
  }, 'verify');

/** Código de 6 dígitos para terminar o cadastro (a conta só é criada depois dele). */
export const sendSignupCode = (to: string, username: string, code: string) =>
  send(to, {
    subject: `${code} é o seu código do Concord`,
    lines: [
      `Oi! Alguém está criando a conta @${username} no Concord com este e-mail.`,
      `Para terminar o cadastro, digite este código no app: ${code}`,
      'O código vale por 15 minutos.',
    ],
    footer: 'Se não foi você, ignore este e-mail: nenhuma conta é criada sem o código.',
  }, 'signup');

export const sendResetEmail = (to: string, username: string, url: string) =>
  send(to, {
    subject: 'Redefinir sua senha do Concord',
    lines: [`Oi, @${username}! Pediram para redefinir a senha da sua conta do Concord.`, 'Para escolher uma senha nova, clique no botão abaixo. O link vale por 30 minutos e só funciona uma vez.'],
    button: { label: 'Escolher nova senha', url },
    footer: 'Se não foi você, ignore este e-mail: sua senha continua a mesma.',
  }, 'reset');

export const sendPasswordChanged = (to: string, username: string) =>
  send(to, {
    subject: 'Sua senha do Concord foi alterada',
    lines: [`Oi, @${username}! A senha da sua conta do Concord acabou de ser trocada, e os outros aparelhos conectados foram desconectados.`],
    button: { label: 'Abrir o Concord', url: config.publicUrl },
    footer: 'Se não foi você, use "Esqueci minha senha" na tela de login agora mesmo para recuperar a conta.',
  }, 'password');

export const sendEmailChanged = (to: string, username: string, newEmail: string | null) =>
  send(to, {
    subject: 'O e-mail da sua conta do Concord mudou',
    lines: [
      newEmail
        ? `Oi, @${username}! O e-mail de recuperação da sua conta do Concord foi trocado para ${maskEmail(newEmail)}. Este endereço não recebe mais os links de recuperação.`
        : `Oi, @${username}! Este e-mail foi removido da sua conta do Concord e não recebe mais os links de recuperação.`,
    ],
    footer: 'Se não foi você, entre na conta, troque a senha e cadastre o e-mail de novo em Configurações > Conta.',
  }, 'email-changed');

// ---- Responsável de quem tem menos de 16 (ver kids.ts). Quem recebe não tem conta no Concord: os links abrem uma
// página com o botão (nada muda só por abrir o link, que antivírus de e-mail costumam abrir sozinhos).

const GUARDIAN_FOOTER = 'Se você não conhece essa conta, ignore este e-mail: nada muda.';

/** Pedido do adolescente: confirmar que é o responsável. */
export const sendGuardianRequest = (to: string, username: string, confirmUrl: string, revokeUrl: string) =>
  send(to, {
    subject: `@${username} pediu a sua autorização no Concord`,
    lines: [
      `A conta @${username} do Concord, um app de chat de texto e voz, informou ter menos de 16 anos e indicou você como responsável.`,
      'Com a sua autorização, ela pode entrar em servidores só para adolescentes de 13 a 17 anos: adultos não entram, ninguém liga câmera (só transmite a tela) e as denúncias vão para a equipe do Concord.',
      'Você recebe um e-mail toda vez que ela entrar num desses servidores, e pode retirar a autorização quando quiser.',
      `Para retirar depois: ${revokeUrl}`,
    ],
    button: { label: 'Autorizar', url: confirmUrl },
    footer: GUARDIAN_FOOTER,
  }, 'guardian');

/** Aviso ao responsável: o adolescente entrou num servidor baixinho. */
export const sendGuardianJoined = (to: string, username: string, serverName: string, revokeUrl: string) =>
  send(to, {
    subject: `@${username} entrou no servidor "${serverName}" do Concord`,
    lines: [
      `A conta @${username}, que você autorizou, entrou no servidor "${serverName}", só para adolescentes de 13 a 17 anos.`,
      'Se não quiser mais que ela entre nesses servidores, retire a autorização pelo botão abaixo. Ela sai de todos na hora.',
    ],
    button: { label: 'Retirar a autorização', url: revokeUrl },
    footer: GUARDIAN_FOOTER,
  }, 'guardian');
