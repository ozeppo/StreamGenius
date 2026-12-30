import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { parseFile } from 'music-metadata'
import sharp from 'sharp'
import { config } from './config.ts'
import { ffmpeg, INPUT } from './ffmpeg.ts'

export const AUDIO = new Set(['.mp3', '.flac', '.m4a', '.m4b', '.aac', '.ogg', '.oga', '.opus', '.wav', '.aif', '.aiff', '.wma', '.ape', '.wv', '.alac'])
export const isAudio = (file: string) => AUDIO.has(extname(file).toLowerCase()) && !basename(file).startsWith('.')

export interface Meta {
  title: string; artist: string; albumArtist: string; album: string | null
  trackNo: number | null; discNo: number | null; year: number | null; genre: string | null
  duration: number; codec: string; bitrate: number | null; sampleRate: number | null; lossless: boolean
  tagged: boolean; picture: Uint8Array | null
}

/** Best guess from a file name such as "03 - Artist - Title.mp3". */
export function guessFromName(file: string) {
  const name = basename(file, extname(file)).replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
  const parts = name.split(/ [-–] /).map((p) => p.trim()).filter(Boolean)
  let trackNo: number | null = null
  if (parts.length > 1 && /^\d{1,3}$/.test(parts[0])) trackNo = Number(parts.shift())
  const lead = parts[0]?.match(/^(\d{1,2})[. ]\s*(\D.*)$/)
  if (lead && trackNo === null) { trackNo = Number(lead[1]); parts[0] = lead[2] }
  return parts.length > 1 ? { artist: parts[0], title: parts.slice(1).join(' - '), trackNo } : { artist: null, title: parts[0] || name || 'Untitled', trackNo }
}

/** The tag reader accepts almost anything, so a file without a length is checked by ffmpeg before it counts as music. */
async function probeDuration(path: string) {
  const r = await ffmpeg(['-v', 'error', ...INPUT.slice(3), '-show_entries', 'format=duration', '-of', 'csv=p=0', '-i', `file:${path}`], { bin: 'ffprobe', stdout: true, timeoutMs: 20_000 }).catch(() => null)
  return Number(r?.stdout.toString()) || 0
}

const clean = (s?: string | null) => s?.replace(/\0/g, '').trim() || null

export async function readMeta(path: string): Promise<Meta> {
  const { common: c, format: f } = await parseFile(path, { duration: true })
  const duration = f.duration || (await probeDuration(path))
  if (!duration) throw new Error('This is not a music file.')
  const guess = guessFromName(path)
  const title = clean(c.title), artist = clean(c.artist) ?? clean(c.albumArtist)
  return {
    title: title ?? guess.title,
    artist: artist ?? guess.artist ?? 'Unknown artist',
    albumArtist: clean(c.albumArtist) ?? (c.compilation ? 'Various Artists' : artist ?? guess.artist ?? 'Unknown artist'),
    album: clean(c.album),
    trackNo: c.trackNumber ?? guess.trackNo, discNo: c.discNumber ?? null, year: c.year ?? null, genre: clean(c.genres?.[0]),
    duration, codec: (f.codec ?? f.container ?? '').toLowerCase(), bitrate: f.bitrate ? Math.round(f.bitrate) : null,
    sampleRate: f.sampleRate ?? null, lossless: !!f.lossless, tagged: !!(title && artist), picture: c.picture?.[0]?.data ?? null,
  }
}

/** Stores an image as two WebP sizes and returns its name, or null when it is not a readable picture. */
export async function saveCover(data: Uint8Array): Promise<string | null> {
  const hash = createHash('sha1').update(data).digest('hex')
  if (existsSync(join(config.coverDir, `${hash}.webp`))) return hash
  try {
    for (const [suffix, size] of [['-s', 200], ['', 800]] as const) {
      const out = await sharp(data, { limitInputPixels: 100_000_000 }).rotate().resize(size, size, { fit: 'cover', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()
      const file = join(config.coverDir, `${hash}${suffix}.webp`)
      await writeFile(`${file}.tmp`, out)
      await rename(`${file}.tmp`, file)
    }
    return hash
  } catch { return null }
}

export async function folderCover(path: string): Promise<string | null> {
  const dir = dirname(path)
  const names = await readdir(dir).catch(() => [])
  const hit = names.find((n) => /^(cover|folder|front|album)\.(jpe?g|png|webp)$/i.test(n))
  return hit ? saveCover(await readFile(join(dir, hit))) : null
}
