import type { FastifyInstance } from 'fastify'
import { createReadStream, existsSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { can } from './auth.ts'
import { config } from './config.ts'
import { all, one, run, tx } from './db.ts'
import { fail, idOf, parse } from './http.ts'
import { albumId, albumList, artistId, ftsQuery, reindex, tidy, trackList, tracksByIds } from './library.ts'
import { saveCover } from './media.ts'

const ids = z.array(z.number().int().positive()).min(1).max(5000)
const sorts: Record<string, string> = { added: 'addedAt DESC, al.id DESC', artist: 'ar.key, al.year, al.key', year: 'al.year DESC, al.key', calm: 'energy IS NULL, energy', title: 'al.key' }
const trackSorts: Record<string, string> = { added: 't.added_at DESC, t.id DESC', title: 't.title COLLATE NOCASE', artist: 'ar.key, al.key, t.disc_no, t.track_no', calm: 't.energy IS NULL, t.energy' }
const pick = (map: Record<string, string>, v: unknown, d: string) => (typeof v === 'string' && Object.hasOwn(map, v) ? map[v] : map[d])

export async function catalogRoutes(app: FastifyInstance) {
  app.get('/api/covers/:name', async (req, reply) => {
    const { name } = req.params as { name: string }
    if (!/^[0-9a-f]{40}(-s)?\.webp$/.test(name)) fail(404, 'Not found.')
    const file = join(config.coverDir, name)
    if (!existsSync(file)) fail(404, 'Not found.')
    return reply.type('image/webp').header('cache-control', 'private, max-age=31536000, immutable').send(createReadStream(file))
  })

  app.get('/api/albums', async (req) => {
    const { sort } = req.query as { sort?: string }
    return albumList(`GROUP BY al.id ORDER BY ${pick(sorts, sort, 'added')}`)
  })
  app.get('/api/albums/:id', async (req) => {
    const album = albumList('WHERE al.id = ? GROUP BY al.id', idOf(req))[0] ?? fail(404, 'That album does not exist.')
    return { ...album, tracks: trackList(req.user.id, 'WHERE t.album_id = ? ORDER BY t.disc_no, t.track_no, t.title', album.id) }
  })
  app.get('/api/artists', async () => all(`SELECT ar.id, ar.name, ar.image, count(DISTINCT t.id) tracks,
      (SELECT al.cover FROM albums al WHERE al.artist_id = ar.id AND al.cover IS NOT NULL LIMIT 1) cover
    FROM artists ar JOIN tracks t ON t.artist_id = ar.id GROUP BY ar.id ORDER BY ar.key`))
  app.get('/api/artists/:id', async (req) => {
    const a = one<any>('SELECT id, name, image FROM artists WHERE id = ?', idOf(req)) ?? fail(404, 'That artist does not exist.')
    return { ...a, albums: albumList('WHERE al.artist_id = ? GROUP BY al.id ORDER BY al.year DESC, al.key', a.id),
      tracks: trackList(req.user.id, `WHERE t.artist_id = ? ORDER BY (SELECT count(*) FROM plays p WHERE p.track_id = t.id) DESC, t.title LIMIT 200`, a.id) }
  })
  app.get('/api/tracks', async (req) => {
    const q = parse(z.object({ sort: z.string().optional(), offset: z.coerce.number().int().min(0).default(0), needsInfo: z.string().optional() }), req.query)
    const where = q.needsInfo ? 'WHERE t.needs_info = 1' : ''
    return { total: one<{ n: number }>(`SELECT count(*) n FROM tracks t ${where}`)!.n,
      tracks: trackList(req.user.id, `${where} ORDER BY ${pick(trackSorts, q.sort, 'added')} LIMIT 200 OFFSET ?`, q.offset) }
  })
  app.get('/api/tracks/:id', async (req) => {
    const t = tracksByIds(req.user.id, [idOf(req)])[0] ?? fail(404, 'That track does not exist.')
    const { peaks } = one<{ peaks: string | null }>('SELECT peaks FROM tracks WHERE id = ?', t.id)!
    return { ...t, peaks: peaks ? JSON.parse(peaks) : null }
  })

  app.patch('/api/tracks/:id', async (req) => {
    if (!can.edit(req.user)) fail(403, 'Your account cannot edit track details.')
    const id = idOf(req)
    const b = parse(z.object({ title: z.string().trim().min(1, 'Enter a title.').max(300), artist: z.string().trim().min(1, 'Enter an artist.').max(300),
      album: z.string().trim().max(300).nullish(), year: z.number().int().min(1000).max(3000).nullish(), trackNo: z.number().int().min(1).max(999).nullish() }), req.body)
    const t = one<{ album_id: number | null; albumTitle: string | null; albumArtist: string | null; cover: string | null }>(
      'SELECT t.album_id, al.title albumTitle, ar.name albumArtist, al.cover FROM tracks t LEFT JOIN albums al ON al.id = t.album_id LEFT JOIN artists ar ON ar.id = al.artist_id WHERE t.id = ?', id)
    if (!t) return fail(404, 'That track does not exist.')
    tx(() => {
      // The same album title keeps its album, so tracks on a compilation stay together.
      const album = !b.album ? null : b.album === t.albumTitle ? t.album_id : albumId(b.album, b.artist, b.year ?? null, t.cover)
      run('UPDATE tracks SET title=?, artist_id=?, album_id=?, year=?, track_no=?, edited=1, needs_info=0 WHERE id=?', b.title, artistId(b.artist), album, b.year ?? null, b.trackNo ?? null, id)
      run('DELETE FROM lyrics WHERE track_id = ?', id)
      run('DELETE FROM lyric_moods WHERE track_id = ?', id)
      reindex('t.id = ?', id)
      tidy()
    })
    return tracksByIds(req.user.id, [id])[0]
  })
  app.delete('/api/tracks/:id', { config: { admin: true } }, async (req) => {
    const t = one<{ id: number; path: string }>('SELECT id, path FROM tracks WHERE id = ?', idOf(req)) ?? fail(404, 'That track does not exist.')
    if (!t.path.startsWith(config.uploadDir + '/')) fail(409, 'This file is in one of your own folders. Delete it there and it leaves the library.')
    await unlink(t.path).catch(() => {})
    tx(() => { run('DELETE FROM tracks WHERE id = ?', t.id); tidy() })
    return { ok: true }
  })

  const image = async (req: any) => {
    if (!can.edit(req.user)) fail(403, 'Your account cannot change pictures.')
    const f = await req.file({ limits: { fileSize: 20 * 1024 * 1024 } })
    return (f && (await saveCover(await f.toBuffer()))) || fail(400, 'That file is not a picture the server can read.')
  }
  app.post('/api/albums/:id/cover', async (req) => { const c = await image(req); run('UPDATE albums SET cover = ? WHERE id = ?', c, idOf(req)); return { cover: c } })
  app.post('/api/artists/:id/image', async (req) => { const c = await image(req); run('UPDATE artists SET image = ? WHERE id = ?', c, idOf(req)); return { image: c } })

  app.put('/api/tracks/:id/like', async (req) => {
    const id = idOf(req)
    if (!one('SELECT 1 FROM tracks WHERE id = ?', id)) fail(404, 'That track does not exist.')
    run('INSERT OR IGNORE INTO likes (user_id, track_id) VALUES (?, ?)', req.user.id, id)
    return { liked: true }
  })
  app.delete('/api/tracks/:id/like', async (req) => { run('DELETE FROM likes WHERE user_id = ? AND track_id = ?', req.user.id, idOf(req)); return { liked: false } })
  app.get('/api/likes', async (req) => trackList(req.user.id, 'JOIN likes k ON k.track_id = t.id AND k.user_id = ? ORDER BY k.created_at DESC', req.user.id))

  // --- playlists: private to whoever made them ---
  const mine = (req: any) => one<{ id: number; name: string }>('SELECT id, name FROM playlists WHERE id = ? AND user_id = ?', idOf(req), req.user.id) ?? fail(404, 'That playlist does not exist.')
  const touch = (id: number) => run('UPDATE playlists SET updated_at = ? WHERE id = ?', Date.now(), id)
  const append = (playlist: number, tracks: number[]) => {
    let pos = one<{ n: number }>('SELECT coalesce(max(position), 0) n FROM playlist_tracks WHERE playlist_id = ?', playlist)!.n
    for (const t of tracks) run('INSERT INTO playlist_tracks (playlist_id, track_id, position) SELECT ?, id, ? FROM tracks WHERE id = ?', playlist, ++pos, t)
    touch(playlist)
  }
  app.get('/api/playlists', async (req) => all(`SELECT p.id, p.name, count(pt.id) tracks,
      (SELECT al.cover FROM playlist_tracks x JOIN tracks t ON t.id = x.track_id JOIN albums al ON al.id = t.album_id WHERE x.playlist_id = p.id AND al.cover IS NOT NULL ORDER BY x.position LIMIT 1) cover
    FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id WHERE p.user_id = ? GROUP BY p.id ORDER BY p.updated_at DESC`, req.user.id))
  app.post('/api/playlists', async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(1, 'Enter a name.').max(100), trackIds: ids.optional() }), req.body)
    return tx(() => {
      const p = one<{ id: number }>('INSERT INTO playlists (user_id, name) VALUES (?, ?) RETURNING id, name', req.user.id, b.name)!
      if (b.trackIds) append(p.id, b.trackIds)
      return p
    })
  })
  app.get('/api/playlists/:id', async (req) => {
    const p = mine(req)
    const entries = all<{ id: number; track_id: number }>('SELECT id, track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position', p.id)
    const map = new Map(tracksByIds(req.user.id, [...new Set(entries.map((e) => e.track_id))]).map((t) => [t.id, t]))
    return { ...p, tracks: entries.map((e) => ({ ...map.get(e.track_id)!, entryId: e.id })) }
  })
  app.patch('/api/playlists/:id', async (req) => {
    const p = mine(req), b = parse(z.object({ name: z.string().trim().min(1, 'Enter a name.').max(100) }), req.body)
    run('UPDATE playlists SET name = ? WHERE id = ?', b.name, p.id)
    return { ok: true }
  })
  app.delete('/api/playlists/:id', async (req) => { run('DELETE FROM playlists WHERE id = ?', mine(req).id); return { ok: true } })
  app.post('/api/playlists/:id/tracks', async (req) => {
    const p = mine(req), b = parse(z.object({ trackIds: ids }), req.body)
    tx(() => append(p.id, b.trackIds))
    return { ok: true }
  })
  app.delete('/api/playlists/:id/tracks/:entry', async (req) => {
    const p = mine(req)
    run('DELETE FROM playlist_tracks WHERE id = ? AND playlist_id = ?', idOf(req, 'entry'), p.id)
    touch(p.id)
    return { ok: true }
  })
  app.put('/api/playlists/:id/order', async (req) => {
    const p = mine(req), { entryIds } = parse(z.object({ entryIds: ids }), req.body)
    tx(() => { entryIds.forEach((e, i) => run('UPDATE playlist_tracks SET position = ? WHERE id = ? AND playlist_id = ?', i + 1, e, p.id)); touch(p.id) })
    return { ok: true }
  })

  app.get('/api/find', async (req) => {
    const q = ftsQuery(String((req.query as { q?: string }).q ?? ''))
    if (!q) return { tracks: [], albums: [], artists: [], playlists: [] }
    const like = `%${String((req.query as { q?: string }).q).trim().replace(/[\\%_]/g, '\\$&')}%`
    return {
      tracks: trackList(req.user.id, 'JOIN tracks_fts f ON f.rowid = t.id WHERE tracks_fts MATCH ? ORDER BY bm25(tracks_fts, 10, 5, 2) LIMIT 50', q),
      albums: albumList(`WHERE al.id IN (SELECT t2.album_id FROM tracks_fts f JOIN tracks t2 ON t2.id = f.rowid WHERE tracks_fts MATCH ?) GROUP BY al.id ORDER BY al.key LIMIT 24`, `{artist album} : (${q})`),
      artists: all(`SELECT ar.id, ar.name, ar.image, count(t.id) tracks FROM artists ar JOIN tracks t ON t.artist_id = ar.id
        WHERE t.id IN (SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ?) GROUP BY ar.id ORDER BY ar.key LIMIT 24`, `{artist} : (${q})`),
      playlists: all(`SELECT id, name FROM playlists WHERE user_id = ? AND name LIKE ? ESCAPE '\\' ORDER BY name LIMIT 24`, req.user.id, like),
    }
  })
}
