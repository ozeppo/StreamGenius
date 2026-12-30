import { reactive } from 'vue'
import type { Track } from './api'
import { query } from './stores/player'

/** Saving for offline use needs a service worker, which browsers only allow over HTTPS or on localhost. */
export const canSave = 'serviceWorker' in navigator && 'caches' in window && isSecureContext
const read = () => { try { return JSON.parse(localStorage.getItem('sg-offline') ?? '{}') as Record<string, number[]> } catch { return {} } }
export const offline = reactive({ sets: read(), busy: '', done: 0, total: 0 })
const store = () => localStorage.setItem('sg-offline', JSON.stringify(offline.sets))

export async function keep(key: string, tracks: Track[]) {
  Object.assign(offline, { busy: key, done: 0, total: tracks.length })
  try {
    const c = await caches.open('sg-music-1'), covers = await caches.open('sg-covers-1')
    await navigator.storage?.persist?.()
    for (const t of tracks) {
      const path = `/api/tracks/${t.id}/stream`
      if (!(await c.match(path))) { const r = await fetch(`${path}?${query(t)}`); if (!r.ok) throw new Error(`${t.title} could not be saved.`); await c.put(path, r) }
      if (t.cover) for (const s of ['', '-s']) await covers.add(`/api/covers/${t.cover}${s}.webp`).catch(() => {})
      offline.done++
    }
    offline.sets[key] = tracks.map((t) => t.id); store()
  } finally { offline.busy = '' }
}
export async function drop(key: string) {
  const ids = offline.sets[key] ?? []
  delete offline.sets[key]; store()
  const used = new Set(Object.values(offline.sets).flat()), c = await caches.open('sg-music-1')
  for (const id of ids) if (!used.has(id)) await c.delete(`/api/tracks/${id}/stream`)
}
