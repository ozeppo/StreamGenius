import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { PASSWORD, sandbox, setup, start } from './helper.ts'

const { root } = sandbox(), dir = join(root, 'update'), request = join(root, 'data', 'update-request'), real = globalThis.fetch
mkdirSync(dir); process.env.UPDATE_DIR = dir
let as: Awaited<ReturnType<typeof start>>['as'], admin: ReturnType<typeof as>, asked: string[] = [], answer: () => Response
const commit = 'a'.repeat(40), later = () => new Date(Date.now() + 1000)
const change = (message: string, parents = 1) => ({ parents: Array(parents).fill({}), commit: { message, committer: { date: '2026-01-01T00:00:00Z' } } })
const json = (o: unknown, status = 200) => () => new Response(JSON.stringify(o), { status })
const say = (state: string, log = '', at = later()) => { writeFileSync(join(dir, 'log'), log); writeFileSync(join(dir, 'state'), state + '\n'); utimesSync(join(dir, 'state'), at, at) }
const info = async () => (await admin('GET', '/api/updates')).json

beforeAll(async () => {
  globalThis.fetch = (async (u: any) => { asked.push(String(u)); return answer() }) as any
  ;({ as } = await start())
  const { config } = await import('../src/config.ts')
  config.buildFile = join(root, 'build.json')
  admin = await setup(as)
})
afterAll(() => { globalThis.fetch = real })

test('a copy that does not know its version says so and asks nobody', async () => {
  expect(await info()).toMatchObject({ commit: null, available: false, canInstall: false, run: { state: 'idle' } })
  expect((await admin('POST', '/api/updates/check')).status).toBe(409); expect(asked).toEqual([])
})

test('newer commits are offered, and a failed question keeps what was known', async () => {
  writeFileSync(join(root, 'build.json'), JSON.stringify({ commit, repo: 'https://github.com/ozeppo/StreamGenius.git', branch: 'main' }))
  answer = json({ status: 'identical', commits: [] })
  expect((await admin('POST', '/api/updates/check')).json).toMatchObject({ available: false, problem: null })
  expect(asked).toEqual([`https://api.github.com/repos/ozeppo/StreamGenius/compare/${commit}...main`])
  answer = json({ status: 'ahead', commits: [change('First\n\nDetails'), change('Second'), change('Merge pull request #1', 2)] })
  expect((await admin('POST', '/api/updates/check')).json).toMatchObject({ available: true, commits: [{ title: 'Second' }, { title: 'First' }] })
  answer = json({}, 403)
  expect((await admin('POST', '/api/updates/check')).json).toMatchObject({ available: true, problem: expect.stringContaining('an hour') })
})

test('the regular check respects the setting and does not repeat itself', async () => {
  const { checkIfDue } = await import('../src/updates.ts')
  asked = []; await checkIfDue(); expect(asked).toEqual([])
})

test('an administrator starts the update once, after a backup, and sees how it goes', async () => {
  expect((await admin('POST', '/api/updates/install')).status).toBe(409)
  writeFileSync(join(dir, 'ready'), '')
  expect((await admin('POST', '/api/updates/install')).json.run.state).toBe('waiting')
  expect(existsSync(request)).toBe(true); expect((await admin('GET', '/api/settings')).json.backups).toHaveLength(1)
  expect((await admin('POST', '/api/updates/install')).status).toBe(409)
  rmSync(request); say('running', '\x1b[1;32m==>\x1b[0m Downloading\nnoise\n\x1b[1;32m==>\x1b[0m Building\nmore', new Date())
  expect((await info()).run).toMatchObject({ state: 'running', step: 'Building' })
  say('failed', '\x1b[1;31mError:\x1b[0m No space left')
  expect((await info()).run).toMatchObject({ state: 'failed', problem: 'No space left' })
  say('done'); expect((await info()).run.state).toBe('done')
  say('failed', '', new Date(Date.now() - 3_600_000)); expect((await info()).run.state).toBe('idle')
  say('running', '', new Date(Date.now() - 3_600_000)); expect((await info()).run.state).toBe('idle')
})

test('a request that nobody picks up is withdrawn', async () => {
  await admin('POST', '/api/updates/install')
  const old = new Date(Date.now() - 100_000); utimesSync(request, old, old)
  expect((await info()).run).toMatchObject({ state: 'failed', problem: expect.stringContaining('did not start') })
  expect(existsSync(request)).toBe(false)
})

test('listeners can neither see nor start updates', async () => {
  expect((await as()('GET', '/api/updates')).status).toBe(401)
  const { link } = (await admin('POST', '/api/users', { name: 'Bo', username: 'bo', role: 'listener', canAdd: false, canEdit: false, canDownload: false })).json
  const made = await as()('POST', `/api/invites/${link.split('/').pop()}`, { password: PASSWORD })
  const bo = as(made.cookie)
  expect((await bo('GET', '/api/me/sessions')).status).toBe(200)
  for (const [m, u] of [['GET', '/api/updates'], ['POST', '/api/updates/check'], ['POST', '/api/updates/install']]) expect((await bo(m, u)).status, u).toBe(403)
})
