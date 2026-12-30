<script setup lang="ts">
defineProps<{ on: boolean }>()
</script>
<template><span class="eq" aria-hidden="true"><i v-for="[h, d] in [[9, .2], [16, .9], [12, .5], [14, 1.3]]" :key="d" :style="{ height: h + 'px', animationDelay: `-${d}s`, animationPlayState: on ? 'running' : 'paused' }" /></span></template>
