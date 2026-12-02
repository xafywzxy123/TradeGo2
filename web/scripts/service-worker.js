const scope = new URL(self.registration.scope);
const prefix = 'tradego2-shell:' + scope.pathname + ':';
const cacheName = prefix + '__REVISION__';
const files = __ASSETS__;
const shell = new URL('index.html', scope).href;
const entryAssets = new Set(files.map(file => new URL(file, scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'TRADEGO_ACTIVATE_UPDATE') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scope.origin) return;
  if (request.mode === 'navigate' && (url.pathname === scope.pathname || url.href.split('?')[0] === shell)) {
    event.respondWith((async()=>{
      const cached=()=>caches.open(cacheName).then(c=>c.match(shell));
      if(self.navigator.onLine===false){const hit=await cached();if(hit)return hit;}
      try{return await fetch(request);}catch{return (await cached())??Response.error();}
    })());
    return;
  }
  if (entryAssets.has(url.href)) {
    event.respondWith((async () =>
      (await (await caches.open(cacheName)).match(request)) ?? fetch(request))());
  }
});
