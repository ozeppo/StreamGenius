import type { FastifyInstance } from 'fastify'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config, VERSION } from './config.ts'
import { fail } from './http.ts'
import { changesSince, LookupError, type Changes } from './online.ts'
import { backup } from './server-admin.ts'
import { getSettings } from './settings.ts'

/**
 * Looks for a newer version on GitHub and lets an administrator start the update. The app cannot replace itself:
 * it leaves an empty file, and the update script on the machine, which only takes orders from root, does the rest.
 */
const HOUR = 3_600_000, started = Date.now()
interface Build { commit: string; repo: string; branch: string }
export function readBuild(): Build | null {
  try {
    const b = JSON.parse(readFileSync(config.buildFile, 'utf8')) as Build
    const repo = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(b.repo)?.[1]
    return repo && /^[0-9a-f]{40}$/.test(b.commit) && b.branch ? { commit: b.commit, repo, branch: b.branch } : null
  } catch { return null }
}

const known = { checkedAt: null as number | null, problem: null as string | null, found: null as Changes | null }
let asking: Promise<void> | null = null
export const check = () => (asking ??= (async () => {
  const b = readBuild()
  if (!b) return
  try { known.found = await changesSince(b.repo, b.commit, b.branch); known.checkedAt = Date.now(); known.problem = null } catch (e) {
    if (!(e instanceof LookupError)) console.error(e)
    known.problem = e instanceof LookupError ? e.message : 'GitHub is not answering properly. Try again later.'
  }
})().finally(() => { asking = null }))
export async function checkIfDue() { if (getSettings().updates && (!known.checkedAt || Date.now() - known.checkedAt > 12 * HOUR)) await check() }

const ready = () => !!config.updateDir && existsSync(join(config.updateDir, 'ready'))
const age = (f: string) => { try { return Date.now() - statSync(f).mtimeMs } catch { return null } }
let ignored = false
/** How the update is going, from what the script on the machine wrote down. */
export function progress(): { state: 'idle' | 'waiting' | 'running' | 'done' | 'failed'; step: string | null; problem: string | null; log: string[] } {
  const none = { step: null, problem: null, log: [] as string[] }
  if (!config.updateDir) return { state: 'idle', ...none }
  const file = join(config.updateDir, 'state'), since = age(file), word = since === null ? '' : readFileSync(file, 'utf8').trim()
  const running = word === 'running' && since! < 120_000, asked = age(config.updateRequest)
  if (running) ignored = false
  else if (asked !== null) {
    if (asked < 90_000) return { state: 'waiting', ...none }
    rmSync(config.updateRequest, { force: true }); ignored = true
  }
  if (ignored) return { state: 'failed', ...none, problem: 'The update script on the server did not start. Run sudo streamgenius-update there.' }
  // How an update from before this start ended is old news.
  if (!running && (since === null || Date.now() - since < started)) return { state: 'idle', ...none }
  let log: string[] = []
  try { log = readFileSync(join(config.updateDir, 'log'), 'utf8').slice(-20_000).replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).filter((l) => l.trim()) } catch { /* not written yet */ }
  const last = (mark: string) => log.findLast((l) => l.startsWith(mark))?.slice(mark.length).trim() ?? null
  if (running) return { state: 'running', step: last('==>'), problem: null, log: [] }
  if (word === 'done') return { state: 'done', ...none }
  return { state: 'failed', step: null, problem: word === 'running' ? 'The update was cut off before it finished.' : last('Error:') ?? 'The update stopped with an error. The log has the details.', log: log.slice(-40) }
}

export async function updateRoutes(app: FastifyInstance) {
  app.addHook('onRoute', (r) => { r.config = { ...r.config, admin: true } })
  const show = () => {
    const b = readBuild()
    return { version: VERSION, commit: b?.commit ?? null, on: getSettings().updates, checkedAt: known.checkedAt, problem: known.problem, available: known.found?.available ?? false, commits: known.found?.commits ?? [],
      link: b ? `https://github.com/${b.repo}/compare/${b.commit}...${b.branch}` : null, canInstall: ready(), run: progress() }
  }
  app.get('/api/updates', async () => show())
  app.post('/api/updates/check', async () => {
    if (!readBuild()) fail(409, 'This copy does not know which version it is. Install it with one of the install scripts to get updates here.')
    await check()
    return show()
  })
  app.post('/api/updates/install', async () => {
    if (!ready()) fail(409, 'This server cannot be updated from the app. Run the install script again on the machine.')
    if (['waiting', 'running'].includes(progress().state)) fail(409, 'An update is already running.')
    if (!known.found?.available) fail(409, 'There is no update to install.')
    await backup()
    ignored = false
    writeFileSync(config.updateRequest, '')
    return show()
  })
}
