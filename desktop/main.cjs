// Concord Desktop — processo principal do Electron.
// Carrega o Concord do servidor configurado e adiciona o que o navegador não oferece:
// seletor próprio de tela/janela e áudio da transmissão sem as vozes da sala (sem retorno).
const { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

// `backgroundThrottling: false` (lá embaixo, na BrowserWindow) só evita o Chromium reduzir
// timers/JS da página. Minimizada ou atrás de outra janela, o Chromium também rebaixa a
// prioridade de CPU/agendamento do processo de renderização inteiro — isso é o que trava a
// transmissão de tela e deixa fps/bitrate inconsistentes, porque o codificador de vídeo passa
// a competir por menos CPU. Precisa ser setado antes da janela (e do processo de GPU) existir.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');

const DEFAULT_SERVER = 'https://concord-community.com';
// endereços antigos do servidor oficial: quem ainda aponta para eles vai para o novo
const OLD_SERVERS = ['https://concord.yaatoro.com'];
// No Windows o .ico traz versões desenhadas para 16–48 px (barra de tarefas, Alt+Tab, título da janela)
const APP_ICON = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

// ------------------------------------------------------------------ configuração

const configPath = path.join(app.getPath('userData'), 'config.json');

function loadConfig() {
  try {
    return { server: DEFAULT_SERVER, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) };
  } catch {
    return { server: DEFAULT_SERVER };
  }
}

function saveConfig() {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}

const config = loadConfig();
if (OLD_SERVERS.includes(config.server)) {
  config.server = DEFAULT_SERVER;
  saveConfig();
}
const serverOrigin = () => new URL(config.server).origin;

// Links do Spotify (Jam, música, playlist...) abrem no app do Spotify quando ele está instalado: no navegador
// cairiam no Spotify Web, e a Jam é para tocar no app. Sem o Spotify instalado, seguem para o navegador.
const SPOTIFY_LINK = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(socialsession|track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/;

function openLink(url) {
  const m = SPOTIFY_LINK.exec(url);
  if (m && app.getApplicationNameForProtocol('spotify://')) {
    void shell.openExternal(`spotify:${m[1]}:${m[2]}`).catch(() => shell.openExternal(url));
    return;
  }
  void shell.openExternal(url);
}

/** Só a página do servidor configurado (ou a tela offline local) pode usar a ponte do app. */
function trusted(event) {
  try {
    const url = new URL(event.senderFrame.url);
    return url.origin === serverOrigin() || url.protocol === 'file:';
  } catch {
    return false;
  }
}

// Process loopback do WASAPI existe a partir do Windows 10 build 20348 (inclui todo Windows 11).
function processAudioSupported() {
  if (process.platform !== 'win32') return false;
  const build = Number(os.release().split('.')[2] ?? 0);
  return build >= 20348 && fs.existsSync(helperPath());
}

function helperPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'audio-capture.exe')
    : path.join(__dirname, 'native', 'audio-capture.exe');
}

// ------------------------------------------------------------------ janela

if (!app.requestSingleInstanceLock()) app.quit();

// A transmissão de tela é capturada e codificada pelos processos do app. Quando a janela perde o foco ou fica
// coberta (ex.: a pessoa vai mexer no outro monitor), o Chromium marca o app como "em segundo plano" e o
// Windows 11 coloca esses processos em modo de eficiência (EcoQoS): a codificação atrasa e a qualidade da live
// cai (perde a camada 1080p60 e fica na de 720p30). Isso desliga esse rebaixamento.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// o Windows só mostra notificações de apps com um AppUserModelID (o mesmo appId do instalador)
if (process.platform === 'win32') app.setAppUserModelId('com.duartehiago.concord');

let win = null;
// fechar a janela principal: liberado (a página já decidiu ou o app está saindo) e se a página respondeu ao pedido
let closeAllowed = false;
let closeAcked = false;
let pendingSourceId = null;
let capture = null;

/** Tamanho da janela que cabe na tela: notebooks de 14"/15" (1366x768) têm uns 730px de altura útil. */
function fitBounds() {
  const saved = config.bounds;
  if (!saved) {
    const area = screen.getPrimaryDisplay().workAreaSize;
    return { width: Math.min(1360, area.width), height: Math.min(860, area.height) };
  }
  // tamanho salvo de um monitor maior (ou que foi desconectado): encolhe e traz para dentro da tela
  const area = screen.getDisplayMatching(saved).workArea;
  const width = Math.min(saved.width, area.width);
  const height = Math.min(saved.height, area.height);
  const x = Math.min(Math.max(saved.x ?? area.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(saved.y ?? area.y, area.y), area.y + area.height - height);
  return { x, y, width, height };
}

function createWindow() {
  const bounds = fitBounds();
  // primeira abertura numa tela menor que o tamanho padrão: já abre maximizada
  const smallScreen = !config.bounds && (bounds.width < 1360 || bounds.height < 860);
  win = new BrowserWindow({
    ...bounds,
    minWidth: 960,
    minHeight: 600,
    title: 'Concord',
    backgroundColor: '#ecf0f9',
    autoHideMenuBar: true,
    icon: APP_ICON,
    // sem a barra de título do sistema: a página desenha a dela (logo no meio, botões na cor do tema, ver
    // client/src/components/TitleBar.tsx). No Mac os três botões nativos ficam, no canto esquerdo da barra.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      // mantém áudio e vídeo fluindo quando a janela está minimizada
      backgroundThrottling: false,
    },
  });
  if (config.maximized || smallScreen) win.maximize();
  // a barra da página troca o ícone de maximizar/restaurar
  const sendWindowState = () => win?.webContents.send('concord:window-state', { maximized: win.isMaximized(), fullscreen: win.isFullScreen() });
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, sendWindowState);

  const remember = () => {
    if (!win || win.isDestroyed()) return;
    config.maximized = win.isMaximized();
    if (!config.maximized && !win.isMinimized()) config.bounds = win.getBounds();
    saveConfig();
  };
  win.on('close', remember);
  // Fechar pelo Alt+F4 ou pela barra de tarefas: antes, pergunta à página (ela confirma se a pessoa está numa call ou
  // na Praça, ver client/src/lib/closeGuard.ts). A página responde "close-ack" na hora; sem resposta em 1,5 s
  // (versão antiga da página, travada ou a tela offline), fecha como sempre, para o app nunca ficar sem fechar.
  closeAllowed = false;
  // Windows desligando ou saindo da conta: fecha sem perguntar
  win.on('session-end', () => {
    closeAllowed = true;
  });
  win.on('close', (e) => {
    if (closeAllowed || !win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    e.preventDefault();
    closeAcked = false;
    win.webContents.send('concord:close-request');
    setTimeout(() => {
      if (closeAcked || closeAllowed || !win || win.isDestroyed()) return;
      closeAllowed = true;
      win.close();
    }, 1500);
  });
  win.on('focus', () => win?.flashFrame(false));
  // a janelinha da mensagem da tremida (escondida, pronta pra uso) é "filha" da janela principal: sem
  // isso, ela continuaria aberta (só escondida) depois de fechar o Concord, e o app nunca terminaria
  win.on('closed', () => {
    if (nudgeMsgWin && !nudgeMsgWin.isDestroyed()) nudgeMsgWin.destroy();
  });

  // links externos abrem no navegador padrão; janelas em branco (about:blank) são a
  // transmissão aberta em outra janela, montada pela própria página do Concord
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === 'about:blank' && frameName.startsWith('concord-live-')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1280,
          height: 760,
          backgroundColor: '#000000',
          autoHideMenuBar: true,
          title: 'Transmissão · Concord',
          icon: APP_ICON,
          webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
        },
      };
    }
    // painel de direção do modo gravação (equipe): janelinha que fica por cima do jogo
    if (url === 'about:blank' && frameName === 'concord-director') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 380,
          height: 640,
          minWidth: 320,
          minHeight: 360,
          alwaysOnTop: true,
          backgroundColor: '#ecf0f9',
          autoHideMenuBar: true,
          title: 'Direção · Concord',
          icon: APP_ICON,
          webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
        },
      };
    }
    if (/^https?:\/\//.test(url)) openLink(url);
    return { action: 'deny' };
  });
  // o nível "screen-saver" deixa o painel por cima até de jogo em janela sem borda
  win.webContents.on('did-create-window', (child, { frameName }) => {
    if (frameName === 'concord-director') child.setAlwaysOnTop(true, 'screen-saver');
  });
  win.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== serverOrigin()) {
        event.preventDefault();
        // só link da web vai para o navegador (como nas janelas novas, acima): outros esquemas abririam
        // programas do computador a pedido da página
        if (/^https?:\/\//.test(url)) openLink(url);
      }
    } catch {
      event.preventDefault();
    }
  });
  win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = navegação cancelada
    void win.loadFile(path.join(__dirname, 'offline.html'), { query: { server: config.server, error: description } });
  });

  void win.loadURL(config.server);
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

// ------------------------------------------------------------------ permissões e captura de tela

function setupSession() {
  // fileSystem: a pasta que a pessoa escolhe para salvar a gravação da sala (showDirectoryPicker)
  const allowed = new Set(['media', 'display-capture', 'notifications', 'fullscreen', 'clipboard-sanitized-write', 'fileSystem']);
  const fromServer = (origin) => {
    try {
      return new URL(String(origin).replace(/^blob:/, '')).origin === serverOrigin();
    } catch {
      return false;
    }
  };
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowed.has(permission) && fromServer(details.requestingUrl || wc.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && fromServer(origin));

  // Gravação da sala sem pasta escolhida: os arquivos vão direto para Downloads\Concord, sem a janela de
  // "Salvar como" para cada um.
  session.defaultSession.on('will-download', (_event, item) => {
    const name = item.getFilename();
    if (!fromServer(item.getURL()) || !name.startsWith('Concord - ')) return;
    const dir = path.join(app.getPath('downloads'), 'Concord');
    try {
      fs.mkdirSync(dir, { recursive: true });
      item.setSavePath(path.join(dir, path.basename(name)));
    } catch {
      // sem a pasta: deixa o Electron perguntar onde salvar
    }
  });

  // A página escolhe a fonte no seletor do próprio Concord (concord:select-source) e
  // só depois chama getDisplayMedia; aqui entregamos exatamente a fonte escolhida.
  // O áudio NÃO vai por aqui: ele vem do audio-capture.exe, sem as vozes da sala.
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    const id = pendingSourceId;
    pendingSourceId = null;
    if (!id) return callback({});
    // só confere se a fonte ainda existe: sem miniaturas (0x0), que capturariam todas as telas e janelas de novo
    desktopCapturer
      .getSources({ types: [id.startsWith('screen:') ? 'screen' : 'window'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        const source = sources.find((s) => s.id === id);
        if (source) callback({ video: source });
        else callback({});
      })
      .catch(() => callback({}));
  });
}

// ------------------------------------------------------------------ áudio sem retorno

function stopCapture() {
  if (!capture) return;
  const proc = capture;
  capture = null;
  proc.stdin.end();
  setTimeout(() => proc.exitCode === null && proc.kill(), 1500);
}

function startCapture(sender, sourceId) {
  stopCapture();
  if (!processAudioSupported()) throw new Error('Captura de áudio por processo indisponível neste sistema.');

  // janela: só o áudio do programa dela. tela: tudo, menos o próprio Concord.
  const windowMatch = /^window:(\d+):/.exec(sourceId ?? '');
  const args = windowMatch ? ['--include-window', windowMatch[1]] : ['--exclude', String(process.pid)];

  const proc = spawn(helperPath(), args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  capture = proc;
  let stderr = '';
  proc.stdout.on('data', (chunk) => {
    if (capture === proc && !sender.isDestroyed()) sender.send('concord:audio-data', chunk);
  });
  proc.stderr.on('data', (d) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });
  proc.on('exit', (code) => {
    if (capture === proc) capture = null;
    if (code && !sender.isDestroyed()) sender.send('concord:audio-ended', { code, message: stderr.trim() });
  });
  proc.on('error', (err) => {
    if (!sender.isDestroyed()) sender.send('concord:audio-ended', { code: -1, message: err.message });
  });
}

// ------------------------------------------------------------------ IPC

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('Origem não autorizada');
    return fn(event, ...args);
  });
}

// botões da barra de título desenhada pela página (a janela principal não tem a do sistema)
handle('concord:window', (event, action) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (!w || w.isDestroyed()) return null;
  // a página recebeu o pedido de fechar (Alt+F4, barra de tarefas) e vai decidir: perguntar ou fechar
  if (action === 'close-ack') {
    closeAcked = true;
    return null;
  }
  if (action === 'minimize') w.minimize();
  else if (action === 'maximize') {
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
  } else if (action === 'close') {
    // a página já decidiu (ou a pessoa confirmou): fecha de verdade
    if (w === win) closeAllowed = true;
    w.close();
  }
  return { maximized: w.isMaximized(), fullscreen: w.isFullScreen(), platform: process.platform };
});

handle('concord:info', () => ({
  platform: process.platform,
  version: app.getVersion(),
  processAudio: processAudioSupported(),
  server: config.server,
}));

/** Dados pro "Modo desenvolvedor" das configurações, que não mudam durante a sessão — pede
 * só uma vez (o lado do cliente guarda em cache). `getGPUInfo('complete')` em especial é
 * lento (pede pro processo da GPU levantar os dados) e NÃO pode entrar no polling: já
 * aconteceu de travar a transmissão de tela chamando isso a cada poucos segundos. */
handle('concord:dev-info-static', async () => {
  const gpu = await app.getGPUInfo('complete').catch(() => null);
  return {
    versions: process.versions,
    osRelease: os.release(),
    cpuModel: os.cpus()[0]?.model ?? null,
    cpuCores: os.cpus().length,
    totalMemMB: Math.round(os.totalmem() / (1024 * 1024)),
    gpu,
  };
});

/** Uso total do processador do computador (todos os programas, não só o Concord) desde a leitura anterior. */
let lastCpuTimes = null;
function systemCpuPercent() {
  const now = os.cpus().map((c) => c.times);
  const prev = lastCpuTimes;
  lastCpuTimes = now;
  if (!prev || prev.length !== now.length) return null;
  let busy = 0;
  let total = 0;
  now.forEach((t, i) => {
    const p = prev[i];
    const idle = t.idle - p.idle;
    const all = t.user - p.user + (t.nice - p.nice) + (t.sys - p.sys) + (t.irq - p.irq) + idle;
    busy += all - idle;
    total += all;
  });
  return total > 0 ? Math.round((busy / total) * 1000) / 10 : null;
}

/** A parte que de fato muda a cada leitura (livre pra chamar com frequência). */
handle('concord:dev-info-live', () => ({
  freeMemMB: Math.round(os.freemem() / (1024 * 1024)),
  systemCpuPercent: systemCpuPercent(),
  onBattery: powerMonitor.isOnBatteryPower(),
  appMetrics: app.getAppMetrics().map((m) => ({
    type: m.type,
    pid: m.pid,
    cpuPercent: m.cpu?.percentCPUUsage ?? null,
    memoryMB: m.memory?.workingSetSize ? Math.round(m.memory.workingSetSize / 1024) : null,
  })),
}));

let devWin = null;

/** Janela independente de diagnóstico (/diagnostico) — não recebe o preload: só mostra o que
 * a janela principal transmite pelo BroadcastChannel, não precisa da ponte do desktop. */
handle('concord:open-dev-window', () => {
  if (devWin && !devWin.isDestroyed()) {
    devWin.focus();
    return;
  }
  const area = screen.getPrimaryDisplay().workAreaSize;
  devWin = new BrowserWindow({
    width: Math.min(840, area.width),
    height: Math.min(680, area.height),
    minWidth: 480,
    minHeight: 420,
    title: 'Concord · Diagnóstico',
    backgroundColor: '#ecf0f9',
    autoHideMenuBar: true,
    icon: APP_ICON,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  devWin.loadURL(`${config.server}/diagnostico`);
  devWin.on('closed', () => {
    devWin = null;
  });
});

// Cada miniatura captura a tela ou janela inteira: o seletor pede só o tipo que está mostrando
// (páginas antigas não mandam o tipo e recebem tudo).
handle('concord:sources', async (_e, kind) => {
  const sources = await desktopCapturer.getSources({
    types: kind === 'screen' || kind === 'window' ? [kind] : ['screen', 'window'],
    thumbnailSize: { width: 400, height: 225 },
    fetchWindowIcons: true,
  });
  const own = win?.getMediaSourceId();
  return sources
    .filter((s) => s.id !== own)
    .map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnail: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
      icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
    }));
});

handle('concord:select-source', (_e, id) => {
  pendingSourceId = typeof id === 'string' ? id : null;
});

handle('concord:audio-start', (event, opts) => startCapture(event.sender, opts?.sourceId));
handle('concord:audio-stop', () => stopCapture());

handle('concord:set-server', async (_e, url) => {
  const parsed = new URL(String(url));
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('Use um endereço http(s)');
  // qualquer script da página pode chamar isto: a janela nativa garante que foi a pessoa que pediu
  // (senão uma página com uma falha mandaria o app para um site falso sem ninguém perceber)
  if (parsed.origin !== serverOrigin()) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Trocar', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      title: 'Trocar de servidor',
      message: `Abrir o Concord em ${parsed.origin}?`,
      detail: 'O app passa a abrir esse endereço. Só confirme se foi você quem digitou.',
    });
    if (response !== 0) throw new Error('Troca de servidor cancelada.');
  }
  config.server = parsed.origin;
  saveConfig();
  void win?.loadURL(config.server);
});

handle('concord:reload', () => void win?.loadURL(config.server));

// ------------------------------------------------------------------ login com Google
//
// O Google não deixa entrar dentro do Electron: o login abre no navegador padrão e o resultado volta para um
// servidorzinho do app em 127.0.0.1, numa porta sorteada (RFC 8252). Esse endereço só existe neste computador,
// e o código que chega nele só vira login com o segredo (verifier) que fica aqui: um link de login mandado por
// outra pessoa não entrega nada a ela.

const GOOGLE_DONE_HTML = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Concord</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f8fd;color:#0f1b3d;font-family:system-ui,sans-serif;text-align:center}
.c{max-width:420px;padding:32px}h1{font-size:24px;margin:0 0 8px}p{color:#52608a;line-height:1.5}</style></head>
<body><div class="c"><h1>Pronto!</h1><p>Pode fechar esta aba e voltar para o app do Concord.</p></div></body></html>`;

let googleAuth = null; // { cancel } do login em andamento (Google ou Discord: um de cada vez)

// logins de fora que o app sabe abrir; o nome vai no caminho (/api/auth/<provedor>/start)
const OAUTH_PROVIDERS = new Set(['google', 'discord']);

/**
 * Abre o login no navegador padrão e espera ele voltar para o servidorzinho local do app. O caminho da volta é
 * /google para qualquer provedor (o servidor do Concord manda sempre para lá).
 */
function startOAuth(provider, link) {
  googleAuth?.cancel();
  return new Promise((resolve, reject) => {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      server.close();
      if (googleAuth?.server === server) googleAuth = null;
      resolve(value);
    };
    const server = http.createServer((req, res) => {
      const code = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('code');
      if (!req.url?.startsWith('/google?') || !code) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(GOOGLE_DONE_HTML);
      finish({ code, verifier });
      if (win) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    });
    const timer = setTimeout(() => finish(null), 10 * 60_000);
    server.on('error', (err) => {
      clearTimeout(timer);
      if (googleAuth?.server === server) googleAuth = null;
      reject(err);
    });
    googleAuth = { server, cancel: () => finish(null) };
    server.listen(0, '127.0.0.1', () => {
      const q = new URLSearchParams({ desktop: String(server.address().port), challenge });
      if (typeof link === 'string' && link) q.set('link', link);
      void shell.openExternal(`${serverOrigin()}/api/auth/${provider}/start?${q}`);
    });
  });
}

handle('concord:google-auth', (_e, link) => startOAuth('google', link));
handle('concord:google-auth-cancel', () => googleAuth?.cancel());
handle('concord:oauth-auth', (_e, provider, link) => {
  if (!OAUTH_PROVIDERS.has(provider)) throw new Error('Login desconhecido');
  return startOAuth(provider, link);
});
handle('concord:oauth-auth-cancel', () => googleAuth?.cancel());

// "Trazer do Discord" e "Trazer meus cargos": o Discord abre numa janela do próprio app, não no navegador padrão,
// porque o resultado (a prévia do servidor, os cargos) é da conta logada aqui. Na volta ao Concord a janela fecha e
// devolve o endereço final para a página, que o abre (o resultado vem no #, como no navegador).
// A janela usa uma sessão separada: o login do Discord não se mistura com a do Concord.
let discordWin = null;
function openDiscordWindow(url) {
  const origin = serverOrigin();
  let start;
  try {
    start = new URL(String(url));
  } catch {
    throw new Error('Endereço inválido');
  }
  const allowed =
    (start.origin === origin && start.pathname.startsWith('/api/')) ||
    (start.protocol === 'https:' && (start.hostname === 'discord.com' || start.hostname.endsWith('.discord.com')));
  if (!allowed) throw new Error('Endereço não permitido');
  if (discordWin && !discordWin.isDestroyed()) discordWin.close();
  return new Promise((resolve) => {
    const child = new BrowserWindow({
      parent: win ?? undefined,
      width: 520,
      height: 780,
      autoHideMenuBar: true,
      title: 'Discord · Concord',
      icon: APP_ICON,
      backgroundColor: '#313338',
      webPreferences: { contextIsolation: true, sandbox: true, partition: 'persist:discord' },
    });
    discordWin = child;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
      if (!child.isDestroyed()) child.close();
      if (value && win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.focus();
      }
    };
    // voltou para uma página do Concord que não é da API: acabou (o resultado está no #)
    const watch = (event, next) => {
      try {
        const n = new URL(next);
        if (n.origin === origin && !n.pathname.startsWith('/api/')) {
          event.preventDefault();
          finish(n.href);
        } else if (n.origin !== origin && n.protocol !== 'https:') {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    };
    child.webContents.on('will-redirect', watch);
    child.webContents.on('will-navigate', watch);
    child.webContents.setWindowOpenHandler(({ url: u }) => {
      if (/^https?:\/\//.test(u)) openLink(u);
      return { action: 'deny' };
    });
    child.on('closed', () => {
      if (discordWin === child) discordWin = null;
      finish(null);
    });
    void child.loadURL(start.href);
  });
}
handle('concord:discord-window', (_e, url) => openDiscordWindow(url));

// ------------------------------------------------------------------ atividade ("Jogando…", "Ouvindo…")
//
// Só lê informações locais do Windows, sem login: o jogo aberto pela Steam (registro
// RunningAppID + manifesto do jogo) e a música no título da janela do Spotify.

const { execFile } = require('node:child_process');

const runCmd = (cmd, args) =>
  new Promise((resolve) =>
    execFile(cmd, args, { windowsHide: true, timeout: 8000, encoding: 'utf8' }, (err, stdout) => resolve(err ? '' : String(stdout))),
  );

const steamNames = new Map();

async function steamGame() {
  const out = await runCmd('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID']);
  const id = parseInt(/RunningAppID\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out)?.[1] ?? '0', 16);
  if (!id) return null;
  if (steamNames.has(id)) return steamNames.get(id);

  let name = null;
  const steamPath = /SteamPath\s+REG_SZ\s+(.+)/i.exec(await runCmd('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']))?.[1]?.trim();
  if (steamPath) {
    const libraries = [steamPath];
    try {
      const vdf = fs.readFileSync(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libraries.push(m[1].replace(/\\\\/g, '\\'));
    } catch {
      // sem bibliotecas extras
    }
    for (const lib of libraries) {
      try {
        const acf = fs.readFileSync(path.join(lib, 'steamapps', `appmanifest_${id}.acf`), 'utf8');
        name = /"name"\s+"([^"]+)"/.exec(acf)?.[1] ?? null;
        if (name) break;
      } catch {
        // não está nesta biblioteca
      }
    }
  }
  name ??= 'um jogo da Steam';
  steamNames.set(id, name);
  return name;
}

// pausado o título é "Spotify"/"Spotify Premium"; tocando é "Artista - Música"
const isTrackTitle = (t) => !!t && t.includes(' - ') && !/^Spotify( Free| Premium)?$/i.test(t);

async function spotifyTrack() {
  // 1º: o capturador nativo lista também janelas ocultas (Spotify minimizado na bandeja)
  if (fs.existsSync(helperPath())) {
    const titles = (await runCmd(helperPath(), ['--window-titles', 'Spotify.exe'])).split(/\r?\n/).map((t) => t.trim());
    const track = titles.find(isTrackTitle);
    if (track) return track.slice(0, 120);
    if (titles.some(Boolean)) return null; // Spotify aberto, mas pausado
  }
  // reserva: só enxerga a janela visível
  const script =
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process Spotify -ErrorAction SilentlyContinue | ' +
    'Where-Object { $_.MainWindowTitle } | Select-Object -First 1 -ExpandProperty MainWindowTitle';
  const title = (await runCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])).trim();
  return isTrackTitle(title) ? title.slice(0, 120) : null;
}

// até 2 ao mesmo tempo: o jogo da Steam e o que estiver tocando no Spotify, lado a lado
let currentActivities = [];
// a pessoa pode desligar "Mostrar o que estou jogando e ouvindo" nas configurações: enquanto
// estiver desligado, não vale a pena rodar reg.exe/powershell.exe a cada 15s pra ninguém usar o resultado
let activitySharingEnabled = true;

/** só pros dois lados do changed/since: ignora o `since`, que muda sozinho sem ser uma atividade nova. */
const stripSince = (list) => list.map(({ since, ...rest }) => rest);

async function pollActivity() {
  if (process.platform !== 'win32' || !activitySharingEnabled) return;
  let next = [];
  try {
    const game = await steamGame();
    if (game) next.push({ type: 'playing', name: game });
    const track = await spotifyTrack();
    if (track) next.push({ type: 'listening', name: 'Spotify', details: track });
  } catch {
    next = [];
  }
  const changed = JSON.stringify(stripSince(next)) !== JSON.stringify(stripSince(currentActivities));
  if (!changed) return;
  currentActivities = next.map((a) => {
    const prev = currentActivities.find((p) => p.type === a.type && p.name === a.name);
    return { ...a, since: prev?.since ?? Date.now() };
  });
  win?.webContents.send('concord:activity', currentActivities);
}

// ------------------------------------------------------------------ prioridade durante a transmissão
// Enquanto transmite, só o processo da placa de vídeo (captura e codificação por hardware) ganha prioridade
// "acima do normal". A página e o processo principal ficam no normal: quando a tela é codificada pelo
// processador (sem hardware), dar prioridade a eles fazia a live tirar CPU de tudo e o PC inteiro travava.

const CAPTURE_PROCESS = /video.?capture/i;
let boosted = new Set();

function setStreamingPriority(on) {
  const level = on ? os.constants.priority.PRIORITY_ABOVE_NORMAL : os.constants.priority.PRIORITY_NORMAL;
  const pids = new Set();
  if (on) {
    for (const m of app.getAppMetrics()) {
      if (m.type === 'GPU' || (m.type === 'Utility' && CAPTURE_PROCESS.test(`${m.serviceName ?? ''} ${m.name ?? ''}`))) pids.add(m.pid);
    }
  } else {
    for (const pid of boosted) pids.add(pid);
  }
  for (const pid of pids) {
    try {
      os.setPriority(pid, level);
    } catch {
      // processo já terminou
    }
  }
  boosted = on ? pids : new Set();
  return [...pids];
}

handle('concord:streaming', (_e, on) => setStreamingPriority(!!on));
app.on('will-quit', () => setStreamingPriority(false));

handle('concord:activity', () => currentActivities);
handle('concord:activity-refresh', async () => {
  await pollActivity();
  return currentActivities;
});
handle('concord:activity-sharing', (_e, enabled) => {
  activitySharingEnabled = enabled !== false;
  if (!activitySharingEnabled) {
    currentActivities = [];
    win?.webContents.send('concord:activity', []);
  } else {
    void pollActivity();
  }
});

// ------------------------------------------------------------------ atalhos globais
// Funcionam com o app em segundo plano (ex.: silenciar o mic no meio de um jogo).

handle('concord:global-shortcuts', (_e, map) => {
  globalShortcut.unregisterAll();
  const result = {};
  for (const [action, accelerator] of Object.entries(map ?? {})) {
    if (typeof accelerator !== 'string' || !accelerator) continue;
    try {
      result[action] = globalShortcut.register(accelerator, () => win?.webContents.send('concord:shortcut', action));
    } catch {
      result[action] = false; // combinação inválida ou já usada por outro programa
    }
  }
  // o unregisterAll acima também soltou o Ctrl+C do código compartilhado que estiver na tela
  if (clipKeyOn) {
    clipKeyOn = false;
    setClipKey(true);
  }
  return result;
});

// ------------------------------------------------------------------ código compartilhado
// Janelinha por cima de tudo (inclusive jogos em tela cheia sem borda) com o código que alguém
// da sala mandou. Não rouba o foco do jogo: Ctrl+C (atalho global enquanto ela está aberta)
// ou um clique copia para a área de transferência.

const CLIP_KEY = 'CommandOrControl+C';
const CLIP_SHOW_MS = 20_000;
let clipWin = null;
let clipText = '';
let clipTimer = null;
let clipKeyOn = false;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function clipHtml(text, from, copied) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;height:100%;background:transparent;overflow:hidden;font-family:"Segoe UI",system-ui,sans-serif;user-select:none;cursor:pointer}
  .card{box-sizing:border-box;margin:8px;height:calc(100% - 16px);border-radius:22px;background:#131e38;border:1px solid #ffffff22;
    box-shadow:0 12px 32px #000a;padding:14px 18px;color:#f3ecf7;display:flex;flex-direction:column;justify-content:center;gap:6px;position:relative;overflow:hidden;
    animation:pop .35s cubic-bezier(.2,1.5,.4,1)}
  @keyframes pop{from{transform:translateY(-14px) scale(.96);opacity:0}}
  .top{font-size:12px;color:#b3a6c2;display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .top b{color:#f3ecf7}
  .code{font:700 26px Consolas,"Cascadia Mono",monospace;letter-spacing:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#ff7a6a}
  .hint{font-size:13px;color:#b3a6c2}
  kbd{background:#ffffff1a;border:1px solid #ffffff33;border-bottom-width:2px;border-radius:6px;padding:1px 6px;font:600 12px "Segoe UI",sans-serif;color:#f3ecf7}
  .ok .code{color:#5cffb0}
  .bar{position:absolute;left:0;bottom:0;height:3px;background:#ff7a6a;animation:shrink ${CLIP_SHOW_MS}ms linear forwards}
  .ok .bar{display:none}
  @keyframes shrink{from{width:100%}to{width:0}}
  </style></head><body><div class="card ${copied ? 'ok' : ''}" onclick="document.title='copy-'+Date.now()">
  <div class="top">📋 <b>${escapeHtml(from)}</b> compartilhou um código</div>
  <div class="code">${escapeHtml(text)}</div>
  <div class="hint">${copied ? '✔ Copiado! Agora é só <kbd>Ctrl</kbd> + <kbd>V</kbd> no jogo' : 'Aperte <kbd>Ctrl</kbd> + <kbd>C</kbd> para copiar (ou clique aqui)'}</div>
  <div class="bar"></div></div></body></html>`;
}

function setClipKey(on) {
  if (on === clipKeyOn) return;
  if (on) {
    try {
      clipKeyOn = globalShortcut.register(CLIP_KEY, copyClip);
    } catch {
      clipKeyOn = false; // outro programa já usa o atalho: o clique continua funcionando
    }
  } else {
    if (globalShortcut.isRegistered(CLIP_KEY)) globalShortcut.unregister(CLIP_KEY);
    clipKeyOn = false;
  }
}

function closeClip() {
  clearTimeout(clipTimer);
  setClipKey(false);
  if (clipWin && !clipWin.isDestroyed()) clipWin.close();
  clipWin = null;
}

let clipFrom = '';
function copyClip() {
  if (!clipWin || clipWin.isDestroyed()) return closeClip();
  clipboard.writeText(clipText);
  setClipKey(false); // devolve o Ctrl+C para o sistema
  void clipWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(clipHtml(clipText, clipFrom, true))}`);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(closeClip, 3500);
}

function showClip({ text, from, autoCopy }) {
  text = String(text ?? '').slice(0, 200);
  if (!text) return false;
  clipText = text;
  clipFrom = String(from ?? 'Alguém').slice(0, 40);
  // aparece na tela onde está o mouse (normalmente a do jogo), no topo e centralizada
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const width = 440;
  const height = 132;
  const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2);
  const y = display.workArea.y + 24;
  if (!clipWin || clipWin.isDestroyed()) {
    clipWin = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      show: false,
      alwaysOnTop: true,
      webPreferences: { sandbox: true, contextIsolation: true },
    });
    clipWin.setAlwaysOnTop(true, 'screen-saver');
    clipWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // o clique na janelinha troca o título da página (ela não tem acesso a nada além disso)
    clipWin.webContents.on('page-title-updated', (e, title) => {
      e.preventDefault();
      if (title.startsWith('copy-')) copyClip();
    });
    clipWin.on('closed', () => {
      clipWin = null;
      setClipKey(false);
    });
  } else {
    clipWin.setBounds({ x, y, width, height });
  }
  void clipWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(clipHtml(text, clipFrom, false))}`);
  clipWin.showInactive();
  clearTimeout(clipTimer);
  if (autoCopy) {
    copyClip();
  } else {
    setClipKey(true);
    clipTimer = setTimeout(closeClip, CLIP_SHOW_MS);
  }
  return true;
}

handle('concord:show-clip', (_e, data) => showClip(data ?? {}));

// ------------------------------------------------------------------ mensagem da tremida (chamar atenção)
// Janelinha por cima de tudo igual à do código compartilhado acima, só que sem copiar: passa e some sozinha.

const NUDGE_MSG_SHOW_MS = 10_000;
let nudgeMsgWin = null;
let nudgeMsgTimer = null;

function nudgeMsgHtml(text, from) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;height:100%;background:transparent;overflow:hidden;font-family:"Segoe UI",system-ui,sans-serif;user-select:none}
  .card{box-sizing:border-box;margin:8px;height:calc(100% - 16px);border-radius:22px;background:#131e38;border:1px solid #ffffff22;
    box-shadow:0 12px 32px #000a;padding:14px 18px;color:#f3ecf7;display:flex;flex-direction:column;justify-content:center;gap:6px;position:relative;overflow:hidden;
    animation:pop .35s cubic-bezier(.2,1.5,.4,1)}
  @keyframes pop{from{transform:translateY(-14px) scale(.96);opacity:0}}
  .top{font-size:12px;color:#b3a6c2;display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .top b{color:#f3ecf7}
  .msg{font:700 26px Consolas,"Cascadia Mono",monospace;color:#ff7a6a;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
  .bar{position:absolute;left:0;bottom:0;height:3px;background:#ff7a6a;animation:shrink ${NUDGE_MSG_SHOW_MS}ms linear forwards}
  @keyframes shrink{from{width:100%}to{width:0}}
  </style></head><body><div class="card">
  <div class="top">⚡ <b>${escapeHtml(from)}</b> chamou sua atenção!</div>
  <div class="msg">${escapeHtml(text)}</div>
  <div class="bar"></div></div></body></html>`;
}

// Criar uma BrowserWindow (ainda mais transparente/sem moldura) na hora atrasa a janela em relação à
// tremida, que é instantânea — por isso ela é preparada (escondida) assim que o app abre, e só escondida
// de novo (não fechada) depois de cada mensagem: a próxima já aparece pronta, junto com a tremida.
function ensureNudgeMsgWin() {
  if (nudgeMsgWin && !nudgeMsgWin.isDestroyed()) return nudgeMsgWin;
  nudgeMsgWin = new BrowserWindow({
    width: 440,
    height: 132,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    alwaysOnTop: true,
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  nudgeMsgWin.setAlwaysOnTop(true, 'screen-saver');
  nudgeMsgWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  nudgeMsgWin.on('closed', () => {
    nudgeMsgWin = null;
  });
  return nudgeMsgWin;
}

function closeNudgeMsg() {
  clearTimeout(nudgeMsgTimer);
  if (nudgeMsgWin && !nudgeMsgWin.isDestroyed()) nudgeMsgWin.hide();
}

function showNudgeMessage({ text, from }) {
  text = String(text ?? '').slice(0, 140);
  if (!text) return false;
  from = String(from ?? 'Alguém').slice(0, 40);
  // aparece na tela onde está o mouse (normalmente a do jogo), no topo e centralizada
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const width = 440;
  const height = 132;
  const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2);
  const y = display.workArea.y + 24;
  const w = ensureNudgeMsgWin();
  w.setBounds({ x, y, width, height });
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(nudgeMsgHtml(text, from))}`);
  w.showInactive();
  clearTimeout(nudgeMsgTimer);
  nudgeMsgTimer = setTimeout(closeNudgeMsg, NUDGE_MSG_SHOW_MS);
  return true;
}

handle('concord:show-nudge-message', (_e, data) => showNudgeMessage(data ?? {}));

// ------------------------------------------------------------------ aviso de mensagem/menção por cima de tudo
// Com o Concord minimizado ou atrás de outra janela, o aviso aparece no canto de cima à direita da tela, no mesmo
// desenho do cartão de dentro do app (client/src/components/NoticeStack.tsx), com as cores do tema da pessoa.
// Uma janela só: os avisos novos empilham nela e cada um some sozinho. O clique volta pelo título da página (ela não
// tem acesso a mais nada), como na janelinha do código compartilhado.

const NOTICE_SHOW_MS = 6000;
const NOTICE_WIDTH = 384;
const NOTICE_HEIGHT = 140;
let noticeWin = null;
let noticeReady = null;
const noticeTargets = new Map();
let noticeSeq = 0;

let noticeLogo = '';
try {
  noticeLogo = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, 'build', 'icon.png')).toString('base64')}`;
} catch {
  // sem o ícone, o cartão sai sem o selinho
}

function noticeHtml() {
  return `<!doctype html><html><head><meta charset="utf-8">
  <link href="https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;700;800&display=swap" rel="stylesheet">
  <style>
  :root{--card:#fff;--fg:#0f1b3d;--muted:#45537a;--subtle:#66739a;--accent:#1f4fd1;--shadow:rgba(15,27,61,.22);--edge:rgba(15,27,61,.09)}
  :root.dark{--shadow:rgba(0,0,0,.5);--edge:rgba(255,255,255,.1)}
  html,body{margin:0;background:transparent;overflow:hidden;font-family:'Nunito Sans','Segoe UI',system-ui,sans-serif;user-select:none}
  #stack{position:absolute;top:10px;left:12px;right:12px;height:118px}
  .n{position:absolute;inset:0 0 auto 0;display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border-radius:22px;cursor:pointer;
    background:color-mix(in srgb,var(--card) 96%,transparent);box-shadow:0 0 0 1px var(--edge),0 10px 26px var(--shadow);
    transform-origin:top center;transition:transform .45s cubic-bezier(.2,.9,.25,1.12),opacity .3s}
  .n.in,.n.out{transform:translateY(-130%);opacity:0}
  .n[data-d="1"]{transform:translateY(10px) scale(.94);opacity:.85}
  .n[data-d="2"]{transform:translateY(19px) scale(.88);opacity:.6}
  .n[data-d="3"]{opacity:0}
  .n[data-d="1"]>*,.n[data-d="2"]>*,.n[data-d="3"]>*{visibility:hidden}
  .pic{position:relative;flex:none;width:40px;height:40px}
  .av{width:40px;height:40px;border-radius:999px;display:grid;place-items:center;color:#fff;font-weight:800;font-size:15px;overflow:hidden;background-size:cover;background-position:center}
  .logo{position:absolute;right:-4px;bottom:-4px;width:18px;height:18px;border-radius:6px;background:var(--card);box-shadow:0 0 0 1.5px var(--card)}
  .b{min-width:0;flex:1}
  .h{display:flex;align-items:baseline;gap:8px}
  .who{flex:1;min-width:0;font-weight:800;font-size:15px;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .when{flex:none;font-size:12px;color:var(--subtle)}
  .where{font-size:13px;font-weight:600;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .t{font-size:14px;line-height:1.35;color:var(--fg);margin-top:1px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
  .t .m{color:var(--accent);font-weight:700}
  .x{position:absolute;top:-6px;left:-6px;width:22px;height:22px;border-radius:999px;border:0;padding:0;display:grid;place-items:center;cursor:pointer;
    background:var(--card);color:var(--muted);box-shadow:0 0 0 1px var(--edge),0 2px 6px var(--shadow);opacity:0;transition:opacity .15s}
  .n:hover .x{opacity:1}
  </style></head><body><div id="stack"></div><script>
  const stack=document.getElementById('stack');let list=[];
  const say=(what,id)=>{document.title=what+'-'+id+'-'+Date.now()};
  function layout(){list.forEach((el,i)=>{el.dataset.d=String(Math.min(i,3));el.style.zIndex=String(10-i)})}
  function drop(el,silent){if(!list.includes(el))return;clearTimeout(el._t);list=list.filter(x=>x!==el);el.classList.add('out');layout();
    setTimeout(()=>{el.remove();if(!list.length)say('empty',0)},400)}
  function text(parent,cls,value,mention){const d=document.createElement('div');d.className=cls;
    if(mention){value.split(/(@[a-zA-Z0-9_.]{3,32})/g).forEach((p,i)=>{if(i%2){const s=document.createElement('span');s.className='m';s.textContent=p;d.appendChild(s)}else d.appendChild(document.createTextNode(p))})}
    else d.textContent=value;parent.appendChild(d);return d}
  window.push=(n)=>{
    const r=document.documentElement;r.classList.toggle('dark',!!n.theme.dark);
    for(const [k,v] of Object.entries(n.theme))if(typeof v==='string')r.style.setProperty('--'+k,v);
    const el=document.createElement('div');el.className='n in';
    const x=document.createElement('button');x.className='x';x.setAttribute('aria-label','Fechar');x.innerHTML='<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    x.onclick=(e)=>{e.stopPropagation();drop(el)};el.appendChild(x);
    const pic=document.createElement('div');pic.className='pic';const av=document.createElement('div');av.className='av';av.style.backgroundColor=n.avatar.color;
    av.textContent=(n.who||'?').trim().charAt(0).toUpperCase();
    if(n.avatar.url){const img=new Image();img.onload=()=>{av.textContent='';av.style.backgroundImage='url("'+img.src+'")'};img.src=n.avatar.url}
    pic.appendChild(av);if(n.logo){const l=document.createElement('img');l.className='logo';l.src=n.logo;pic.appendChild(l)}el.appendChild(pic);
    const b=document.createElement('div');b.className='b';const h=document.createElement('div');h.className='h';
    text(h,'who',n.who);text(h,'when','agora');b.appendChild(h);text(b,'where',n.where);text(b,'t',n.text,n.mention);el.appendChild(b);
    el.onclick=()=>{say('open',n.id);list.slice().forEach(e=>drop(e))};
    el.onmouseenter=()=>clearTimeout(el._t);el.onmouseleave=()=>{el._t=setTimeout(()=>drop(el),${NOTICE_SHOW_MS})};
    stack.appendChild(el);list.unshift(el);if(list.length>4)drop(list[list.length-1]);
    void el.offsetWidth;el.classList.remove('in');layout();el._t=setTimeout(()=>drop(el),${NOTICE_SHOW_MS});
  };
  </script></body></html>`;
}

function ensureNoticeWin() {
  if (noticeWin && !noticeWin.isDestroyed()) return noticeReady;
  noticeWin = new BrowserWindow({
    width: NOTICE_WIDTH,
    height: NOTICE_HEIGHT,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  noticeWin.setAlwaysOnTop(true, 'screen-saver');
  noticeWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  noticeWin.webContents.on('page-title-updated', (e, title) => {
    e.preventDefault();
    const [what, id] = title.split('-');
    if (what === 'empty') {
      if (noticeWin && !noticeWin.isDestroyed()) noticeWin.hide();
      noticeTargets.clear();
    } else if (what === 'open') {
      const target = noticeTargets.get(id);
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        win.webContents.send('concord:notification-click', target ?? null);
      }
    }
  });
  noticeWin.on('closed', () => {
    noticeWin = null;
    noticeReady = null;
    noticeTargets.clear();
  });
  noticeReady = noticeWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(noticeHtml())}`).catch(() => {});
  return noticeReady;
}

const cssValue = (v) => (typeof v === 'string' && /^[#\w(),.\s%-]{1,40}$/.test(v) ? v : undefined);
const httpUrl = (v) => (typeof v === 'string' && /^https?:\/\//.test(v) ? v.slice(0, 500) : null);

async function showNotice(data) {
  const id = String(++noticeSeq);
  noticeTargets.set(id, data.target ?? null);
  const theme = data.theme ?? {};
  const payload = {
    id,
    who: String(data.who ?? 'Concord').slice(0, 60),
    where: String(data.where ?? '').slice(0, 100),
    text: String(data.text ?? '').slice(0, 300),
    mention: !!data.mention,
    avatar: { url: httpUrl(data.avatar?.url), color: cssValue(data.avatar?.color) ?? '#1f4fd1' },
    logo: noticeLogo,
    theme: {
      card: cssValue(theme.card),
      fg: cssValue(theme.fg),
      muted: cssValue(theme.muted),
      subtle: cssValue(theme.subtle),
      accent: cssValue(theme.accent),
      dark: !!theme.dark,
    },
  };
  await ensureNoticeWin();
  if (!noticeWin || noticeWin.isDestroyed()) return false;
  // canto de cima à direita da tela onde está o mouse
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  noticeWin.setBounds({ x: area.x + area.width - NOTICE_WIDTH - 8, y: area.y + 8, width: NOTICE_WIDTH, height: NOTICE_HEIGHT });
  // JSON vira um literal de JS válido: o texto das pessoas entra como dado, nunca como código
  await noticeWin.webContents.executeJavaScript(`window.push(${JSON.stringify(payload)})`).catch(() => {});
  if (!noticeWin.isVisible()) noticeWin.showInactive();
  return true;
}

handle('concord:show-notice', (_e, data) => showNotice(data ?? {}));

// ------------------------------------------------------------------ chamar atenção (estilo MSN)

const activeNotifications = new Set(); // evita que o coletor de lixo descarte a notificação antes do clique

handle('concord:notify', (_e, opts) => {
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: String(opts?.title ?? 'Concord').slice(0, 120),
    body: String(opts?.body ?? '').slice(0, 300),
    icon: path.join(__dirname, 'build', 'icon.png'),
    silent: true, // o som é do próprio app (e respeita as preferências)
  });
  activeNotifications.add(n);
  const forget = () => activeNotifications.delete(n);
  n.on('click', () => {
    forget();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send('concord:notification-click', opts?.data ?? null);
  });
  n.on('close', forget);
  n.show();
  // pisca na barra de tarefas até a janela receber foco, mas não por cima de jogo em tela cheia: piscar faz
  // o Windows mostrar a barra de tarefas na frente dele
  if (win && !win.isFocused()) {
    void fullscreenInFront().then((busy) => {
      if (!busy && win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
    });
  }
});

let shaking = false;

// Tremida ao vivo: o window-shake.exe (native/window-shake.cpp) sacode a janela que está na frente — o jogo,
// o navegador, o próprio Concord — mexendo a posição dela, então nada congela. Quando não tem janela de
// programa na frente (área de trabalho) ou o Windows não deixa mover, cai na tremida da tela inteira com
// foto: tira uma foto de cada monitor, mostra por cima de tudo numa janela que não recebe clique nem foco,
// sacode e some. A foto fica só na memória deste computador. Jogo em tela cheia exclusiva não treme.
const SHAKE_MS = 750;
const SHAKE_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:#000}
img{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;transform:scale(1.03)}
img.go{animation:s ${SHAKE_MS}ms cubic-bezier(.36,.07,.19,.97) both}
@keyframes s{
0%,100%{transform:scale(1.03) translate(0,0)}10%{transform:scale(1.03) translate(-14px,5px)}
20%{transform:scale(1.03) translate(12px,-7px)}30%{transform:scale(1.03) translate(-12px,-5px)}
40%{transform:scale(1.03) translate(14px,7px)}50%{transform:scale(1.03) translate(-9px,3px)}
60%{transform:scale(1.03) translate(9px,-5px)}70%{transform:scale(1.03) translate(-7px,5px)}
80%{transform:scale(1.03) translate(5px,-3px)}90%{transform:scale(1.03) translate(-2px,2px)}}
</style></head><body><img id="i" alt=""></body></html>`;

async function shakeAllScreens() {
  const displays = screen.getAllDisplays();
  const width = Math.max(...displays.map((d) => Math.round(d.size.width * d.scaleFactor)));
  const height = Math.max(...displays.map((d) => Math.round(d.size.height * d.scaleFactor)));
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
  const overlays = await Promise.all(
    displays.map(async (d) => {
      const source = sources.find((s) => s.display_id === String(d.id)) ?? (displays.length === 1 ? sources[0] : null);
      if (!source || source.thumbnail.isEmpty()) return null;
      const overlay = new BrowserWindow({
        ...d.bounds,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        focusable: false,
        hasShadow: false,
        enableLargerThanScreen: true,
        show: false,
        backgroundColor: '#000000',
        webPreferences: { sandbox: true, contextIsolation: true },
      });
      overlay.setIgnoreMouseEvents(true);
      overlay.setAlwaysOnTop(true, 'screen-saver');
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      await overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(SHAKE_HTML)}`);
      const jpeg = source.thumbnail.toJPEG(85).toString('base64');
      // espera a foto desenhar antes de aparecer, para não piscar preto
      await overlay.webContents.executeJavaScript(
        `new Promise((r) => { const i = document.getElementById('i'); i.onload = i.onerror = r; i.src = 'data:image/jpeg;base64,${jpeg}'; })`,
      );
      overlay.setBounds(d.bounds);
      return overlay;
    }),
  );
  const shown = overlays.filter(Boolean);
  if (!shown.length) return false;
  for (const o of shown) o.showInactive();
  // a animação começa só depois de todas aparecerem, para os monitores tremerem juntos
  await Promise.all(shown.map((o) => o.webContents.executeJavaScript("document.getElementById('i').classList.add('go')")));
  setTimeout(() => shown.forEach((o) => !o.isDestroyed() && o.destroy()), SHAKE_MS + 80);
  return true;
}

const shakerPath = () =>
  app.isPackaged ? path.join(process.resourcesPath, 'window-shake.exe') : path.join(__dirname, 'native', 'window-shake.exe');

/** Sacode ao vivo a janela da frente. Devolve o código de saída do window-shake.exe (ver o .cpp), ou -1 se ele não existe. */
function shakeForegroundWindow() {
  if (process.platform !== 'win32' || !fs.existsSync(shakerPath())) return Promise.resolve(-1);
  return new Promise((resolve) => {
    execFile(shakerPath(), ['--ms', String(SHAKE_MS)], { windowsHide: true, timeout: 5000 }, (err) => {
      resolve(!err ? 0 : typeof err.code === 'number' ? err.code : -1);
    });
  });
}

/** Plano C (sem foto da tela): sacode só a janela do app, se der para mover. */
function shakeAppWindow() {
  if (!win || win.isMinimized() || win.isFullScreen() || win.isMaximized()) return;
  const [x, y] = win.getPosition();
  const offsets = [[-12, 4], [10, -6], [-10, -4], [12, 6], [-8, 2], [8, -4], [-6, 4], [4, -2], [-2, 2], [0, 0]];
  offsets.forEach(([dx, dy], i) =>
    setTimeout(() => {
      if (win && !win.isDestroyed()) win.setPosition(x + dx, y + dy);
    }, i * 40),
  );
}

/** Tem jogo (ou outro programa) em tela cheia na frente? Piscar o botão na barra de tarefas traz a barra por cima dele. */
function fullscreenInFront() {
  if (process.platform !== 'win32' || !fs.existsSync(shakerPath())) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(shakerPath(), ['--fullscreen'], { windowsHide: true, timeout: 2000 }, (err) => resolve(!!err && err.code === 1));
  });
}

// ícone do tema escolhido (ex.: Azulejo): troca o da janela e da barra de tarefas enquanto o app
// está aberto. O atalho e o instalador continuam com o ícone padrão. null volta ao padrão.
handle('concord:set-app-icon', (_event, pngDataUrl) => {
  let img;
  if (typeof pngDataUrl === 'string' && pngDataUrl.startsWith('data:image/png;base64,') && pngDataUrl.length < 2_000_000) {
    img = nativeImage.createFromDataURL(pngDataUrl);
  } else if (pngDataUrl === null) {
    img = nativeImage.createFromPath(APP_ICON);
  }
  if (!img || img.isEmpty()) return;
  if (win && !win.isDestroyed()) win.setIcon(img);
  if (process.platform === 'darwin') app.dock?.setIcon(pngDataUrl === null ? nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')) : img);
});

handle('concord:shake-window', async () => {
  if (!win || shaking) return;
  shaking = true;
  try {
    const live = await shakeForegroundWindow();
    // 0: tremeu ao vivo; 5: jogo em tela cheia exclusiva (nada aparece por cima dele)
    if (live !== 0 && live !== 5 && !(await shakeAllScreens())) shakeAppWindow();
  } catch (err) {
    console.error('[tremida] tela inteira falhou:', err);
    shakeAppWindow();
  } finally {
    setTimeout(() => (shaking = false), SHAKE_MS);
  }
});

// ------------------------------------------------------------------ atualização automática
//
// A interface vem do servidor e já se atualiza a cada deploy. Aqui se atualiza a "casca"
// (Electron + capturador de áudio): o CI publica o instalador e o latest.yml em
// <servidor>/downloads/, o app baixa em segundo plano e instala ao reiniciar ou fechar.

let updateReady = null;

/**
 * Confere a assinatura do instalador baixado (ver update-signature.cjs) com a chave pública que vem no app.
 * O .sig vem do mesmo lugar que o instalador, mas sem a chave privada ninguém consegue fazer um que confira.
 */
async function verifyDownloadedUpdate(info) {
  try {
    const { net } = require('electron');
    const { sha512File, verify } = require('./update-signature.cjs');
    const name = info.files?.[0]?.url ?? info.path;
    // o nome tem a versão (Concord-Setup-1.0.123.exe.sig): cache não atrapalha
    const res = await net.fetch(`${serverOrigin()}/downloads/${encodeURIComponent(path.basename(String(name)))}.sig`);
    if (!res.ok) throw new Error(`sem assinatura (HTTP ${res.status})`);
    const publicKey = fs.readFileSync(path.join(__dirname, 'update-key.pub'), 'utf8');
    const ok = verify(publicKey, info.version, await sha512File(info.downloadedFile), await res.text());
    if (!ok) console.warn('[atualização] assinatura não confere: instalador descartado');
    return ok;
  } catch (err) {
    console.warn('[atualização] não deu para conferir a assinatura:', err?.message ?? err);
    return false;
  }
}
// estado mostrado no botão "Procurar atualizações"
let updateState = { state: 'idle', version: null, progress: 0, error: null };

function setupAutoUpdate() {
  handle('concord:update-status', () => updateReady);
  handle('concord:update-state', () => updateState);
  if (!app.isPackaged) {
    updateState = { ...updateState, state: 'dev' };
    handle('concord:update-check', () => updateState);
    return;
  }
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  // as atualizações vêm do mesmo servidor que o app abre
  autoUpdater.setFeedURL({ provider: 'generic', url: `${serverOrigin()}/downloads/` });

  const setState = (patch) => {
    updateState = { ...updateState, ...patch };
    win?.webContents.send('concord:update-state', updateState);
  };
  autoUpdater.on('checking-for-update', () => setState({ state: 'checking', error: null }));
  autoUpdater.on('update-not-available', () => setState({ state: 'latest' }));
  autoUpdater.on('update-available', (info) => setState({ state: 'downloading', version: info.version, progress: 0 }));
  autoUpdater.on('download-progress', (p) => setState({ state: 'downloading', progress: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    // logo depois deste evento o electron-updater registra "instalar ao fechar", e só se a opção estiver ligada:
    // desliga no próximo instante (o registro já foi feito) e só religa quando a assinatura conferir
    queueMicrotask(() => (autoUpdater.autoInstallOnAppQuit = false));
    setState({ state: 'verifying', version: info.version, progress: 100 });
    void verifyDownloadedUpdate(info).then((ok) => {
      if (!ok) {
        // não baixa de novo até o app reiniciar: senão baixaria o mesmo arquivo a cada 10 min
        autoUpdater.autoDownload = false;
        fs.rm(info.downloadedFile, { force: true }, () => {});
        setState({ state: 'error', error: 'A atualização não tem a assinatura do Concord e foi descartada.' });
        return;
      }
      autoUpdater.autoInstallOnAppQuit = true;
      updateReady = { version: info.version };
      setState({ state: 'ready', version: info.version, progress: 100 });
      win?.webContents.send('concord:update-ready', updateReady);
    });
  });
  autoUpdater.on('error', (err) => {
    console.warn('[atualização]', err?.message ?? err);
    setState({ state: 'error', error: String(err?.message ?? err).slice(0, 200) });
  });

  let lastCheck = 0;
  const check = (minGapMs = 0) => {
    if (updateReady || updateState.state === 'checking' || updateState.state === 'downloading') return;
    if (Date.now() - lastCheck < minGapMs) return;
    lastCheck = Date.now();
    autoUpdater.checkForUpdates().catch(() => {});
  };
  setTimeout(() => check(), 5_000);
  setInterval(() => check(), 10 * 60_000);
  // ao voltar para a janela, verifica de novo (no máximo a cada 5 min)
  app.on('browser-window-focus', () => check(5 * 60_000));

  handle('concord:update-check', () => {
    check();
    return updateState;
  });
  handle('concord:update-install', () => {
    // só depois de a assinatura conferir (ver verifyDownloadedUpdate)
    if (!updateReady) return;
    stopCapture();
    // isSilent=true: sem telas do instalador; isForceRunAfter=true: abre o app de novo
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  });
}

// ------------------------------------------------------------------ ciclo de vida

app.whenReady().then(() => {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Concord',
        submenu: [
          { role: 'reload', label: 'Recarregar' },
          { role: 'toggleDevTools', label: 'Ferramentas do desenvolvedor' },
          { type: 'separator' },
          { role: 'resetZoom', label: 'Zoom normal' },
          { role: 'zoomIn', label: 'Aumentar zoom' },
          { role: 'zoomOut', label: 'Diminuir zoom' },
          { role: 'togglefullscreen', label: 'Tela cheia' },
          { type: 'separator' },
          { label: `Versão ${app.getVersion()}`, enabled: false },
          { type: 'separator' },
          { role: 'quit', label: 'Sair' },
        ],
      },
    ]),
  );
  setupSession();
  createWindow();
  setupAutoUpdate();
  // prepara (escondida) a janelinha da mensagem da tremida, pra ela já aparecer junto na primeira vez
  ensureNudgeMsgWin();
  setTimeout(() => void pollActivity(), 4_000);
  setInterval(() => void pollActivity(), 15_000);
});

app.on('before-quit', stopCapture);
// sair do app de verdade (atualização, sistema desligando): a janela fecha sem perguntar
app.on('before-quit', () => {
  closeAllowed = true;
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
