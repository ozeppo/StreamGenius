<script setup lang="ts">
import USelect from '@nuxt/ui/components/Select.vue'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { get, plural, type Track } from '../api'
import AlbumCard from '../components/AlbumCard.vue'
import Cover from '../components/Cover.vue'
import Ic from '../components/Ic.vue'
import TrackTable from '../components/TrackTable.vue'
import { dialogs } from '../dialogs'
import { usePlayer } from '../stores/player'
import { useSession } from '../stores/session'
const route = useRoute(), s = useSession(), p = usePlayer(), tab = computed(() => String(route.params.tab || 'albums'))
const sort = ref(localStorage.getItem('sg-sort') ?? 'added'), list = ref<any[] | null>(null), total = ref(0), shown = ref(60)
const sorts = computed(() => [{ value: 'added', label: 'recently added' }, { value: 'artist', label: 'artist' }, { value: 'title', label: 'title' }, ...(tab.value === 'albums' ? [{ value: 'year', label: 'release year' }] : []), { value: 'calm', label: 'calmest first' }])
async function load() {
  list.value = null; shown.value = 60
  if (tab.value === 'playlists') return void (list.value = s.playlists)
  const r = await get(tab.value === 'artists' ? '/artists' : `/${tab.value}?sort=${sort.value}`)
  if (tab.value === 'tracks') total.value = r.total
  list.value = tab.value === 'tracks' ? r.tracks : r
}
watch([tab, sort, () => dialogs.edited], () => { localStorage.setItem('sg-sort', sort.value); void load() }, { immediate: true })
const more = async () => { if (tab.value === 'tracks') list.value!.push(...(await get(`/tracks?sort=${sort.value}&offset=${list.value!.length}`)).tracks); else shown.value += 120 }
</script>
<template>
  <section class="stack top" style="gap: 16px"><h1 class="h1">Library</h1><div class="between"><nav aria-label="Library sections" class="tabs"><RouterLink v-for="t in ['albums', 'artists', 'tracks', 'playlists']" :key="t" :to="`/library/${t}`" :class="{ active: tab === t }" style="text-transform: capitalize">{{ t }}</RouterLink></nav>
    <label v-if="tab === 'albums' || tab === 'tracks'" class="row mut" style="gap: 8px">Sort by <USelect v-model="sort" :items="sorts" /></label><button v-if="tab === 'playlists'" type="button" class="btn" @click="dialogs.newPlaylist = []">New playlist</button></div></section>
  <template v-if="list">
    <div v-if="tab === 'albums' && list.length" class="shelf"><AlbumCard v-for="(a, i) in list.slice(0, shown)" :key="a.id" :album="a" :n="i" /></div>
    <div v-else-if="tab === 'artists' && list.length" class="shelf"><RouterLink v-for="a in list.slice(0, shown)" :key="a.id" :to="`/artist/${a.id}`" class="card" style="text-align: center"><Cover :id="a.image ?? a.cover" big :r="999" /><span class="b cut" style="display: block; margin-top: 16px">{{ a.name }}</span><span class="sm mut">{{ plural(a.tracks, 'track') }}</span></RouterLink></div>
    <TrackTable v-else-if="tab === 'tracks' && list.length" :tracks="(list as Track[])" still @play="(i) => p.play(list as Track[], { at: i, from: 'Library', link: '/library/tracks' })" />
    <div v-else-if="tab === 'playlists'" class="shelf"><RouterLink to="/liked" class="card"><span class="cv lift" style="border-radius: 16px"><span class="none" style="background: linear-gradient(135deg, #1d6a48, #17553b); color: #fff"><Ic n="heart" :s="48" /></span></span><span class="b" style="display: block; margin-top: 18px">Liked tracks</span></RouterLink><RouterLink v-for="x in s.playlists" :key="x.id" :to="`/playlist/${x.id}`" class="card"><Cover :id="x.cover" big :r="16" /><span class="b cut" style="display: block; margin-top: 18px">{{ x.name }}</span><span class="sm mut">{{ plural(x.tracks, 'track') }}</span></RouterLink></div>
    <section v-else class="empty"><h2 class="h2">The library is empty</h2><p>Music shows up here once files have been added and scanned.</p><RouterLink v-if="s.me?.canAdd" to="/add" class="btn main-btn">Add music</RouterLink></section>
    <button v-if="tab === 'tracks' ? list.length < total : tab !== 'playlists' && list.length > shown" type="button" class="btn" style="align-self: center" @click="more">Show more</button>
  </template>
</template>
