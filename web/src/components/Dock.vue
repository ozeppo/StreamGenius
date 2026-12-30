<script setup lang="ts">
import UPopover from '@nuxt/ui/components/Popover.vue'
import USlider from '@nuxt/ui/components/Slider.vue'
import { clock } from '../api'
import { usePlayer } from '../stores/player'
import Cover from './Cover.vue'
import Ic from './Ic.vue'
import Wave from './Wave.vue'
const p = usePlayer()
</script>
<template>
  <section v-if="p.now" aria-label="Player" class="bar">
    <RouterLink to="/player" class="now"><Cover :id="p.now.cover" size="56px" :r="14" /><span style="min-width: 0"><span class="b cut" style="display: block">{{ p.now.title }}</span><span class="sm mut cut" style="display: block">{{ p.now.artist }}</span></span></RouterLink>
    <div class="row" style="gap: 6px"><button type="button" class="ib no-s" aria-label="Previous track" @click="p.previous()"><Ic n="prev" /></button><button type="button" class="pp" :aria-label="p.playing ? 'Pause' : 'Play'" @click="p.toggle()"><Ic :n="p.playing ? 'pause' : 'play'" /></button><button type="button" class="ib no-s" aria-label="Next track" @click="p.advance()"><Ic n="next" /></button></div>
    <div class="no-s grow row mut num" style="gap: 14px; font-size: 13px"><span>{{ clock(p.time) }}</span><div class="grow"><Wave :h="40" /></div><span>{{ clock(p.now.duration) }}</span></div>
    <div class="no-m row" style="gap: 2px">
      <button type="button" class="ib" :class="{ on: p.now.liked }" aria-label="Like track" :aria-pressed="p.now.liked" @click="p.like(p.now)"><Ic n="heart" :fill="p.now.liked" /></button>
      <RouterLink to="/player?show=queue" class="ib" aria-label="Queue and lyrics"><Ic n="queue" /></RouterLink>
      <UPopover :content="{ side: 'top', sideOffset: 14 }"><button type="button" class="ib" aria-label="Volume"><Ic :n="p.volume ? 'volume' : 'mute'" /></button><template #content><div style="padding: 18px 16px; width: 200px"><USlider :model-value="p.volume * 100" aria-label="Volume" @update:model-value="p.setVolume((($event as number) ?? 0) / 100)" /></div></template></UPopover>
    </div>
  </section>
</template>
