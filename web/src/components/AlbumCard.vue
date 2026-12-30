<script setup lang="ts">
import { get, type Album } from '../api'
import { usePlayer } from '../stores/player'
import Cover from './Cover.vue'
import Ic from './Ic.vue'
const props = defineProps<{ album: Album; n?: number }>()
const p = usePlayer()
async function play() { const a = await get(`/albums/${props.album.id}`); await p.play(a.tracks, { from: a.title, link: `/album/${a.id}` }) }
</script>
<template>
  <div class="card rise" :style="{ animationDelay: Math.min(n ?? 0, 12) * 0.04 + 's' }">
    <RouterLink :to="`/album/${album.id}`" style="display: block"><Cover :id="album.cover" big :r="16" /><span class="b cut" style="display: block; margin-top: 18px">{{ album.title }}</span><span class="mut sm cut" style="display: block">{{ album.artist }}</span></RouterLink>
    <div style="position: absolute; inset: 0 0 auto; aspect-ratio: 1; pointer-events: none"><button type="button" class="pb" style="pointer-events: auto" :aria-label="`Play ${album.title}`" @click="play"><Ic n="play" /></button></div>
  </div>
</template>
