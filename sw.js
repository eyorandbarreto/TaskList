/* TaskList - Service Worker
   Versão 2.8.1 - 13/12/2026
   Guarda o app no aparelho para funcionar offline e trata os cliques nas notificações. */

const CACHE = 'lista-v2.8.1';
const SHELL = ['./', './index.html', './manifest.json', './firebase-config.js', './lib-xlsx.js', './lib-mammoth.js', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => (k.startsWith('pauta-') || k.startsWith('lista-')) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Página do app: busca a versão mais nova quando há internet (até 4 s) e usa a cópia
// guardada quando está offline. Demais arquivos e fontes: cópia guardada, atualizada em segundo plano.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== self.location.origin && !isFont) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await Promise.race([
          fetch(req, {cache: 'no-store'}),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))
        ]);
        if (res && res.ok) { cache.put('./index.html', res.clone()); return res; }
        throw new Error('resposta inválida');
      } catch (e) {
        const cached = await cache.match('./index.html');
        return cached || new Response('Sem conexão', {status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
      }
    })());
    return;
  }

  event.respondWith(
    caches.open(CACHE).then(async cache => {
      const cached = await cache.match(req);
      const network = fetch(req).then(res => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(() => null);
      if (cached) { event.waitUntil(network); return cached; }
      const res = await network;
      return res || new Response('Sem conexão', {status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
    })
  );
});

// Clique na notificação ou nos botões Concluir / Adiar 1h
self.addEventListener('notificationclick', event => {
  const n = event.notification;
  const action = event.action || 'abrir';
  const id = (n.data && n.data.id) || '';
  const sid = (n.data && n.data.sid) || '';
  n.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    if (all.length) {
      const c = all[0];
      c.postMessage({type: 'notif', action, id, sid});
      try { await c.focus(); } catch (e) { /* alguns navegadores não permitem foco */ }
      return;
    }
    const q = id ? '?acao=' + encodeURIComponent(action) + '&id=' + encodeURIComponent(id) + (sid ? '&sid=' + encodeURIComponent(sid) : '') : '';
    await self.clients.openWindow('./' + q);
  })());
});

// Preparado para a etapa 2 (push do servidor via Firebase / Web Push)
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {title: 'TaskList', body: event.data && event.data.text()}; }
  const title = data.title || 'TaskList';
  const opts = {
    body: data.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: data.id || 'lista-push',
    data: {id: data.id || ''},
    actions: data.id ? [{action: 'done', title: 'Concluir'}, {action: 'snooze', title: 'Adiar 1h'}] : []
  };
  event.waitUntil(self.registration.showNotification(title, opts));
});
