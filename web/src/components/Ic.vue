<script lang="ts">
const LINE: Record<string, string> = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM16 16l5 5', lib: 'M4 4v16M9 4v16M13.5 4.5l6 15.5', add: 'M12 4v12M7 9l5-5 5 5M4 20h16',
  queue: 'M4 6h16M4 12h16M4 18h9', lyrics: 'M5 5h14v11h-8l-4 4v-4H5zM9 9h6M9 12h4', volume: 'M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6', mute: 'M4 9v6h4l5 4V5L8 9zM17 10l4 4M21 10l-4 4',
  heart: 'M12 20S4 15 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3C20 15 12 20 12 20z', down: 'M6 9l6 6 6-6', more: 'M5 12h.01M12 12h.01M19 12h.01', repeat: 'M5 11V8h13l-3-3M19 13v3H6l3 3',
  shuffle: 'M4 7h3l10 10h3M17 14l3 3-3 3M4 17h3l3-3M14 10l3-3h3M17 4l3 3-3 3', server: 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01', user: 'M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 20a8 8 0 0 1 16 0', note: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0a3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0a3 3 0 0 1 6 0z', x: 'M6 6l12 12M18 6L6 18',
}
const SOLID: Record<string, string> = { play: 'M7 4.5v15l12.5-7.5z', pause: 'M6 5h4v14H6zM14 5h4v14h-4z', prev: 'M18 5v14L8 12zM5 5h2.4v14H5z', next: 'M6 5v14l10-7zM16.6 5H19v14h-2.4z' }
</script>
<script setup lang="ts">
withDefaults(defineProps<{ n: string; s?: number; fill?: boolean }>(), { s: 22 })
</script>
<template>
  <svg v-if="SOLID[n]" aria-hidden="true" :width="s" :height="s" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"><path :d="SOLID[n]" /></svg>
  <svg v-else aria-hidden="true" :width="s" :height="s" viewBox="0 0 24 24" :fill="fill ? 'currentColor' : 'none'" stroke="currentColor" :stroke-width="n === 'more' ? 3 : 1.8" stroke-linecap="round" stroke-linejoin="round" style="flex: none"><path :d="LINE[n]" /></svg>
</template>
