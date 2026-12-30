import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { dot, embedText, model, vec, vectors } from './analysis.ts'
import { MODEL, WORDS_MODEL } from './config.ts'
import { all, one } from './db.ts'
import { soundGap, soundMood, wordsGap } from './mood.ts'
import { idOf, parse, fail } from './http.ts'
import { tracksByIds } from './library.ts'

export interface Point { id: number; bpm: number | null; energy: number | null; artistId: number; v: Float32Array | null; sound?: [number, number] | null; words?: number[] | null }

/** Half and double time feel alike, so 70 and 140 BPM count as close. Returns 0 to 1. */
export function tempoGap(a: number | null, b: number | null) {
  if (!a || !b) return 0.3
  const o = Math.abs(Math.log2(a / b)) % 1
  return Math.min(o, 1 - o) * 2
}
/**
 * A jump in mood, by sound and by what the lyrics say. Lyrics weigh the most: a song about a funeral and one about
 * a party can share a beat. An unknown mood counts as a middling jump, so tracks without lyrics are not favoured.
 */
export const moodGap = (a: Point, b: Point) => 0.3 * (a.sound && b.sound ? soundGap(a.sound, b.sound) : 0.2) + 1.2 * (a.words && b.words ? wordsGap(a.words, b.words) : 0.25)
/** Cosine distance is stretched by the typical distance in this list, so a playlist of one genre still sorts well.
 * Not without limit: between near-identical sounds the differences are noise. */
export function gapFn(points: Point[]) {
  const sample: number[] = []
  for (let i = 0; i < points.length && sample.length < 400; i++) { const a = points[i].v, b = points[(i * 7 + 3) % points.length].v; if (a && b && a !== b) sample.push(1 - dot(a, b)) }
  const typical = Math.max(0.05, sample.sort((a, b) => a - b)[sample.length >> 1] || 1)
  return (a: Point, b: Point) => 0.6 * (a.v && b.v ? Math.min(2, (1 - dot(a.v, b.v)) / typical) : 1) + 0.2 * tempoGap(a.bpm, b.bpm)
    + 0.35 * Math.abs((a.energy ?? 50) - (b.energy ?? 50)) / 50 + (a.artistId === b.artistId ? 0.12 : 0) + moodGap(a, b)
}

/** Shortest path through the tracks from the first one: nearest neighbour, then untangling crossed stretches (2-opt). */
export function smoothOrder(points: Point[]): number[] {
  const n = points.length
  if (n < 3) return points.map((p) => p.id)
  const gap = gapFn(points), d = new Float32Array(n * n)
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) d[i * n + j] = d[j * n + i] = gap(points[i], points[j])
  const path = [0], left = new Set(Array.from({ length: n - 1 }, (_, i) => i + 1))
  while (left.size) {
    const at = path[path.length - 1]
    let best = -1, bd = Infinity
    for (const j of left) if (d[at * n + j] < bd) { bd = d[at * n + j]; best = j }
    path.push(best); left.delete(best)
  }
  const until = Date.now() + 250
  for (let better = true; better && Date.now() < until;) {
    better = false
    for (let i = 1; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
      const a = path[i - 1], b = path[i], c = path[j], e = path[j + 1]
      const now = d[a * n + b] + (e === undefined ? 0 : d[c * n + e]), then = d[a * n + c] + (e === undefined ? 0 : d[b * n + e])
      if (then < now - 1e-6) { for (let x = i, y = j; x < y; x++, y--) [path[x], path[y]] = [path[y], path[x]]; better = true }
    }
  }
  return path.map((i) => points[i].id)
}

function points(ids?: number[]): Point[] {
  const v = vectors(ids)
  return all<Omit<Point, 'v' | 'words'> & { words: string | null }>(`SELECT t.id, t.bpm, t.energy, t.artist_id artistId, m.scores words FROM tracks t LEFT JOIN lyric_moods m ON m.track_id = t.id AND m.model = ? ${ids ? 'WHERE t.id IN (SELECT value FROM json_each(?))' : ''}`, WORDS_MODEL, ...(ids ? [JSON.stringify(ids)] : []))
    .map((p) => { const x = v.get(p.id) ?? null; return { ...p, v: x, sound: soundMood(x, MODEL), words: p.words ? JSON.parse(p.words) : null } })
}

/** At most `per` tracks by one artist, so a radio does not become an album. */
function spread(sorted: Point[], count: number, per = 3) {
  const seen = new Map<number, number>()
  const out = sorted.filter((p) => { const k = (seen.get(p.artistId) ?? 0) + 1; seen.set(p.artistId, k); return k <= per }).slice(0, count)
  return out.length >= Math.min(count, sorted.length) ? out : [...out, ...sorted.filter((p) => !out.includes(p))].slice(0, count)
}
export function similar(id: number, count: number, skip: number[] = []) {
  const all = points(), seed = all.find((p) => p.id === id) ?? fail(404, 'That track does not exist.'), gap = gapFn(all), no = new Set([id, ...skip])
  const rest = all.filter((p) => !no.has(p.id)).map((p) => ({ p, g: gap(seed, p) })).sort((a, b) => a.g - b.g).map((x) => x.p)
  return { seed, list: spread(rest, count) }
}

// A new mix every day, the same all day.
const daily = (id: number) => { const x = Math.sin(id * 12.9898 + Math.floor(Date.now() / 86_400_000) * 78.233) * 43758.5453; return x - Math.floor(x) }
const MIXES = {
  'warm-up': { name: 'Warm-up', about: 'Starts easy, then picks up.', low: 25, high: 95, dir: 1, len: 12 },
  'deep-focus': { name: 'Deep focus', about: 'Steady energy, nothing that jumps out.', low: 20, high: 50, dir: 0, len: 30 },
  'wind-down': { name: 'Wind down', about: 'From lively to quiet for the end of the day.', low: 0, high: 65, dir: -1, len: 16 },
} as const
type MixId = keyof typeof MIXES
function mix(key: MixId) {
  const m = MIXES[key], pool = points().filter((p) => p.energy !== null && p.energy >= m.low && p.energy <= m.high)
  if (pool.length < 5) return []
  if (!m.dir) return smoothOrder(spread(pool.sort((a, b) => daily(a.id) - daily(b.id)), m.len))
  // One pick per energy step, so the mix climbs or falls evenly.
  const picks: Point[] = []
  for (let i = 0; i < m.len; i++) {
    const want = m.low + ((m.high - m.low) * i) / (m.len - 1)
    const c = pool.filter((p) => !picks.includes(p)).sort((a, b) => Math.abs(a.energy! - want) + daily(a.id) * 12 - Math.abs(b.energy! - want) - daily(b.id) * 12)[0]
    if (c) picks.push(c)
  }
  return picks.sort((a, b) => (a.energy! - b.energy!) * m.dir).map((p) => p.id)
}

const phrase = (q: string) => `This is a ${q} song.`
const NEUTRAL = ['music', 'calm', 'loud', 'electronic', 'acoustic guitar', 'piano', 'vocal', 'drum', 'orchestral', 'bass', 'happy', 'sad', 'fast', 'slow', 'noise']
let neutral: Float32Array | null = null
/** Some tracks sit close to every description. Their average closeness is taken off, so they do not crowd the results. */
async function neutralVector() {
  if (neutral) return neutral
  let sum: Float32Array | null = null
  for (const q of NEUTRAL) {
    const v = await embedText(phrase(q))
    if (!v) return null
    sum = sum ? sum.map((x, i) => x + v[i]) : v
  }
  return (neutral = sum!.map((x) => x / NEUTRAL.length))
}

export async function aiRoutes(app: FastifyInstance) {
  const ids = z.array(z.number().int().positive()).min(1).max(5000)
  app.post('/api/shuffle', async (req) => {
    const b = parse(z.object({ trackIds: ids, startId: z.number().int().optional() }), req.body)
    const unique = [...new Set(b.trackIds)], start = b.startId && unique.includes(b.startId) ? b.startId : unique[0]
    const map = new Map(points(unique).map((p) => [p.id, p]))
    const ordered = [start, ...unique.filter((i) => i !== start)].map((i) => map.get(i)).filter((p) => !!p)
    // Tracks without an analysis yet cannot be placed, so they go last.
    const known = ordered.filter((p) => p.v || p.id === start), rest = ordered.filter((p) => !p.v && p.id !== start)
    return { trackIds: [...smoothOrder(known.slice(0, 1200)), ...known.slice(1200).map((p) => p.id), ...rest.map((p) => p.id)], analysed: known.length, total: ordered.length }
  })

  app.get('/api/tracks/:id/similar', async (req) => {
    const { skip, count } = parse(z.object({ skip: z.string().max(4000).default(''), count: z.coerce.number().int().min(1).max(50).default(20) }), req.query)
    return tracksByIds(req.user.id, similar(idOf(req), count, skip.split(',').map(Number)).list.map((p) => p.id))
  })
  app.get('/api/tracks/:id/radio', async (req) => {
    const { seed, list } = similar(idOf(req), 40)
    return tracksByIds(req.user.id, smoothOrder([seed, ...list]))
  })

  // Tracks spread evenly from calm to energetic, for the slider on the home screen.
  app.get('/api/mood', async (req) => {
    const rows = all<{ id: number; energy: number }>('SELECT id, energy FROM tracks WHERE energy IS NOT NULL ORDER BY energy, id')
    const n = Math.min(24, rows.length)
    return tracksByIds(req.user.id, Array.from({ length: n }, (_, i) => { const from = Math.floor((i * rows.length) / n), to = Math.floor(((i + 1) * rows.length) / n); return rows[from + Math.floor(daily(i + 1) * (to - from))].id }))
  })

  const known = (k: string): MixId => (Object.hasOwn(MIXES, k) ? (k as MixId) : fail(404, 'That mix does not exist.'))
  app.get('/api/mixes', async () => (Object.keys(MIXES) as MixId[]).map((k) => {
    const list = mix(k)
    return { id: k, name: MIXES[k].name, about: MIXES[k].about, tracks: list.length, seconds: one<{ s: number }>('SELECT coalesce(sum(duration), 0) s FROM tracks WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(list))!.s }
  }).filter((m) => m.tracks))
  app.get('/api/mixes/:id', async (req) => { const k = known((req.params as { id: string }).id); return { name: MIXES[k].name, about: MIXES[k].about, tracks: tracksByIds(req.user.id, mix(k)) } })

  app.get('/api/describe', async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().min(3).max(200) }), req.query)
    const rows = all<{ track_id: number; vector: Buffer; artistId: number }>('SELECT e.track_id, e.vector, t.artist_id artistId FROM embeddings e JOIN tracks t ON t.id = e.track_id WHERE e.model = ?', MODEL)
    if (rows.length < 5) return { state: model.state === 'unavailable' ? 'unavailable' : 'learning', tracks: [] }
    const v = await embedText(phrase(q)).catch(() => null), n = v && (await neutralVector().catch(() => null))
    if (!v || !n) return { state: 'unavailable', tracks: [] }
    const wanted = v.map((x, i) => x - n[i])
    const best = rows.map((r) => ({ id: r.track_id, s: dot(wanted, vec(r.vector)) })).sort((a, b) => b.s - a.s).slice(0, 12)
    return { state: 'ready', tracks: tracksByIds(req.user.id, best.map((b) => b.id)) }
  })
}
