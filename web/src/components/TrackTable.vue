<script setup lang="ts">
import { clock, type Track } from '../api'
import { usePlayer } from '../stores/player'
import Cover from './Cover.vue'
import Eq from './Eq.vue'
import TrackMenu from './TrackMenu.vue'
defineProps<{ tracks: Track[]; extra?: (t: Track) => { label: string; onSelect: () => void }[]; still?: boolean }>()
const emit = defineEmits<{ play: [index: number] }>()
const p = usePlayer()
</script>
<template>
  <table class="t">
    <thead><tr><th scope="col">Title</th><th scope="col" class="no-s" style="width: 26%">Album</th><th scope="col" class="no-m r" style="width: 12%">Tempo</th><th scope="col" class="r" style="width: 72px">Time</th><th scope="col" style="width: 52px"><span class="sr-only">Options</span></th></tr></thead>
    <TransitionGroup tag="tbody" :name="still ? '' : 'glide'">
      <tr v-for="(t, i) in tracks" :key="t.entryId ?? t.id" class="tr" :class="{ cur: p.now?.id === t.id }">
        <td><button type="button" class="row" style="gap: 16px; width: 100%; text-align: left; border-radius: 10px" @click="emit('play', i)"><Cover :id="t.cover" size="46px" /><span class="grow"><span class="b cut" :style="{ display: 'block', color: p.now?.id === t.id ? 'var(--green)' : undefined }">{{ t.title }}</span><span class="sm mut cut" style="display: block">{{ t.artist }}</span></span><Eq v-if="p.now?.id === t.id" :on="p.playing" /></button></td>
        <td class="no-s mut cut"><RouterLink v-if="t.albumId" :to="`/album/${t.albumId}`" class="hover:underline">{{ t.album }}</RouterLink></td>
        <td class="no-m r mut num">{{ t.bpm ? `${Math.round(t.bpm)} BPM` : '' }}</td><td class="r mut num">{{ clock(t.duration) }}</td>
        <td><TrackMenu :t="t" :extra="extra?.(t)" /></td>
      </tr>
    </TransitionGroup>
  </table>
</template>
