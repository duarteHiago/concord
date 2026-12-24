import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '0.0.0.0',
  jwtSecret: env.JWT_SECRET ?? 'dev-secret-troque-isto',
  // Chave que cifra os segredos do 2FA guardados no banco (ver twoFactor.ts). Vazia: usa o JWT_SECRET.
  // Para trocar o JWT_SECRET (sessões) sem desligar o 2FA de todo mundo, ponha aqui o JWT_SECRET antigo.
  twoFactorSecret: (env.TWOFA_SECRET ?? '').trim(),
  dbPath: env.DB_PATH ?? fileURLToPath(new URL('../data/concord.db', import.meta.url)),
  uploadsDir: env.UPLOADS_DIR ?? '',
  downloadsDir: env.DOWNLOADS_DIR ?? '',
  publicDir:env.PUBLIC_DIR ?? fileURLToPath(new URL('../../client/dist', import.meta.url)),
  allowRegistration: env.ALLOW_REGISTRATION !== 'false',
  // endereço público do site (https://dominio), usado no retorno do login com Google e com Discord
  publicUrl: (env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
  google: { clientId: env.GOOGLE_CLIENT_ID ?? '', clientSecret: env.GOOGLE_CLIENT_SECRET ?? '' },
  // login com Discord (app do Discord Developer Portal). Sem as duas chaves, o botão some do app.
  // Com o token do bot também, aparece "Trazer do Discord" (o bot só lê a estrutura do servidor e sai).
  discord: {
    clientId: (env.DISCORD_CLIENT_ID ?? '').trim(),
    clientSecret: (env.DISCORD_CLIENT_SECRET ?? '').trim(),
    botToken: (env.DISCORD_BOT_TOKEN ?? '').trim(),
  },
  // e-mail de recuperação de senha (opcional), enviado pela API do Brevo. Sem chave, a função some do app.
  mail: { brevoKey: env.BREVO_API_KEY ?? '', from: (env.MAIL_FROM ?? '').trim(), fromName: env.MAIL_FROM_NAME || 'Concord', logoUrl: env.MAIL_LOGO_URL || '' },
  // conta com senha precisa de um e-mail confirmado (Gmail, Outlook, Yahoo, iCloud; ver shared/email.ts).
  // Só vale com o e-mail configurado acima; REQUIRE_EMAIL=false desliga (instalações pequenas, testes).
  requireEmail: env.REQUIRE_EMAIL !== 'false',
  // Content-Security-Policy completa aplicada (padrão). false = só observa, como antes (ver security.ts).
  cspEnforce: env.CSP_ENFORCE !== 'false',
  // quantos e-mails o plano do Brevo deixa mandar por dia (o grátis: 300). Só para o painel avisar quando estiver perto.
  mailDailyLimit: Math.max(1, Number(env.MAIL_DAILY_LIMIT) || 300),
  // captcha do cadastro e do "esqueci a senha" (Cloudflare Turnstile). Sem as duas chaves, fica desligado.
  turnstile: { siteKey: (env.TURNSTILE_SITE_KEY ?? '').trim(), secret: (env.TURNSTILE_SECRET ?? '').trim() },
  // código de um convite permanente: o app mostra "Entrar na comunidade" e a landing page ganha o botão
  communityInvite: (env.COMMUNITY_INVITE ?? '').trim().replace(/^.*\/invite\//, ''),
  // servidor cujo cargo "Administrador" vira autoridade da instalação inteira: dá o selo de verificado
  // em qualquer servidor ou pessoa (não só no próprio servidor). Vazio desliga a função.
  authorityServerId: (env.AUTHORITY_SERVER_ID ?? '').trim(),
  /**
   * Servidores onde dá para gravar a sala (ids separados por vírgula). Vazio: em todos (o Concord de testes).
   * Na produção, enquanto a gravação está em teste, só os servidores da lista.
   */
  recordingServers: (() => {
    const ids = (env.RECORDING_SERVERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    return ids.length && !ids.includes('*') ? new Set(ids) : null;
  })(),
  /**
   * Servidores com a Praça (ver plaza.ts), ids separados por vírgula. Vazio: só no Concord de testes (em todos
   * os servidores dele); na produção fica desligada até alguém pôr o id aqui.
   */
  plazaServers: (() => {
    const ids = (env.PLAZA_SERVERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    return ids.length ? new Set(ids) : null;
  })(),
  /**
   * Servidores com a sala de estudo (canal 'study', ver study.ts), ids separados por vírgula (`*` = todos). Vazio:
   * só no Concord de testes; na produção fica desligada até alguém pôr o id aqui.
   */
  studyServers: (() => {
    const ids = (env.STUDY_SERVERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    return ids.length ? new Set(ids) : null;
  })(),
  // quem entra no portal da equipe (/admin): nomes de usuário separados por vírgula. Vazio desliga o portal.
  /** Mecenato de cortesia por nome de usuário (além do que a equipe libera no portal /admin) */
  mecenatoCourtesy: new Set(
    (env.MECENATO_COURTESY ?? '')
      .split(',')
      .map((u) => u.trim().replace(/^@/, '').toLowerCase())
      .filter(Boolean),
  ),
  // Chave de serviço da equipe (ver serviceApi.ts): um agente de IA lê feedbacks, números do painel e da VPS sem
  // ser uma pessoa logada. Aqui vai só o SHA-256 (hex) da chave; a chave mesmo fica com o agente. Vazio: a API não existe.
  serviceApiTokenSha256: (env.SERVICE_API_TOKEN_SHA256 ?? '').trim().toLowerCase(),
  adminUsers: new Set(
    (env.ADMIN_USERS ?? '')
      .split(',')
      .map((u) => u.trim().replace(/^@/, '').toLowerCase())
      .filter(Boolean),
  ),
  // Concord de testes (homologação, ver deploy/STAGING.md): fora dos buscadores e só entra quem está na lista
  // (STAGING_USERS, nomes de usuário separados por vírgula) ou é da equipe (ADMIN_USERS).
  staging: env.STAGING === 'true',
  stagingUsers: new Set(
    (env.STAGING_USERS ?? '')
      .split(',')
      .map((u) => u.trim().replace(/^@/, '').toLowerCase())
      .filter(Boolean),
  ),
  // Dupla antiga de Mecenas ("quem>sobre-quem", por nome de usuário). Não dá mais poderes: no primeiro início
  // vira um convite de renovação de contrato para as duas pessoas (ver contracts.ts#migrateLegacyPair).
  mecenas: (() => {
    const [holder, target] = (env.MECENAS ?? '').split('>').map((u) => u.trim().replace(/^@/, '').toLowerCase());
    return holder && target ? { holder, target } : null;
  })(),
  // biblioteca da Steam na página do perfil (ver integrations.ts). Sem chave, a vitrine some.
  steamApiKey: (env.STEAM_API_KEY ?? '').trim(),
  // diagnósticos enviados ficam ao lado do banco, fora de /uploads (que é público)
  diagnosticsDir: env.DIAGNOSTICS_DIR ?? '',
  // provas das denúncias (imagens da transmissão, cópia dos anexos): ao lado do banco, fora de /uploads (público)
  reportsDir: env.REPORTS_DIR ?? '',
  // espaço de cada servidor (ver storage.ts): cota padrão e por quanto tempo anexos e clipes ficam guardados
  storage: {
    quotaMb: Math.max(1, Number(env.STORAGE_QUOTA_MB ?? 1024)),
    retentionDays: Math.max(7, Number(env.STORAGE_RETENTION_DAYS ?? 90)),
    // de quanto em quanto tempo o ciclo passa (os testes usam pouco)
    sweepMs: Math.max(200, Number(env.STORAGE_SWEEP_MS ?? 60 * 60_000)),
  },
  // backup diário do banco (ver backup.ts): quantos dias guardar (0 desliga) e a partir de que hora (UTC)
  backup: {
    dir: env.BACKUP_DIR ?? '',
    keep: Number(env.BACKUP_KEEP ?? 7),
    hourUtc: Number(env.BACKUP_HOUR_UTC ?? 6),
    // cópia fora da VPS (ver offsite.ts), num bucket compatível com S3. Ex. do R2: https://<conta>.r2.cloudflarestorage.com
    s3: {
      endpoint: (env.BACKUP_S3_ENDPOINT ?? '').trim(),
      bucket: (env.BACKUP_S3_BUCKET ?? '').trim(),
      region: (env.BACKUP_S3_REGION ?? '').trim() || 'auto',
      prefix: (env.BACKUP_S3_PREFIX ?? 'db/').trim(),
      accessKey: (env.BACKUP_S3_ACCESS_KEY ?? '').trim(),
      secret: (env.BACKUP_S3_SECRET ?? '').trim(),
    },
  },
  // métricas do Prometheus (0 desliga). Só dentro da VPS por padrão.
  metricsPort: Number(env.METRICS_PORT ?? 9464),
  metricsHost: env.METRICS_HOST ?? '127.0.0.1',
  // requisição, evento do socket ou consulta acima disto (ms) vai para o log como "[lento]"
  slowMs: Number(env.SLOW_MS ?? 100),
  // apoio voluntário por Pix (ver support.ts). Sem token, o botão de apoiar some do app.
  // PAYMENTS_FAKE=true (só fora de produção): QR de teste e botão "simular pagamento", sem dinheiro de verdade.
  payments: {
    mpAccessToken: (env.MP_ACCESS_TOKEN ?? '').trim(),
    // "assinatura secreta" do webhook, no painel do Mercado Pago (Suas integrações → Webhooks)
    mpWebhookSecret: (env.MP_WEBHOOK_SECRET ?? '').trim(),
    fake: env.PAYMENTS_FAKE === 'true' && env.NODE_ENV !== 'production',
  },
  livekit: {
    // URL que o navegador usa. Vazio = mesmo domínio do app em /livekit (via proxy reverso).
    publicUrl: env.LIVEKIT_PUBLIC_URL ?? '',
    // URL que o backend usa para a API administrativa do LiveKit.
    apiUrl: env.LIVEKIT_API_URL ?? 'http://localhost:7880',
    apiKey: env.LIVEKIT_API_KEY ?? 'devkey',
    apiSecret: env.LIVEKIT_API_SECRET ?? 'secret',
  },
};

// por padrão os uploads ficam ao lado do banco (no Docker: /data/uploads)
if (!config.uploadsDir) config.uploadsDir = join(dirname(config.dbPath), 'uploads');
if (!config.downloadsDir) config.downloadsDir = join(dirname(config.dbPath), 'downloads');
if (!config.diagnosticsDir) config.diagnosticsDir = join(dirname(config.dbPath), 'diagnostics');
if (!config.reportsDir) config.reportsDir = join(dirname(config.dbPath), 'reports');
if (!config.backup.dir) config.backup.dir = join(dirname(config.dbPath), 'backups');

// com os segredos de exemplo, qualquer um forja sessões (JWT) ou entradas nas salas de voz (LiveKit): em produção
// o servidor nem sobe assim
if (env.NODE_ENV === 'production') {
  const missing = [
    config.jwtSecret === 'dev-secret-troque-isto' && 'JWT_SECRET',
    config.livekit.apiSecret === 'secret' && 'LIVEKIT_API_SECRET',
  ].filter(Boolean);
  if (missing.length) throw new Error(`Defina ${missing.join(' e ')} com valores aleatórios (veja deploy/setup.sh).`);
}
