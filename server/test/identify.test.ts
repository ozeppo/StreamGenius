import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { sandbox, setup, song, start } from './helper.ts'

const { root, music } = sandbox()
let as: Awaited<ReturnType<typeof start>>['as'], admin: ReturnType<typeof as>
let answer: (name: string) => unknown
const real = globalThis.fetch, asked: string[] = []
const song1 = (title: string, artist: string, album?: string) => ({ title, artists: [{ name: artist }], releasegroups: album ? [{ id: 'x', title: album, type: 'Album' }] : [] })
const hit = (score: number, ...recordings: unknown[]) => ({ status: 'ok', results: [{ score, recordings }] })

beforeAll(async () => {
  // Stands in for fpcalc: the "fingerprint" is the file name, so each file can get its own answer.
  const bin = join(root, 'bin'); mkdirSync(bin)
  writeFileSync(join(bin, 'fpcalc'), `#!/bin/sh\ncase "$2" in *silent*) echo "ERROR: Empty fingerprint" >&2; exit 2;; esac\nprintf '{"duration": 3, "fingerprint": "%s"}' "$(basename "$2")"\n`); chmodSync(join(bin, 'fpcalc'), 0o755)
  process.env.PATH = bin + delimiter + process.env.PATH
  globalThis.fetch = vi.fn(async (url: any, o: any) => {
    if (!String(url).includes('acoustid.org')) return new Response('', { status: 404 })
    const name = new URLSearchParams(o.body).get('fingerprint')!; asked.push(name)
    const a = answer(name) as any
    return new Response(JSON.stringify(a), { status: a.status === 'ok' ? 200 : 400 })
  }) as any
  for (const n of ['clear', 'doubt', 'unknown', 'silent', 'Two Names - Second']) song(join(music, `${n}.mp3`), 'sine=220:d=3')
  song(join(music, 'tagged.mp3'), 'sine=440:d=3', { title: 'Kept', artist: 'Me' })
  song(join(music, 'half.mp3'), 'sine=330:d=3', { album: 'From the file' })
  ;({ as } = await start())
  admin = await setup(as, music)
  await (await import('../src/library.ts')).scan()
})
afterAll(() => { globalThis.fetch = real })
const status = async () => (await admin('GET', '/api/identify')).json
const finish = async () => { for (;;) { const s = await status(); if (!s.running) return s; await new Promise((r) => setTimeout(r, 50)) } }
const track = async (title: string) => (await admin('GET', '/api/tracks')).json.tracks.find((t: any) => t.title === title)

test('nothing is sent until it is turned on, and a wrong key stops the run', async () => {
  expect((await admin('POST', '/api/identify')).status).toBe(409)
  expect(asked).toEqual([])
  await admin('PATCH', '/api/settings', { identify: true, acoustidKey: 'key' })
  answer = () => ({ status: 'error', error: { code: 4, message: 'invalid API key' } })
  await admin('POST', '/api/identify')
  const s = await finish()
  expect(s.problem).toContain('did not accept the key'); expect(asked).toHaveLength(1)
  expect(s.count).toEqual({ review: 0, none: 0, unchecked: 6 })
})

test('clear matches are saved, doubtful ones wait, tagged tracks are left alone', async () => {
  asked.length = 0
  answer = (n) => n.startsWith('clear') ? hit(0.98, song1('Clear Song', 'Band', 'Record'), song1('Clear Song (Remastered)', 'Band'))
    : n.startsWith('half') ? hit(0.98, song1('Half Song', 'Band', 'Other Record'))
      : n.startsWith('doubt') ? hit(0.97, song1('One', 'A'), song1('Another', 'B'))
        : n.startsWith('Two') ? hit(0.97, song1('First', 'Someone'), song1('Second', 'Two Names')) : { status: 'ok', results: [] }
  await admin('POST', '/api/identify')
  const s = await finish()
  expect(asked).toHaveLength(5); expect(asked).not.toContain('tagged.mp3')
  expect(s.named.map((t: any) => t.title).sort()).toEqual(['Clear Song', 'Half Song', 'Second'])
  expect(s.count).toEqual({ review: 1, none: 2, unchecked: 0 })
  expect(s.review[0]).toMatchObject({ title: 'One', artist: 'A', file: 'doubt.mp3', track: { title: 'doubt' } })
  expect(await track('Clear Song')).toMatchObject({ artist: 'Band', album: 'Record', needsInfo: false })
  expect(await track('Half Song')).toMatchObject({ album: 'From the file', artist: 'Band' })
  expect((await admin('GET', '/api/albums')).json.find((a: any) => a.title === 'From the file').artist).toBe('Band')
  expect((await admin('GET', '/api/find?q=clear')).json.tracks[0].title).toBe('Clear Song')
})

test('a suggestion can be refused or used, and a rescan keeps what was found', async () => {
  const { id } = (await status()).review[0]
  await admin('DELETE', `/api/tracks/${id}/match`)
  expect((await status()).count).toEqual({ review: 0, none: 3, unchecked: 0 })
  expect((await admin('POST', `/api/tracks/${id}/match`)).status).toBe(404)
  expect((await admin('POST', `/api/tracks/${id}/identify`)).json.status).toBe('review')
  expect((await admin('POST', `/api/tracks/${id}/match`)).json).toMatchObject({ title: 'One', artist: 'A' })
  song(join(music, 'doubt.mp3'), 'sine=230:d=4')
  await (await import('../src/library.ts')).scan()
  expect(await track('One')).toMatchObject({ artist: 'A', needsInfo: false })
  // Asking again covers only the ones that were not recognised.
  asked.length = 0; await admin('POST', '/api/identify'); await finish()
  expect(asked).toEqual(['unknown.mp3'])
})

test('an edit made while waiting for the answer wins, and only administrators may ask', async () => {
  const t = await track('unknown')
  let release = () => {}; const held = new Promise<void>((r) => { release = r }), before = globalThis.fetch
  globalThis.fetch = (async () => { await held; return new Response(JSON.stringify(hit(0.99, song1('Wrong', 'Wrong')))) }) as any
  const wait = admin('POST', `/api/tracks/${t.id}/identify`)
  await new Promise((r) => setTimeout(r, 100))
  await admin('PATCH', `/api/tracks/${t.id}`, { title: 'Typed in', artist: 'Person' }); release()
  expect((await wait).json.status).toBeNull(); globalThis.fetch = before
  expect(await track('Typed in')).toBeTruthy(); expect(await track('Wrong')).toBeUndefined()
  expect((await as()('GET', '/api/identify')).status).toBe(401)
  expect(existsSync(join(music, 'unknown.mp3'))).toBe(true)
})
