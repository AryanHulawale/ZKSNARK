// Lets the pages open without a connection (a service worker). A phone keeps recording with
// no signal; with this it can also be opened there.
//
// It keeps the app itself and nothing else: no answers, no zones, no proving keys. Whatever
// it doesn't handle goes to the server as if it weren't there.

const CACHE = "app";
const PATIENCE = 5000; // ms for a page over a bad connection, before the kept one is shown

self.addEventListener("install", () => void self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const isAsset = (url) => url.origin === self.location.origin && url.pathname.startsWith("/assets/");

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || /^\/(api|circuit)\//.test(url.pathname)) return;
  if (request.mode === "navigate") event.respondWith(page(event));
  else if (isAsset(url)) event.respondWith(asset(request));
});

// Every screen is the same page. The newest one, unless it can't be had.
async function page(event) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match("/");
  const asked = fetch(event.request).then((response) => {
    const isPage = response.ok && String(response.headers.get("content-type")).startsWith("text/html");
    if (isPage) event.waitUntil(cache.put("/", response.clone()));
    return response;
  });
  if (!kept) return asked;
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, PATIENCE, kept)));
  try {
    const response = await Promise.race([asked, late]);
    return response.status >= 500 ? kept : response;
  } catch {
    return kept;
  } finally {
    clearTimeout(timer);
  }
}

// These have a hash of their contents in their names, so a kept one is as good as a new one.
async function asset(request) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

// The page says which files it uses, once it has them all: the first time they were there
// before this was. The others belong to an older version.
self.addEventListener("message", (event) => event.waitUntil(keepOnly(event.data.using)));

async function keepOnly(using) {
  const cache = await caches.open(CACHE);
  const files = new Set(using.filter((url) => isAsset(new URL(url))));
  for (const request of await cache.keys()) if (isAsset(new URL(request.url)) && !files.has(request.url)) await cache.delete(request);
  await Promise.all([...files].map((url) => asset(url).catch(() => {})));
  if (!(await cache.match("/"))) {
    const response = await fetch("/");
    if (response.ok) await cache.put("/", response);
  }
}
