<script setup lang="ts">
import Ic from './Ic.vue'
defineProps<{ id: string | null | undefined; size?: string; r?: number; alt?: string; big?: boolean; glow?: boolean }>()
</script>
<template>
  <span class="cv" :class="{ lift: big, glow }" :style="{ width: size ?? '100%', borderRadius: (r ?? 10) + 'px' }">
    <template v-if="id">
      <img v-if="big" class="gl" :src="`/api/covers/${id}-s.webp`" alt="" aria-hidden="true">
      <img :src="`/api/covers/${id}${big ? '' : '-s'}.webp`" :alt="alt ?? ''" loading="lazy" decoding="async">
    </template>
    <span v-else class="none"><Ic n="note" :s="big ? 44 : 20" /></span>
  </span>
</template>
