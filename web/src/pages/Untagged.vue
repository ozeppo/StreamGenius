<script setup lang="ts">
import { useToast } from '@nuxt/ui/composables'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { api, get, plural, post, type Track } from '../api'
import Cover from '../components/Cover.vue'
import TrackTable from '../components/TrackTable.vue'
import { dialogs } from '../dialogs'
import { usePlayer } from '../stores/player'
interface Found { id: number; title: string; artist: string; album: string | null; cover: string | null; file: string; track: Track }
interface Job { ready: boolean; running: boolean; done: number; total: number; problem: string | null; count: { review: number; none: number; unchecked: number }; review: Found[]; named: Track[]; namedCount: number }
const p = usePlayer(), toast = useToast(), list = ref<Track[] | null>(null), total = ref(0), j = ref<Job | null>(null), err = ref(''), busy = ref<number[]>([])
let timer: any, gone = false
async function load() {
  clearTimeout(timer)
  try { const [t, x] = await Promise.all([get('/tracks?needsInfo=1&sort=title'), get<Job>('/identify')]); list.value = t.tracks; total.value = t.total; j.value = x; err.value = '' } catch (e) { err.value = (e as Error).message }
  if (!gone && j.value?.running) timer = setTimeout(load, 1500)
}
watch(() => dialogs.edited, load, { immediate: true }); onBeforeUnmount(() => { gone = true; clearTimeout(timer) })
const run = async (f: () => Promise<unknown>) => { try { await f() } catch (e) { toast.add({ title: (e as Error).message, color: 'error' }) } await load() }
const on = (id: number, f: () => Promise<unknown>) => { if (busy.value.includes(id)) return; busy.value.push(id); return run(f).finally(() => { busy.value = busy.value.filter((x) => x !== id) }) }
const single = (t: Track) => on(t.id, async () => {
  toast.add({ title: `Listening to ${t.title}` })
  const r = await post(`/tracks/${t.id}/identify`)
  toast.add({ title: r.status === 'named' ? `Named ${r.track.title} by ${r.track.artist}` : r.status === 'review' ? 'Found a possible match. Check it above.' : r.status === 'failed' ? 'The sound of this file could not be read.' : 'AcoustID does not know this track.' })
})
const accept = (x: Found) => on(x.id, async () => { await post(`/tracks/${x.id}/match`); toast.add({ title: 'Details saved' }) })
const reject = (x: Found) => on(x.id, () => api('DELETE', `/tracks/${x.id}/match`))
const edit = (x: Found) => { dialogs.edit = { ...x.track, title: x.title, artist: x.artist, album: x.track.album ?? x.album, needsInfo: false } }
const left = computed(() => (j.value ? j.value.count.unchecked || j.value.count.none : 0))
const label = computed(() => (j.value?.count.unchecked ? `Identify ${plural(j.value.count.unchecked, 'track')}` : `Ask again about ${plural(left.value, 'track')}`))
const summary = computed(() => { const x = j.value!; return [x.namedCount && `${plural(x.namedCount, 'track')} named`, x.count.review && `${x.count.review} to check`, x.count.none && `${x.count.none} not recognised`].filter(Boolean).join(', ') })
</script>
<template>
  <section class="top stack" style="gap: 18px"><div><h1 class="h1">Tracks without tags</h1><p class="mut" style="margin-top: 10px; max-width: 64ch">Titles here were guessed from file names. Identify them by their sound, or open a track’s options and choose Edit details.</p></div>
    <p v-if="err" class="bad" role="alert">{{ err }}</p>
    <div v-if="j && !j.ready && list?.length" class="panel between" style="padding: 20px 24px"><p style="max-width: 60ch">Identifying by sound is off. Turn on “Identify files online” and enter a free AcoustID key.</p><RouterLink to="/server/settings" class="btn">Open settings</RouterLink></div>
    <div v-else-if="j && (j.running || left || summary)" class="panel between" style="padding: 20px 24px; flex-wrap: wrap"><div style="flex: 1 1 260px; min-width: 0"><p role="status" class="num" style="font-weight: 650">{{ j.running ? `Listening to ${Math.min(j.done + 1, j.total)} of ${plural(j.total, 'track')}` : summary || 'Ready to identify' }}</p><p class="mut sm" style="margin-top: 4px">{{ j.running ? summary || 'You can leave this page, it goes on.' : 'Clear matches are saved at once, doubtful ones wait for you. Files stay as they are.' }}</p><div v-if="j.running" class="prog" aria-hidden="true"><i :style="{ width: (j.done / (j.total || 1)) * 100 + '%' }" /></div><p v-if="j.problem" class="bad" role="alert" style="margin-top: 6px">{{ j.problem }}</p></div>
      <button v-if="j.running" type="button" class="btn" @click="run(() => post('/identify/stop'))">Stop</button><button v-else-if="left" type="button" class="btn main-btn" @click="run(() => post('/identify'))">{{ label }}</button></div></section>
  <section v-if="j?.review.length" class="stack" style="gap: 14px"><div><h2 class="h2">Is this right?</h2><p v-if="j.count.review > j.review.length" class="mut" style="margin-top: 4px">Showing the first {{ j.review.length }} of {{ j.count.review }}.</p></div>
    <div class="panel"><div v-for="x in j.review" :key="x.id" class="ln"><div class="row" style="gap: 16px"><Cover :id="x.cover" size="52px" /><span class="grow"><span style="display: block; font-weight: 650">{{ x.title }}</span><span class="mut sm" style="display: block">{{ x.artist }}{{ x.album ? `, ${x.album}` : '' }}</span><span class="mut sm" style="display: block">File: {{ x.file }}</span></span></div>
      <div class="row" style="gap: 14px; flex-wrap: wrap"><button type="button" class="tx" :aria-label="`Play ${x.file}`" @click="p.play([x.track], { at: 0, from: 'Tracks without tags' })">Play</button><button type="button" class="tx" :aria-label="`Edit ${x.title}`" @click="edit(x)">Edit</button><button type="button" class="tx" :aria-label="`${x.title} is wrong`" @click="reject(x)">Wrong</button><button type="button" class="btn" :aria-label="`Use ${x.title}`" :disabled="busy.includes(x.id)" @click="accept(x)">Use this</button></div></div></div></section>
  <section v-if="j?.named.length" class="stack" style="gap: 14px"><div><h2 class="h2">Just named</h2><p class="mut" style="margin-top: 4px">If one is wrong, choose Edit details in its options.</p></div><TrackTable :tracks="j.named" still @play="(i) => p.play(j!.named, { at: i, from: 'Just named' })" /></section>
  <section v-if="list?.length" class="stack" style="gap: 14px"><div><h2 class="h2">Still without tags</h2><p v-if="total > list.length" class="mut" style="margin-top: 4px">Showing the first {{ list.length }} of {{ total.toLocaleString('en') }}.</p></div><TrackTable :tracks="list" still :extra="j?.ready ? (t) => [{ label: 'Identify by sound', onSelect: () => single(t) }] : undefined" @play="(i) => p.play(list!, { at: i, from: 'Tracks without tags' })" /></section><section v-else-if="list" class="empty"><h2 class="h2">All done</h2><p>Every track has a title and an artist.</p><RouterLink to="/server" class="btn">Back to server</RouterLink></section>
</template>
<style scoped>
.prog { height: 6px; margin-top: 12px; border-radius: 3px; background: #2a332e; overflow: hidden } .prog i { display: block; height: 100%; background: var(--green); transition: width .4s }
</style>
