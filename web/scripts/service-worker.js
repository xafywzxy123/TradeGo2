const scope = new URL(self.registration.scope);
const prefix = 'tradego2-shell:' + scope.pathname + ':';
const cacheName = prefix + '__REVISION__';
const files = __ASSETS__;
const shell = new URL('index.html', scope).href;
const entryAssets = new Set(files.map(file => new URL(file, scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files.map(file=>new Request(new URL(file,scope),{cache:'reload'})))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Keep one previous release for still-open tabs; do not touch user storage.
    const previous = keys.filter(key => key.startsWith(prefix) && key !== cacheName);
    await Promise.all(previous.slice(0,-1).map(key => caches.delete(key)));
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
      // The active shell and its lazy chunks must belong to the same release.
      const hit=await cached();
      if(hit)return hit;
      try{return await fetch(request,{cache:'reload'});}catch{return Response.error();}
    })());
    return;
  }
  if (entryAssets.has(url.href) || url.pathname.startsWith(new URL('assets/',scope).pathname)) {
    event.respondWith((async () => {
      const active = await (await caches.open(cacheName)).match(url.href,{ignoreVary:true});
      if(active)return active;
      // Only inspect this project's versioned caches for older hashed assets.
      for(const key of (await caches.keys()).filter(k=>k.startsWith(prefix)&&k!==cacheName).reverse()){
        const previous=await (await caches.open(key)).match(url.href,{ignoreVary:true});
        if(previous)return previous;
      }
      return fetch(request);
    })());
  }
});
