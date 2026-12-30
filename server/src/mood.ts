import { readFileSync } from 'node:fs'

/**
 * Small fixed layers on top of the two models, measured once and shipped as numbers.
 * sound: directions from sad to happy and from calm to energetic in the sound model's space, with
 *        the average and spread seen over 200 songs.
 * words: a classifier over sentence vectors, fitted on lyrics labelled by mood.
 */
interface Axis { v: number[]; mean: number; sd: number }
const W = JSON.parse(readFileSync(new URL('./mood-weights.json', import.meta.url), 'utf8')) as {
  sound: { model: string; bright: Axis; lively: Axis }
  words: { model: string; moods: string[]; w: number[][]; b: number[] }
}
export const MOODS = W.words.moods
export const WORDS_SIZE = W.words.w[0].length

const along = (a: Axis, v: Float32Array) => { let s = 0; for (let i = 0; i < v.length; i++) s += a.v[i] * v[i]; return Math.max(-2.5, Math.min(2.5, (s - a.mean) / a.sd)) }
/** How happy and how lively a track sounds, in typical spreads from the average. Null for another sound model. */
export const soundMood = (v: Float32Array | null, model: string): [number, number] | null =>
  v && model === W.sound.model && v.length === W.sound.bright.v.length ? [along(W.sound.bright, v), along(W.sound.lively, v)] : null

/** Chances of each mood, adding up to 1. An unsure answer is spread out, so it counts for little when compared. */
export function wordsMood(v: Float32Array): number[] {
  const z = W.words.w.map((w, k) => { let s = W.words.b[k]; for (let i = 0; i < v.length; i++) s += w[i] * v[i]; return s })
  const top = Math.max(...z), e = z.map((x) => Math.exp(x - top)), sum = e.reduce((a, b) => a + b)
  return e.map((x) => x / sum)
}

/** Passages of about 45 words: whole songs blur together. Notes such as [Chorus] and repeated lines are left out. */
export function passages(text: string, size = 45, most = 24): string[] {
  const lines = [...new Set(text.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean))]
  const words = lines.join(' ').split(' ').filter(Boolean)
  if (words.length < 15) return []
  const out: string[] = []
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(' '))
  if (out.length > 1 && words.length % size && words.length % size < 15) out.pop()
  return out.length <= most ? out : Array.from({ length: most }, (_, i) => out[Math.floor((i * out.length) / most)])
}

/** 0 when two lyrics share a mood, 1 when they are opposites. */
export const wordsGap = (a: number[], b: number[]) => a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / 2
export const soundGap = (a: [number, number], b: [number, number]) => Math.min(1, (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])) / 5)
