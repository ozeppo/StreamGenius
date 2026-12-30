import { watch, type FSWatcher } from 'chokidar'
import { existsSync, statSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { config } from './config.ts'
import { all, one, run, tx } from './db.ts'
import { fail } from './http.ts'
import { folderCover, isAudio, readMeta, saveCover, type Meta } from './media.ts'
import { getSettings } from './settings.ts'

const keyOf = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const within = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)

// --- artists, albums and the search index -------------------------------------------------

export function artistId(name: string) {
  run('INSERT OR IGNORE INTO artists (name, key) VALUES (?, ?)', name.trim(), keyOf(name))
  return one<{ id: number }>('SELECT id FROM artists WHERE key = ?', keyOf(name))!.id
}
export function albumId(title: string, artist: string, year: number | null = null, cover: string | null = null) {
  const a = artistId(artist), key = keyOf(title)
  run('INSERT OR IGNORE INTO albums (title, key, artist_id, year, cover) VALUES (?, ?, ?, ?, ?)', title.trim(), key, a, year, cover)
  const row = one<{ id: number }>('SELECT id FROM albums WHERE artist_id = ? AND key = ?', a, key)!
  run('UPDATE albums SET year = coalesce(year, ?), cover = coalesce(cover, ?) WHERE id = ?', year, cover, row.id)
  return row.id
}
// SQLite folds accents such as "ó", but not letters that have no accent-free form in Unicode, such as "ł".
const FOLD: Record<string, string> = { ł: 'l', đ: 'd', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i', þ: 'th', ð: 'd' }
export const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[łđøßæœıþð]/g, (c) => FOLD[c])
export function reindex(where = '1', ...args: unknown[]) {
  const rows = all<{ id: number; title: string; artist: string; album: string | null }>(
    `SELECT t.id, t.title, ar.name artist, al.title album FROM tracks t JOIN artists ar ON ar.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id WHERE ${where}`, ...args)
  for (const r of rows) {
    run('DELETE FROM tracks_fts WHERE rowid = ?', r.id)
    run('INSERT INTO tracks_fts (rowid, title, artist, album) VALUES (?, ?, ?, ?)', r.id, fold(r.title), fold(r.artist), fold(r.album ?? ''))
  }
}
export function tidy() {
  run('DELETE FROM tracks_fts WHERE rowid NOT IN (SELECT id FROM tracks)')
  run('DELETE FROM albums WHERE id NOT IN (SELECT album_id FROM tracks WHERE album_id IS NOT NULL)')
  run('DELETE FROM artists WHERE id NOT IN (SELECT artist_id FROM tracks) AND id NOT IN (SELECT artist_id FROM albums)')
}

// --- importing one file --------------------------------------------------------------------

export interface Details { title?: string; artist?: string; album?: string | null; year?: number | null; trackNo?: number | null; edited?: boolean }

export async function importFile(path: string, folderId: number, d: Details = {}) {
  const st = await stat(path)
  let m: Meta, broken = false
  try { m = await readMeta(path) } catch { broken = true; m = null! }
  if (broken) return null
  const cover = (m.picture && (await saveCover(m.picture))) || (await folderCover(path))
  return tx(() => {
    const old = one<{ id: number; edited: number }>('SELECT id, edited FROM tracks WHERE path = ?', path)
    const file = [folderId, st.size, Math.round(st.mtimeMs), m.duration, m.codec, m.bitrate, m.sampleRate, m.lossless ? 1 : 0]
    let id: number
    if (old?.edited && !d.edited) {
      run(`UPDATE tracks SET folder_id=?, size=?, mtime=?, duration=?, codec=?, bitrate=?, sample_rate=?, lossless=?, analysis='pending' WHERE id=?`, ...file, old.id)
      id = old.id
    } else {
      const artist = d.artist || m.artist, album = d.album === undefined ? m.album : d.album
      const info = [d.title || m.title, artistId(artist), album ? albumId(album, d.artist ? d.artist : m.albumArtist, d.year ?? m.year, cover) : null,
        d.trackNo ?? m.trackNo, m.discNo, m.genre, d.year ?? m.year, d.edited ? 1 : 0, d.edited || m.tagged ? 0 : 1]
      id = one<{ id: number }>(`INSERT INTO tracks (folder_id, size, mtime, duration, codec, bitrate, sample_rate, lossless,
          title, artist_id, album_id, track_no, disc_no, genre, year, edited, needs_info, path)
        VALUES (?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?, ?)
        ON CONFLICT (path) DO UPDATE SET folder_id=excluded.folder_id, size=excluded.size, mtime=excluded.mtime, duration=excluded.duration, codec=excluded.codec,
          bitrate=excluded.bitrate, sample_rate=excluded.sample_rate, lossless=excluded.lossless, title=excluded.title, artist_id=excluded.artist_id, album_id=excluded.album_id,
          track_no=excluded.track_no, disc_no=excluded.disc_no, genre=excluded.genre, year=excluded.year, edited=excluded.edited, needs_info=excluded.needs_info, analysis='pending'
        RETURNING id`, ...file, ...info, path)!.id
    }
    run('DELETE FROM matches WHERE track_id = ?', id)
    reindex('t.id = ?', id)
    return id
  })
}

export interface Edit { title: string; artist: string; album?: string | null; year?: number | null; trackNo?: number | null }
/** Details from a person, or found by sound. Kept apart from the file, and a rescan leaves them alone. */
export const saveDetails = (id: number, b: Edit, found?: { cover: string | null }) => tx(() => {
  const t = one<{ album_id: number | null; albumTitle: string | null; albumArtist: string | null; cover: string | null }>(
    'SELECT t.album_id, al.title albumTitle, ar.name albumArtist, al.cover FROM tracks t LEFT JOIN albums al ON al.id = t.album_id LEFT JOIN artists ar ON ar.id = al.artist_id WHERE t.id = ?', id)
  if (!t) return fail(404, 'That track does not exist.')
  // The same album title keeps its album, so tracks on a compilation stay together. Once the artist is found, "Unknown artist" is no reason to stay.
  const stay = b.album === t.albumTitle && !(found && t.albumArtist === 'Unknown artist')
  const album = !b.album ? null : stay ? t.album_id : albumId(b.album, b.artist, b.year ?? null, t.cover ?? found?.cover ?? null)
  if (stay && t.album_id && found?.cover) run('UPDATE albums SET cover = coalesce(cover, ?) WHERE id = ?', found.cover, t.album_id)
  run('UPDATE tracks SET title=?, artist_id=?, album_id=?, year=?, track_no=?, edited=1, needs_info=0 WHERE id=?', b.title, artistId(b.artist), album, b.year ?? null, b.trackNo ?? null, id)
  for (const table of ['lyrics', 'lyric_moods', 'matches']) run(`DELETE FROM ${table} WHERE track_id = ?`, id)
  reindex('t.id = ?', id)
  tidy()
})

// --- folders -------------------------------------------------------------------------------

export interface Folder { id: number; path: string }
export const folders = () => all<Folder>('SELECT id, path FROM folders ORDER BY id')
export const isUploadFolder = (f: Folder) => f.path === config.uploadDir

export function addFolder(input: string): Folder {
  const path = resolve(input)
  if (!existsSync(path) || !statSync(path).isDirectory()) fail(400, `The server cannot find the folder ${path}.`)
  const list = folders()
  const parent = list.find((f) => within(path, f.path))
  if (parent) return path === config.uploadDir ? parent : fail(409, `${path} is already covered by ${parent.path}.`)
  const f = tx(() => {
    const row = one<Folder>('INSERT INTO folders (path) VALUES (?) RETURNING id, path', path)!
    for (const c of list.filter((x) => within(x.path, path))) {
      run('UPDATE tracks SET folder_id = ? WHERE folder_id = ?', row.id, c.id)
      run('DELETE FROM folders WHERE id = ?', c.id)
    }
    return row
  })
  void scan()
  refreshWatcher()
  return f
}
export const uploadFolder = () => addFolder(config.uploadDir)

export function removeFolder(id: number) {
  const f = folders().find((x) => x.id === id) ?? fail(404, 'That folder is not in the library.')
  if (isUploadFolder(f)) fail(409, 'Uploaded music is kept in this folder, so it stays in the library.')
  tx(() => { run('DELETE FROM folders WHERE id = ?', id); tidy() })
  refreshWatcher()
}

// --- scanning ------------------------------------------------------------------------------

export const scanState = { running: false, done: 0, total: 0, added: 0, finishedAt: null as number | null, problem: null as string | null }
const after: (() => void)[] = []
export const onScanned = (fn: () => void) => { after.push(fn) }

async function* walk(dir: string): AsyncGenerator<string> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    let dirLike = e.isDirectory(), fileLike = e.isFile()
    if (e.isSymbolicLink()) { const s = await stat(p).catch(() => null); fileLike = !!s?.isFile(); dirLike = false }
    if (dirLike) yield* walk(p)
    else if (fileLike && isAudio(p)) yield p
  }
}

async function scanFolder(f: Folder) {
  const known = new Map(all<{ id: number; path: string; size: number; mtime: number }>('SELECT id, path, size, mtime FROM tracks WHERE folder_id = ?', f.id).map((t) => [t.path, t]))
  const seen = new Set<string>(), fresh: { path: string; size: number; mtime: number }[] = []
  for await (const path of walk(f.path)) {
    seen.add(path)
    const s = await stat(path).catch(() => null)
    if (!s) continue
    const k = known.get(path), mtime = Math.round(s.mtimeMs)
    if (!k || k.size !== s.size || k.mtime !== mtime) fresh.push({ path, size: s.size, mtime })
  }
  const gone = [...known.values()].filter((t) => !seen.has(t.path))
  // An empty mount point must not wipe the library along with everyone's playlists.
  if (!seen.size && known.size) { scanState.problem = `${f.path} looks empty, so its ${known.size} tracks were kept. Is the drive connected?`; gone.length = 0 }
  // A moved file keeps its track, and with it likes and playlists.
  for (const n of [...fresh]) {
    if (known.has(n.path)) continue
    const i = gone.findIndex((g) => g.size === n.size && g.mtime === n.mtime && basename(g.path) === basename(n.path))
    if (i < 0) continue
    run('UPDATE tracks SET path = ? WHERE id = ?', n.path, gone.splice(i, 1)[0].id)
    fresh.splice(fresh.indexOf(n), 1)
  }
  if (gone.length) tx(() => { for (const g of gone) run('DELETE FROM tracks WHERE id = ?', g.id) })
  scanState.total += fresh.length
  for (const n of fresh) {
    if (!folders().some((x) => x.id === f.id)) return
    if ((await importFile(n.path, f.id).catch(() => null)) && !known.has(n.path)) scanState.added++
    scanState.done++
  }
}

let again = false, current: Promise<void> | null = null
export function scan(): Promise<void> {
  if (current) { again = true; return current }
  current = (async () => {
    Object.assign(scanState, { running: true, done: 0, total: 0, added: 0, problem: null })
    do {
      again = false
      for (const f of folders()) await scanFolder(f).catch((e) => { scanState.problem = `Could not read ${f.path}: ${e.message}` })
      tx(tidy)
    } while (again)
  })().finally(() => {
    Object.assign(scanState, { running: false, finishedAt: Date.now() })
    current = null
    for (const fn of after) fn()
  })
  return current
}

let watcher: FSWatcher | null = null, timer: NodeJS.Timeout | undefined
export function refreshWatcher() {
  void watcher?.close()
  watcher = null
  if (!getSettings().watch || process.env.NODE_ENV === 'test') return
  watcher = watch(folders().map((f) => f.path), { ignoreInitial: true, ignored: (p) => basename(p).startsWith('.'), awaitWriteFinish: { stabilityThreshold: 3000 } })
  watcher.on('all', () => { clearTimeout(timer); timer = setTimeout(() => void scan(), 4000) })
  watcher.on('error', () => {})
}
export const stopWatcher = () => { clearTimeout(timer); return watcher?.close() }

// --- what the app sees ---------------------------------------------------------------------

export interface Track {
  id: number; title: string; artist: string; artistId: number; album: string | null; albumId: number | null; cover: string | null
  duration: number; codec: string; bitrate: number | null; lossless: boolean; bpm: number | null; energy: number | null; gain: number; liked: boolean; needsInfo: boolean
  year: number | null; trackNo: number | null
}
const TARGET = -16
/** `tail` is SQL written in this codebase; anything from a request goes through `args`. */
export function trackList(userId: number, tail: string, ...args: unknown[]): Track[] {
  return all<any>(`SELECT t.id, t.title, ar.name artist, t.artist_id artistId, al.title album, t.album_id albumId, al.cover, t.duration, t.codec, t.bitrate, t.lossless,
      t.bpm, t.energy, t.loudness, t.needs_info needsInfo, t.year, t.track_no trackNo,
      EXISTS (SELECT 1 FROM likes l WHERE l.user_id = ? AND l.track_id = t.id) liked
    FROM tracks t JOIN artists ar ON ar.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id ${tail}`, userId, ...args)
    .map(({ loudness, ...t }) => ({ ...t, lossless: !!t.lossless, liked: !!t.liked, needsInfo: !!t.needsInfo, gain: loudness === null ? 0 : Math.max(-24, Math.min(0, TARGET - loudness)) }))
}
export function tracksByIds(userId: number, ids: number[]): Track[] {
  const map = new Map(trackList(userId, 'WHERE t.id IN (SELECT value FROM json_each(?))', JSON.stringify(ids)).map((t) => [t.id, t]))
  return ids.map((i) => map.get(i)).filter((t) => t !== undefined)
}
const ALBUMS = `SELECT al.id, al.title, al.artist_id artistId, ar.name artist, al.cover, al.year, count(t.id) tracks, avg(t.energy) energy, max(t.added_at) addedAt
  FROM albums al JOIN artists ar ON ar.id = al.artist_id JOIN tracks t ON t.album_id = al.id`
export const albumList = (tail: string, ...args: unknown[]) => all<any>(`${ALBUMS} ${tail}`, ...args)

export function ftsQuery(q: string) {
  const words = fold(q).match(/[\p{L}\p{N}]+/gu) ?? []
  return words.slice(0, 12).map((w) => `"${w}"*`).join(' ')
}
