// Servidores baixinho: espaço só de adolescentes (13 a 17 anos declarados, ver shared/age.ts). Adulto não entra
// nem por convite, ninguém liga câmera (só transmite a tela) e quem tem menos de 16 precisa de um responsável que
// confirmou por e-mail. Quem faz 18 (ou perde o responsável) sai sozinho na varredura; o dono que faz 18 passa o
// servidor para o membro mais antigo.
//
// O responsável não tem conta: o e-mail leva um link para uma página com o botão de autorizar (abrir o link não
// muda nada, porque antivírus de e-mail abrem links sozinhos), e todo e-mail leva o link para retirar.
import { createHmac, timingSafeEqual } from 'node:crypto';
import express, { type Router } from 'express';
import { ageBand, ageOn } from '../../shared/age.ts';
import { kidsTextProblem } from '../../shared/kidsFilter.ts';
import { emailKey } from '../../shared/email.ts';
import { config } from './config.ts';
import { all, get, run, type UserRow } from './db.ts';
import { fail, humansOnly, str, uid } from './http.ts';
import { isEmail, mailEnabled, maskEmail, sendGuardianJoined, sendGuardianRequest } from './mail.ts';
import { setCameraBlocked } from './livekit.ts';
import { isProtected } from './age.ts';
import { removeUpload } from './uploads.ts';
import { clientIp, limiter } from './recovery.ts';

/** Abaixo desta idade, servidor baixinho só com responsável confirmado. */
export const GUARDIAN_AGE = 16;

export const isKidsServer = (serverId: string) => !!get<{ kids: number }>('SELECT kids FROM servers WHERE id = ?', serverId)?.kids;

type KidRow = Pick<UserRow, 'id' | 'is_bot' | 'birth_date' | 'guardian_confirmed_at' | 'banned_at'>;
const kidRow = (userId: string) =>
  get<KidRow>('SELECT id, is_bot, birth_date, guardian_confirmed_at, banned_at FROM users WHERE id = ?', userId);

/** Por que a conta não pode estar num servidor baixinho (null = pode). A mensagem diz o que fazer. */
export function kidsProblem(userId: string): string | null {
  const u = kidRow(userId);
  if (!u || u.banned_at) return 'Conta indisponível.';
  if (u.is_bot) return 'Bots não entram em servidores só para adolescentes.';
  if (!u.birth_date) return 'Este servidor é só para adolescentes de 13 a 17 anos. Informe sua data de nascimento em Configurações → Conta para entrar.';
  if (ageBand(u.birth_date) !== 'minor') return 'Este servidor é só para adolescentes de 13 a 17 anos.';
  if (ageOn(u.birth_date) < GUARDIAN_AGE && !u.guardian_confirmed_at) {
    return 'Para entrar em servidores só para adolescentes, um responsável precisa autorizar por e-mail. Cadastre o e-mail dele em Configurações → Conta.';
  }
  return null;
}

/** Entrar num servidor (convite, público): no baixinho, só quem pode e só enquanto o dono também pode. */
export function requireKidsJoin(serverId: string, userId: string) {
  if (!isKidsServer(serverId)) return;
  const problem = kidsProblem(userId);
  if (problem) fail(403, problem);
  const owner = get<{ owner_id: string }>('SELECT owner_id FROM servers WHERE id = ?', serverId)!.owner_id;
  // dono que fez 18 e ainda não saiu (a varredura passa a cada hora): ninguém entra até lá
  if (kidsProblem(owner)) fail(403, 'Este servidor está fechado para entradas agora. Tente de novo mais tarde.');
}

// sala de voz (id do canal) ou Praça (plaza_<servidor>) de um servidor baixinho: sem câmera no LiveKit
setCameraBlocked((room) => {
  const serverId = room.startsWith('plaza_') ? room.slice(6) : get<{ server_id: string }>('SELECT server_id FROM channels WHERE id = ?', room)?.server_id;
  return !!serverId && isKidsServer(serverId);
});

// ---- o que muda dentro de um servidor baixinho

/** Texto livre, mas sem links, telefone, e-mail, contato de outro app e palavrão (ver shared/kidsFilter.ts). */
export function requireKidsText(serverId: string, ...texts: unknown[]) {
  if (!isKidsServer(serverId)) return;
  for (const t of texts) {
    const problem = typeof t === 'string' ? kidsTextProblem(t) : null;
    if (problem) fail(400, problem);
  }
}

/** O mesmo filtro, para o que nasce junto com o servidor baixinho (o nome, antes de o servidor existir). */
export function requireKidsTextAlways(...texts: unknown[]) {
  for (const t of texts) {
    const problem = typeof t === 'string' ? kidsTextProblem(t) : null;
    if (problem) fail(400, problem);
  }
}

/** Nada enviado pelas pessoas (imagem, arquivo, som, sticker próprio): só o que é do Concord. */
export function requireNoUploadsInKids(serverId: string, what: string) {
  if (isKidsServer(serverId)) fail(403, `Nos servidores só para adolescentes não dá para mandar ${what}.`);
}

/**
 * Conversa privada com quem tem menos de 18 anos (entre menores, ou com um amigo adulto): o mesmo filtro do
 * servidor baixinho, para que ninguém leve o adolescente para outro app, link ou telefone.
 */
export function requireMinorDmText(a: string, b: string, text: unknown) {
  if (typeof text !== 'string' || !text || (!isProtected(a) && !isProtected(b))) return;
  const problem = kidsTextProblem(text);
  if (problem) fail(400, problem);
}

/**
 * Imagens enviadas por outras pessoas (ou de antes da regra) não ficam no perfil de quem é menor: o fundo do mini
 * perfil e a imagem dos patches saem. Roda na varredura, e por isso vale também para quem a equipe corrigiu a data.
 */
export function stripMinorProfileImages() {
  const rows = all<{ id: string; birth_date: string; profile_style: string }>(
    "SELECT id, birth_date, profile_style FROM users WHERE is_bot = 0 AND birth_date IS NOT NULL AND (profile_style LIKE '%cardBg%' OR profile_style LIKE '%\"image\"%')",
  );
  for (const u of rows) {
    if (ageBand(u.birth_date) !== 'minor') continue;
    let style: { cardBg?: string | null; patches?: { image?: string }[] };
    try {
      style = JSON.parse(u.profile_style || '{}');
    } catch {
      continue;
    }
    let dirty = false;
    if (style.cardBg) {
      removeUpload(style.cardBg);
      style.cardBg = null;
      dirty = true;
    }
    for (const p of Array.isArray(style.patches) ? style.patches : []) {
      if (p && typeof p === 'object' && p.image) {
        delete p.image;
        dirty = true;
      }
    }
    if (!dirty) continue;
    run('UPDATE users SET profile_style = ? WHERE id = ?', JSON.stringify(style), u.id);
    changed?.(u.id);
  }
}

/** Quem tem menos de 18 anos escolhe a foto e a capa numa galeria pronta, sem enviar imagem própria. */
export function requireAdultForProfileImage(userId: string) {
  const u = get<{ birth_date: string | null; is_bot: number }>('SELECT birth_date, is_bot FROM users WHERE id = ?', userId);
  if (u && !u.is_bot && ageBand(u.birth_date) === 'minor') {
    fail(403, 'Para a sua segurança, quem tem menos de 18 anos escolhe a foto numa galeria pronta, sem enviar imagem.');
  }
}

/** Servidor baixinho não grava nem guarda replay (vozes e telas de adolescentes não saem da sala). */
export const recordingBlocked = (serverId: string) => isKidsServer(serverId);

// ---- e-mail do responsável

// Os links são assinados (nada fica guardado): valem enquanto o pedido for o mesmo. Trocar o e-mail do
// responsável (ou retirar a autorização) muda guardian_requested_at e os links antigos deixam de valer.
type LinkAction = 'confirm' | 'revoke';
const sign = (action: LinkAction, u: Pick<UserRow, 'id' | 'guardian_requested_at'>) =>
  createHmac('sha256', config.jwtSecret).update(`guardian:${action}:${u.id}:${u.guardian_requested_at}`).digest('base64url').slice(0, 32);
const guardianUrl = (action: LinkAction, u: Pick<UserRow, 'id' | 'guardian_requested_at'>) =>
  `${config.publicUrl}/api/guardian/${u.id}/${sign(action, u)}${action === 'revoke' ? '/revoke' : ''}`;
function byLink(action: LinkAction, userId: string, sig: string) {
  const u = get<UserRow>('SELECT * FROM users WHERE id = ?', userId);
  if (!u?.guardian_email || !u.guardian_requested_at) return undefined;
  const a = Buffer.from(sign(action, u));
  const b = Buffer.from(String(sig));
  return a.length === b.length && timingSafeEqual(a, b) ? u : undefined;
}

/** Avisa o responsável que o adolescente (com menos de 16) entrou num servidor baixinho. */
export function notifyGuardianJoin(userId: string, serverName: string) {
  const u = get<UserRow>('SELECT * FROM users WHERE id = ?', userId);
  if (!u?.guardian_email || !u.guardian_confirmed_at || !u.birth_date || ageOn(u.birth_date) >= GUARDIAN_AGE || !mailEnabled()) return;
  sendGuardianJoined(u.guardian_email, u.username, serverName, guardianUrl('revoke', u)).catch((err) =>
    console.error('[responsável] aviso de entrada não foi:', err),
  );
}

function page(title: string, body: string) {
  const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Concord</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f8fd;color:#0f1b3d;font-family:system-ui,sans-serif;text-align:center}
.c{max-width:460px;padding:32px}img{width:72px;height:72px}h1{font-size:23px;margin:16px 0 8px}p{color:#52608a;line-height:1.55}b{color:#0f1b3d}
button{margin-top:10px;padding:12px 24px;border:0;border-radius:999px;font:700 15px system-ui,sans-serif;cursor:pointer;background:#1f4fd1;color:#fff}
button.danger{background:#c0392b}</style></head>
<body><div class="c"><img src="/brand/concord-simbolo.svg" alt=""><h1>${esc(title)}</h1>${body}</div></body></html>`;
}
const escHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const EXPIRED = page('Link expirado', '<p>Esse link não vale mais. Se a autorização ainda estiver valendo, o próximo e-mail do Concord traz um link novo.</p>');

/** As páginas que o responsável abre pelo e-mail (sem login: ficam antes do requireAuth). */
export function registerGuardianPublicRoutes(api: Router) {
  const perIp = limiter(60, 10 * 60_000, 'guardian-page');
  const form = express.urlencoded({ extended: false, limit: '1kb' });
  const limited = (req: express.Request) => !perIp(clientIp(req) ?? '');

  api.get('/guardian/:userId/:sig', (req, res) => {
    if (limited(req)) return res.status(429).send('Muitas tentativas.');
    const u = byLink('confirm', req.params.userId, req.params.sig);
    if (!u?.guardian_email) return res.status(404).type('html').send(EXPIRED);
    if (u.guardian_confirmed_at) return res.type('html').send(page('Autorização já dada', `<p>Você já autorizou <b>@${escHtml(u.username)}</b>.</p>`));
    res.type('html').send(
      page(
        `Autorizar @${u.username}?`,
        `<p>A conta <b>@${escHtml(u.username)}</b> do Concord pediu a sua autorização para entrar em servidores só para adolescentes de 13 a 17 anos (sem adultos e sem câmera).</p>
<p>Você recebe um e-mail toda vez que ela entrar num desses servidores, e pode retirar a autorização quando quiser.</p>
<form method="post" action="/api/guardian/${escHtml(u.id)}/${escHtml(req.params.sig)}/confirm"><button type="submit">Autorizar</button></form>`,
      ),
    );
  });

  api.post('/guardian/:userId/:sig/confirm', form, (req, res) => {
    if (limited(req)) return res.status(429).send('Muitas tentativas.');
    const u = byLink('confirm', req.params.userId, req.params.sig);
    if (!u?.guardian_email) return res.status(404).type('html').send(EXPIRED);
    if (!u.guardian_confirmed_at) {
      run('UPDATE users SET guardian_confirmed_at = ? WHERE id = ?', Date.now(), u.id);
      console.log(`[responsável] @${u.username} autorizado`);
      changed?.(u.id);
    }
    res.type('html').send(page('Pronto, obrigado!', `<p><b>@${escHtml(u.username)}</b> já pode entrar em servidores só para adolescentes. Guarde este e-mail: o link de retirar a autorização está nele.</p>`));
  });

  api.get('/guardian/:userId/:sig/revoke', (req, res) => {
    if (limited(req)) return res.status(429).send('Muitas tentativas.');
    const u = byLink('revoke', req.params.userId, req.params.sig);
    if (!u?.guardian_email) return res.status(404).type('html').send(EXPIRED);
    res.type('html').send(
      page(
        `Retirar a autorização de @${u.username}?`,
        `<p><b>@${escHtml(u.username)}</b> sai na hora de todos os servidores só para adolescentes e não entra em outros até alguém autorizar de novo.</p>
<form method="post" action="/api/guardian/${escHtml(u.id)}/${escHtml(req.params.sig)}/revoke"><button class="danger" type="submit">Retirar a autorização</button></form>`,
      ),
    );
  });

  api.post('/guardian/:userId/:sig/revoke', form, (req, res) => {
    if (limited(req)) return res.status(429).send('Muitas tentativas.');
    const u = byLink('revoke', req.params.userId, req.params.sig);
    if (!u?.guardian_email) return res.status(404).type('html').send(EXPIRED);
    clearGuardian(u.id);
    console.log(`[responsável] autorização de @${u.username} retirada pelo responsável`);
    res.type('html').send(page('Autorização retirada', `<p><b>@${escHtml(u.username)}</b> saiu dos servidores só para adolescentes.</p>`));
  });
}

function clearGuardian(userId: string) {
  run('UPDATE users SET guardian_email = NULL, guardian_requested_at = NULL, guardian_confirmed_at = NULL WHERE id = ?', userId);
  sweepKids();
  changed?.(userId);
}

/** O que o próprio adolescente vê do responsável (o e-mail mascarado). */
export function guardianJson(u: UserRow) {
  if (!u.guardian_email) return null;
  return { email: maskEmail(u.guardian_email), confirmed: !!u.guardian_confirmed_at };
}

// ---- varredura: quem não pode mais estar num servidor baixinho sai

let removeMember: ((serverId: string, userId: string) => void) | null = null;
let changed: ((userId: string) => void) | null = null;

/**
 * Tira dos servidores baixinho quem não pode mais estar lá (fez 18, perdeu o responsável, a equipe corrigiu a
 * data). Dono que não pode mais passa o servidor para o membro mais antigo que pode; se não sobrar ninguém, o
 * servidor deixa de ser baixinho (não tem mais adolescente nenhum dentro).
 */
export function sweepKids() {
  stripMinorProfileImages();
  if (!removeMember) return;
  for (const s of all<{ id: string; owner_id: string; name: string }>('SELECT id, owner_id, name FROM servers WHERE kids = 1')) {
    const members = all<{ user_id: string }>('SELECT user_id FROM members WHERE server_id = ? ORDER BY joined_at', s.id);
    const out = members.filter((m) => kidsProblem(m.user_id)).map((m) => m.user_id);
    if (!out.length) continue;
    if (out.includes(s.owner_id)) {
      const heir = members.find((m) => !out.includes(m.user_id));
      if (!heir) {
        run('UPDATE servers SET kids = 0 WHERE id = ?', s.id);
        console.log(`[baixinho] "${s.name}" ficou sem adolescentes e virou um servidor comum`);
        continue;
      }
      run('UPDATE servers SET owner_id = ? WHERE id = ?', heir.user_id, s.id);
      console.log(`[baixinho] "${s.name}" passou para o membro mais antigo`);
    }
    for (const userId of out) removeMember(s.id, userId);
  }
}

export function registerKidsRoutes(
  api: Router,
  deps: { removeMember: (serverId: string, userId: string) => void; meChanged: (userId: string) => void },
) {
  removeMember = deps.removeMember;
  changed = deps.meChanged;
  // a cada hora: aniversários de 18 anos acontecem sem ninguém fazer nada
  setInterval(sweepKids, 60 * 60_000).unref();
  setTimeout(sweepKids, 30_000).unref();

  const requestsPerUser = limiter(3, 60 * 60_000, 'guardian-request');
  const requestsPerEmail = limiter(3, 24 * 60 * 60_000, 'guardian-request-email');

  /** Cadastra (ou troca) o e-mail do responsável e manda o pedido de autorização. */
  api.post('/me/guardian', humansOnly, async (req, res) => {
    const me = uid(res);
    if (!mailEnabled()) fail(503, 'O envio de e-mail não está configurado neste Concord.');
    const u = get<UserRow>('SELECT * FROM users WHERE id = ?', me)!;
    if (ageBand(u.birth_date) !== 'minor') fail(400, 'Só contas de adolescentes precisam de responsável.');
    const email = str(req.body?.email, 'e-mail', 3, 254).toLowerCase();
    if (!isEmail(email)) fail(400, 'E-mail inválido');
    // o próprio e-mail não vale (nem apelidos da mesma caixa)
    if (u.email && emailKey(u.email) === emailKey(email)) fail(400, 'Use o e-mail do seu responsável, não o seu.');
    if (!requestsPerUser(me)) fail(429, 'Muitos pedidos agora. Espere um pouco.');
    if (!requestsPerEmail(emailKey(email))) fail(429, 'Esse e-mail já recebeu pedidos demais hoje. Tente amanhã.');
    const requestedAt = Date.now();
    run('UPDATE users SET guardian_email = ?, guardian_requested_at = ?, guardian_confirmed_at = NULL WHERE id = ?', email, requestedAt, me);
    const link = { id: me, guardian_requested_at: requestedAt };
    // trocou de responsável: até o novo autorizar, sai dos servidores baixinho
    sweepKids();
    try {
      await sendGuardianRequest(email, u.username, guardianUrl('confirm', link), guardianUrl('revoke', link));
    } catch (err) {
      console.error('[responsável] pedido não foi:', err);
      fail(500, 'Não foi possível mandar o e-mail agora. Tente de novo em instantes.');
    }
    deps.meChanged(me);
    res.json({ ok: true });
  });

  /** O próprio adolescente tira o responsável (e sai dos servidores baixinho, se tiver menos de 16). */
  api.delete('/me/guardian', humansOnly, (_req, res) => {
    clearGuardian(uid(res));
    res.json({ ok: true });
  });
}
