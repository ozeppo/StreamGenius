<script setup lang="ts">
import UDropdownMenu from '@nuxt/ui/components/DropdownMenu.vue'
import { useToast } from '@nuxt/ui/composables'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, get, lasts, plural, post, type Track } from '../api'
import Cover from '../components/Cover.vue'
import Ic from '../components/Ic.vue'
import TrackTable from '../components/TrackTable.vue'
import { dialogs } from '../dialogs'
import { canSave, drop, keep, offline } from '../offline'
import { randomOrder, usePlayer, type Mode } from '../stores/player'
import { useSession } from '../stores/session'
const route = useRoute(), router = useRouter(), p = usePlayer(), s = useSession(), toast = useToast()
const kind = String(route.params.kind), id = String(route.params.id ?? ''), key = route.path
const own = kind === 'playlist', smooth = kind === 'mix' || kind === 'radio'
const name = ref(''), about = ref(''), sub = ref<{ to: string; text: string } | null>(null), tracks = ref<Track[]>([]), shown = ref<Track[]>([]), mode = ref<Mode>('list'), err = ref(''), loaded = ref(false), renaming = ref(false)
async function load() {
  try {
    const d = kind === 'liked' ? { tracks: await get('/likes') } : kind === 'radio' ? { tracks: await get(`/tracks/${id}/radio`) } : await get(`/${kind === 'mix' ? 'mixes' : kind + 's'}/${id}`)
    tracks.value = shown.value = d.tracks
    name.value = kind === 'liked' ? 'Liked tracks' : kind === 'radio' ? `${d.tracks[0]?.title} radio` : d.name ?? d.title
    about.value = kind === 'radio' ? 'Similar tracks, ordered so they flow.' : d.about ?? ''
    if (kind === 'album') sub.value = { to: `/artist/${d.artistId}`, text: d.artist + (d.year ? `, ${d.year}` : '') }
    document.title = `${name.value} – StreamGenius`; loaded.value = true
    if (p.fromLink === key && p.mode !== 'list') await order(p.mode)
  } catch (e) { err.value = (e as Error).message }
}
void load()
watch(() => dialogs.edited, () => void load())
const row = (t: Track) => t.entryId ?? t.id
async function order(m: Mode) {
  const list = tracks.value, live = p.fromLink === key && p.now
  if (m === 'list' || list.length < 2) shown.value = list
  else if (m === 'random') shown.value = randomOrder(list)
  else {
    const first = (live && list.find((t) => t.id === p.now!.id)) || list[0]
    const r = await post('/shuffle', { trackIds: list.map((t) => t.id), startId: first.id }), pool = [...list]
    shown.value = r.trackIds.flatMap((i: number) => { const n = pool.findIndex((t) => t.id === i); return n < 0 ? [] : pool.splice(n, 1) }).concat(pool)
    if (r.analysed < r.total) toast.add({ title: `${plural(r.total - r.analysed, 'track')} not analysed yet`, description: 'They are at the end until the server has listened to them.' })
  }
  mode.value = m
}
async function choose(m: Mode) { try { await order(m) } catch (e) { toast.add({ title: (e as Error).message, color: 'error' }) } }
const play = (at = 0) => p.play(shown.value, { at, mode: mode.value, ordered: true, from: name.value, link: key, original: tracks.value.map((t) => t.id) })
const modes: [Mode, string][] = [['list', 'In order'], ['random', 'Shuffle'], ['ai', 'AI Shuffle']]
const info = computed(() => ({ list: kind === 'album' ? 'As on the album.' : 'In the order the tracks were added.', random: 'Fully random, whatever the sound.', ai: 'Neighbouring tracks share sound and mood, so they flow.' })[mode.value])

const chart = computed(() => {
  const all = shown.value, n = Math.min(all.length, 60), pts = Array.from({ length: n }, (_, i) => { const t = all[Math.floor((i * all.length) / n)]; return [((i + 0.5) * 1000) / n, 90 - (t.energy ?? 50) * 0.62] })
  if (n < 3 || all.filter((t) => t.energy !== null).length < 3) return null
  const line = pts.reduce((d, q, i) => { if (!i) return `M0 ${q[1]} L${q.join(' ')}`; const r = pts[i - 1], m = (r[0] + q[0]) / 2; return `${d} C${m} ${r[1]} ${m} ${q[1]} ${q[0]} ${q[1]}` }, '') + ` L1000 ${pts[n - 1][1]}`
  const jump = all.slice(1).reduce((x, t, i) => x + Math.abs((t.energy ?? 50) - (all[i].energy ?? 50)), 0) / (all.length - 1), at = all.findIndex((t) => t.id === p.now?.id)
  return { line, jump, at: at < 0 ? null : { left: `${((Math.floor((at * n) / all.length) + 0.5) * 100) / n}%`, top: `${pts[Math.min(n - 1, Math.floor((at * n) / all.length))][1]}%` } }
})
const seconds = computed(() => tracks.value.reduce((x, t) => x + t.duration, 0)), cover = computed(() => tracks.value.find((t) => t.cover)?.cover ?? null)
const extra = (t: Track) => (own ? [{ label: 'Remove from this playlist', onSelect: async () => { await api('DELETE', `/playlists/${id}/tracks/${t.entryId}`); tracks.value = tracks.value.filter((x) => row(x) !== row(t)); shown.value = shown.value.filter((x) => row(x) !== row(t)); void s.loadPlaylists() } }] : [])
async function save() { try { await keep(key, tracks.value); toast.add({ title: 'Saved on this device' }) } catch (e) { toast.add({ title: 'Not everything was saved', description: (e as Error).message, color: 'error' }) } }
async function saveAs() { const r = await post('/playlists', { name: name.value, trackIds: shown.value.map((t) => t.id) }); await s.loadPlaylists(); void router.push(`/playlist/${r.id}`) }
async function keepOrder() { await api('PUT', `/playlists/${id}/order`, { entryIds: shown.value.map((t) => t.entryId) }); tracks.value = shown.value; mode.value = 'list'; toast.add({ title: 'Order saved' }) }
async function rename() { try { await api('PATCH', `/playlists/${id}`, { name: name.value }); renaming.value = false; void s.loadPlaylists() } catch (e) { toast.add({ title: (e as Error).message, color: 'error' }) } }
async function remove() { await api('DELETE', `/playlists/${id}`); await s.loadPlaylists(); void router.push('/library/playlists') }
const artwork = (f: Event) => { const file = (f.target as HTMLInputElement).files?.[0]; if (!file) return; const b = new FormData(); b.append('f', file); api('POST', `/albums/${id}/cover`, b).then(load).catch((e) => toast.add({ title: e.message, color: 'error' })) }
const pick = ref<HTMLInputElement>()
const menu = computed(() => [[{ label: 'Add to queue', onSelect: () => p.add(shown.value) }, { label: own ? 'Copy to new playlist' : 'Save as playlist', onSelect: saveAs }, ...(canSave ? [offline.sets[key] ? { label: 'Remove from this device', onSelect: () => drop(key) } : { label: 'Save on this device', onSelect: save }] : [])],
  [...(own && mode.value !== 'list' ? [{ label: 'Keep this order', onSelect: keepOrder }] : []), ...(own ? [{ label: 'Rename', onSelect: () => { renaming.value = true } }, { label: 'Delete playlist', color: 'error' as const, onSelect: remove }] : []), ...(kind === 'album' && s.me?.canEdit ? [{ label: 'Change cover', onSelect: () => pick.value?.click() }] : [])]].filter((g) => g.length))
</script>
<template>
  <section v-if="err" class="empty" style="margin-top: 20px"><h1 class="h2">{{ err }}</h1><p>It may have been removed.</p><RouterLink to="/library" class="btn">Go to library</RouterLink></section>
  <template v-else-if="loaded">
    <section class="plhead">
      <img v-if="cover" class="bg" :src="`/api/covers/${cover}-s.webp`" alt="" aria-hidden="true"><div class="veil" aria-hidden="true" />
      <div class="cov"><Cover :id="cover" big glow :r="20" /></div>
      <div class="txt">
        <form v-if="renaming" class="row" style="gap: 10px" @submit.prevent="rename"><input v-model="name" aria-label="Playlist name" class="edit h1" maxlength="100" autofocus><button class="btn">Save</button></form>
        <h1 v-else class="h1" :class="{ long: name.length > 22 }">{{ name }}</h1>
        <p style="color: #d5e0ea"><RouterLink v-if="sub" :to="sub.to" class="b hover:underline">{{ sub.text }}</RouterLink><span v-if="about">{{ about }}</span><br v-if="sub || about">{{ plural(tracks.length, 'track') }}, {{ lasts(seconds) }}</p>
        <div class="row acts"><button type="button" class="btn main-btn" :disabled="!shown.length" @click="play()"><Ic n="play" />Play</button><UDropdownMenu :items="menu"><button type="button" class="ib" aria-label="More options" style="width: 48px; height: 48px"><Ic n="more" /></button></UDropdownMenu>
          <span v-if="offline.busy === key" class="mut num" role="status">Saving {{ offline.done }} of {{ offline.total }}</span><span v-else-if="offline.sets[key]" class="mut">Saved on this device</span></div>
        <input ref="pick" type="file" accept="image/*" hidden @change="artwork">
      </div>
    </section>
    <section v-if="tracks.length > 2 && !smooth" class="stack" style="gap: 20px">
      <div class="row" style="flex-wrap: wrap; gap: 12px 24px"><div role="group" aria-label="Playback order" class="seg"><span aria-hidden="true" :style="{ transform: `translateX(${modes.findIndex((m) => m[0] === mode) * 100}%)` }" /><button v-for="[m, l] in modes" :key="m" type="button" :aria-pressed="mode === m" @click="choose(m)">{{ l }}</button></div><p class="mut" style="flex: 1 1 260px">{{ info }}</p></div>
      <div v-if="chart" class="energy"><div class="row"><span>Track energy</span><span class="b" style="color: var(--ink)">{{ chart.jump < 14 ? 'Smooth transitions' : chart.jump < 24 ? 'Some jumps' : 'Big jumps' }}</span></div>
        <svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none"><path class="mor" :style="{ d: `path('${chart.line} L1000 100 L0 100 Z')` }" :d="`${chart.line} L1000 100 L0 100 Z`" fill="rgb(47 203 127 / 0.14)" /><path class="mor" :style="{ d: `path('${chart.line}')` }" :d="chart.line" fill="none" stroke="#2FCB7F" stroke-width="3" vector-effect="non-scaling-stroke" /></svg><i v-if="chart.at" aria-hidden="true" :style="chart.at" /></div>
    </section>
    <TrackTable v-if="tracks.length" :tracks="shown" :extra="extra" :still="shown.length > 150" @play="play" />
    <section v-else class="empty"><h2 class="h2">Nothing here yet</h2><p>{{ kind === 'liked' ? 'Press the heart on a track and it shows up here.' : 'Find a track, open its options and choose Add to playlist.' }}</p><RouterLink to="/search" class="btn main-btn">Find music</RouterLink></section>
  </template>
</template>
<style scoped>
.plhead { position: relative; overflow: hidden; display: flex; align-items: flex-end; gap: 36px; padding: 40px; border-radius: 30px; border: 1px solid var(--line); background: #13201a } .bg { position: absolute; left: -10%; top: -60%; width: 120%; height: 220%; object-fit: cover; filter: blur(60px); opacity: .45 } .veil { position: absolute; inset: 0; background: linear-gradient(100deg, rgb(11 14 12 / 0.25), rgb(11 14 12 / 0.75)) }
.cov { position: relative; width: 232px; flex: none } .txt { position: relative; min-width: 0; display: flex; flex-direction: column; gap: 16px } .h1 { font-size: 60px } .h1.long { font-size: 40px } .acts { flex-wrap: wrap; gap: 10px } .edit { width: 100%; font-size: 36px; background: rgb(0 0 0 / 0.35); border: 1px solid rgb(255 255 255 / 0.4); border-radius: 12px; padding: 6px 12px }
.seg { position: relative; display: grid; grid-template-columns: repeat(3, 124px); padding: 5px; border-radius: 28px; background: var(--panel); border: 1px solid var(--line) } .seg span { position: absolute; left: 5px; top: 5px; bottom: 5px; width: calc((100% - 10px) / 3); border-radius: 23px; background: var(--fill); transition: transform .45s cubic-bezier(.3, 1.3, .5, 1) } .seg button { position: relative; min-height: 46px; font-weight: 700; border-radius: 23px; transition: color .3s } .seg button[aria-pressed=true] { color: var(--deep) }
.energy { position: relative; overflow: hidden; height: 170px; border-radius: 24px; border: 1px solid var(--line); background: var(--panel); color: var(--mut); font-size: 14px } .energy > .row { position: absolute; inset: 16px 22px auto; justify-content: space-between } .energy svg { width: 100%; height: 100% } .energy i { position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 5px rgb(47 203 127 / 0.35); transition: left .7s cubic-bezier(.3, .9, .3, 1), top .7s cubic-bezier(.3, .9, .3, 1) } .mor { transition: d .7s cubic-bezier(.3, .9, .3, 1) }
@media (max-width: 640px) { .plhead { flex-direction: column; align-items: center; text-align: center; gap: 26px; padding: 28px 20px 24px } .txt { align-items: center } .acts { justify-content: center } .cov { width: 190px } .h1, .h1.long { font-size: 34px } .seg { width: 100%; grid-template-columns: repeat(3, minmax(0, 1fr)) } .energy { height: 140px } }
</style>
