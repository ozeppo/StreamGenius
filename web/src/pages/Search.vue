<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { get, plural, post, type Track } from '../api'
import AlbumCard from '../components/AlbumCard.vue'
import Cover from '../components/Cover.vue'
import Ic from '../components/Ic.vue'
import TrackMenu from '../components/TrackMenu.vue'
import TrackTable from '../components/TrackTable.vue'
import { usePlayer } from '../stores/player'
import { useSession } from '../stores/session'
const p = usePlayer(), s = useSession(), route = useRoute(), router = useRouter()
const q = ref(String(route.query.q ?? '')), r = ref<any>(null), sound = ref<{ state: string; tracks: Track[] } | null>(null), kind = ref('All'), err = ref('')
let timer: any, slow: any, turn = 0
watch(q, () => {
  clearTimeout(timer); clearTimeout(slow); const me = ++turn, text = q.value.trim(); err.value = ''; sound.value = null
  if (!text) { r.value = null; return void router.replace('/search') }
  timer = setTimeout(async () => { void router.replace({ path: '/search', query: { q: text } }); try { const d = await get(`/find?q=${encodeURIComponent(text)}`); if (me === turn) r.value = d } catch (e) { err.value = (e as Error).message } }, 180)
  // A description is a few words long; single words are almost always a name.
  if (text.split(/\s+/).length > 1) slow = setTimeout(() => get(`/describe?q=${encodeURIComponent(text)}`).then((d) => { if (me === turn) sound.value = d }).catch(() => {}), 700)
}, { immediate: true })
onBeforeUnmount(() => { clearTimeout(timer); clearTimeout(slow); turn++ })
const nothing = computed(() => r.value && !['tracks', 'albums', 'artists', 'playlists'].some((k) => r.value[k].length)), on = (k: string) => (kind.value === 'All' || kind.value === k) && r.value?.[k.toLowerCase()].length
const best = computed(() => sound.value?.tracks[0])
async function save() { const x = await post('/playlists', { name: q.value.trim().slice(0, 100), trackIds: sound.value!.tracks.map((t) => t.id) }); await s.loadPlaylists(); void router.push(`/playlist/${x.id}`) }
const playSound = (at: number) => p.play(sound.value!.tracks, { at, from: q.value })
</script>
<template>
  <section class="stack top" style="gap: 20px"><h1 class="h1">Search</h1>
    <label class="box"><span style="color: var(--green); display: grid"><Ic n="search" :s="24" /></span><span class="sr-only">Title, artist or how it sounds</span><input v-model="q" type="search" placeholder="Title, artist or how it sounds" autofocus autocomplete="off"></label>
    <div v-if="r" class="chips"><button v-for="k in ['All', 'Tracks', 'Albums', 'Artists', 'Playlists']" :key="k" type="button" class="btn" :class="{ 'main-btn': kind === k }" :aria-pressed="kind === k" style="min-height: 44px; padding: 0 20px" @click="kind = k">{{ k }}</button></div></section>
  <p v-if="err" class="bad" role="alert">{{ err }}</p>
  <section v-if="best && kind === 'All'" class="stack" style="gap: 20px"><div class="between"><div><h2 class="h2">Sounds like your description</h2><p class="mut" style="margin-top: 4px">Matched by sound, not by name.</p></div><button type="button" class="btn" @click="save">Save as playlist</button></div>
    <div class="best"><div class="hit"><div style="width: 150px"><Cover :id="best.cover" big :r="16" /></div><div class="row" style="align-items: flex-end; justify-content: space-between; gap: 12px"><div style="min-width: 0"><span class="wide" style="display: block; font-size: 28px; line-height: 1.1; font-weight: 800; overflow-wrap: anywhere">{{ best.title }}</span><span style="display: block; margin-top: 6px">{{ best.artist }}</span></div><button type="button" class="pp" style="width: 56px; height: 56px; background: #fff" :aria-label="`Play ${best.title}`" @click="playSound(0)"><Ic n="play" /></button></div></div>
      <ul><li v-for="(t, i) in sound!.tracks.slice(1, 6)" :key="t.id" class="qr"><button type="button" class="row grow" style="gap: 16px; text-align: left" @click="playSound(i + 1)"><Cover :id="t.cover" size="54px" :r="12" /><span class="grow"><span class="b cut" style="display: block">{{ t.title }}</span><span class="sm mut cut" style="display: block">{{ t.artist }}</span></span></button><TrackMenu :t="t" /></li></ul></div></section>
  <section v-if="on('Tracks')" class="stack" style="gap: 14px"><h2 class="h2">Tracks</h2><TrackTable :tracks="kind === 'All' ? r.tracks.slice(0, 6) : r.tracks" still @play="(i) => p.play(r.tracks, { at: i, from: `Search: ${q}` })" /></section>
  <section v-if="on('Artists')" class="stack" style="gap: 14px"><h2 class="h2">Artists</h2><div class="shelf"><RouterLink v-for="a in r.artists" :key="a.id" :to="`/artist/${a.id}`" class="card" style="text-align: center"><Cover :id="a.image" big :r="999" /><span class="b cut" style="display: block; margin-top: 16px">{{ a.name }}</span><span class="sm mut">{{ plural(a.tracks, 'track') }}</span></RouterLink></div></section>
  <section v-if="on('Albums')" class="stack" style="gap: 20px"><h2 class="h2">Albums</h2><div class="shelf"><AlbumCard v-for="(a, i) in r.albums" :key="a.id" :album="a" :n="Number(i)" /></div></section>
  <section v-if="on('Playlists')" class="stack" style="gap: 6px"><h2 class="h2">Playlists</h2><RouterLink v-for="x in r.playlists" :key="x.id" :to="`/playlist/${x.id}`" class="qr b">{{ x.name }}</RouterLink></section>
  <section v-if="nothing && !best" class="empty"><h2 class="h2">Nothing called “{{ q.trim() }}”</h2>
    <p v-if="sound?.state === 'learning'">The server is still learning what your music sounds like. Search by description works once it has listened to more tracks.</p><p v-else-if="sound?.state === 'unavailable'">Search by description needs the sound model, which this server has not been able to download. Search by title and artist still works.</p><p v-else>Check the spelling, or describe the sound in a few words, such as “quiet piano for the evening”.</p></section>
</template>
<style scoped>
.box { display: flex; align-items: center; gap: 14px; padding: 0 22px; background: var(--panel); border: 1px solid rgb(255 255 255 / 0.26); border-radius: 34px } .box:focus-within { border-color: var(--green); box-shadow: 0 0 0 1px var(--green) } .box input { flex: 1; min-width: 0; height: 62px; font-size: 18px; background: transparent; outline: 0 } .chips { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; padding: 4px; margin: -4px }
.best { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 8fr); gap: 28px } .hit { display: flex; flex-direction: column; justify-content: space-between; gap: 22px; padding: 26px; border-radius: 26px; background: linear-gradient(150deg, #1d6a48, #12352a) } @media (max-width: 900px) { .best { grid-template-columns: minmax(0, 1fr) } }
</style>
