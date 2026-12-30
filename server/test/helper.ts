import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const PASSWORD = 'correct horse battery'
export function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'sg-test-'))
  process.env.DATA_DIR = join(root, 'data')
  process.env.CLAP_MODEL = 'none/none'
  process.env.WORDS_MODEL = 'none/none'
  const music = join(root, 'music')
  mkdirSync(music, { recursive: true })
  return { root, music }
}
/** A real audio file made by ffmpeg, with tags. */
export function song(file: string, source: string, tags: Record<string, string> = {}, extra: string[] = []) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', source, ...Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), ...extra, file])
}
export async function start() {
  const { ensureDirs } = await import('../src/config.ts')
  const { openDb } = await import('../src/db.ts')
  const { buildApp } = await import('../src/app.ts')
  ensureDirs(); openDb()
  const app = await buildApp()
  const as = (cookie = '') => async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method: method as 'GET', url, ...(body === undefined ? {} : { payload: body as object }), headers: { ...(cookie ? { cookie } : {}), ...headers } })
    const set = r.cookies.find((c) => c.name === 'sg_session')
    return { status: r.statusCode, headers: r.headers, raw: r.rawPayload, json: r.headers['content-type']?.toString().includes('json') ? r.json() : null, cookie: set ? `sg_session=${set.value}` : '' }
  }
  return { app, as }
}
export const setup = async (as: Awaited<ReturnType<typeof start>>['as'], folder = '') =>
  as((await as()('POST', '/api/setup', { name: 'Ada', username: 'ada', password: PASSWORD, folder, analyse: false })).cookie)
