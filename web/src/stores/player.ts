import { defineStore } from 'pinia'
import { api, get, post, type Track } from '../api'
import { useSession } from './session'

export type Mode = 'list' | 'random' | 'ai'
export type Item = Track & { key: number }
let serial = 1
const wrap = (t: Track): Item => ({ ...t, key: serial++ })
export function randomOrder<T>(list: T[]): T[] { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }

// Two elements take turns, so the next track is ready before this one ends.
const make = () => { const a = new Audio(); a.preload = 'auto'; return a }
let cur = make(), other = make(), prepared = 0, fading = 0, unlocked = false, lastBeat = 0
const opus = !!cur.canPlayType('audio/ogg; codecs="opus"')
const TYPES: [RegExp, string][] = [[/flac/, 'audio/flac'], [/alac/, 'audio/mp4; codecs="alac"'], [/mpeg.*layer 3|mp3/, 'audio/mpeg'], [/aac|mpeg-4/, 'audio/mp4; codecs="mp4a.40.2"'], [/opus/, 'audio/ogg; codecs="opus"'], [/vorbis/, 'audio/ogg; codecs="vorbis"'], [/pcm/, 'audio/wav']]
const plays = (t: Track) => { const m = TYPES.find(([r]) => r.test(t.codec)); return !!m && !!cur.canPlayType(m[1]) }
export const query = (t: Track, convert = false) => `format=${opus ? 'opus' : 'aac'}&original=${!convert && plays(t) ? 1 : 0}`
const src = (t: Track, convert = false) => `/api/tracks/${t.id}/stream?${query(t, convert)}`

export const usePlayer = defineStore('player', {
  state: () => ({
    queue: [] as Item[], index: -1, playing: false, waiting: false, time: 0, volume: Number(localStorage.getItem('sg-volume') ?? 1), repeat: 'off' as 'off' | 'all' | 'one',
    mode: 'list' as Mode, from: '', fromLink: '', original: [] as number[], quality: '', loudness: true, peaks: null as number[] | null, problem: '',
  }),
  getters: {
    now: (s): Item | null => s.queue[s.index] ?? null,
    next: (s): Item[] => s.queue.slice(s.index + 1),
  },
  actions: {
    init() {
      for (const a of [cur, other]) {
        a.addEventListener('timeupdate', () => { if (a === cur) this.tick() })
        a.addEventListener('ended', () => { if (a === cur) void this.advance(true) })
        a.addEventListener('playing', () => { if (a === cur) { this.waiting = false; this.playing = true } })
        a.addEventListener('waiting', () => { if (a === cur) this.waiting = true })
        a.addEventListener('pause', () => { if (a === cur && !a.ended) this.playing = false })
        a.addEventListener('error', () => { if (a === cur && this.now && a.getAttribute('src')) this.failed(a) })
      }
      const m = navigator.mediaSession
      if (m) {
        const on = (k: MediaSessionAction, f: MediaSessionActionHandler) => { try { m.setActionHandler(k, f) } catch { /* not supported here */ } }
        on('play', () => void this.toggle(true)); on('pause', () => void this.toggle(false)); on('previoustrack', () => void this.previous()); on('nexttrack', () => void this.advance())
        on('seekto', (e) => this.seek(e.seekTime ?? 0))
      }
      try {
        const q = JSON.parse(localStorage.getItem('sg-queue') ?? 'null')
        if (q?.queue?.length) {
          Object.assign(this, { queue: q.queue.map(wrap), index: Math.min(q.index, q.queue.length - 1), mode: q.mode, repeat: q.repeat, from: q.from, fromLink: q.fromLink, original: q.original })
          this.load(this.now!, q.time)
        }
      } catch { /* an old or damaged entry: start empty */ }
      addEventListener('pagehide', () => this.save())
      get('/player').then((p) => { this.loudness = p.loudness; this.level() }).catch(() => {})
    },
    save() { if (this.now) localStorage.setItem('sg-queue', JSON.stringify({ queue: this.queue.slice(0, 1000), index: this.index, time: this.time, mode: this.mode, repeat: this.repeat, from: this.from, fromLink: this.fromLink, original: this.original })) },

    gain(t: Track | null) { return this.volume * (this.loudness && t ? 10 ** (t.gain / 20) : 1) },
    level() { if (!fading) cur.volume = Math.min(1, this.gain(this.now)) },
    setVolume(v: number) { this.volume = v; localStorage.setItem('sg-volume', String(v)); this.level() },

    load(t: Track, at = 0) {
      cancelAnimationFrame(fading); fading = 0
      other.pause()
      if (prepared === (t as Item).key && !at) { [cur, other] = [other, cur]; other.pause(); other.removeAttribute('src') }
      else { cur.src = src(t); if (at) cur.addEventListener('loadedmetadata', () => { cur.currentTime = at }, { once: true }) }
      prepared = 0
      this.time = at; this.problem = ''
      this.level(); this.describe(t)
    },
    describe(t: Track) {
      this.peaks = null
      get(`/tracks/${t.id}`).then((d) => { if (this.now?.id === t.id) { this.peaks = d.peaks; Object.assign(this.now, { liked: d.liked, gain: d.gain }); this.level() } }).catch(() => {})
      if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album ?? '', artwork: t.cover ? [{ src: `/api/covers/${t.cover}.webp`, sizes: '800x800', type: 'image/webp' }] : [] })
      document.title = `${t.title}, ${t.artist}`
    },
    async start() {
      // Phones only let a page start sound after a tap, and only on elements that tap touched.
      if (!unlocked) { unlocked = true; if (!other.getAttribute('src')) other.load() }
      this.playing = true
      try { await cur.play() } catch (e) { if ((e as Error).name === 'NotAllowedError') this.playing = false }
      this.beat('start')
    },
    beat(state: 'start' | 'going' | 'stop') {
      const t = this.now
      if (!t) return
      lastBeat = Date.now()
      post(`/tracks/${t.id}/playing?${query(t)}`, { state }).then((r) => { this.quality = r.quality }).catch(() => {})
    },
    failed(a: HTMLAudioElement) {
      const t = this.now!
      if (navigator.onLine && !a.src.includes('original=0')) { const at = this.time; a.src = src(t, true); if (at) a.addEventListener('loadedmetadata', () => { a.currentTime = at }, { once: true }); if (this.playing) void a.play().catch(() => {}); return }
      this.playing = false; this.waiting = false
      this.problem = navigator.onLine ? `${t.title} could not be played.` : 'You are offline, and this track is not saved on this device.'
    },

    /** Plays a list. `ordered` means the caller already put it in the order of `mode`. */
    async play(list: Track[], o: { at?: number; mode?: Mode; from?: string; link?: string; ordered?: boolean; original?: number[] } = {}) {
      if (!list.length) return
      let q = list
      this.mode = o.mode ?? 'list'
      this.original = o.original ?? list.map((t) => t.id)
      if (!o.ordered && this.mode === 'random') q = randomOrder(list)
      this.queue = q.map(wrap); this.index = Math.min(o.at ?? 0, q.length - 1); this.from = o.from ?? ''; this.fromLink = o.link ?? ''
      this.load(this.now!)
      await this.start(); this.save()
    },
    async toggle(to?: boolean) {
      if (!this.now) return
      const want = to ?? !this.playing
      if (want) await this.start()
      else { cur.pause(); this.playing = false; this.beat('stop'); this.save() }
    },
    seek(s: number) { cur.currentTime = s; this.time = s },
    async jump(i: number) { this.index = i; this.load(this.now!); await this.start(); this.save() },
    async previous() { if (this.time > 4 || this.index <= 0) this.seek(0); else await this.jump(this.index - 1) },
    async advance(ended = false) {
      if (ended && this.repeat === 'one') { this.seek(0); return this.start() }
      if (this.index + 1 < this.queue.length) return this.jump(this.index + 1)
      if (this.repeat === 'all') return this.jump(0)
      if (useSession().me?.autoplay && this.now) {
        const more = await get<Track[]>(`/tracks/${this.now.id}/similar?count=15&skip=${this.queue.slice(-200).map((t) => t.id)}`).catch(() => [])
        if (more.length) { this.queue.push(...more.map(wrap)); return this.jump(this.index + 1) }
      }
      cur.pause(); this.playing = false; this.beat('stop')
    },

    tick() {
      this.time = cur.currentTime
      const t = this.now, left = (t?.duration || cur.duration) - this.time, next = this.queue[this.index + 1]
      if (!t || !this.playing) return
      if (Date.now() - lastBeat > 45_000) { this.beat('going'); this.save() }
      if (navigator.mediaSession?.setPositionState && t.duration) try { navigator.mediaSession.setPositionState({ duration: t.duration, position: Math.min(this.time, t.duration), playbackRate: 1 }) } catch { /* length not known yet */ }
      if (this.repeat === 'one' || !next) return
      if (left < 25 && prepared !== next.key && !fading) { other.src = src(next); other.volume = 0; prepared = next.key }
      const s = useSession().me?.crossfade ?? 0
      if (s && left <= s && t.duration > s * 3 && prepared === next.key && other.readyState >= 3 && !fading) void this.crossfade(s, next)
    },
    async crossfade(s: number, next: Item) {
      const out = cur
      fading = -1
      try { await other.play() } catch { fading = 0; return }
      [cur, other] = [other, cur]
      this.index++; prepared = 0; this.time = 0
      this.describe(next); this.beat('start'); this.save()
      const began = performance.now(), from = out.volume
      const step = () => {
        const p = Math.min(1, (performance.now() - began) / (s * 1000))
        // Equal power, so the middle of the blend is not quieter.
        out.volume = from * Math.cos((p * Math.PI) / 2); cur.volume = Math.min(1, this.gain(this.now) * Math.sin((p * Math.PI) / 2))
        if (p < 1 && this.playing) { fading = requestAnimationFrame(step); if (document.hidden) { cancelAnimationFrame(fading); setTimeout(step, 100) } }
        else { out.pause(); fading = 0; this.level() }
      }
      step()
    },

    async setMode(mode: Mode) {
      const t = this.now
      if (!t) return
      const rest = this.next
      let after: Item[]
      if (mode === 'ai') {
        const { trackIds } = await post<{ trackIds: number[] }>('/shuffle', { trackIds: [t.id, ...rest.map((x) => x.id)], startId: t.id })
        const pool = [...rest]
        after = trackIds.slice(1).flatMap((id) => { const i = pool.findIndex((x) => x.id === id); return i < 0 ? [] : pool.splice(i, 1) })
        after.push(...pool)
      } else if (mode === 'random') after = randomOrder(rest)
      else { const pos = new Map(this.original.map((id, i) => [id, i])); after = [...rest].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9)) }
      if (this.now !== t) return
      this.queue = [...this.queue.slice(0, this.index + 1), ...after]; this.mode = mode; prepared = 0
      this.save()
    },
    add(list: Track[], nextUp = false) {
      if (!this.now) return void this.play(list)
      this.queue.splice(nextUp ? this.index + 1 : this.queue.length, 0, ...list.map(wrap)); prepared = 0; this.save()
    },
    remove(i: number) { if (i > this.index) { this.queue.splice(i, 1); prepared = 0; this.save() } },
    async like(t: Track) {
      const liked = !t.liked
      await api(liked ? 'PUT' : 'DELETE', `/tracks/${t.id}/like`)
      t.liked = liked
      for (const q of this.queue) if (q.id === t.id) q.liked = liked
    },
    stop() { cur.pause(); other.pause(); cur.removeAttribute('src'); other.removeAttribute('src'); this.$reset(); document.title = 'StreamGenius' },
  },
})
