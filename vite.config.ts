import fs from 'fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const pkgJson = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf-8')
) as { version?: string };
const RAW_PKG_VERSION = (pkgJson.version || '1.0.1').replace(/^v/i, '');
const APP_DISPLAY_VERSION = `v${RAW_PKG_VERSION}`;
const BUILD_STAMP = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 12);
const APP_CACHE_VERSION = `v18-${BUILD_STAMP}`;
const APP_BUILD_ID = `v18-${BUILD_STAMP}`;

function templeVersionManifestPlugin(): Plugin {
  return {
    name: 'temple-version-manifest',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      if (!fs.existsSync(distDir)) return;
      const manifest = {
        displayVersion: APP_DISPLAY_VERSION,
        version: APP_BUILD_ID,
        cacheVersion: APP_CACHE_VERSION,
        builtAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(distDir, 'version.json'), JSON.stringify(manifest, null, 2));
    },
  };
}

export default defineConfig(() => {
  return {
    define: {
      __APP_VERSION__: JSON.stringify(APP_DISPLAY_VERSION),
      __APP_BUILD_ID__: JSON.stringify(APP_BUILD_ID),
      __APP_CACHE_VERSION__: JSON.stringify(APP_CACHE_VERSION),
    },
    plugins: [
      react(),
      tailwindcss(),
      templeVersionManifestPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [],
        manifest: false,
        workbox: {
          cacheId: `temple-cinema-${APP_CACHE_VERSION}`,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          importScripts: ['/sw-music-notifications.js'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: [
            'index.html',
            'assets/**/*.{js,css,woff,woff2}',
            'offline.html',
            'manifest.webmanifest',
            'favicon.ico',
            'favicon-32.png',
            'icons/icon-192.png',
            'icons/icon-512.png',
            'icons/icon-512-maskable.png',
            'icons/apple-touch-icon.png',
            'ringtone.wav',
            'sw-music-notifications.js',
          ],
          navigateFallback: null,
          runtimeCaching: [
            {
              urlPattern: /\/(?:version\.json|api\/version)(\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: ({ request, url }) =>
                request.mode === 'navigate' &&
                !url.searchParams.has('__aistudio_auth_token') &&
                !url.searchParams.has('__storage_access_granted') &&
                !url.searchParams.has('__auto_close') &&
                !/^\/(?:api|auth|storage|ws|socket\.io|downloads|__|firebase-messaging-sw\.js)/.test(url.pathname),
              handler: 'NetworkFirst',
              options: {
                cacheName: `temple-cinema-pages-${APP_CACHE_VERSION}`,
                networkTimeoutSeconds: 5,
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 60 * 60 * 24,
                },
                cacheableResponse: {
                  statuses: [200],
                },
                plugins: [
                  {
                    handlerDidError: async () => {
                      const cachedAppShell =
                        (await caches.match('/index.html', { ignoreSearch: true })) ||
                        (await caches.match('/', { ignoreSearch: true }));
                      if (cachedAppShell) return cachedAppShell;
                      const offlinePage = await caches.match('/offline.html', {
                        ignoreSearch: true,
                      });
                      return offlinePage || Response.error();
                    },
                  },
                ],
              },
            },
            {
              urlPattern: /\/api\/(?:ai\/|gemini)/i,
              method: 'POST',
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/api\/movies(\/chunked)?/i,
              method: 'POST',
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/(?:downloads\/.*\.apk|api\/download-app|api\/app-zip)(\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/storage\/movies\/|\.(mp4|webm|mkv|mov|m4v|m3u8|ts)(\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/api\/(movies|upcoming)$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'cinema-api-catalog-cache',
                networkTimeoutSeconds: 2,
                expiration: {
                  maxEntries: 12,
                  maxAgeSeconds: 60 * 60 * 24,
                },
                cacheableResponse: {
                  statuses: [200],
                },
              },
            },
            {
              urlPattern: /\/api\/music\/tracks/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'cinema-music-tracks-cache',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60,
                },
                cacheableResponse: {
                  statuses: [200],
                },
              },
            },
            {
              urlPattern: ({ request, url }) =>
                request.destination === 'image' && url.origin === self.location.origin,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'cinema-posters-cache',
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [200],
                },
              },
            },
            {
              urlPattern: ({ request, url }) =>
                request.destination === 'image' && url.origin !== self.location.origin,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'cinema-external-images-cache',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'classic',
          suppressWarnings: true,
        },
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules/three')) return 'vendor-three';
            if (id.includes('node_modules/agora-rtc-sdk-ng')) return 'vendor-agora';
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/socket.io-client') || id.includes('node_modules/engine.io-client')) {
              return 'vendor-socket';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-lucide';
            }
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
