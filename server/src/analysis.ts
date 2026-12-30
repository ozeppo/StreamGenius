import { Worker } from 'node:worker_threads'
import { all, one, run } from './db.ts'
import { getSettings } from './settings.ts'
import { onScanned } from './library.ts'
import { passages, wordsMood } from './mood.ts'
import { lyricsFor } from './online.ts'
import { MODEL, WORDS_MODEL } from './config.ts'

class Helper {
  worker: Worker | null = null
  next = 1
  jobs = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
  idle: NodeJS.Timeout | undefined
  call<T>(m: Record<string, unknown>): Promise<T> {
    clearTimeout(this.idle)
    if (!this.worker) {
      const w = (this.worker = new Worker(new URL('./worker.ts', import.meta.url), { execArgv: ['--disable-warning=ExperimentalWarning'] }))
      w.unref()
      const down = (e?: Error) => { if (this.worker === w) { this.worker = null; for (const j of this.jobs.values()) j.no(e ?? new Error('The analysis helper stopped.')); this.jobs.clear() } }
      w.on('message', ({ id, value, error }) => {
        const j = this.jobs.get(id); this.jobs.delete(id)
        if (error) j?.no(new Error(error)); else j?.ok(value)
        // The models take a few hundred MB, so let go of them when nobody needs them.
        if (!this.jobs.size) this.idle = setTimeout(() => void this.stop(), 300_000).unref()
      })
      w.on('error', down); w.on('exit', () => down())
    }
    const id = this.next++
    return new Promise((ok, no) => { this.jobs.set(id, { ok, no }); this.worker!.postMessage({ ...m, id }) })
  }
  async stop() { const w = this.worker; this.worker = null; for (const j of this.jobs.values()) j.no(new Error('Stopped.')); this.jobs.clear(); await w?.terminate() }
}
const sound = new Helper(), language = new Helper()
export const stopHelpers = () => Promise.all([sound.stop(), language.stop()])

export const buf = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength)
export const vec = (b: Buffer) => { const v = new Float32Array(b.length >> 2); Buffer.from(v.buffer).set(b); return v }

const fresh = () => ({ state: 'idle' as 'idle' | 'loading' | 'ready' | 'unavailable', problem: null as string | null, retryAt: 0 })
export const model = fresh(), wordsModel = fresh()
export const analysisState = { running: false, perTrackMs: 0 }

async function withModel<T>(fn: () => Promise<T>, model: ReturnType<typeof fresh>): Promise<T | null> {
  if (Date.now() < model.retryAt) return null
  if (model.state !== 'ready') model.state = 'loading'
  try { const v = await fn(); Object.assign(model, { state: 'ready', problem: null }); return v }
  catch (e) {
    const msg = (e as Error).message
    // A bad file is that file's problem. A model that cannot be loaded is everyone's.
    if (model.state === 'ready') throw e
    Object.assign(model, { state: 'unavailable', problem: msg, retryAt: Date.now() + 15 * 60_000 })
    return null
  }
}

export const embedText = (q: string) => withModel(() => language.call<Float32Array>({ op: 'text', q }), model)

const nextTrack = () => one<{ id: number; path: string; duration: number; analysis: string }>(`SELECT id, path, duration, analysis FROM tracks WHERE analysis = 'pending' ORDER BY id LIMIT 1`)
const nextEmbedding = () => one<{ id: number; path: string; duration: number }>(
  `SELECT t.id, t.path, t.duration FROM tracks t LEFT JOIN embeddings e ON e.track_id = t.id WHERE t.analysis = 'done' AND (e.track_id IS NULL OR e.model <> ?) ORDER BY t.id LIMIT 1`, MODEL)

// --- the mood of lyrics ---
const WEEK = 7 * 86_400_000
const nextWords = () => one<{ id: number }>(`SELECT t.id FROM tracks t LEFT JOIN lyric_moods m ON m.track_id = t.id
  WHERE t.analysis = 'done' AND (m.track_id IS NULL OR m.model <> ? OR (m.scores IS NULL AND m.checked_at < ?)) ORDER BY m.checked_at, t.id LIMIT 1`, WORDS_MODEL, Date.now() - WEEK)
/** Reads one track's lyrics. False when there is nothing to do for now. */
async function readWords(): Promise<boolean> {
  if (!getSettings().lyricMood || Date.now() < wordsModel.retryAt) return false
  const t = nextWords()
  if (!t) return false
  const keep = (scores: number[] | null, at = Date.now()) => run('INSERT OR REPLACE INTO lyric_moods (track_id, model, scores, checked_at) SELECT id, ?, ?, ? FROM tracks WHERE id = ?', WORDS_MODEL, scores && JSON.stringify(scores.map((x) => Math.round(x * 1000) / 1000)), at, t.id)
  try {
    const l = await lyricsFor(t.id), parts = l ? passages(l.plain ?? l.lines.map((x) => x.text).join('\n')) : []
    const asked = getSettings().lyrics && (!l || l.source === 'lrclib')
    if (parts.length) {
      const v = await withModel(() => language.call<Float32Array>({ op: 'meaning', parts }), wordsModel)
      if (!v) return false
      keep(wordsMood(v))
    } else {
      // Asked but got no answer at all: the service was out of reach, so try again in an hour, not in a week.
      const answered = !asked || !!l || !!one('SELECT 1 FROM lyrics WHERE track_id = ?', t.id)
      keep(null, answered ? Date.now() : Date.now() - WEEK + 3_600_000)
    }
    // LRCLIB is free and run by volunteers. Go easy on it.
    if (asked) await new Promise((r) => setTimeout(r, 250))
  } catch (e) {
    if ((e as Error).message === 'Stopped.') return false
    keep(null)
  }
  return true
}
/** Tracks without lyrics are looked at again, for when looking them up online has just been turned on. */
export const recheckWords = () => run('DELETE FROM lyric_moods WHERE scores IS NULL')

let going = false
export async function analyseAll() {
  if (going) return
  going = analysisState.running = true
  try {
    for (;;) {
      const s = getSettings()
      if (!s.analyse || s.analysisPaused) break
      const started = Date.now(), t = nextTrack()
      if (t) {
        try {
          const r = await sound.call<{ loudness: number; bpm: number | null; energy: number; peaks: number[]; features: Float32Array }>({ op: 'analyse', path: t.path })
          run(`UPDATE tracks SET loudness=?, bpm=?, energy=?, peaks=?, features=?, analysis='done' WHERE id=?`, r.loudness, r.bpm, r.energy, JSON.stringify(r.peaks), buf(r.features), t.id)
          run('DELETE FROM embeddings WHERE track_id = ?', t.id)
          run('DELETE FROM lyric_moods WHERE track_id = ?', t.id)
        } catch (e) {
          if ((e as Error).message === 'Stopped.') break
          run(`UPDATE tracks SET analysis='failed' WHERE id=?`, t.id)
        }
      } else {
        const m = Date.now() < model.retryAt ? undefined : nextEmbedding()
        if (!m) { if (await readWords()) continue; break }
        try {
          const v = await withModel(() => sound.call<Float32Array>({ op: 'embed', path: m.path, duration: m.duration }), model)
          if (!v) continue
          run('INSERT OR REPLACE INTO embeddings (track_id, model, vector) SELECT id, ?, ? FROM tracks WHERE id = ?', MODEL, buf(v), m.id)
        } catch (e) {
          if ((e as Error).message === 'Stopped.') break
          run(`UPDATE tracks SET analysis='failed' WHERE id=?`, m.id)
        }
      }
      const took = Date.now() - started
      analysisState.perTrackMs = analysisState.perTrackMs ? analysisState.perTrackMs * 0.9 + took * 0.1 : took
    }
  } finally { going = analysisState.running = false }
}
onScanned(() => void analyseAll())
setInterval(() => void analyseAll(), 5 * 60_000).unref()

export function analysisProgress() {
  const c = one<{ total: number; done: number; failed: number; embedded: number }>(`SELECT count(*) total, coalesce(sum(analysis = 'done'), 0) done, coalesce(sum(analysis = 'failed'), 0) failed,
    (SELECT count(*) FROM embeddings WHERE model = ?) embedded FROM tracks`, MODEL)!
  const left = c.total - c.failed - c.done + (model.state === 'unavailable' ? 0 : Math.max(0, c.total - c.failed - c.embedded))
  const words = one<{ read: number; checked: number }>('SELECT count(scores) read, count(*) checked FROM lyric_moods WHERE model = ?', WORDS_MODEL)!
  return { ...c, words: { ...words, on: getSettings().lyricMood, model: wordsModel.state }, running: analysisState.running, model: model.state, modelProblem: model.problem, minutesLeft: analysisState.running ? Math.ceil((left * analysisState.perTrackMs) / 60_000) : null }
}

/**
 * One vector per track, comparable with each other: the model's when every track has one,
 * otherwise the simple description, scaled so no single number outweighs the rest.
 */
export function vectors(ids?: number[]): Map<number, Float32Array> {
  const only = ids ? 'AND t.id IN (SELECT value FROM json_each(?))' : '', args = ids ? [JSON.stringify(ids)] : []
  const rows = all<{ id: number; features: Buffer; vector: Buffer | null }>(
    `SELECT t.id, t.features, e.vector FROM tracks t LEFT JOIN embeddings e ON e.track_id = t.id AND e.model = ? WHERE t.features IS NOT NULL ${only}`, MODEL, ...args)
  if (rows.length && rows.every((r) => r.vector)) return new Map(rows.map((r) => [r.id, vec(r.vector!)]))
  const raw = rows.map((r) => vec(r.features)), dims = raw[0]?.length ?? 0
  for (let d = 0; d < dims; d++) {
    let m = 0, s = 0
    for (const v of raw) m += v[d]
    m /= raw.length
    for (const v of raw) s += (v[d] - m) ** 2
    s = Math.sqrt(s / raw.length) || 1
    for (const v of raw) v[d] = (v[d] - m) / s
  }
  return new Map(rows.map((r, i) => { let n = 0; for (const x of raw[i]) n += x * x; n = Math.sqrt(n) || 1; return [r.id, raw[i].map((x) => x / n)] }))
}
export const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
