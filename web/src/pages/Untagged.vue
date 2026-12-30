<script setup lang="ts">
import { ref, watch } from 'vue'
import { get, type Track } from '../api'
import TrackTable from '../components/TrackTable.vue'
import { dialogs } from '../dialogs'
import { usePlayer } from '../stores/player'
const p = usePlayer(), list = ref<Track[] | null>(null)
watch(() => dialogs.edited, async () => { list.value = (await get('/tracks?needsInfo=1&sort=title')).tracks }, { immediate: true })
</script>
<template><section class="top"><h1 class="h1">Tracks without tags</h1><p class="mut" style="margin-top: 10px; max-width: 64ch">Titles here were guessed from file names. Open a track’s options and choose Edit details to correct it.</p></section>
  <TrackTable v-if="list?.length" :tracks="list" still @play="(i) => p.play(list!, { at: i, from: 'Tracks without tags' })" /><section v-else-if="list" class="empty"><h2 class="h2">All done</h2><p>Every track has a title and an artist.</p><RouterLink to="/server" class="btn">Back to server</RouterLink></section></template>
