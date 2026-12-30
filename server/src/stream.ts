import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { createReadStream } from 'node:fs'
import { readdir, rename, stat, unlink, utimes } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { z } from 'zod'
import { can } from './auth.ts'
import { config } from './config.ts'
import { one, run } from './db.ts'
import { ffmpeg, INPUT } from './ffmpeg.ts'
import { fail, idOf, parse } from './http.ts'
import { getSettings } from './settings.ts'

const MIME: Record<string, string> = { '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.m4b': 'audio/mp4', '.alac': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg',
  '.wav': 'audio/wav', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.wma': 'audio/x-ms-wma', '.ape': 'audio/x-ape', '.wv': 'audio/x-wavpack' }

export const codecName = (c: string) => (/layer 3/.test(c) ? 'MP3' : /mpeg-4|aac/.test(c) ? 'AAC' : /pcm/.test(c) ? 'WAV' : c.split(/[ /]/)[0].toUpperCase())

/** Reads "bytes=a-b". Returns null when the whole file should be sent, false when the range is impossible. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | false {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return start >= size || start > end ? false : { start, end }
}

async function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, type: string) {
  const s = await stat(file).catch(() => fail(404, 'The music file is missing on the server.'))
  const range = parseRange(req.headers.range, s.size)
  reply.header('accept-ranges', 'bytes').header('cache-control', 'private, max-age=3600').type(type)
  if (range === false) return reply.code(416).header('content-range', `bytes */${s.size}`).send()
  if (range) reply.code(206).header('content-range', `bytes ${range.start}-${range.end}/${s.size}`)
  reply.header('content-length', range ? range.end - range.start + 1 : s.size)
  if (req.method === 'HEAD') return reply.send()
  return reply.send(createReadStream(file, range || {}))
}

const isPrivate = (ip: string) => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ip === '::1' || /^f[cde]/i.test(ip)

// --- converted copies ---
const making = new Map<string, Promise<string>>()
let slots = 2
const waiting: (() => void)[] = []
async function slot<T>(fn: () => Promise<T>) {
  if (slots > 0) slots--
  else await new Promise<void>((r) => waiting.push(r))
  try { return await fn() } finally { const next = waiting.shift(); if (next) next(); else slots++ }
}

export async function converted(t: { id: number; path: string; mtime: number }, format: 'opus' | 'aac', kbps: string) {
  const file = join(config.cacheDir, `${t.id}-${t.mtime}-${kbps}.${format === 'opus' ? 'ogg' : 'm4a'}`)
  if (await stat(file).catch(() => null)) { const now = new Date(); void utimes(file, now, now).catch(() => {}); return file }
  let job = making.get(file)
  if (!job) {
    job = slot(async () => {
      const tmp = `${file}.part`
      const codec = format === 'opus' ? ['-c:a', 'libopus', '-b:a', `${kbps}k`, '-f', 'ogg'] : ['-c:a', 'aac', '-b:a', `${kbps}k`, '-movflags', '+faststart', '-f', 'ipod']
      try { await ffmpeg([...INPUT, '-y', '-i', `file:${t.path}`, '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-ac', '2', ...codec, `file:${tmp}`]) }
      catch { await unlink(tmp).catch(() => {}); fail(415, 'The server could not convert this file.') }
      await rename(tmp, file)
      void trimCache()
      return file
    }).finally(() => making.delete(file))
    making.set(file, job)
  }
  return job
}

export async function cacheFiles() {
  const names = await readdir(config.cacheDir).catch(() => [])
  return (await Promise.all(names.map(async (n) => { const s = await stat(join(config.cacheDir, n)).catch(() => null); return s && { file: join(config.cacheDir, n), size: s.size, used: s.mtimeMs } }))).filter((x) => !!x)
}
export async function trimCache() {
  const files = (await cacheFiles()).filter((f) => !f.file.endsWith('.part')).sort((a, b) => a.used - b.used)
  let total = files.reduce((n, f) => n + f.size, 0)
  const limit = getSettings().cacheLimitGb * 1e9
  for (const f of files) { if (total <= limit) break; await unlink(f.file).catch(() => {}); total -= f.size }
}

// --- who is listening ---
export const playing = new Map<number, { trackId: number; quality: string; device: string; until: number }>()

export async function streamRoutes(app: FastifyInstance) {
  const source = (id: number) => one<{ id: number; path: string; mtime: number; codec: string; bitrate: number | null; lossless: number }>('SELECT id, path, mtime, codec, bitrate, lossless FROM tracks WHERE id = ?', id) ?? fail(404, 'That track does not exist.')
  const choose = (req: FastifyRequest) => {
    const t = source(idOf(req))
    const q = parse(z.object({ format: z.enum(['opus', 'aac']).default('opus'), original: z.enum(['0', '1']).default('1') }), req.query)
    const s = getSettings(), want = isPrivate(req.ip) ? s.qualityHome : s.qualityAway
    // Converting a lossy file to a higher bitrate only makes it bigger.
    const small = !t.lossless && t.bitrate !== null && want !== 'original' && t.bitrate <= Number(want) * 1000 * 1.1
    const original = q.original === '1' && (want === 'original' || small)
    const kbps = want === 'original' ? '256' : want
    return { t, original, format: q.format, kbps, label: original ? `Original ${codecName(t.codec)}`.trim() : `${q.format === 'opus' ? 'Opus' : 'AAC'}, ${kbps} kbps` }
  }

  app.get('/api/tracks/:id/stream', async (req, reply) => {
    const c = choose(req)
    if (c.original) return sendFile(req, reply, c.t.path, MIME[extname(c.t.path).toLowerCase()] ?? 'application/octet-stream')
    return sendFile(req, reply, await converted(c.t, c.format, c.kbps), c.format === 'opus' ? 'audio/ogg' : 'audio/mp4')
  })

  app.get('/api/tracks/:id/download', async (req, reply) => {
    if (!can.download(req.user)) fail(403, 'Your account cannot download originals.')
    const t = source(idOf(req))
    reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(basename(t.path)).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`)
    return sendFile(req, reply, t.path, 'application/octet-stream')
  })

  app.post('/api/tracks/:id/playing', async (req) => {
    const c = choose(req), { state } = parse(z.object({ state: z.enum(['start', 'going', 'stop']) }), req.body)
    if (state === 'stop') playing.delete(req.sessionId)
    else playing.set(req.sessionId, { trackId: c.t.id, quality: c.label, device: String(req.headers['user-agent'] ?? ''), until: Date.now() + 90_000 })
    if (state === 'start') run('INSERT INTO plays (user_id, track_id) VALUES (?, ?)', req.user.id, c.t.id)
    return { quality: c.label }
  })
}
