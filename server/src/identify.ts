import type { FastifyInstance } from 'fastify'
import { basename, extname } from 'node:path'
import { all, one, run } from './db.ts'
import { fail, idOf } from './http.ts'
import { saveDetails, tracksByIds } from './library.ts'
import { identify, LookupError, type Match } from './online.ts'
import { getSettings } from './settings.ts'

/** Recognising library tracks without tags by their sound. It only starts when an administrator asks for it. */
interface Item { id: number; path: string }
type Status = 'named' | 'review' | 'none' | 'failed'
const idle = () => ({ running: false, done: 0, total: 0, named: [] as number[], problem: null as string | null })
let state = idle()

const lacking = (id: number) => one<Item>('SELECT id, path FROM tracks WHERE id = ? AND needs_info = 1', id)
const UNCHECKED = 'FROM tracks t LEFT JOIN matches m ON m.track_id = t.id WHERE t.needs_info = 1 AND m.track_id IS NULL'
const keep = (id: number, status: Exclude<Status, 'named'>, m?: Match) =>
  run('INSERT OR REPLACE INTO matches (track_id, status, title, artist, album, cover) VALUES (?, ?, ?, ?, ?, ?)', id, status, m?.title ?? null, m?.artist ?? null, m?.album ?? null, m?.cover ?? null)
/** What the file itself says about its album wins over the answer. */
function apply(id: number, m: Pick<Match, 'title' | 'artist' | 'album' | 'cover'>) {
  const t = one<{ album: string | null; year: number | null; trackNo: number | null }>('SELECT al.title album, t.year, t.track_no trackNo FROM tracks t LEFT JOIN albums al ON al.id = t.album_id WHERE t.id = ?', id)!
  saveDetails(id, { ...t, title: m.title, artist: m.artist, album: t.album ?? m.album }, { cover: m.cover })
}

/** Null when the track was changed, or the database replaced, while waiting for the answer. */
async function check(t: Item, current: () => boolean = () => true): Promise<Status | null> {
  let m: Match | null = null, failed = false
  try { m = await identify(t.path, basename(t.path, extname(t.path))) } catch (e) {
    if (e instanceof LookupError) throw e
    failed = true
  }
  if (!current() || lacking(t.id)?.path !== t.path) return null
  if (m?.sure) { apply(t.id, m); return 'named' }
  const status = failed ? 'failed' : m && m.score > 0.5 ? 'review' : 'none'
  keep(t.id, status, status === 'review' ? m! : undefined)
  return status
}

async function work(s: typeof state) {
  const current = () => s === state && s.running
  try {
    while (current()) {
      const t = one<Item>(`SELECT t.id, t.path ${UNCHECKED} ORDER BY t.id LIMIT 1`)
      if (!t) break
      const r = await check(t, current)
      if (!current()) return
      if (r === 'named') s.named.push(t.id)
      s.done++
    }
  } catch (e) {
    if (!(e instanceof LookupError)) console.error(e)
    s.problem = e instanceof LookupError ? e.message : 'Something went wrong on the server. The log has the details.'
  } finally { s.running = false }
}
/** Forgets the current run. An answer still on its way is then ignored. */
export function stopIdentifying() { state.running = false; state = idle() }

const ready = () => { const s = getSettings(); return s.identify && !!s.acoustidKey }
const need = () => { if (!ready()) fail(409, 'Turn on Identify files online and enter an AcoustID key in the settings first.') }

export async function identifyRoutes(app: FastifyInstance) {
  app.addHook('onRoute', (r) => { r.config = { ...r.config, admin: true } })

  app.get('/api/identify', async (req) => {
    const count = one<{ review: number; none: number }>(`SELECT coalesce(sum(m.status = 'review'), 0) review, coalesce(sum(m.status <> 'review'), 0) none FROM matches m JOIN tracks t ON t.id = m.track_id WHERE t.needs_info = 1`)!
    const review = all<any>(`SELECT m.track_id id, m.title, m.artist, m.album, m.cover, t.path FROM matches m JOIN tracks t ON t.id = m.track_id WHERE t.needs_info = 1 AND m.status = 'review' ORDER BY t.path LIMIT 100`)
    const tracks = new Map(tracksByIds(req.user.id, review.map((r) => r.id)).map((t) => [t.id, t]))
    return { ready: ready(), running: state.running, done: state.done, total: state.total, problem: state.problem, count: { ...count, unchecked: one<{ n: number }>(`SELECT count(*) n ${UNCHECKED}`)!.n },
      review: review.map(({ path, ...r }) => ({ ...r, file: basename(path), track: tracks.get(r.id) })),
      named: tracksByIds(req.user.id, state.named.slice(-100).reverse()), namedCount: state.named.length }
  })
  app.post('/api/identify', async () => {
    need()
    if (state.running) return { ok: true }
    const left = () => one<{ n: number }>(`SELECT count(*) n ${UNCHECKED}`)!.n
    // Everything was looked at before: AcoustID grows, so ask again about those it did not know.
    if (!left()) run(`DELETE FROM matches WHERE status <> 'review'`)
    state = { ...idle(), running: true, total: left() }
    void work(state)
    return { ok: true }
  })
  app.post('/api/identify/stop', async () => { state.running = false; return { ok: true } })
  app.post('/api/tracks/:id/identify', async (req) => {
    need()
    const t = lacking(idOf(req)) ?? fail(404, 'That track already has its details.')
    try {
      const status = await check(t)
      if (status === 'named' && !state.running) state = { ...idle(), named: [...state.named, t.id] }
      return { status, track: tracksByIds(req.user.id, [t.id])[0] ?? null }
    } catch (e) { if (e instanceof LookupError) return fail(502, e.message); throw e }
  })
  const suggestion = (id: number) => one<Match>(`SELECT m.title, m.artist, m.album, m.cover FROM matches m JOIN tracks t ON t.id = m.track_id WHERE m.track_id = ? AND m.status = 'review' AND t.needs_info = 1`, id) ?? fail(404, 'That suggestion is gone.')
  app.post('/api/tracks/:id/match', async (req) => { const id = idOf(req); apply(id, suggestion(id)); return tracksByIds(req.user.id, [id])[0] })
  app.delete('/api/tracks/:id/match', async (req) => { const id = idOf(req); suggestion(id); keep(id, 'none'); return { ok: true } })
}
