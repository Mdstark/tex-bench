import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';

// Writes sw.js, which keeps the app itself available offline. TeX files are cached by the compile worker.
const offline = {
  name: 'offline',
  generateBundle(_options, bundle) {
    const files = ['./', './manifest.webmanifest', './icon.svg', './icon-180.png', ...Object.keys(bundle).filter(f => f !== 'index.html').map(f => './' + f)];
    const version = createHash('sha256').update(files.join() + (bundle['index.html']?.source || '')).digest('hex').slice(0, 10);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const NAME = 'texbench-app-${version}', FILES = ${JSON.stringify(files)};
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('texbench-app-') && k !== NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/texlive/')) return;
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.open(NAME).then(c => c.match('./', { ignoreSearch: true }))));
  else e.respondWith(caches.open(NAME).then(c => c.match(e.request)).then(hit => hit || fetch(e.request)));
});
` });
  },
};
export default defineConfig({ base: './', plugins: [offline], worker: { format: 'es' }, build: { target: 'safari16.4', chunkSizeWarningLimit: 4000 } });
