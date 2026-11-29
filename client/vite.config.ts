import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const backend = process.env.BACKEND_URL ?? 'http://localhost:3000';
const livekit = process.env.LIVEKIT_DEV_URL ?? 'http://localhost:7880';

/** Commit em execução: o CI escreve build-commit.txt antes do deploy (a VPS não recebe o .git); fora dele, tenta o git. */
function buildCommit() {
  try {
    return readFileSync(new URL('./build-commit.txt', import.meta.url), 'utf8').trim().slice(0, 12);
  } catch {
    try {
      return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      return 'dev';
    }
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      workbox: {
        // push no celular: recebe a notificação e o toque nela (ver public/push-sw.js e server/src/push.ts)
        importScripts: ['push-sw.js'],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        // Navegação para estes caminhos vai para a rede. O resto recebe o app guardado no cache (navigateFallback),
        // então tudo que não é o app precisa estar aqui: sem isso o service worker devolve o app no lugar.
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/socket\.io\//,
          /^\/uploads\//,
          // páginas do site (HTML próprio, servidas pelo Express)
          /^\/inicio\//,
          /^\/instalar\//,
          /^\/privacidade\//,
          /^\/termos\//,
          /^\/contribuir\//,
          /^\/offline\.html/,
          // instaladores: clicar em "Baixar" abria o app em vez de baixar o .exe/.dmg
          /^\/downloads\//,
          // servidos pelo Caddy, fora do app: o Grafana caía no login do Concord
          /^\/grafana/,
          /^\/livekit\//,
        ],
        offlineGoogleAnalytics: false,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'google-fonts-css', expiration: { maxEntries: 10, maxAgeSeconds: 365 * 24 * 60 * 60 } },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'google-fonts-woff', expiration: { maxEntries: 30, maxAgeSeconds: 365 * 24 * 60 * 60 } },
          },
          {
            // menos os vídeos dos clipes: grandes, e o player pede aos pedaços (Range), que o cache não atende
            urlPattern: /\/uploads\/(?!highlights\/).*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'user-uploads', expiration: { maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60 } },
          },
          {
            // modelos de supressão de ruído (o DeepFilterNet3 tem 24 MB): baixa uma vez e fica; sem isso cada
            // reinício do microfone podia depender da rede, e um dia de rede ruim trocava o modelo sem avisar
            urlPattern: /\/vendor\/.*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'noise-models', expiration: { maxEntries: 20, maxAgeSeconds: 365 * 24 * 60 * 60 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
      manifest: false,
    }),
  ],
  build: {
    // worklet de áudio (supressão de ruído, portão, medidor) nunca vira data: embutido no código, mesmo pequeno: a CSP
    // só deixa o navegador carregar worklet do próprio site, e um data: bloqueado derruba o processamento do microfone
    assetsInlineLimit: (filePath: string) => (/worklet\.js$/i.test(filePath) ? false : undefined),
  },
  define: {
    // só pra mostrar no "Modo desenvolvedor" das configurações quando esse build do client foi gerado
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __COMMIT__: JSON.stringify(buildCommit()),
  },
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    proxy: {
      '/api': backend,
      '/socket.io': { target: backend, ws: true },
      // fotos, sons e vídeos dos clipes (na produção quem entrega é o próprio servidor)
      '/uploads': backend,
      '/livekit': { target: livekit, ws: true, rewrite: (p) => p.replace(/^\/livekit/, '') },
    },
  },
});
