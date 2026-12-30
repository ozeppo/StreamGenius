// The only file that talks to other services. Each one is off until an administrator turns it on,
// except looking for updates, which sends nothing about the library and can be turned off.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { parseFile } from 'music-metadata'
import { VERSION } from './config.ts'
import { one, run } from './db.ts'
import { fold } from './library.ts'
import { ffmpeg } from './ffmpeg.ts'
import { saveCover } from './media.ts'
import { getSettings } from './settings.ts'

const get = (url: string, ms = 12_000) => fetch(url, { headers: { 'user-agent': `StreamGenius/${VERSION}` }, signal: AbortSignal.timeout(ms) })

// --- lyrics ---
export interface Line { t: number; text: string }
export function parseLrc(s: string): Line[] {
  const out: Line[] = [], offset = Number(s.match(/^\[offset:\s*([+-]?\d+)\]/im)?.[1] ?? 0) / 1000
  for (const row of s.split(/\r?\n/)) {
    const stamps = [...row.matchAll(/\[(\d{1,3}):(\d{2}(?:[.:]\d{1,3})?)\]/g)]
    const text = row.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim()
    for (const m of stamps) out.push({ t: Math.max(0, Number(m[1]) * 60 + Number(m[2].replace(':', '.')) - offset), text })
  }
  return out.sort((a, b) => a.t - b.t)
}

interface Found { trackName: string; artistName: string; duration: number; syncedLyrics: string | null; plainLyrics: string | null }
const bare = (s: string) => fold(s).replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export function sameSong(list: Found[], t: { title: string; artist: string; duration: number }) {
  const artist = bare(t.artist), title = bare(t.title)
  if (!artist || !title) return null
  const same = list.filter((x) => { const a = bare(x.artistName ?? ''); return a && bare(x.trackName ?? '') === title && (a.includes(artist) || artist.includes(a)) && (x.plainLyrics || x.syncedLyrics) })
    .sort((a, b) => Math.abs(a.duration - t.duration) - Math.abs(b.duration - t.duration))
  if (!same.length) return null
  const timed = same.find((x) => x.syncedLyrics && Math.abs(x.duration - t.duration) <= 3)
  if (timed) return { synced: timed.syncedLyrics, plain: timed.plainLyrics }
  const x = same.find((x) => x.plainLyrics) ?? same[0]
  return { synced: null, plain: x.plainLyrics ?? parseLrc(x.syncedLyrics!).map((l) => l.text).join('\n') }
}

export async function lyricsFor(id: number): Promise<{ lines: Line[]; plain: string | null; source: string } | null> {
  type Row = { synced: string | null; plain: string | null; source: string; fetched_at: number }
  const show = (r: Omit<Row, 'fetched_at'>) => (r.synced || r.plain ? { lines: r.synced ? parseLrc(r.synced) : [], plain: r.plain, source: r.source } : null)
  const t = one<{ path: string; title: string; duration: number; artist: string; album: string | null }>(
    'SELECT t.path, t.title, t.duration, ar.name artist, al.title album FROM tracks t JOIN artists ar ON ar.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id WHERE t.id = ?', id)
  if (!t) return null
  const save = (synced: string | null, plain: string | null, source: string) => {
    run('INSERT OR REPLACE INTO lyrics (track_id, synced, plain, source, fetched_at) SELECT id, ?, ?, ?, ? FROM tracks WHERE id = ?', synced, plain, source, Date.now(), id)
    return show({ synced, plain, source })
  }
  const lrc = t.path.slice(0, -extname(t.path).length) + '.lrc'
  if (existsSync(lrc)) { const s = await readFile(lrc, 'utf8'); return parseLrc(s).length ? show({ synced: s, plain: null, source: 'file' }) : show({ synced: null, plain: s, source: 'file' }) }
  const kept = one<Row>('SELECT synced, plain, source, fetched_at FROM lyrics WHERE track_id = ?', id)
  if (kept && kept.source !== 'none') return show(kept)
  const tag = (await parseFile(t.path, { skipCovers: true }).catch(() => null))?.common.lyrics?.[0]
  if (tag?.syncText?.length) return save(tag.syncText.map((l) => { const s = (l.timestamp ?? 0) / 1000; return `[${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}]${l.text}` }).join('\n'), null, 'tags')
  if (tag?.text) return parseLrc(tag.text).length ? save(tag.text, null, 'tags') : save(null, tag.text, 'tags')
  if (!getSettings().lyrics || (kept && Date.now() - kept.fetched_at < 7 * 86_400_000)) return null
  const q = new URLSearchParams({ track_name: t.title, artist_name: t.artist, album_name: t.album ?? '', duration: String(Math.round(t.duration)) })
  const r = await get(`https://lrclib.net/api/get?${q}`).catch(() => null)
  if (r?.ok) { const j = (await r.json()) as { syncedLyrics?: string; plainLyrics?: string }; return save(j.syncedLyrics ?? null, j.plainLyrics ?? null, j.syncedLyrics || j.plainLyrics ? 'lrclib' : 'none') }
  if (r?.status !== 404) return null
  // Another release of the same song has the same words, but only the same length has the same timing.
  const found = await get(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: t.title, artist_name: t.artist })}`).catch(() => null)
  if (!found?.ok) return null
  const m = sameSong((await found.json()) as Found[], t)
  return m ? save(m.synced, m.plain, 'lrclib') : save(null, null, 'none')
}

// --- updates of StreamGenius itself ---
export interface Changes { available: boolean; commits: { title: string; at: string }[] }
/** What the branch has that the installed commit does not. */
export async function changesSince(repo: string, commit: string, branch: string): Promise<Changes> {
  const r = await get(`https://api.github.com/repos/${repo}/compare/${commit}...${branch.split('/').map(encodeURIComponent).join('/')}`).catch(() => null)
  if (!r) throw new LookupError('GitHub is not answering. Try again later.')
  if (r.status === 403 || r.status === 429) throw new LookupError('GitHub has had too many questions from your network. Try again in an hour.')
  if (r.status === 404) throw new LookupError('GitHub does not know the installed version. It may come from a changed copy.')
  if (!r.ok) throw new LookupError('GitHub is not answering properly. Try again later.')
  const j = (await r.json()) as { status: string; commits: { parents: unknown[]; commit: { message: string; committer: { date: string } } }[] }
  // "diverged" means that the history was rewritten: the installed commit is gone from the branch.
  return { available: j.status === 'ahead' || j.status === 'diverged',
    commits: j.commits.filter((c) => c.parents.length < 2).reverse().slice(0, 12).map((c) => ({ title: c.commit.message.split('\n')[0].slice(0, 200), at: c.commit.committer.date })) }
}

// --- identifying a file by its sound ---
/** sure: the sound matches closely and points to one song only, so nobody has to check it. */
export interface Match { score: number; sure: boolean; title: string; artist: string; album: string | null; cover: string | null }
/** The service could not be asked, as opposed to an answer that it does not know the sound. */
export class LookupError extends Error {}
let last = 0
export async function identify(path: string, name = ''): Promise<Match | null> {
  const { identify: on, acoustidKey } = getSettings()
  if (!on || !acoustidKey) return null
  const { stdout } = await ffmpeg(['-json', path], { bin: 'fpcalc', stdout: true, timeoutMs: 60_000 })
    .catch((e) => { throw e?.code === 'ENOENT' ? new LookupError('The fpcalc program is missing on the server. It comes with the package libchromaprint-tools.') : e })
  const fp = JSON.parse(stdout.toString()) as { duration: number; fingerprint: string }
  // AcoustID allows three requests a second.
  const wait = last + 350 - Date.now()
  last = Math.max(Date.now(), last + 350)
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  const away = () => new LookupError('AcoustID is not answering. Try again later.')
  const r = await fetch('https://api.acoustid.org/v2/lookup', { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'user-agent': `StreamGenius/${VERSION}` },
    body: new URLSearchParams({ client: acoustidKey, format: 'json', meta: 'recordings releasegroups compress', duration: String(Math.round(fp.duration)), fingerprint: fp.fingerprint }) }).catch(() => { throw away() })
  const j = (await r.json().catch(() => null)) as any
  if (j?.status !== 'ok') {
    const code = j?.error?.code
    if (code === 4) throw new LookupError('AcoustID did not accept the key. Check it in the settings.')
    if (code === 3) throw new Error('AcoustID could not read the fingerprint.')
    throw away()
  }
  const m = bestMatch(j, name)
  if (!m) return null
  const { group, ...rest } = m
  const art = group ? await get(`https://coverartarchive.org/release-group/${group}/front-500`).catch(() => null) : null
  return { ...rest, cover: art?.ok ? await art.arrayBuffer().then((b) => saveCover(new Uint8Array(b))).catch(() => null) : null }
}
/** One sound can be linked to several songs, some of them by mistake. The file name helps to choose. */
export function bestMatch(j: any, name = ''): (Omit<Match, 'cover'> & { group: string | null }) | null {
  const results = [...(j?.results ?? [])].map((r: any) => ({ score: r.score as number, songs: (r.recordings ?? []).filter((x: any) => x.title && x.artists?.length) as any[] }))
    .filter((r) => r.songs.length).sort((a, b) => b.score - a.score)
  if (!results.length) return null
  const { score } = results[0], hint = ` ${bare(name)} `, by = (x: any) => x.artists.map((a: any) => a.name + (a.joinphrase ?? '')).join('').trim()
  const inName = (s: string) => !!bare(s) && hint.includes(` ${bare(s)} `)
  const narrow = (list: any[], f: (x: any) => boolean) => { const some = list.filter(f); return some.length ? some : list }
  const songs = narrow(narrow(results.filter((r) => r.score >= score - 0.05).flatMap((r) => r.songs), (x) => inName(x.title)), (x) => inName(by(x)))
  const rec = songs[0], different = new Set(songs.map((x) => `${bare(x.title) || x.title}|${bare(by(x)) || by(x)}`)).size
  const groups = rec.releasegroups ?? [], g = groups.find((x: any) => x.type === 'Album' && !x.secondarytypes?.length) ?? groups[0]
  return { score, sure: score > 0.9 && different === 1, title: rec.title, artist: by(rec), album: g?.title ?? null, group: /^[0-9a-f-]{36}$/.test(g?.id ?? '') ? g.id : null }
}
