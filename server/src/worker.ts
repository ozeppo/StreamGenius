import { parentPort } from 'node:worker_threads'
import { config, MODEL, WORDS_MODEL } from './config.ts'
import { describe, energyOf, RATE } from './features.ts'
import { decode, ffmpeg, INPUT } from './ffmpeg.ts'

const LONGEST = 1200

async function analyse(path: string) {
  const [pcm, meter] = await Promise.all([
    decode(path, RATE, { seconds: LONGEST }),
    ffmpeg([...INPUT.map((a) => (a === 'error' ? 'info' : a)), '-i', `file:${path}`, '-t', String(LONGEST), '-map', '0:a:0', '-vn', '-af', 'ebur128=framelog=verbose', '-f', 'null', '-']),
  ])
  const loudness = Math.max(-70, Number(meter.stderr.match(/I:\s*(-?[\d.]+) LUFS(?![\s\S]*I:\s)/)?.[1] ?? -23))
  const f = describe(pcm)
  return { loudness, bpm: f.bpm, energy: energyOf(loudness, f.onsets, f.centroid), peaks: f.peaks, features: f.vector }
}

let hf: Promise<typeof import('@huggingface/transformers')> | undefined
const lib = () => (hf ??= import('@huggingface/transformers').then((m) => { m.env.cacheDir = config.modelDir; m.env.allowLocalModels = false; return m }))
const once = <T>(fn: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= fn().catch((e) => { p = undefined; throw e })) }
const audio = once(async () => { const m = await lib(); return { proc: await m.AutoProcessor.from_pretrained(MODEL), model: await m.ClapAudioModelWithProjection.from_pretrained(MODEL, { dtype: 'q8' }) } })
const words = once(async () => { const m = await lib(); return { tok: await m.AutoTokenizer.from_pretrained(MODEL), model: await m.ClapTextModelWithProjection.from_pretrained(MODEL, { dtype: 'q8' }) } })

const sentences = once(async () => { const m = await lib(); return { tok: await m.AutoTokenizer.from_pretrained(WORDS_MODEL), model: await m.AutoModel.from_pretrained(WORDS_MODEL, { dtype: 'q8' }) } })

export function normalise(v: Float32Array) {
  let s = 0
  for (const x of v) s += x * x
  s = Math.sqrt(s) || 1
  return v.map((x) => x / s)
}

/** Three ten-second windows, so an intro alone does not decide what a track sounds like. */
async function embed(path: string, duration: number) {
  const { proc, model } = await audio()
  const at = duration > 40 ? [0.2, 0.5, 0.75].map((p) => p * duration) : [0]
  let out: Float32Array | null = null
  for (const start of at) {
    const pcm = await decode(path, 48000, { start, seconds: 10 })
    if (pcm.length < 4800) continue
    const { audio_embeds } = await model(await proc(pcm))
    const v = normalise(audio_embeds.data as Float32Array)
    out = out ? out.map((x: number, i: number) => x + v[i]) : v
  }
  if (!out) throw new Error('No sound in this file.')
  return normalise(out)
}
async function text(q: string) {
  const { tok, model } = await words()
  const { text_embeds } = await model(tok([q], { padding: true, truncation: true }))
  return normalise(text_embeds.data as Float32Array)
}

/** One vector for a whole text: the average over its passages. */
async function meaning(parts: string[]) {
  const { tok, model } = await sentences()
  let out: Float32Array | null = null
  for (const p of parts) {
    const { last_hidden_state: h } = await model(tok([p], { truncation: true, max_length: 512 }))
    const [, n, d] = h.dims as number[], v = new Float32Array(d)
    for (let i = 0; i < n * d; i++) v[i % d] += h.data[i] / n
    const one = normalise(v)
    out = out ? out.map((x, i) => x + one[i]) : one
  }
  return normalise(out!)
}

parentPort?.on('message', async (m: { id: number; op: 'analyse' | 'embed' | 'text' | 'meaning'; path: string; duration: number; q: string; parts: string[] }) => {
  try {
    const value = m.op === 'analyse' ? await analyse(m.path) : m.op === 'embed' ? await embed(m.path, m.duration) : m.op === 'meaning' ? await meaning(m.parts) : await text(m.q)
    parentPort!.postMessage({ id: m.id, value })
  } catch (e) { parentPort!.postMessage({ id: m.id, error: (e as Error).message }) }
})
