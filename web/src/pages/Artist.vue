<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { api, get, plural, type Track } from '../api'
import AlbumCard from '../components/AlbumCard.vue'
import Cover from '../components/Cover.vue'
import Ic from '../components/Ic.vue'
import TrackTable from '../components/TrackTable.vue'
import { usePlayer } from '../stores/player'
import { useSession } from '../stores/session'
const route = useRoute(), p = usePlayer(), s = useSession(), a = ref<any>(null), err = ref(''), all = ref(false)
const load = () => get(`/artists/${route.params.id}`).then((d) => { a.value = d; document.title = `${d.name} – StreamGenius` }).catch((e) => { err.value = e.message })
void load()
const list = computed<Track[]>(() => (all.value ? a.value.tracks : a.value.tracks.slice(0, 8)))
const play = (at = 0) => p.play(a.value.tracks, { at, from: a.value.name, link: `/artist/${a.value.id}` })
const picture = (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; const b = new FormData(); b.append('f', f); api('POST', `/artists/${a.value.id}/image`, b).then(load).catch((x) => { err.value = x.message }) }
</script>
<template>
  <p v-if="err" class="empty" style="margin-top: 20px">{{ err }}</p>
  <template v-if="a">
    <section class="top row" style="gap: 28px; flex-wrap: wrap"><Cover :id="a.image ?? a.albums[0]?.cover" big size="150px" :r="75" />
      <div class="stack" style="gap: 14px; min-width: 0"><h1 class="h1">{{ a.name }}</h1><div class="row" style="gap: 10px; flex-wrap: wrap"><button type="button" class="btn main-btn" @click="play()"><Ic n="play" />Play</button><label v-if="s.me?.canEdit" class="btn" style="cursor: pointer">Change picture<input type="file" accept="image/*" class="sr-only" @change="picture"></label></div></div></section>
    <section class="stack" style="gap: 14px"><h2 class="h2">Tracks</h2><TrackTable :tracks="list" still @play="(i) => play(i)" /><button v-if="a.tracks.length > 8 && !all" type="button" class="tx" style="align-self: flex-start" @click="all = true">Show {{ plural(a.tracks.length, 'track') }}</button></section>
    <section v-if="a.albums.length" class="stack" style="gap: 20px"><h2 class="h2">Albums</h2><div class="shelf"><AlbumCard v-for="(x, i) in a.albums" :key="x.id" :album="x" :n="Number(i)" /></div></section>
  </template>
</template>
