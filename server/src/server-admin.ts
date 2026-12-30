import type { FastifyInstance } from 'fastify'
import Database from 'better-sqlite3'
import { copyFileSync, createReadStream, existsSync, rmSync, statSync } from 'node:fs'
import { readdir, rename, stat, statfs, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { analyseAll, analysisProgress, analysisState, stopHelpers, recheckWords } from './analysis.ts'
import { config, dataDir, VERSION } from './config.ts'
import { all, one, openDb, run, sqlite } from './db.ts'
import { fail, idOf, parse } from './http.ts'
import { stopIdentifying } from './identify.ts'
import { addFolder, folders, isUploadFolder, refreshWatcher, removeFolder, scan, scanState, uploadFolder } from './library.ts'
import { getSettings, saveSettings, settingsSchema } from './settings.ts'
import { cacheFiles, playing, trimCache } from './stream.ts'
import { stagingBytes } from './uploads.ts'

const KEEP = 7
const NAME = /^streamgenius-[0-9TZ-]+\.db$/
export async function backups() {
  const names = (await readdir(config.backupDir).catch(() => [])).filter((n) => NAME.test(n))
  return (await Promise.all(names.map(async (name) => { const s = await stat(join(config.backupDir, name)); return { name, size: s.size, at: s.mtimeMs } }))).sort((a, b) => b.at - a.at)
}
export async function backup() {
  const name = `streamgenius-${new Date().toISOString().replace(/[:.]/g, '-')}.db`, tmp = join(config.backupDir, `${name}.part`)
  await sqlite.backup(tmp)
  await rename(tmp, join(config.backupDir, name))
  for (const old of (await backups()).slice(KEEP)) await unlink(join(config.backupDir, old.name))
  return name
}
export async function backupIfDue() {
  if (!getSettings().backup || !one('SELECT 1 FROM users LIMIT 1')) return
  const [last] = await backups()
  if (!last || Date.now() - last.at > 23.5 * 3_600_000) await backup()
}

async function restore(name: string) {
  const file = join(config.backupDir, name)
  if (!NAME.test(name) || !existsSync(file)) fail(404, 'That backup does not exist.')
  if (scanState.running) fail(409, 'The library is being scanned. Try again when it finishes.')
  const test = new Database(file, { readonly: true })
  try { if (test.pragma('integrity_check', { simple: true }) !== 'ok') fail(409, 'This backup is damaged.') } finally { test.close() }
  await backup()
  await stopHelpers()
  while (analysisState.running) await new Promise((r) => setTimeout(r, 50))
  if (!existsSync(file)) copyMissing()
  // Nothing below awaits, so no request can land between closing the database and opening it again.
  stopIdentifying()
  sqlite.close()
  for (const s of ['-wal', '-shm']) rmSync(config.dbFile + s, { force: true })
  copyFileSync(file, config.dbFile)
  openDb()
  playing.clear()
  uploadFolder(); refreshWatcher(); void scan()
}
const copyMissing = () => fail(409, 'This was the oldest backup and has just been replaced by a new one. Choose a newer one.')

export async function adminRoutes(app: FastifyInstance) {
  app.addHook('onRoute', (r) => { r.config = { ...r.config, admin: true } })

  app.get('/api/server', async () => {
    const now = Date.now()
    for (const [k, p] of playing) if (p.until < now) playing.delete(k)
    const listening = [...playing].flatMap(([sid, p]) => {
      const r = one<any>(`SELECT u.name user, t.title, ar.name artist, al.cover FROM sessions s JOIN users u ON u.id = s.user_id, tracks t JOIN artists ar ON ar.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id
        WHERE s.id = ? AND t.id = ?`, sid, p.trackId)
      return r ? [{ ...r, quality: p.quality, device: p.device }] : []
    })
    const counts = one<any>(`SELECT count(*) tracks, coalesce(sum(size), 0) bytes, coalesce(sum(duration), 0) seconds, coalesce(sum(needs_info), 0) needsInfo, count(DISTINCT album_id) albums, count(DISTINCT artist_id) artists FROM tracks`)
    const disk = await statfs(dataDir), cache = (await cacheFiles()).reduce((n, f) => n + f.size, 0)
    return {
      version: VERSION, uptime: process.uptime(), library: counts, users: one<any>('SELECT count(*) n FROM users')!.n, scan: scanState, analysis: { ...analysisProgress(), paused: getSettings().analysisPaused, on: getSettings().analyse }, listening,
      storage: { music: counts.bytes, cache, database: statSync(config.dbFile).size, staging: await stagingBytes(), free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize },
      lastBackup: (await backups())[0]?.at ?? null, memory: process.memoryUsage().rss,
    }
  })

  app.get('/api/settings', async () => ({ settings: getSettings(), backups: await backups(),
    folders: folders().map((f) => ({ ...f, uploads: isUploadFolder(f), exists: existsSync(f.path), tracks: one<any>('SELECT count(*) n FROM tracks WHERE folder_id = ?', f.id)!.n })) }))
  app.patch('/api/settings', async (req) => {
    const b = parse(settingsSchema.partial(), req.body)
    saveSettings(b)
    if (b.watch !== undefined) refreshWatcher()
    if (b.cacheLimitGb) await trimCache()
    if (b.lyrics) recheckWords()
    if (b.analyse || b.lyrics || b.lyricMood || b.analysisPaused === false) void analyseAll()
    return getSettings()
  })
  app.post('/api/folders', async (req) => addFolder(parse(z.object({ path: z.string().trim().min(1, 'Enter a folder.') }), req.body).path))
  app.delete('/api/folders/:id', async (req) => { removeFolder(idOf(req)); uploadFolder(); return { ok: true } })
  app.post('/api/scan', async () => { void scan(); return { ok: true } })
  app.post('/api/analysis/retry', async () => { run(`UPDATE tracks SET analysis='pending' WHERE analysis='failed'`); void analyseAll(); return { ok: true } })
  app.post('/api/cache/clear', async () => { for (const f of await cacheFiles()) if (!f.file.endsWith('.part')) await unlink(f.file).catch(() => {}); return { ok: true } })
  app.post('/api/backups', async () => ({ name: await backup() }))
  app.get('/api/backups/:name', async (req, reply) => {
    const { name } = req.params as { name: string }
    if (!NAME.test(name) || !existsSync(join(config.backupDir, name))) fail(404, 'That backup does not exist.')
    return reply.type('application/octet-stream').header('content-disposition', `attachment; filename="${name}"`).send(createReadStream(join(config.backupDir, name)))
  })
  app.post('/api/backups/:name/restore', async (req) => { await restore((req.params as { name: string }).name); return { ok: true } })
}
export const recent = (user: number) => all<{ track_id: number }>('SELECT track_id, max(played_at) FROM plays WHERE user_id = ? GROUP BY track_id ORDER BY 2 DESC LIMIT 50', user).map((r) => r.track_id)
