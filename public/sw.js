// Lets the installed app open without internet. The page itself always comes from
// the network when there is one, so a new release shows on the next open.
const CACHE = 'service-timer-shell';
const SHELL = new URL('./', self.location).href;
const ASSETS = new URL('./assets/', self.location).href;

// Keep one copy of the page and exactly the files it refers to.
async function saveShell(response) {
  const html = await response.clone().text();
  const wanted = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((match) => new URL(match[1], SHELL).href)
    .filter((url) => url.startsWith(ASSETS));

  const cache = await caches.open(CACHE);
  await Promise.all(
    wanted.map(async (url) => {
      if (await cache.match(url)) return;
      const file = await fetch(url, { cache: 'no-cache' });
      // While a release is going out, the host can answer with the web page instead of the
      // file. Saving that would leave the app blank, so give up and try on the next open.
      if (!file.ok || (file.headers.get('content-type') || '').includes('text/html')) {
        throw new Error(`Not ready yet: ${url}`);
      }
      await cache.put(url, file);
    })
  );
  await cache.put(SHELL, response);

  for (const request of await cache.keys()) {
    if (request.url !== SHELL && !wanted.includes(request.url)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(SHELL, { cache: 'no-cache' }).then((response) => {
      if (!response.ok) throw new Error(`App page returned ${response.status}`);
      return saveShell(response);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin + url.pathname === SHELL) {
    event.respondWith(
      fetch(request).then(
        (response) => {
          if (response.ok) event.waitUntil(saveShell(response.clone()).catch(() => {}));
          return response;
        },
        async () => (await caches.match(SHELL)) || Response.error()
      )
    );
  } else if (url.href.startsWith(ASSETS)) {
    // Built file names change whenever their content does, so a saved copy is never out of date.
    event.respondWith(caches.match(request.url).then((saved) => saved || fetch(request)));
  }
});
