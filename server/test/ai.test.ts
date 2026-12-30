import { join } from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { sandbox, setup, song, start } from './helper.ts'

const { music } = sandbox()
let admin: any
const click = (bpm: number, d = 20) => `aevalsrc='0.9*exp(-40*mod(t,${60 / bpm}))*(sin(2*PI*180*t)+0.4*random(0))':s=22050:d=${d}`
beforeAll(async () => {
  const wav = ['-c:a', 'pcm_s16le']
  song(join(music, 'a.wav'), click(120), {}, wav); song(join(music, 'b.wav'), click(122), {}, wav); song(join(music, 'c.wav'), click(90), {}, wav)
  song(join(music, 'd.wav'), 'sine=220:d=20', {}, [...wav, '-af', 'volume=-30dB']); song(join(music, 'e.wav'), 'sine=233:d=20', {}, [...wav, '-af', 'volume=-28dB'])
  // A full-scale 1 kHz tone in one channel measures about -3 LUFS by definition.
  song(join(music, 'f.wav'), "aevalsrc='0.99*sin(2*PI*997*t)':s=44100:d=20", {}, wav)
  const { as } = await start()
  admin = await setup(as, music)
  await (await import('../src/library.ts')).scan()
  const { saveSettings } = await import('../src/settings.ts')
  saveSettings({ analyse: true })
  const { analyseAll, analysisState } = await import('../src/analysis.ts')
  await analyseAll()
  while (analysisState.running) await new Promise((r) => setTimeout(r, 50))
})
const by = async () => Object.fromEntries((await admin('GET', '/api/tracks')).json.tracks.map((t: any) => [t.title, t]))

test('tempo, energy and loudness come out right', async () => {
  const t = await by()
  expect(t.a.bpm).toBeGreaterThan(118); expect(t.a.bpm).toBeLessThan(122)
  expect(Math.min(Math.abs(t.c.bpm - 90), Math.abs(t.c.bpm - 180))).toBeLessThan(2)
  expect(t.d.bpm).toBeNull()
  expect(t.a.energy).toBeGreaterThan(t.d.energy + 20)
  expect(t.f.gain).toBeGreaterThan(-13.6); expect(t.f.gain).toBeLessThan(-12.4)
  expect(t.d.gain).toBe(0)
})

test('AI Shuffle keeps every track once and puts similar ones together', async () => {
  const t = await by()
  const { trackIds, analysed } = (await admin('POST', '/api/shuffle', { trackIds: [t.a.id, t.d.id, t.b.id, t.e.id, t.c.id], startId: t.a.id })).json
  const order = trackIds.map((i: number) => Object.values(t).find((x: any) => x.id === i)).map((x: any) => x.title).join('')
  expect(analysed).toBe(5)
  expect(order[0]).toBe('a')
  expect([...order].sort().join('')).toBe('abcde')
  expect(Math.abs(order.indexOf('d') - order.indexOf('e'))).toBe(1)
})

test('similar tracks, radio and the mood slider work without the model', async () => {
  const t = await by()
  expect((await admin('GET', `/api/tracks/${t.d.id}/similar`)).json[0].title).toBe('e')
  expect((await admin('GET', `/api/tracks/${t.d.id}/radio`)).json[0].title).toBe('d')
  const mood = (await admin('GET', '/api/mood')).json.map((x: any) => x.energy)
  expect(mood).toEqual([...mood].sort((a, b) => a - b))
  expect((await admin('GET', '/api/describe?q=calm%20piano')).json.tracks).toEqual([])
})

test('ordering beats the original order and is quick for a long playlist', async () => {
  const { gapFn, smoothOrder, tempoGap } = await import('../src/ai.ts')
  expect(tempoGap(70, 140)).toBeCloseTo(0)
  const pts = Array.from({ length: 800 }, (_, i) => ({ id: i, bpm: 80 + ((i * 37) % 80), energy: (i * 53) % 100, artistId: i % 40, v: null }))
  const gap = gapFn(pts), cost = (ids: number[]) => ids.slice(1).reduce((s, id, i) => s + gap(pts[ids[i]], pts[id]), 0)
  const started = Date.now(), out = smoothOrder(pts)
  expect(Date.now() - started).toBeLessThan(3000)
  expect(new Set(out).size).toBe(800)
  expect(cost(out)).toBeLessThan(cost(pts.map((p) => p.id)) * 0.75)
})

test('AcoustID answers are read, preferring a proper album', async () => {
  const { bestMatch } = await import('../src/online.ts')
  const id = '11111111-2222-3333-4444-555555555555'
  expect(bestMatch({ results: [{ score: 0.4, recordings: [{ title: 'No', artists: [{ name: 'X' }] }] }, { score: 0.95, recordings: [{ title: 'Yes', artists: [{ name: 'A', joinphrase: ' & ' }, { name: 'B' }],
    releasegroups: [{ title: 'Hits', type: 'Album', secondarytypes: ['Compilation'] }, { id, title: 'Real', type: 'Album' }] }] }] })).toEqual({ score: 0.95, sure: true, title: 'Yes', artist: 'A & B', album: 'Real', group: id })
  expect(bestMatch({ results: [] })).toBeNull()
})

test('lyrics keep grief and partying apart, even on the same beat', async () => {
  const { gapFn, smoothOrder } = await import('../src/ai.ts')
  const same = (i: number) => Float32Array.from({ length: 8 }, (_, d) => (d ? 0.02 * Math.sin(i * d) : 1))
  const grief = [0.8, 0.05, 0.1, 0.05], party = [0.05, 0.8, 0.1, 0.05]
  const pts = Array.from({ length: 12 }, (_, i) => ({ id: i, bpm: 90, energy: 60, artistId: i, v: same(i), words: i % 2 ? party : grief }))
  const jumps = (o: number[]) => o.slice(1).filter((id, i) => id % 2 !== o[i] % 2).length
  expect(jumps(smoothOrder(pts))).toBe(1)
  const gap = gapFn(pts), none = { ...pts[0], words: null }
  expect(gap(pts[0], pts[2])).toBeLessThan(gap(pts[0], none)); expect(gap(pts[0], none)).toBeLessThan(gap(pts[0], pts[1]))
})

test('lyrics are cut into passages without notes and repeats', async () => {
  const { passages, wordsMood, WORDS_SIZE } = await import('../src/mood.ts')
  expect(passages('[Instrumental]')).toEqual([])
  const p = passages(`[Chorus]\n${'one two three four five\n'.repeat(3)}${Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ')}`)
  expect(p).toHaveLength(2); expect(p[0].startsWith('one two three four five w0')).toBe(true); expect(p.join(' ')).not.toContain('Chorus')
  const m = wordsMood(new Float32Array(WORDS_SIZE).fill(0.03)); expect(m.reduce((a, b) => a + b)).toBeCloseTo(1)
})

test('changing a track or turning on online lyrics looks at the lyrics again', async () => {
  const { run, one } = await import('../src/db.ts'), t = await by(), n = () => one<any>('SELECT count(*) n FROM lyric_moods')!.n
  run('DELETE FROM lyric_moods')
  run(`INSERT INTO lyric_moods (track_id, model, scores) VALUES (?, 'none/none', '[1,0,0,0]'), (?, 'none/none', NULL)`, t.a.id, t.b.id)
  const { recheckWords } = await import('../src/analysis.ts')
  recheckWords(); expect(n()).toBe(1)
  await admin('PATCH', `/api/tracks/${t.a.id}`, { title: 'a', artist: 'Someone' }); expect(n()).toBe(0)
})

test('lyrics of another release are used without their timing', async () => {
  const { sameSong } = await import('../src/online.ts')
  const x = (o: object) => ({ trackName: 'Śnieg (Remastered)', artistName: 'Żywioł', duration: 200, syncedLyrics: '[00:01.00]a', plainLyrics: 'a', ...o }), t = { title: 'Śnieg', artist: 'żywioł', duration: 201 }
  expect(sameSong([x({})], t)).toEqual({ synced: '[00:01.00]a', plain: 'a' })
  expect(sameSong([x({ duration: 260 })], t)).toEqual({ synced: null, plain: 'a' })
  expect(sameSong([x({ artistName: 'Ktoś inny' }), x({ trackName: 'Śnieg II' })], t)).toBeNull()
})
