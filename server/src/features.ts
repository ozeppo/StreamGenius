export const RATE = 22050
const N = 2048, HOP = 512, BANDS = 24

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, step = n / len
    for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
      const c = COS[k * step], s = -SIN[k * step], a = i + k, b = a + h
      const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y
    }
  }
}
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N))
const SIN = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / N))
const HANN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
const mel = (f: number) => 2595 * Math.log10(1 + f / 700)
const BIN = Array.from({ length: N / 2 }, (_, i) => { const f = (i * RATE) / N; return f < 30 ? -1 : Math.min(BANDS - 1, Math.floor((mel(f) / mel(RATE / 2)) * BANDS)) })
const PITCH = Array.from({ length: N / 2 }, (_, i) => { const f = (i * RATE) / N; return f < 110 || f > 2000 ? -1 : (((Math.round(12 * Math.log2(f / 440)) % 12) + 12) % 12) })

export interface Features { bpm: number | null; onsets: number; centroid: number; peaks: number[]; vector: Float32Array }

/** Tempo, brightness, waveform and a 60-number description of the sound. Runs offline, with no model. */
export function describe(pcm: Float32Array): Features {
  const frames = Math.max(1, Math.floor((pcm.length - N) / HOP) + 1)
  const re = new Float64Array(N), im = new Float64Array(N), bands = new Float64Array(BANDS), prev = new Float64Array(BANDS)
  const sum = new Float64Array(BANDS), sq = new Float64Array(BANDS), chroma = new Float64Array(12), flux = new Float64Array(frames)
  let centroid = 0, weight = 0
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = (pcm[f * HOP + i] ?? 0) * HANN[i]; im[i] = 0 }
    fft(re, im)
    bands.fill(0)
    let e = 0, c = 0
    for (let i = 1; i < N / 2; i++) {
      const p = re[i] * re[i] + im[i] * im[i]
      if (BIN[i] >= 0) bands[BIN[i]] += p
      if (PITCH[i] >= 0) chroma[PITCH[i]] += Math.sqrt(p)
      const m = Math.sqrt(p); e += m; c += m * i
    }
    if (e > 1e-3) { centroid += c; weight += e }
    for (let b = 0; b < BANDS; b++) {
      const v = Math.log10(bands[b] + 1e-6)
      if (f) flux[f] += Math.max(0, v - prev[b])
      prev[b] = v; sum[b] += v; sq[b] += v * v
    }
  }
  const vector = new Float32Array(BANDS * 2 + 12)
  for (let b = 0; b < BANDS; b++) { const m = sum[b] / frames; vector[b] = m; vector[BANDS + b] = Math.sqrt(Math.max(0, sq[b] / frames - m * m)) }
  const top = Math.max(...chroma, 1e-9)
  for (let i = 0; i < 12; i++) vector[BANDS * 2 + i] = chroma[i] / top
  const mean = flux.reduce((a, b) => a + b, 0) / frames
  let onsets = 0
  for (let f = 1; f < frames - 1; f++) if (flux[f] > mean * 1.6 + 0.3 && flux[f] >= flux[f - 1] && flux[f] > flux[f + 1]) onsets++
  const perSecond = onsets / ((frames * HOP) / RATE)
  // A steady tone has no beat, however regular its tiny ripples are.
  return { bpm: perSecond < 0.25 ? null : tempo(flux, mean), onsets: perSecond, centroid: weight ? ((centroid / weight) * RATE) / N : 0, peaks: waveform(pcm), vector }
}

function tempo(flux: Float64Array, mean: number): number | null {
  const n = Math.min(flux.length, 8000), fps = RATE / HOP
  const x = Float64Array.from({ length: n }, (_, i) => Math.max(0, flux[i] - mean))
  let energy = 0
  for (const v of x) energy += v * v
  if (n < fps * 8 || energy < 1e-3) return null
  const at = (lag: number) => { let s = 0; for (let i = lag; i < n; i++) s += x[i] * x[i - lag]; return s / (n - lag) }
  const max = Math.ceil((60 / 55) * fps), ac = Float64Array.from({ length: max * 2 + 3 }, (_, l) => (l < 8 ? 0 : at(l)))
  let best = 0, lag = 0
  for (let l = Math.floor((60 / 200) * fps); l <= max; l++) {
    // Prefer everyday tempos, and lags whose double lines up too.
    const prior = Math.exp(-0.5 * (Math.log2((60 * fps) / l / 115) / 0.8) ** 2)
    const s = (ac[l] + 0.5 * Math.max(ac[2 * l - 1], ac[2 * l], ac[2 * l + 1])) * prior
    if (s > best) { best = s; lag = l }
  }
  if (!lag || ac[lag] < (energy / n) * 0.08) return null
  // The doubled lag gives twice the resolution.
  let d = 2 * lag
  for (const l of [2 * lag - 1, 2 * lag + 1]) if (ac[l] > ac[d]) d = l
  const [a, b, c] = [ac[d - 1], ac[d], ac[d + 1]], k = a - 2 * b + c
  return Math.round(((60 * fps) / ((d + (k ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / k)) : 0)) / 2)) * 10) / 10
}

function waveform(pcm: Float32Array, bars = 96) {
  const step = Math.max(1, Math.floor(pcm.length / bars))
  const v = Array.from({ length: bars }, (_, b) => { let s = 0; for (let i = b * step; i < Math.min(pcm.length, (b + 1) * step); i++) s += pcm[i] * pcm[i]; return Math.sqrt(s / step) })
  const top = Math.max(...v, 1e-6)
  return v.map((x) => Math.round(Math.max(0.08, x / top) * 100) / 100)
}

const unit = (x: number, lo: number, hi: number) => Math.max(0, Math.min(1, (x - lo) / (hi - lo)))
/** 0 calm, 100 energetic: loudness, how often something strikes, and brightness. */
export const energyOf = (loudness: number, onsets: number, centroid: number) =>
  Math.round(100 * (0.45 * unit(loudness, -26, -7) + 0.33 * unit(onsets, 0.3, 5) + 0.22 * unit(centroid, 500, 3800)))
