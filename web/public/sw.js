// Keeps the app and saved music available without a connection.
const SHELL = 'sg-shell-1', DATA = 'sg-data-1', COVERS = 'sg-covers-1', MUSIC = 'sg-music-1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
const KEEP = /^\/api\/(bootstrap|player|likes|playlists(\/\d+)?|albums(\/\d+)?|tracks\/\d+\/lyrics)$/

async function network(req, cache, key = req) {
  const c = await caches.open(cache)
  try { const r = await fetch(req); if (r.ok) await c.put(key, r.clone()); return r }
  catch (e) { const hit = await c.match(key); if (hit) return hit; throw e }
}
async function stored(req, cache) {
  const c = await caches.open(cache), hit = await c.match(req)
  if (hit) return hit
  const r = await fetch(req)
  if (r.ok) await c.put(req, r.clone())
  return r
}
async function music(req, url) {
  const hit = await (await caches.open(MUSIC)).match(url.pathname, { ignoreSearch: true })
  if (!hit) return fetch(req)
  const blob = await hit.blob(), m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') || ''), type = hit.headers.get('content-type')
  if (!m) return new Response(blob, { headers: { 'content-type': type, 'content-length': blob.size, 'accept-ranges': 'bytes' } })
  const start = +m[1], end = m[2] ? Math.min(+m[2], blob.size - 1) : blob.size - 1
  if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${blob.size}` } })
  return new Response(blob.slice(start, end + 1, type), { status: 206, headers: { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${blob.size}`, 'accept-ranges': 'bytes' } })
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (/^\/api\/tracks\/\d+\/stream$/.test(url.pathname)) e.respondWith(music(e.request, url))
  else if (url.pathname.startsWith('/api/covers/')) e.respondWith(stored(e.request, COVERS))
  else if (KEEP.test(url.pathname)) e.respondWith(network(e.request, DATA))
  else if (url.pathname.startsWith('/api/')) return
  else if (url.pathname.startsWith('/assets/')) e.respondWith(stored(e.request, SHELL))
  else if (e.request.mode === 'navigate') e.respondWith(network(e.request, SHELL, '/'))
})
