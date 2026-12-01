/* Service worker for the locked app: keeps the lock screen and shared files working with no internet. The app itself is
   saved by the lock screen in its own cache, which this must not delete. 20261201-1031 is replaced when publishing. */
const CACHE = "labbook-shell-20261201-1031";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./vendor/pdf.min.js", "./vendor/pdf.worker.min.js", "./vendor/jszip.min.js", "./icon-192.png", "./icon-512.png"];

// A web filter can answer with its own "blocked" page. Only the real lock screen (which has this in it) is accepted.
const MARK = "labbook-licensed-app";
const SLOW = 8000;
const real = async res => !!res && res.ok && (await res.clone().text()).includes(MARK);

// The lock screen: try the network first, and use the saved copy if it fails, is very slow or answers with anything else.
async function lockScreen(req) {
  const c = await caches.open(CACHE), saved = await c.match("./index.html");
  const net = fetch(req).then(async res => {
    if (await real(res)) { await c.put("./index.html", res.clone()); return res; }
    return saved || res;
  }).catch(err => { if (saved) return saved; throw err; });
  return saved ? Promise.race([net, new Promise(done => setTimeout(() => done(saved), SLOW))]) : net;
}

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(CORE);
    // if a filter answered instead, give up and keep the copy saved before
    if (!await real(await c.match("./index.html"))) { await caches.delete(CACHE); throw new Error("blocked"); }
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", e => {
  // also clears the open copies of the app that earlier versions saved
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("labbook-") && k !== CACHE && k !== "labbook-fonts" && k !== "labbook-licensed-app").map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(caches.open("labbook-fonts").then(async c => {
      const hit = await c.match(req); if (hit) return hit;
      try { const res = await fetch(req); c.put(req, res.clone()); return res; } catch (err) { return new Response("", { status: 504 }); }
    }));
    return;
  }
  if (url.origin !== location.origin || url.pathname.includes("/api/") || /\/admin(\.html)?\/?$/.test(url.pathname)) return;
  if (req.mode === "navigate" || url.pathname.endsWith("/index.html")) { e.respondWith(lockScreen(req)); return; }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; })));
});
