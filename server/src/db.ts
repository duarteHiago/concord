import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { emailKey } from '../../shared/email.ts';
import { config } from './config.ts';

mkdirSync(dirname(config.dbPath), { recursive: true });

const db = new DatabaseSync(config.dbPath);

/** Texto "dobrado" para comparar: sem acento e em minúsculas ("Épico" e "epico" viram "epico"). Ver fold() no SQL. */
export const foldText = (s: string) => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
// fold(texto) no SQL: a busca de mensagens compara o texto dobrado (o LIKE do SQLite só ignora maiúsculas sem acento)
db.function('fold', { deterministic: true }, (s) => (typeof s === 'string' ? foldText(s) : s));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  -- o CLI (cli.ts) abre o mesmo banco com o servidor rodando: espera a vez em vez de falhar com "database is locked"
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar_color TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id),
    icon_color TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT,
    permissions INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0,
    hoist INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS members (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nickname TEXT,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS member_roles (
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    PRIMARY KEY (server_id, user_id, role_id),
    FOREIGN KEY (server_id, user_id) REFERENCES members(server_id, user_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('text', 'voice', 'forum', 'study')),
    topic TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    user_limit INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS channel_overwrites (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    allow INTEGER NOT NULL DEFAULT 0,
    deny INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (channel_id, role_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    edited_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, created_at);

  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    uses INTEGER NOT NULL DEFAULT 0,
    max_uses INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_at INTEGER NOT NULL
  );
`);

// ---- Migrações (bancos criados em versões anteriores) ----

function addColumn(table: string, column: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

addColumn('users', 'avatar_url', 'TEXT');
addColumn('users', 'banner_color', 'TEXT');
addColumn('users', 'bio', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'settings', "TEXT NOT NULL DEFAULT '{}'");
addColumn('servers', 'icon_url', 'TEXT');
addColumn('users', 'recovery_hash', 'TEXT');
addColumn('users', 'banner_url', 'TEXT');
addColumn('users', 'is_bot', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'bot_owner_id', 'TEXT');
addColumn('users', 'bot_token_hash', 'TEXT');
addColumn('messages', 'kind', "TEXT NOT NULL DEFAULT 'text'");
addColumn('messages', 'data', 'TEXT');
addColumn('users', 'profile_style', "TEXT NOT NULL DEFAULT '{}'");
// login com Google: só o identificador da conta (sub)
addColumn('users', 'google_sub', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_sub) WHERE google_sub IS NOT NULL');
// login com Discord: só o id da conta do Discord (uma conta do Discord entra em uma conta do Concord só)
addColumn('users', 'discord_id', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_discord ON users(discord_id) WHERE discord_id IS NOT NULL');
// servidor trazido do Discord: o mapa "cargo do Discord → cargo daqui", para quem chega entrando com o Discord
// receber os cargos que tinha lá (até roles_until). Cargo que manda no servidor (auto = 0) espera o dono confirmar.
db.exec(`
  CREATE TABLE IF NOT EXISTS discord_imports (
    server_id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
    guild_id TEXT NOT NULL,
    imported_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    roles_until INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_discord_imports_guild ON discord_imports(guild_id);
  CREATE TABLE IF NOT EXISTS discord_role_map (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    discord_role_id TEXT NOT NULL,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    auto INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (server_id, discord_role_id)
  );
  -- o bot do importador fica no servidor do Discord só até postar o aviso (ou até leave_at): sai mesmo depois de um reinício
  CREATE TABLE IF NOT EXISTS discord_bot_stays (
    guild_id TEXT PRIMARY KEY,
    leave_at INTEGER NOT NULL
  );
  -- quem chegou do Discord (entrou com o Discord e era membro do servidor de lá): "X de Y já chegaram" e o selo
  CREATE TABLE IF NOT EXISTS discord_arrivals (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    PRIMARY KEY (server_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS discord_role_requests (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, user_id, role_id)
  );
`);
// quantos membros o servidor tinha no Discord quando foi trazido (o "Y" de "X de Y já chegaram")
addColumn('discord_imports', 'member_count', 'INTEGER');
// quem é dono do servidor no Discord, e se foi ele quem trouxe (a cópia do dono não deixa outra ser montada)
addColumn('discord_imports', 'guild_owner_id', 'TEXT');
addColumn('discord_imports', 'by_guild_owner', 'INTEGER NOT NULL DEFAULT 0');
// cada conta do Discord traz cargos uma vez por servidor (trocar de conta do Concord não repete)
addColumn('discord_arrivals', 'discord_id', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_discord_arrivals_discord ON discord_arrivals(server_id, discord_id)');
// selo de verificado: só quem tem Administrador no servidor configurado como autoridade da instância
// (AUTHORITY_SERVER_ID) concede isso, em qualquer servidor ou pessoa — ver access.ts#isInstanceAuthority
addColumn('users', 'verified', 'INTEGER NOT NULL DEFAULT 0');
addColumn('servers', 'verified', 'INTEGER NOT NULL DEFAULT 0');
// servidor público: aparece em "Descobrir" e qualquer um entra sem convite (quem gerencia liga), com uma descrição curta
addColumn('servers', 'public', 'INTEGER NOT NULL DEFAULT 0');
addColumn('servers', 'description', "TEXT NOT NULL DEFAULT ''");
// Sala AFK (ver realtime.ts#sweepAfk): quem fica parado numa call por afk_timeout minutos vai para ela, sem microfone.
// Opcional: sem sala, ninguém é movido.
addColumn('servers', 'afk_channel_id', 'TEXT');
addColumn('servers', 'afk_timeout', 'INTEGER NOT NULL DEFAULT 15');
// anexos das mensagens (lista em JSON) e os arquivos enviados, ainda sem mensagem ou já anexados
addColumn('messages', 'attachments', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    uploader_id TEXT NOT NULL,
    url TEXT NOT NULL,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    image INTEGER NOT NULL DEFAULT 0,
    message_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);
`);
// e-mail de recuperação (opcional): só entra aqui depois de confirmado pelo link
addColumn('users', 'email', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL');
// sobe a cada troca de senha: tokens de login antigos (outros aparelhos, quem roubou a senha) param de valer
addColumn('users', 'token_version', 'INTEGER NOT NULL DEFAULT 0');
// verificação em duas etapas (ver twoFactor.ts): o segredo fica cifrado; os códigos de backup, só o hash
addColumn('users', 'totp_secret', 'TEXT');
addColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'totp_last_step', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'totp_backup', 'TEXT');
// resposta a uma mensagem (do mesmo canal / da mesma conversa). Sem chave estrangeira: se a original for
// apagada, a resposta continua e mostra "mensagem apagada". A das DMs fica lá embaixo, junto dos anexos
addColumn('messages', 'reply_to', 'TEXT');
// quantos passos de 30 s o relógio do celular da pessoa está adiantado (+) ou atrasado (-); ver twoFactor.ts
addColumn('users', 'totp_drift', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE TABLE IF NOT EXISTS email_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    email TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS sounds (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sounds_server ON sounds(server_id);

  -- conversas privadas (DMs): uma por par de usuários, user_a < user_b
  CREATE TABLE IF NOT EXISTS dm_channels (
    id TEXT PRIMARY KEY,
    user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_message_at INTEGER NOT NULL,
    UNIQUE (user_a, user_b)
  );
  CREATE TABLE IF NOT EXISTS dm_messages (
    id TEXT PRIMARY KEY,
    dm_id TEXT NOT NULL REFERENCES dm_channels(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text',
    data TEXT,
    created_at INTEGER NOT NULL,
    edited_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_dm_messages ON dm_messages(dm_id, created_at);
  CREATE TABLE IF NOT EXISTS dm_reads (
    dm_id TEXT NOT NULL REFERENCES dm_channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_at INTEGER NOT NULL,
    PRIMARY KEY (dm_id, user_id)
  );
  -- stickers enviados pela galera do servidor
  CREATE TABLE IF NOT EXISTS custom_stickers (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_custom_stickers ON custom_stickers(server_id);
  -- figurinhas do chat (packs importados do WhatsApp etc.): o pack é de quem importou e fica na
  -- biblioteca de cada pessoa que o salvou; salvar o pack de alguém não copia arquivo nenhum
  CREATE TABLE IF NOT EXISTS sticker_packs (
    id TEXT PRIMARY KEY,
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pack_stickers (
    id TEXT PRIMARY KEY,
    pack_id TEXT NOT NULL REFERENCES sticker_packs(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    position INTEGER NOT NULL,
    -- já foi mandada em alguma conversa: o arquivo fica mesmo se o pack for apagado
    used INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pack_stickers ON pack_stickers(pack_id, position);
  CREATE TABLE IF NOT EXISTS user_sticker_packs (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pack_id TEXT NOT NULL REFERENCES sticker_packs(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, pack_id)
  );
  -- stickers colados no palco das salas de voz (todo mundo vê)
  CREATE TABLE IF NOT EXISTS placed_stickers (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    sticker TEXT NOT NULL,
    finish TEXT NOT NULL DEFAULT 'gloss',
    x REAL NOT NULL,
    y REAL NOT NULL,
    rot REAL NOT NULL DEFAULT 0,
    scale REAL NOT NULL DEFAULT 1,
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_placed_stickers ON placed_stickers(channel_id, created_at);
  -- patches criados pela galera e compartilhados no servidor
  CREATE TABLE IF NOT EXISTS server_patches (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    creator_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_server_patches ON server_patches(server_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_bot_token ON users(bot_token_hash) WHERE bot_token_hash IS NOT NULL;
`);

// Canais de fórum: bancos antigos têm o CHECK de channels.type só com 'text' e 'voice'. O SQLite não altera
// um CHECK, então a tabela é recriada com as mesmas colunas (as chaves estrangeiras apontam pelo nome).
const channelsSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'channels'").get() as { sql: string }).sql;
if (!channelsSql.includes("'forum'")) {
  const cols = (db.prepare('PRAGMA table_info(channels)').all() as { name: string }[]).map((c) => c.name).join(', ');
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(channelsSql.replace(/CREATE TABLE "?channels"?/, 'CREATE TABLE channels_new').replace("IN ('text', 'voice')", "IN ('text', 'voice', 'forum')"));
    db.exec(`INSERT INTO channels_new (${cols}) SELECT ${cols} FROM channels`);
    db.exec('DROP TABLE channels');
    db.exec('ALTER TABLE channels_new RENAME TO channels');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

// Salas de estudo (ver study.ts): mesma ideia, o CHECK ganha 'study'.
const channelsSql2 = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'channels'").get() as { sql: string }).sql;
if (!channelsSql2.includes("'study'")) {
  const next = channelsSql2.replace(/CREATE TABLE "?channels"?/, 'CREATE TABLE channels_new').replace("IN ('text', 'voice', 'forum')", "IN ('text', 'voice', 'forum', 'study')");
  if (!next.includes("'study'")) {
    console.warn('[db] CHECK de channels.type num formato inesperado: salas de estudo não podem ser criadas');
  } else {
    const cols = (db.prepare('PRAGMA table_info(channels)').all() as { name: string }[]).map((c) => c.name).join(', ');
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN');
      db.exec(next);
      db.exec(`INSERT INTO channels_new (${cols}) SELECT ${cols} FROM channels`);
      db.exec('DROP TABLE channels');
      db.exec('ALTER TABLE channels_new RENAME TO channels');
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS study_rooms (
    channel_id TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
    subjects TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS study_tables (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    name TEXT NOT NULL,
    subject_id TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_tables_channel ON study_tables(channel_id);
  CREATE TABLE IF NOT EXISTS study_items (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    subject_id TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    scene TEXT NOT NULL DEFAULT '[]',
    thumb TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_study_items_channel ON study_items(channel_id, updated_at);
  CREATE TABLE IF NOT EXISTS study_files (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES study_items(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    file_key TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    uploader_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_study_files_key ON study_files(item_id, file_key);
  CREATE TABLE IF NOT EXISTS study_notebooks (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    title TEXT NOT NULL,
    cover TEXT NOT NULL DEFAULT '{}',
    slots TEXT NOT NULL DEFAULT '[]',
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_notebooks_channel ON study_notebooks(channel_id, updated_at);
  CREATE INDEX IF NOT EXISTS idx_study_files_server ON study_files(server_id);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS forum_posts (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tag TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'aberto',
    pinned INTEGER NOT NULL DEFAULT 0,
    locked INTEGER NOT NULL DEFAULT 0,
    vote_count INTEGER NOT NULL DEFAULT 0,
    reply_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    edited_at INTEGER,
    last_activity_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_forum_posts ON forum_posts(channel_id, last_activity_at);
  CREATE TABLE IF NOT EXISTS forum_replies (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    edited_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_forum_replies ON forum_replies(post_id, created_at);
  CREATE TABLE IF NOT EXISTS forum_votes (
    post_id TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (post_id, user_id)
  );
`);

// Categorias de canais: só organizam a barra lateral (as permissões continuam em cada canal).
// Apagar a categoria não apaga os canais: eles voltam para fora de qualquer categoria.
db.exec(`
  CREATE TABLE IF NOT EXISTS channel_categories (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_channel_categories ON channel_categories(server_id, position);
`);
addColumn('channels', 'category_id', 'TEXT REFERENCES channel_categories(id) ON DELETE SET NULL');
// sala de voz em modo apresentação (palco): só quem modera e quem foi chamado ao palco fala (ver realtime.ts)
addColumn('channels', 'stage', 'INTEGER NOT NULL DEFAULT 0');
// sala de estudo: a lousa aberta numa mesa (item da estante)
addColumn('study_tables', 'item_id', 'TEXT');
addColumn('study_tables', 'tabs', 'TEXT');
addColumn('study_tables', 'opened_at', 'INTEGER');
// lousa pessoal de quem está na biblioteca (fora da estante); shared = a galera pode ver
addColumn('study_items', 'personal', 'INTEGER NOT NULL DEFAULT 0');
addColumn('study_items', 'shared', 'INTEGER NOT NULL DEFAULT 0');
addColumn('study_items', 'pages', 'INTEGER');
// quem desenha na lousa: 'all' (quem usa a biblioteca), 'table' (quem está numa mesa com ela aberta) ou 'owner'
addColumn('study_items', 'edit_mode', "TEXT NOT NULL DEFAULT 'all'");
// caderno fechado: só quem criou (e a moderação) cola, legenda e tira
addColumn('study_notebooks', 'locked', 'INTEGER NOT NULL DEFAULT 0');
// lixeira da biblioteca: o item apagado fica 7 dias aqui (a linha e os arquivos, como estavam) e pode voltar
db.exec(`
  CREATE TABLE IF NOT EXISTS study_trash (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    item TEXT NOT NULL,
    files TEXT NOT NULL,
    deleted_by TEXT NOT NULL,
    deleted_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_study_trash_channel ON study_trash(channel_id, deleted_at);
`);

// Webhooks de entrada (ver webhooks.ts): outro app manda mensagem num canal por um endereço secreto.
// Cada webhook tem uma conta escondida que assina as mensagens (is_webhook = 1): não entra em servidor,
// não faz login e continua existindo quando o webhook é apagado, para as mensagens dele não sumirem.
// O webhook é de quem criou: some quando a conta dela some, e quando ela sai do servidor (ver removeMember).
db.exec(`
  CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_webhooks_channel ON webhooks(channel_id);
`);
addColumn('users', 'is_webhook', 'INTEGER NOT NULL DEFAULT 0');

// Push no celular (ver push.ts): um aparelho por linha, com o endereço do serviço de push e as chaves.
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_ok_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
`);

// Threads (ver threads.ts): uma resposta numa thread é uma mensagem comum do canal com `thread_id` = a mensagem que
// abriu a thread. Ela não aparece na lista do canal (só dentro da thread), a não ser com `also_channel` ("também
// enviar para o canal"). Apagar a mensagem que abriu a thread leva as respostas junto.
addColumn('messages', 'thread_id', 'TEXT REFERENCES messages(id) ON DELETE CASCADE');
addColumn('messages', 'also_channel', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);
  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    reply_count INTEGER NOT NULL DEFAULT 0,
    last_reply_at INTEGER,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_threads_channel ON threads(channel_id, last_reply_at);
  CREATE TABLE IF NOT EXISTS thread_followers (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    following INTEGER NOT NULL DEFAULT 1,
    last_read_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (thread_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_thread_followers_user ON thread_followers(user_id, following);
`);

// Notificações (ver unreads.ts): até onde cada pessoa leu cada canal (o que sincroniza entre aparelhos), as menções
// que ela ainda não viu (o contador vermelho) e o nível de aviso que ela escolheu por servidor ou canal.
db.exec(`
  CREATE TABLE IF NOT EXISTS channel_reads (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    last_read_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, channel_id)
  );
  CREATE TABLE IF NOT EXISTS mentions (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_mentions_user ON mentions(user_id, channel_id, created_at);
  -- antispam do servidor e quarentena (ver antispam.ts)
  CREATE TABLE IF NOT EXISTS antispam_settings (
    server_id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 1,
    sensitivity TEXT NOT NULL DEFAULT 'normal' CHECK (sensitivity IN ('low', 'normal', 'high')),
    quarantine_minutes INTEGER NOT NULL DEFAULT 0,
    exempt_role_ids TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS quarantine (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    until INTEGER,
    PRIMARY KEY (server_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS notify_levels (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_id TEXT NOT NULL,
    level TEXT CHECK (level IN ('all', 'mentions', 'none')),
    muted_until INTEGER,
    PRIMARY KEY (user_id, target_id)
  );
`);

// Patches de presente: quem criou o patch gera um link; cada pessoa resgata uma vez.
db.exec(`
  CREATE TABLE IF NOT EXISTS patch_drops (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    patch TEXT NOT NULL,
    max_uses INTEGER NOT NULL DEFAULT 0,
    uses INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS patch_claims (
    drop_id TEXT NOT NULL REFERENCES patch_drops(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    claimed_at INTEGER NOT NULL,
    PRIMARY KEY (drop_id, user_id)
  );
`);
// o link sai em nome de um servidor (quem cria precisa ser admin dele)
addColumn('patch_drops', 'server_id', 'TEXT REFERENCES servers(id) ON DELETE SET NULL');

// Apoio voluntário por Pix (ver support.ts). O total apoiado decide o acabamento do patch de apoiador.
db.exec(`
  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    provider_id TEXT,
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    qr_code TEXT,
    qr_base64 TEXT,
    expires_at INTEGER NOT NULL,
    checked_at INTEGER,
    created_at INTEGER NOT NULL,
    paid_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_provider ON payments(provider, provider_id) WHERE provider_id IS NOT NULL;
`);
addColumn('users', 'support_total_cents', 'INTEGER NOT NULL DEFAULT 0');
// o Pix também cobra a multa de rescisão dos contratos de Mecenato: essa não soma no total de apoio
addColumn('payments', 'kind', "TEXT NOT NULL DEFAULT 'support'");
addColumn('payments', 'fine_id', 'TEXT');

// Contratos de Mecenato (ver contracts.ts). Sem chave estrangeira para users nas tabelas de histórico: a
// auditoria fica mesmo que a conta suma. contract_locks garante um contrato (ou convite) por pessoa: a chave
// primária recusa o segundo, mesmo que dois pedidos cheguem juntos.
db.exec(`
  CREATE TABLE IF NOT EXISTS contracts (
    id TEXT PRIMARY KEY,
    creator_id TEXT NOT NULL,
    invitee_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'ended')),
    duration_ms INTEGER NOT NULL,
    cooldown_ms INTEGER NOT NULL,
    tie_clause INTEGER NOT NULL DEFAULT 0,
    renewal INTEGER NOT NULL DEFAULT 0,
    creator_accepted_at INTEGER,
    invitee_accepted_at INTEGER,
    leader_id TEXT,
    created_at INTEGER NOT NULL,
    invite_expires_at INTEGER NOT NULL,
    started_at INTEGER,
    ends_at INTEGER,
    ended_at INTEGER,
    end_reason TEXT,
    ended_by TEXT,
    end_note TEXT,
    review TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status, ends_at);
  CREATE INDEX IF NOT EXISTS idx_contracts_creator ON contracts(creator_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_contracts_invitee ON contracts(invitee_id, created_at);
  CREATE TABLE IF NOT EXISTS contract_locks (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS user_shields (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance_ms INTEGER NOT NULL,
    active_since INTEGER,
    depleted_at INTEGER,
    cooldown_until INTEGER
  );
  CREATE TABLE IF NOT EXISTS contract_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id TEXT,
    user_id TEXT,
    actor_id TEXT,
    type TEXT NOT NULL,
    data TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_contract_events_contract ON contract_events(contract_id, id);
  CREATE INDEX IF NOT EXISTS idx_contract_events_user ON contract_events(user_id, id);
  CREATE TABLE IF NOT EXISTS contract_fines (
    id TEXT PRIMARY KEY,
    contract_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    base_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'waived', 'cancelled')),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolved_by TEXT,
    note TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_contract_fines_user ON contract_fines(user_id, status);
  CREATE TABLE IF NOT EXISTS contract_avatars (
    contract_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    original_url TEXT,
    current_url TEXT,
    PRIMARY KEY (contract_id, user_id)
  );
`);
// a foto do Mecenas aparece e some sozinha (ver flipAvatars em contracts.ts): qual está no perfil agora, e até quando
addColumn('contract_avatars', 'showing', 'INTEGER NOT NULL DEFAULT 1');
addColumn('contract_avatars', 'next_flip_at', 'INTEGER');

// página do perfil: conta da Steam (SteamID64, confirmada pelo login da Steam; ver integrations.ts)
addColumn('users', 'steam_id', 'TEXT');

// E-mail obrigatório (ver shared/email.ts): a caixa de entrada "de verdade" por trás do endereço, para valer um
// e-mail por conta mesmo com pontos e "+algo" no Gmail. Contas antigas ganham a chave aqui, uma vez.
addColumn('users', 'email_key', 'TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_users_email_key ON users(email_key)');
for (const u of db.prepare('SELECT id, email FROM users WHERE email IS NOT NULL AND email_key IS NULL').all() as { id: string; email: string }[]) {
  db.prepare('UPDATE users SET email_key = ? WHERE id = ?').run(emailKey(u.email), u.id);
}
// Cadastro com e-mail: a conta só nasce quando a pessoa digita o código que chegou na caixa de entrada.
db.exec(`
  CREATE TABLE IF NOT EXISTS pending_signups (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    email TEXT NOT NULL,
    email_key TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    sends INTEGER NOT NULL DEFAULT 1,
    last_sent_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pending_signups_email ON pending_signups(email_key);
`);
// Conta suspensa pela equipe (portal /admin): não entra, e as sessões abertas caem.
addColumn('users', 'banned_at', 'INTEGER');
addColumn('users', 'ban_reason', 'TEXT');
addColumn('users', 'banned_by', 'TEXT');
// O que a equipe fez no portal (suspender, reativar, apagar), com o motivo. Fica mesmo que a conta seja apagada.
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    target_username TEXT NOT NULL,
    action TEXT NOT NULL,
    reason TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_admin_actions_target ON admin_actions(target_id, id);
`);
// o Last.fm saiu do perfil: apaga o usuário que alguém tenha salvo
if ((db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).some((c) => c.name === 'lastfm_user')) {
  db.exec('ALTER TABLE users DROP COLUMN lastfm_user');
}

// Links curtos do Spotify (spotify.link/...) já conferidos: para onde levam, se for Jam (ver api.ts). Serve
// para o chat mostrar o cartão da Jam mesmo depois que ela acabou, sem abrir o link de novo toda vez.
db.exec(`
  CREATE TABLE IF NOT EXISTS jam_links (
    short_url TEXT PRIMARY KEY,
    jam_url TEXT,
    checked_at INTEGER NOT NULL
  );
`);

// Custos mensais da instalação (servidor, domínio...), cadastrados no portal da equipe (ver costs.ts).
db.exec(`
  CREATE TABLE IF NOT EXISTS costs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    due_day INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);
// custo que não vem todo mês (Cloudflare anual...): cobra no start_month ('AAAA-MM') e depois a cada every_months.
// start_month vazio é o mês em que o custo foi cadastrado.
addColumn('costs', 'every_months', 'INTEGER NOT NULL DEFAULT 1');
addColumn('costs', 'start_month', 'TEXT');

// Diagnósticos que as pessoas mandam do app (ver diagnostics.ts). O arquivo em si fica fora do banco,
// compactado, numa pasta que não é servida para fora; aqui fica só o resumo para a lista do portal.
db.exec(`
  CREATE TABLE IF NOT EXISTS diagnostics (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    samples INTEGER NOT NULL,
    markers INTEGER NOT NULL,
    mode TEXT,
    client_commit TEXT,
    user_agent TEXT,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_diagnostics_created ON diagnostics(created_at);
`);

// (depois do CREATE TABLE de dm_messages: num banco novo a tabela ainda não existe lá em cima)
addColumn('dm_messages', 'attachments', 'TEXT');
addColumn('dm_messages', 'reply_to', 'TEXT');
// Mecenato de cortesia: a equipe libera contratos para testers sem apoio por Pix (ver contracts.ts)
addColumn('users', 'mecenato_courtesy', 'INTEGER NOT NULL DEFAULT 0');
addColumn('contracts', 'courtesy', 'INTEGER NOT NULL DEFAULT 0');
// Data de nascimento informada pela pessoa ("AAAA-MM-DD", ver shared/age.ts). Só a data: nada de documento ou foto.
addColumn('users', 'birth_date', 'TEXT');
addColumn('pending_signups', 'birth_date', 'TEXT');
// Servidor baixinho (ver kids.ts): só adolescentes de 13 a 17, sem câmera
addColumn('servers', 'kids', 'INTEGER NOT NULL DEFAULT 0');
// Responsável de quem tem menos de 16 (só o e-mail, ver kids.ts): o link do e-mail confirma ou retira a autorização
addColumn('users', 'guardian_email', 'TEXT');
addColumn('users', 'guardian_requested_at', 'INTEGER');
addColumn('users', 'guardian_confirmed_at', 'INTEGER');
// Espaço do servidor (ver storage.ts): cota dada pela equipe (null = a padrão) e prazo escolhido pelo dono (null = o padrão)
addColumn('servers', 'storage_quota', 'INTEGER');
addColumn('servers', 'retention_days', 'INTEGER');
// servidores onde os poderes do Mecenas valem (lista de ids em JSON, escolhida por quem propõe). Vazio nos
// contratos de antes desta regra: valem em todos os servidores em comum (menos o oficial, ver contracts.ts#inScope)
addColumn('contracts', 'servers', 'TEXT');
// amigos e bloqueios (ver friends.ts): uma linha por lado da relação
db.exec(`
  CREATE TABLE IF NOT EXISTS relationships (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    other_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, other_id)
  );
  CREATE INDEX IF NOT EXISTS idx_relationships_other ON relationships(other_id);
`);
// limites de segurança (senha errada, 2FA, cadastro...) que não podem zerar a cada deploy: ver recovery.ts#limiter.
// A chave vai com hash (nenhum usuário, e-mail ou rede em texto) e cada linha some quando sai da janela
db.exec(`
  CREATE TABLE IF NOT EXISTS rate_events (
    bucket TEXT NOT NULL,
    key TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rate_events ON rate_events(bucket, key, at);
  -- quem os limites barraram (ver blocks.ts): 7 dias, só para o comando concord da VPS
  CREATE TABLE IF NOT EXISTS ip_blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    ip TEXT,
    user_id TEXT,
    count INTEGER NOT NULL DEFAULT 1,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    until INTEGER NOT NULL,
    released_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_ip_blocks_last ON ip_blocks(last_at);
`);
// sessões (aparelhos conectados, ver http.ts#signToken): apagar a linha derruba o token daquele aparelho na hora.
// version = token_version do usuário quando a sessão nasceu (trocar a senha derruba todas)
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);
// quando a pessoa provou quem é para abrir a sessão (ver signToken em http.ts)
addColumn('sessions', 'auth_at', 'INTEGER');
db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
// Uma vez só, no primeiro deploy depois do lançamento das notificações (#199): tudo que já existia conta como lido.
// Sem isso, canal que a pessoa nunca abriu contava desde a entrada no servidor e todo servidor acendia com o
// histórico inteiro como "novo". Daqui para a frente, servidor novo conta a partir da entrada, como antes.
if (!db.prepare("SELECT 1 FROM meta WHERE key = 'unreads_baseline'").get()) {
  const at = Date.now();
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT OR IGNORE INTO channel_reads (user_id, channel_id, last_read_at)
       SELECT m.user_id, c.id, ? FROM members m JOIN channels c ON c.server_id = m.server_id WHERE c.type != 'forum'`,
    ).run(at);
    db.prepare('UPDATE channel_reads SET last_read_at = MAX(last_read_at, ?)').run(at);
    db.prepare("INSERT INTO meta (key, value) VALUES ('unreads_baseline', ?)").run(String(at));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
// Denúncias (ver reports.ts). Só a equipe vê. O alvo fica sem chave estrangeira de propósito: apagar a conta não
// pode apagar a prova. As provas em si (texto da mensagem, imagens) ficam em `evidence` e na pasta reports/.
db.exec(`
  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    category TEXT NOT NULL,
    details TEXT,
    target_user_id TEXT NOT NULL,
    target_username TEXT NOT NULL,
    message_id TEXT,
    server_id TEXT,
    channel_id TEXT,
    evidence TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    outcome TEXT,
    note TEXT,
    resolved_by TEXT,
    resolved_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_user_id, created_at);
`);
// Banidos de um servidor: saem e não voltam por convite enquanto o ban existir.
db.exec(`
  CREATE TABLE IF NOT EXISTS server_bans (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT,
    banned_by TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_server_bans_user ON server_bans(user_id);
`);
// Fator de Confiança (ver trust.ts). A equipe pode corrigir o motivo ao confirmar uma denúncia (quem denunciou
// escolheu "abuso infantil", mas era spam): a nota usa o motivo confirmado.
addColumn('reports', 'confirmed_category', 'TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id, outcome)');
// Exigências mínimas (nível da conta e faixa de confiança) para entrar, falar e transmitir. channel_id '' = o
// servidor inteiro; num canal, vale a mais exigente das duas.
db.exec(`
  CREATE TABLE IF NOT EXISTS trust_rules (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL DEFAULT '',
    rules TEXT NOT NULL,
    updated_by TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, channel_id)
  );
`);
// Registro de auditoria de cada servidor (ver audit.ts): quem fez o quê (cargos, canais, expulsões, banimentos...).
// Sem chave estrangeira para users: a linha fica mesmo que a conta suma (o nome da época vai junto). Some com o
// servidor e depois de AUDIT_DAYS dias.
db.exec(`
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    actor_id TEXT,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    target_name TEXT,
    changes TEXT,
    reason TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_audit_server ON audit_log(server_id, id);
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
`);
// Feedback das pessoas para a equipe (ver feedback.ts): bug, sugestão, melhoria. Os prints ficam em arquivos,
// fora de /uploads; aqui só o texto, o contexto técnico e a situação.
db.exec(`
  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT '{}',
    images INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'novo',
    team_note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS feedback_user ON feedback(user_id);
`);
// Cada uso da chave de serviço (ver serviceApi.ts), para a equipe ver no portal o que o agente fez
db.exec(`
  CREATE TABLE IF NOT EXISTS service_api_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS service_api_log_at ON service_api_log(at);
`);
addColumn('service_api_log', 'actor', "TEXT NOT NULL DEFAULT 'chave'");
// Conector remoto (MCP) da equipe, com login OAuth (ver oauth.ts): os apps que se registraram (o claude.ai, o Claude
// Code...), os acessos que alguém da equipe aprovou e os códigos e tokens deles. Tokens e códigos só com hash.
db.exec(`
  CREATE TABLE IF NOT EXISTS oauth_clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_grants (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS oauth_codes (
    hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL,
    challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_tokens (
    hash TEXT PRIMARY KEY,
    grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS oauth_tokens_grant ON oauth_tokens(grant_id);
`);
// Quarto de cada pessoa na Praça (ver plaza.ts): chão, paredes e móveis, montados só pelo dono. É da pessoa, não do
// E-mails enviados por dia (em UTC, o dia do Brevo) e por tipo, para a equipe acompanhar o limite diário do plano
// de envio (ver mail.ts e /admin, aba E-mails). Só contagens: nenhum endereço fica guardado aqui.
db.exec(`
  CREATE TABLE IF NOT EXISTS mail_stats (
    day TEXT NOT NULL,
    kind TEXT NOT NULL,
    sent INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind)
  );
`);
// Portas do corredor dos quartos da Praça: cada pessoa do servidor tem a sua porta (slot), fixa. Quem sai, é expulso
// ou tem a conta apagada deixa a porta interditada (gone_at), para as outras não mudarem de lugar; quem volta recupera a
// mesma. Conta apagada: user_id vira NULL (a porta fica sem nome). Ver plaza.ts#doorsOf.
db.exec(`
  CREATE TABLE IF NOT EXISTS plaza_doors (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    user_id TEXT,
    gone_at INTEGER,
    PRIMARY KEY (server_id, slot)
  );
  CREATE INDEX IF NOT EXISTS plaza_doors_user ON plaza_doors (user_id);
`);
// servidor: o mesmo quarto em toda Praça. Sem linha, vale o padrão (shared/plaza.ts#defaultStyle('room')).
db.exec(`
  CREATE TABLE IF NOT EXISTS plaza_rooms (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);
// Praça do servidor (ver plaza.ts): chão, paredes e móveis de cada lugar (lobby e estabelecimento), montados
// por quem gerencia o servidor. Sem linha, vale o padrão (shared/plaza.ts#defaultStyle).
db.exec(`
  CREATE TABLE IF NOT EXISTS plaza_places (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    scene TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, scene)
  );
`);
// Clipes do servidor (ver highlights.ts): o recorte curto que alguém publicou do replay, com curtidas e
// comentários. O vídeo fica em /uploads/highlights; apagar o clipe apaga o arquivo.
db.exec(`
  CREATE TABLE IF NOT EXISTS highlights (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL,
    size INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    like_count INTEGER NOT NULL DEFAULT 0,
    comment_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_highlights_server ON highlights(server_id, created_at);
  CREATE TABLE IF NOT EXISTS highlight_likes (
    highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (highlight_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS highlight_comments (
    id TEXT PRIMARY KEY,
    highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_highlight_comments ON highlight_comments(highlight_id, created_at);
`);
const version = Number((db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as { value: string } | undefined)?.value ?? 1);
if (version < 2) {
  // v2: permissão "Alterar o próprio apelido" (1 << 14) passa a vir no @everyone
  db.exec(`UPDATE roles SET permissions = permissions | ${1 << 14} WHERE is_default = 1`);
}
if (version < 3) {
  // v3: mesa de sons liberada para todos; "mencionar todos" para quem já modera mensagens
  db.exec(`UPDATE roles SET permissions = permissions | ${1 << 16} WHERE is_default = 1`);
  db.exec(`UPDATE roles SET permissions = permissions | ${1 << 17} WHERE permissions & ${1 << 6}`);
}
if (version < 4) {
  // v4: a biblioteca ganha permissões próprias, herdadas das do chat que ela usava até aqui:
  // "Usar a biblioteca" (1 << 21) de "Enviar mensagens" (1 << 1), "Moderar a biblioteca" (1 << 22) de
  // "Gerenciar mensagens" (1 << 6). Nos cargos e nas sobrescritas de canal (permitir e negar).
  for (const [from, to] of [
    [1 << 1, 1 << 21],
    [1 << 6, 1 << 22],
  ]) {
    db.exec(`UPDATE roles SET permissions = permissions | ${to} WHERE permissions & ${from}`);
    db.exec(`UPDATE channel_overwrites SET allow = allow | ${to} WHERE allow & ${from}`);
    db.exec(`UPDATE channel_overwrites SET deny = deny | ${to} WHERE deny & ${from}`);
  }
}
db.prepare("INSERT INTO meta (key, value) VALUES ('schema', '4') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run();

const cache = new Map<string, StatementSync>();
function stmt(sql: string): StatementSync {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

// O SQLite aqui é síncrono: enquanto uma consulta roda, o app inteiro espera. O metrics.ts liga este
// observador para medir quanto cada consulta segura o servidor (painel de gargalos).
let onQuery: ((sql: string, seconds: number) => void) | undefined;
export function observeQueries(fn: (sql: string, seconds: number) => void) {
  onQuery = fn;
}

function timed<T>(sql: string, fn: () => T): T {
  if (!onQuery) return fn();
  const start = performance.now();
  try {
    return fn();
  } finally {
    onQuery(sql, (performance.now() - start) / 1000);
  }
}

export function get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
  return timed(sql, () => stmt(sql).get(...params) as T | undefined);
}

export function all<T>(sql: string, ...params: SQLInputValue[]): T[] {
  return timed(sql, () => stmt(sql).all(...params) as T[]);
}

export function run(sql: string, ...params: SQLInputValue[]) {
  return timed(sql, () => stmt(sql).run(...params));
}

let txDepth = 0;

/** Transação. Chamada dentro de outra, só roda junto (o SQLite não aceita BEGIN dentro de BEGIN). */
export function tx<T>(fn: () => T): T {
  if (txDepth > 0) return fn();
  db.exec('BEGIN');
  txDepth++;
  try {
    const result = fn();
    // no COMMIT o SQLite grava no disco: é onde um disco lento aparece
    timed('COMMIT', () => db.exec('COMMIT'));
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    txDepth--;
  }
}

// ---- Tipos das linhas ----

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  avatar_color: string;
  avatar_url: string | null;
  banner_color: string | null;
  bio: string;
  settings: string;
  recovery_hash: string | null;
  banner_url: string | null;
  is_bot: number;
  /** conta que assina as mensagens de um webhook (ver webhooks.ts) */
  is_webhook?: number;
  bot_owner_id: string | null;
  bot_token_hash: string | null;
  profile_style: string;
  google_sub?: string | null;
  discord_id?: string | null;
  verified: number;
  email?: string | null;
  token_version?: number;
  totp_secret?: string | null;
  totp_enabled?: number;
  totp_last_step?: number;
  totp_backup?: string | null;
  totp_drift?: number;
  support_total_cents?: number;
  steam_id?: string | null;
  email_key?: string | null;
  banned_at?: number | null;
  ban_reason?: string | null;
  banned_by?: string | null;
  created_at: number;
  /** liberado pela equipe para o Mecenato sem apoio (testers) */
  mecenato_courtesy?: number;
  /** "AAAA-MM-DD" informada pela pessoa (null = conta de antes da regra, ainda sem a data) */
  birth_date?: string | null;
  /** e-mail do responsável (menores de 16, ver kids.ts) e quando ele confirmou (null = esperando o clique) */
  guardian_email?: string | null;
  guardian_requested_at?: number | null;
  guardian_confirmed_at?: number | null;
}

export interface AttachmentRow {
  id: string;
  uploader_id: string;
  url: string;
  name: string;
  size: number;
  image: number;
  message_id: string | null;
  created_at: number;
}

/** Link de uso único mandado por e-mail: confirmar o endereço (verify) ou trocar a senha (reset). */
export interface EmailTokenRow {
  token_hash: string;
  user_id: string;
  kind: 'verify' | 'reset';
  email: string;
  expires_at: number;
}

export interface CustomStickerRow {
  id: string;
  server_id: string;
  name: string;
  url: string;
  uploader_id: string | null;
  created_at: number;
}

export interface StickerPackRow {
  id: string;
  owner_id: string | null;
  name: string;
  author: string;
  created_at: number;
}

export interface PackStickerRow {
  id: string;
  pack_id: string;
  url: string;
  position: number;
  used: number;
  created_at: number;
}

export interface ServerPatchRow {
  id: string;
  server_id: string;
  creator_id: string | null;
  data: string;
  created_at: number;
}

export interface PlacedStickerRow {
  id: string;
  channel_id: string;
  sticker: string;
  finish: string;
  x: number;
  y: number;
  rot: number;
  scale: number;
  author_id: string | null;
  created_at: number;
}

export interface SoundRow {
  id: string;
  server_id: string;
  name: string;
  url: string;
  uploader_id: string | null;
  created_at: number;
}

export interface ServerRow {
  id: string;
  name: string;
  owner_id: string;
  icon_color: string;
  icon_url: string | null;
  verified: number;
  public: number;
  description: string;
  /** sala AFK (null = desligado) e depois de quantos minutos parado a pessoa vai para ela */
  afk_channel_id: string | null;
  afk_timeout: number;
  /** servidor baixinho: só adolescentes de 13 a 17, sem câmera (ver kids.ts) */
  kids?: number;
  /** cota de espaço em bytes dada pela equipe (null = a padrão) e prazo dos anexos e clipes (ver storage.ts) */
  storage_quota?: number | null;
  retention_days?: number | null;
  created_at: number;
}

export interface RoleRow {
  id: string;
  server_id: string;
  name: string;
  color: string | null;
  permissions: number;
  position: number;
  is_default: number;
  hoist: number;
}

export interface ChannelRow {
  id: string;
  server_id: string;
  name: string;
  type: 'text' | 'voice' | 'forum' | 'study';
  topic: string;
  position: number;
  user_limit: number;
  category_id: string | null;
  /** 1 = modo apresentação (palco) */
  stage: number;
  /** mesa de uma sala de estudo (não está na tabela channels): as permissões vêm da biblioteca com este id */
  perm_id?: string;
}

export interface CategoryRow {
  id: string;
  server_id: string;
  name: string;
  position: number;
}

export interface OverwriteRow {
  channel_id: string;
  role_id: string;
  allow: number;
  deny: number;
}

export interface MessageRow {
  id: string;
  channel_id: string;
  author_id: string;
  content: string;
  kind: string;
  data: string | null;
  attachments?: string | null;
  reply_to?: string | null;
  /** resposta numa thread: a mensagem que abriu a thread */
  thread_id?: string | null;
  /** resposta de thread que também aparece no canal */
  also_channel?: number;
  created_at: number;
  edited_at: number | null;
}

export interface ThreadRow {
  id: string;
  channel_id: string;
  reply_count: number;
  last_reply_at: number | null;
  status: 'open' | 'resolved';
  resolved_by: string | null;
  resolved_at: number | null;
  created_at: number;
}

export interface DmChannelRow {
  id: string;
  user_a: string;
  user_b: string;
  created_at: number;
  last_message_at: number;
}

export interface InviteRow {
  code: string;
  server_id: string;
  creator_id: string;
  uses: number;
  max_uses: number;
  expires_at: number | null;
  created_at: number;
}

export interface ForumPostRow {
  id: string;
  channel_id: string;
  author_id: string;
  title: string;
  content: string;
  tag: string;
  status: string;
  pinned: number;
  locked: number;
  vote_count: number;
  reply_count: number;
  created_at: number;
  edited_at: number | null;
  last_activity_at: number;
}

export interface ForumReplyRow {
  id: string;
  post_id: string;
  author_id: string;
  content: string;
  created_at: number;
  edited_at: number | null;
}

export interface HighlightRow {
  id: string;
  server_id: string;
  author_id: string;
  title: string;
  url: string;
  size: number;
  duration_ms: number;
  width: number;
  height: number;
  like_count: number;
  comment_count: number;
  created_at: number;
}

export interface HighlightCommentRow {
  id: string;
  highlight_id: string;
  author_id: string;
  content: string;
  created_at: number;
}

export interface PatchDropRow {
  id: string;
  code: string;
  creator_id: string;
  server_id: string | null;
  patch: string;
  max_uses: number;
  uses: number;
  expires_at: number | null;
  created_at: number;
}

export interface PaymentRow {
  id: string;
  user_id: string;
  provider: string;
  provider_id: string | null;
  amount_cents: number;
  status: 'pending' | 'paid' | 'expired' | 'refunded';
  qr_code: string | null;
  qr_base64: string | null;
  expires_at: number;
  checked_at: number | null;
  created_at: number;
  paid_at: number | null;
  /** 'support' (apoio) ou 'fine' (multa de rescisão de contrato, ver contracts.ts) */
  kind: 'support' | 'fine';
  fine_id: string | null;
}

export interface ContractRow {
  id: string;
  creator_id: string;
  invitee_id: string;
  status: 'pending' | 'active' | 'ended';
  duration_ms: number;
  cooldown_ms: number;
  tie_clause: number;
  renewal: number;
  creator_accepted_at: number | null;
  invitee_accepted_at: number | null;
  leader_id: string | null;
  created_at: number;
  invite_expires_at: number;
  started_at: number | null;
  ends_at: number | null;
  ended_at: number | null;
  end_reason: string | null;
  ended_by: string | null;
  end_note: string | null;
  review: 'pending' | 'confirmed' | 'fined' | null;
  /** contrato de cortesia (alguém liberado pela equipe): empate ligado e sem multa */
  courtesy: number;
  /** ids (JSON) dos servidores onde os poderes valem; null = contrato antigo, todos em comum menos o oficial */
  servers: string | null;
}

export interface ContractFineRow {
  id: string;
  contract_id: string;
  user_id: string;
  amount_cents: number;
  base_cents: number;
  status: 'open' | 'paid' | 'waived' | 'cancelled';
  created_at: number;
  resolved_at: number | null;
  resolved_by: string | null;
  note: string | null;
}
