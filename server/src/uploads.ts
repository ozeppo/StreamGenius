import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { constants, copyFile, mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { analyseAll } from './analysis.ts'
import { can } from './auth.ts'
import { config } from './config.ts'
import { all, one, run } from './db.ts'
import { fail, idOf, parse } from './http.ts'
import { importFile, uploadFolder } from './library.ts'
import { isAudio, readMeta, saveCover } from './media.ts'
import { identify } from './online.ts'

interface Upload { id: number; user_id: number; filename: string; path: string; status: string; title: string | null; artist: string | null; album: string | null; cover: string | null; edited: number }
const COLS = 'id, filename, status, title, artist, album, cover'

/** One file or folder name that is safe on every system. */
export const safeName = (s: string) => s.normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim() || 'Unknown'

async function inspect(id: number) {
  const u = one<Upload>('SELECT * FROM uploads WHERE id = ?', id)
  if (!u) return
  try {
    const m = await readMeta(u.path)
    let title = m.title, artist = m.artist === 'Unknown artist' ? null : m.artist, album = m.album, cover = m.picture ? await saveCover(m.picture) : null
    let status = m.tagged ? 'identified' : artist ? 'review' : 'unknown'
    if (!m.tagged) {
      const hit = await identify(u.path).catch(() => null)
      if (hit && hit.score > 0.5) { ({ title, artist, album } = hit); cover ??= hit.cover; status = hit.score > 0.9 ? 'identified' : 'review' }
    }
    // Leave alone what the person typed in while this was running.
    run(`UPDATE uploads SET status=?, title=?, artist=?, album=?, cover=? WHERE id=? AND status='scanning'`, status, title, artist, album, cover, id)
  } catch { run(`UPDATE uploads SET status='failed' WHERE id=?`, id) }
}

let line = Promise.resolve()
const queue = (id: number) => { line = line.then(() => inspect(id)).catch(() => {}) }
export function resumeUploads() {
  for (const u of all<{ id: number }>(`SELECT id FROM uploads WHERE status = 'scanning'`)) queue(u.id)
  void readdir(config.stagingDir).then(async (names) => {
    const kept = new Set(all<{ path: string }>('SELECT path FROM uploads').map((u) => basename(u.path)))
    for (const n of names) if (!kept.has(n)) await unlink(join(config.stagingDir, n)).catch(() => {})
  })
}

export async function uploadRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async (req) => { if (!can.add(req.user)) fail(403, 'Your account cannot add music.') })
  const mine = (req: FastifyRequest) => one<Upload>('SELECT * FROM uploads WHERE id = ? AND user_id = ?', idOf(req), req.user.id) ?? fail(404, 'That upload does not exist.')

  app.get('/api/uploads', async (req) => all(`SELECT ${COLS} FROM uploads WHERE user_id = ? ORDER BY id`, req.user.id))

  app.post('/api/uploads', async (req) => {
    const ids: number[] = [], refused: string[] = []
    for await (const f of req.files({ limits: { fileSize: config.maxUploadBytes, files: 500 } })) {
      const filename = basename(f.filename.replace(/\\/g, '/')).slice(0, 200)
      if (!isAudio(filename)) { refused.push(filename); f.file.resume(); continue }
      const path = join(config.stagingDir, randomUUID() + extname(filename).toLowerCase())
      try {
        await pipeline(f.file, createWriteStream(path, { flags: 'wx' }))
        if (f.file.truncated) fail(413, `${filename} is larger than this server allows.`)
      } catch (e) { await unlink(path).catch(() => {}); throw e }
      const { id } = one<{ id: number }>('INSERT INTO uploads (user_id, filename, path) VALUES (?, ?, ?) RETURNING id', req.user.id, filename, path)!
      ids.push(id); queue(id)
    }
    if (!ids.length) fail(400, refused.length ? 'None of these are music files the server can read.' : 'Choose at least one file.')
    return { ids, refused }
  })

  app.patch('/api/uploads/:id', async (req) => {
    const u = mine(req), b = parse(z.object({ title: z.string().trim().min(1, 'Enter a title.').max(300), artist: z.string().trim().min(1, 'Enter an artist.').max(300), album: z.string().trim().max(300).nullish() }), req.body)
    if (u.status === 'failed') fail(409, 'The server cannot read this file.')
    run(`UPDATE uploads SET title=?, artist=?, album=?, status='identified', edited=1 WHERE id=?`, b.title, b.artist, b.album || null, u.id)
    return { ok: true }
  })
  app.delete('/api/uploads/:id', async (req) => {
    const u = mine(req)
    run('DELETE FROM uploads WHERE id = ?', u.id)
    await unlink(u.path).catch(() => {})
    return { ok: true }
  })

  const saving = new Set<number>()
  app.post('/api/uploads/save', async (req) => {
    const list = all<Upload>(`SELECT * FROM uploads WHERE user_id = ? AND status = 'identified' ORDER BY id`, req.user.id).filter((u) => !saving.has(u.id))
    const folder = uploadFolder(), trackIds: number[] = []
    for (const u of list) saving.add(u.id)
    try {
      for (const u of list) {
        const dir = join(config.uploadDir, safeName(u.artist!), ...(u.album ? [safeName(u.album)] : []))
        await mkdir(dir, { recursive: true })
        const ext = extname(u.path)
        let to = ''
        for (let n = 1; !to; n++) {
          const p = join(dir, `${safeName(u.title!)}${n > 1 ? ` (${n})` : ''}${ext}`)
          try { await copyFile(u.path, p, constants.COPYFILE_EXCL); to = p } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
        }
        const id = await importFile(to, folder.id, { title: u.title!, artist: u.artist!, album: u.album, edited: true })
        if (!id) { await unlink(to).catch(() => {}); run(`UPDATE uploads SET status='failed' WHERE id=?`, u.id); continue }
        if (u.cover) run('UPDATE albums SET cover = coalesce(cover, ?) WHERE id = (SELECT album_id FROM tracks WHERE id = ?)', u.cover, id)
        run('DELETE FROM uploads WHERE id = ?', u.id)
        await unlink(u.path).catch(() => {})
        trackIds.push(id)
      }
    } finally { for (const u of list) saving.delete(u.id) }
    void analyseAll()
    return { trackIds }
  })
}
export const stagingBytes = async () => (await Promise.all((await readdir(config.stagingDir).catch(() => [])).map((n) => stat(join(config.stagingDir, n)).then((s) => s.size, () => 0)))).reduce((a, b) => a + b, 0)
