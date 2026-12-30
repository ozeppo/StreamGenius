<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { clock } from '../api'
import { usePlayer } from '../stores/player'
defineProps<{ h: number }>()
const p = usePlayer()
const length = computed(() => p.now?.duration || 1)
// Fewer bars when there is little room, so they never run into each other.
const root = ref<HTMLElement>(), width = ref(600)
let watcher: ResizeObserver | undefined
onMounted(() => { watcher = new ResizeObserver(([e]) => { width.value = e.contentRect.width }); watcher.observe(root.value!) })
onBeforeUnmount(() => watcher?.disconnect())
const d = computed(() => { const all: number[] = p.peaks ?? Array(96).fill(0.12), n = Math.max(12, Math.min(all.length, Math.floor(width.value / 6))), v = Array.from({ length: n }, (_, i) => Math.max(...all.slice(Math.floor((i * all.length) / n), Math.max(Math.floor((i * all.length) / n) + 1, Math.floor(((i + 1) * all.length) / n))))); return v.map((x: number, i: number) => `M${((i + 0.5) * 1000 / v.length).toFixed(1)} ${50 - x * 46}V${50 + x * 46}`).join('') })
const done = computed(() => `inset(-20% ${(100 - Math.min(100, p.time / length.value * 100)).toFixed(2)}% -20% 0)`)
</script>
<template>
  <div ref="root" :style="{ position: 'relative', height: h + 'px' }">
    <svg v-for="on in [false, true]" :key="String(on)" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none" :style="{ position: 'absolute', inset: 0, width: '100%', height: '100%', clipPath: on ? done : undefined }">
      <path :d="d" fill="none" :stroke="on ? '#2FCB7F' : 'rgb(255 255 255 / 0.24)'" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke" />
    </svg>
    <input type="range" class="rng" min="0" :max="Math.floor(length)" :value="Math.floor(p.time)" aria-label="Position in track" :aria-valuetext="`${clock(p.time)} of ${clock(length)}`" :style="{ top: '50%', height: Math.max(h, 44) + 'px', transform: 'translateY(-50%)' }" @input="p.seek(+($event.target as HTMLInputElement).value)">
  </div>
</template>
