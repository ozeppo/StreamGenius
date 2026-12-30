<script setup lang="ts">
import { useToast } from '@nuxt/ui/composables'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { clock, get } from '../api'
import Cover from '../components/Cover.vue'
import Ic from '../components/Ic.vue'
import TrackMenu from '../components/TrackMenu.vue'
import Wave from '../components/Wave.vue'
import { usePlayer } from '../stores/player'
const p = usePlayer(), route = useRoute(), router = useRouter(), toast = useToast()
const phone = matchMedia('(max-width: 900px)').matches
const tab = ref<'' | 'lyrics' | 'queue'>(route.query.show === 'queue' ? 'queue' : phone ? '' : 'lyrics')
const words = ref<{ lines: { t: number; text: string }[]; plain: string | null; source: string } | null>(null), state = ref<'loading' | 'none' | 'off' | 'ok'>('loading')
watch(() => p.now?.id, async (id) => {
  if (!id) return void router.replace('/')
  words.value = null; state.value = 'loading'
  try { const r = await get(`/tracks/${id}/lyrics`); if (p.now?.id !== id) return; words.value = r.lyrics; state.value = r.lyrics ? 'ok' : r.searching ? 'none' : 'off' } catch { state.value = 'none' }
}, { immediate: true })
const at = computed(() => { let a = -1; words.value?.lines.forEach((l, i) => { if (p.time >= l.t - 0.15) a = i }); return a })
const box = ref<HTMLElement>(), lift = ref(0)
// Lines may wrap, so the scroll follows their real heights.
watch([at, box, words], () => requestAnimationFrame(() => { const el = box.value?.children[Math.max(0, at.value)] as HTMLElement | undefined, view = box.value?.parentElement; if (el && view) lift.value = view.clientHeight * 0.36 - el.offsetTop - el.offsetHeight / 2 }), { flush: 'post' })
const show = (t: 'lyrics' | 'queue') => { tab.value = tab.value === t ? '' : t }
const back = () => (history.state?.back ? router.back() : router.push('/'))
const modes = { list: 'In order', random: 'Shuffle', ai: 'AI Shuffle' } as const
async function nextMode() { const m = p.mode === 'list' ? 'ai' : p.mode === 'ai' ? 'random' : 'list'; try { await p.setMode(m); toast.add({ title: modes[m] }) } catch (e) { toast.add({ title: (e as Error).message, color: 'error' }) } }
const nextRepeat = () => { p.repeat = p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off'; toast.add({ title: { off: 'Repeat off', all: 'Repeat the queue', one: 'Repeat this track' }[p.repeat] }) }
</script>
<template>
  <div v-if="p.now" class="wrap" @keydown.esc="back">
    <img v-if="p.now.cover" class="bgc" :src="`/api/covers/${p.now.cover}-s.webp`" alt="" aria-hidden="true"><div class="veil" aria-hidden="true" />
    <main class="np">
      <div class="row" style="justify-content: space-between; gap: 12px"><button type="button" class="ib" aria-label="Close player" style="margin-left: -10px" @click="back"><Ic n="down" /></button><RouterLink v-if="p.fromLink" :to="p.fromLink" class="cut" style="padding: 12px 0; color: #d6e3dc">Playing from {{ p.from }}</RouterLink><span v-else class="cut" style="color: #d6e3dc">{{ p.from }}</span><TrackMenu :t="p.now" /></div>
      <div class="npg">
        <div :class="{ hide: tab }"><div class="npc"><Cover :id="p.now.cover" big glow :r="28" :alt="p.now.album ? `Cover of the album ${p.now.album}` : ''" /></div></div>
        <div v-if="tab === 'queue'" class="side2"><h2 class="h2">Up next</h2><p style="margin: 4px 0 12px; color: #c3d3ca">{{ modes[p.mode] }}<template v-if="p.next.length">, {{ p.next.length }} left</template></p>
          <ol class="q"><li v-for="(x, i) in p.next.slice(0, 50)" :key="x.key" class="qr"><button type="button" class="row grow" style="gap: 16px; text-align: left" @click="p.jump(p.index + 1 + i)"><Cover :id="x.cover" size="48px" /><span class="grow"><span class="b cut" style="display: block">{{ x.title }}</span><span class="sm cut" style="display: block; color: #c3d3ca">{{ x.artist }}</span></span><span class="num" style="color: #c3d3ca">{{ clock(x.duration) }}</span></button><button type="button" class="ib" :aria-label="`Remove ${x.title} from queue`" @click="p.remove(p.index + 1 + i)"><Ic n="x" :s="18" /></button></li></ol><p v-if="!p.next.length" style="color: #c3d3ca">The queue ends here.</p></div>
        <div v-else class="side2" :class="{ hide: !tab }">
          <div v-if="words?.lines.length" class="lyr"><div ref="box" :style="{ transform: `translateY(${lift}px)` }"><button v-for="(l, i) in words.lines" :key="i" type="button" :class="{ on: i === at, past: i < at }" :aria-current="i === at" @click="p.seek(l.t)">{{ l.text || '♪' }}</button></div></div>
          <p v-else-if="words?.plain" class="plain">{{ words.plain }}</p>
          <p v-else-if="state !== 'loading'" style="color: #c3d3ca; font-size: 17px; max-width: 40ch">{{ state === 'off' ? 'No lyrics in this file. An administrator can turn on fetching lyrics in the server settings.' : 'No lyrics found for this track.' }}</p>
        </div>
      </div>
      <div class="row" style="justify-content: space-between; gap: 16px"><div style="min-width: 0"><h1 class="h1 cut">{{ p.now.title }}</h1><p class="cut" style="margin-top: 6px; color: #c3d3ca; font-size: 17px"><RouterLink :to="`/artist/${p.now.artistId}`" class="hover:underline">{{ p.now.artist }}</RouterLink><template v-if="p.now.album">, {{ p.now.album }}</template></p></div><button type="button" class="ib" :class="{ on: p.now.liked }" style="width: 48px; height: 48px" aria-label="Like track" :aria-pressed="p.now.liked" @click="p.like(p.now)"><Ic n="heart" :fill="p.now.liked" /></button></div>
      <p v-if="p.problem" role="alert" class="bad">{{ p.problem }}</p>
      <div><Wave :h="64" /><div class="row num" style="justify-content: space-between; margin-top: 8px; color: #c3d3ca; font-size: 13px"><span>{{ clock(p.time) }}</span><span>{{ p.waiting ? 'Loading' : p.quality }}</span><span>{{ clock(p.now.duration) }}</span></div></div>
      <div class="ctl"><div class="row" style="gap: 14px"><button type="button" class="ib" :class="{ on: p.mode !== 'list' }" :aria-label="`Order: ${modes[p.mode]}`" @click="nextMode"><Ic n="shuffle" /></button><button type="button" class="ib" style="width: 52px; height: 52px" aria-label="Previous track" @click="p.previous()"><Ic n="prev" :s="26" /></button><button type="button" class="pp" style="width: 72px; height: 72px" :aria-label="p.playing ? 'Pause' : 'Play'" @click="p.toggle()"><Ic :n="p.playing ? 'pause' : 'play'" :s="30" /></button><button type="button" class="ib" style="width: 52px; height: 52px" aria-label="Next track" @click="p.advance()"><Ic n="next" :s="26" /></button><button type="button" class="ib" :class="{ on: p.repeat !== 'off' }" :aria-label="`Repeat: ${p.repeat}`" @click="nextRepeat"><Ic n="repeat" /><span v-if="p.repeat === 'one'" class="oneb">1</span></button></div>
        <div class="row" style="gap: 10px"><button type="button" class="btn" :class="{ on: tab === 'lyrics' }" :aria-pressed="tab === 'lyrics'" @click="show('lyrics')"><Ic n="lyrics" />Lyrics</button><button type="button" class="btn" :class="{ on: tab === 'queue' }" :aria-pressed="tab === 'queue'" @click="show('queue')"><Ic n="queue" />Queue</button></div></div>
    </main>
  </div>
</template>
<style scoped>
.wrap { position: relative; height: 100dvh; overflow: hidden } .bgc { position: absolute; left: -20%; top: -30%; width: 140%; height: 150%; object-fit: cover; filter: blur(90px); opacity: .34 } .veil { position: absolute; inset: 0; background: linear-gradient(180deg, rgb(11 14 12 / 0.25), rgb(11 14 12 / 0.82) 85%) }
.np { position: relative; height: 100%; padding: 28px 56px calc(40px + env(safe-area-inset-bottom)); display: flex; flex-direction: column; gap: 22px; overflow-y: auto } .np > * { flex: none } .np > .npg { flex: 1 1 300px; min-height: 300px; display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 80px; align-items: center }
.npc { width: min(420px, 100%, 52vh); margin: 0 auto } .h1 { font-size: 38px; overflow-wrap: normal; padding-bottom: 4px } .side2 { min-width: 0; height: 100%; max-height: 56vh; align-self: center; display: flex; flex-direction: column; justify-content: center } .q { overflow-y: auto; scrollbar-width: thin; scrollbar-color: #3a463f transparent } .ib { position: relative } .oneb { position: absolute; right: 7px; top: 5px; font-size: 11px; font-weight: 800 }
.lyr { height: 100%; overflow: hidden; font-size: 34px; line-height: 1.2; letter-spacing: -0.02em; font-weight: 750; mask-image: linear-gradient(180deg, transparent, #000 16%, #000 80%, transparent) } .lyr > div { position: relative; transition: transform .7s cubic-bezier(.3, .9, .3, 1) }
.lyr button { display: block; width: 100%; padding: .24em 0; text-align: left; text-wrap: balance; color: #b4bfb9; transform: scale(.86); transform-origin: left center; transition: transform .5s cubic-bezier(.3, 1.2, .4, 1), color .5s } .lyr .on { color: #fff; transform: none } .lyr .past { color: #9aa8a0 } .plain { white-space: pre-wrap; overflow-y: auto; font-size: 19px; line-height: 1.6 }
.ctl { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 18px 24px }
@media (max-width: 1100px) { .np { padding: 24px 40px 36px } } @media (max-width: 900px) { .np > .npg { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); gap: 0 } .hide { display: none } .side2 { max-height: none; min-height: 0; height: 100% } .lyr { font-size: 29px } }
@media (max-width: 640px) { .np { padding: 12px 20px calc(22px + env(safe-area-inset-bottom)); gap: 16px } .h1 { font-size: 21px } .npc { width: min(290px, 40vh) } .lyr { font-size: 26px } .ctl > div { width: 100%; justify-content: space-between; gap: 10px !important } .ctl .btn { flex: 1 } }
</style>
