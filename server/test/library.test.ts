import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { sandbox, setup, song, start } from './helper.ts'

const { root, music } = sandbox()
let as: Awaited<ReturnType<typeof start>>['as'], admin: ReturnType<typeof as>
let lib: typeof import('../src/library.ts')
const flac = join(music, 'Łąka', '01.flac')

beforeAll(async () => {
  mkdirSync(join(music, 'Łąka'))
  song(flac, 'sine=440:d=4', { title: 'Świt', artist: 'Żywioł', album: 'Łąka', track: '1', date: '2021' })
  song(join(music, 'Łąka', '02.mp3'), 'sine=330:d=3', { title: 'Zmierzch', artist: 'Żywioł', album: 'Łąka', track: '2' }, ['-b:a', '96k'])
  song(join(music, '03 - Someone - No Tags.mp3'), 'sine=220:d=3')
  writeFileSync(join(music, 'broken.mp3'), 'this is not music')
  writeFileSync(join(music, 'Łąka', '01.lrc'), '[00:01.50]First\n[00:03.00][00:03.50]Twice')
  ;({ as } = await start())
  lib = await import('../src/library.ts')
  admin = await setup(as, music)
  await lib.scan()
})
const tracks = async () => (await admin('GET', '/api/tracks?sort=title')).json.tracks as any[]

test('a scan reads tags, guesses untagged names and skips broken files', async () => {
  const list = await tracks()
  expect(list.map((t) => t.title).sort()).toEqual(['No Tags', 'Zmierzch', 'Świt'])
  expect(list.find((t) => t.title === 'No Tags')).toMatchObject({ artist: 'Someone', needsInfo: true })
  expect(list.find((t) => t.title === 'Świt')).toMatchObject({ lossless: true, album: 'Łąka', year: 2021 })
  const [album] = (await admin('GET', '/api/albums')).json
  expect((await admin('GET', `/api/albums/${album.id}`)).json.tracks.map((t: any) => t.title)).toEqual(['Świt', 'Zmierzch'])
})

test('search ignores accents, finds beginnings and survives odd input', async () => {
  const find = async (q: string) => (await admin('GET', `/api/find?q=${encodeURIComponent(q)}`))
  expect((await find('swi')).json.tracks[0].title).toBe('Świt')
  expect((await find('zywiol')).json.artists[0].name).toBe('Żywioł')
  for (const q of ['"', 'a OR', '*', "'; DROP", 'title:', '(', '%']) expect((await find(q)).status, q).toBe(200)
})

test('streaming answers byte ranges exactly', async () => {
  const t = (await tracks()).find((x) => x.title === 'Świt'), file = readFileSync(flac), url = `/api/tracks/${t.id}/stream`
  expect((await admin('GET', url)).raw.equals(file)).toBe(true)
  const part = await admin('GET', url, undefined, { range: 'bytes=100-199' })
  expect(part.status).toBe(206)
  expect(part.headers['content-range']).toBe(`bytes 100-199/${file.length}`)
  expect(part.raw.equals(file.subarray(100, 200))).toBe(true)
  expect((await admin('GET', url, undefined, { range: 'bytes=-50' })).raw.equals(file.subarray(-50))).toBe(true)
  expect((await admin('GET', url, undefined, { range: `bytes=${file.length}-` })).status).toBe(416)
})

test('converted copies are made once and shared by simultaneous listeners', async () => {
  const t = (await tracks()).find((x) => x.title === 'Świt')
  await admin('PATCH', '/api/settings', { qualityHome: '96' })
  const all = await Promise.all([1, 2, 3].map(() => admin('GET', `/api/tracks/${t.id}/stream?format=opus`)))
  expect(all.every((r) => r.status === 200 && r.raw.subarray(0, 4).toString() === 'OggS')).toBe(true)
  expect((await admin('GET', `/api/tracks/${t.id}/stream?format=aac`)).raw.subarray(4, 8).toString()).toBe('ftyp')
  // A 96 kbps MP3 is already small enough.
  const mp3 = (await tracks()).find((x) => x.title === 'Zmierzch')
  expect((await admin('GET', `/api/tracks/${mp3.id}/stream`)).headers['content-type']).toBe('audio/mpeg')
  await admin('PATCH', '/api/settings', { qualityHome: 'original' })
})

test('lyrics next to the file are read with their times', async () => {
  const t = (await tracks()).find((x) => x.title === 'Świt')
  expect((await admin('GET', `/api/tracks/${t.id}/lyrics`)).json.lyrics.lines).toEqual([{ t: 1.5, text: 'First' }, { t: 3, text: 'Twice' }, { t: 3.5, text: 'Twice' }])
})

test('edits survive a rescan, and a moved file keeps its likes and playlists', async () => {
  const t = (await tracks()).find((x) => x.title === 'Świt')
  await admin('PATCH', `/api/tracks/${t.id}`, { title: 'Sunrise', artist: 'Żywioł', album: 'Łąka' })
  await admin('PUT', `/api/tracks/${t.id}/like`)
  const p = (await admin('POST', '/api/playlists', { name: 'P', trackIds: [t.id, t.id] })).json.id
  const moved = join(music, '01.flac')
  renameSync(flac, moved)
  await lib.scan()
  expect((await admin('GET', '/api/likes')).json.map((x: any) => x.title)).toEqual(['Sunrise'])
  expect((await admin('GET', `/api/playlists/${p}`)).json.tracks).toHaveLength(2)
  expect((await admin('GET', '/api/find?q=sunrise')).json.tracks).toHaveLength(1)
  expect((await admin('GET', '/api/find?q=swit')).json.tracks).toHaveLength(0)
})

test('playlist order and single entries can be changed', async () => {
  const ids = (await tracks()).map((t) => t.id)
  const p = (await admin('POST', '/api/playlists', { name: 'Order', trackIds: ids })).json.id
  const before = (await admin('GET', `/api/playlists/${p}`)).json.tracks
  await admin('PUT', `/api/playlists/${p}/order`, { entryIds: before.map((t: any) => t.entryId).reverse() })
  await admin('DELETE', `/api/playlists/${p}/tracks/${before[0].entryId}`)
  expect((await admin('GET', `/api/playlists/${p}`)).json.tracks.map((t: any) => t.id)).toEqual(ids.slice(1).reverse())
})

test('an empty drive does not wipe the library', async () => {
  const away = join(root, 'away')
  renameSync(music, away); mkdirSync(music)
  await lib.scan()
  expect(await tracks()).toHaveLength(3)
  expect(lib.scanState.problem).toContain('looks empty')
  rmSync(music, { recursive: true }); renameSync(away, music)
})

const upload = (name: string, data: Buffer) => {
  const b = 'xxBOUNDARYxx'
  return admin('POST', '/api/uploads', Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="f"; filename="${name}"\r\nContent-Type: audio/mpeg\r\n\r\n`), data, Buffer.from(`\r\n--${b}--\r\n`)]) as any, { 'content-type': `multipart/form-data; boundary=${b}` })
}
const settled = async () => { for (;;) { const l = (await admin('GET', '/api/uploads')).json; if (!l.some((u: any) => u.status === 'scanning')) return l; await new Promise((r) => setTimeout(r, 30)) } }

test('an upload waits for details, then is saved inside the upload folder only', async () => {
  const data = readFileSync(join(music, '03 - Someone - No Tags.mp3'))
  expect((await upload('../../evil.mp3', data)).status).toBe(200)
  const [u] = await settled()
  expect(u).toMatchObject({ filename: 'evil.mp3', status: 'unknown' })
  await admin('PATCH', `/api/uploads/${u.id}`, { title: '../../../x', artist: '..', album: '/etc' })
  const { trackIds } = (await admin('POST', '/api/uploads/save')).json
  const { one } = await import('../src/db.ts'), { config } = await import('../src/config.ts')
  const path = one<{ path: string }>('SELECT path FROM tracks WHERE id = ?', trackIds[0])!.path
  expect(path.startsWith(config.uploadDir + '/')).toBe(true)
  expect(existsSync(path)).toBe(true)
  await lib.scan()
  expect((await admin('GET', `/api/tracks/${trackIds[0]}`)).json.title).toBe('../../../x')
  expect((await admin('DELETE', `/api/tracks/${trackIds[0]}`)).status).toBe(200)
  expect(existsSync(path)).toBe(false)
})

test('files that are not music are refused', async () => {
  expect((await upload('virus.exe', Buffer.from('MZ'))).status).toBe(400)
  await upload('fake.mp3', Buffer.from('nope'))
  const u = (await settled()).at(-1)
  expect(u.status).toBe('failed')
  expect((await admin('DELETE', `/api/uploads/${u.id}`)).status).toBe(200)
})

test('files in your own folders are never deleted by the app', async () => {
  const t = (await tracks())[0]
  expect((await admin('DELETE', `/api/tracks/${t.id}`)).status).toBe(409)
})

test('a backup brings back what was there', async () => {
  const { name } = (await admin('POST', '/api/backups')).json
  const p = (await admin('POST', '/api/playlists', { name: 'After the backup' })).json.id
  await lib.scan()
  expect((await admin('POST', `/api/backups/${name}/restore`)).status).toBe(200)
  await lib.scan()
  expect((await admin('GET', `/api/playlists/${p}`)).status).toBe(404)
  expect((await tracks()).length).toBe(3)
  expect((await admin('POST', '/api/backups/..%2Fstreamgenius.db/restore')).status).toBe(404)
})
