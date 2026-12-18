/* TaskList - Service Worker
   Versão 2.8.6 - 13/12/2026
   Guarda o app no aparelho para funcionar offline e trata os cliques nas notificações. */

const CACHE = 'lista-v2.14.0';
const SHELL = ['./', './index.html', './manifest.json', './firebase-config.js', './lib-xlsx.js', './lib-mammoth.js', './icon-192.png', './icon-512.png', './badge-96.png'];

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
      c.postMessage({type: 'notif', action: (n.data && n.data.novas) ? 'novas' : action, id, sid});
      try { await c.focus(); } catch (e) { /* alguns navegadores não permitem foco */ }
      return;
    }
    if (n.data && n.data.novas) { await self.clients.openWindow('./?acao=novas'); return; }
    const q = id ? '?acao=' + encodeURIComponent(action) + '&id=' + encodeURIComponent(id) + (sid ? '&sid=' + encodeURIComponent(sid) : '') : '';
    await self.clients.openWindow('./' + q);
  })());
});

// Push do servidor (Apps Script via FCM): resumo das tarefas novas, como no WhatsApp
self.addEventListener('push', event => {
  let raw = {};
  try { raw = event.data ? event.data.json() : {}; } catch (e) { raw = {}; }
  const d = raw.data || raw.notification || raw || {};
  let novos = [];
  try { novos = JSON.parse(d.itens || '[]'); } catch (e) { novos = []; }
  if (!Array.isArray(novos)) novos = [];
  novos = novos.map(x => String(x).slice(0, 120)).filter(Boolean);
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const aberto = all.find(c => c.visibilityState === 'visible');
    if (aberto) { aberto.postMessage({type: 'push'}); return; }
    let antes = [];
    try {
      const ex = await self.registration.getNotifications({tag: 'tl-novas'});
      if (ex.length && ex[0].data && Array.isArray(ex[0].data.itens)) antes = ex[0].data.itens;
    } catch (e) { /* segue sem acumular */ }
    const itens = antes.concat(novos).slice(-30);
    const n = itens.length || Number(d.n) || 1;
    const linhas = itens.slice(0, 3);
    if (n > linhas.length) linhas.push('e mais ' + (n - linhas.length));
    const title = n === 1 ? '1 nova tarefa' : n + ' novas tarefas';
    await self.registration.showNotification(title, {
      body: linhas.join('\n') || String(d.body || 'Abra o TaskList para ver.'),
      icon: 'icon-192.png',
      badge: 'badge-96.png',
      tag: 'tl-novas',
      renotify: true,
      data: {novas: true, itens}
    });
    let base = 0;
    try { const c = await caches.open('tl-state'), r = await c.match('unread'); if (r) base = parseInt(await r.text(), 10) || 0; } catch (e) { base = 0; }
    try { if (self.navigator && self.navigator.setAppBadge) await self.navigator.setAppBadge(base + n); } catch (e) { /* sem suporte */ }
  })());
});
