<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { get, lasts, type Album, type Track } from '../api'
import AlbumCard from '../components/AlbumCard.vue'
import Cover from '../components/Cover.vue'
import Ic from '../components/Ic.vue'
import { usePlayer } from '../stores/player'
import { useSession } from '../stores/session'
const p = usePlayer(), s = useSession()
const albums = ref<Album[] | null>(null), mood = ref<Track[]>([]), mixes = ref<{ id: string; name: string; about: string; seconds: number }[]>([]), again = ref<Track[]>([])
const level = ref(Number(localStorage.getItem('sg-mood') ?? 60))
onMounted(() => {
  get('/albums').then((a) => { albums.value = a }).catch(() => { albums.value = [] })
  get('/mood').then((a) => { mood.value = a }).catch(() => {}); get('/mixes').then((a) => { mixes.value = a }).catch(() => {}); get('/history').then((a) => { again.value = a.slice(0, 6) }).catch(() => {})
})
// The slider covers the range this library really has, so its ends always mean something.
const c = computed(() => Math.round((level.value / 100) * (mood.value.length - 1))), pick = computed(() => mood.value[c.value])
const flow = computed(() => mood.value.map((t, i) => { const o = i - c.value, a = Math.abs(o); return { t, i, style: { transform: `translateX(${o * 46}%) translateZ(${-a * 90}px) rotateY(${-Math.sign(o) * Math.min(a, 2) * 17}deg)`, opacity: a > 2 ? 0 : 1, filter: `brightness(${[1, 0.68, 0.42][Math.min(a, 2)]})`, visibility: (a > 2 ? 'hidden' : 'visible') as 'hidden' | 'visible', zIndex: 10 - a } } }))
const bars = computed(() => Array.from({ length: 64 }, (_, i) => { const x = (i / 63) * 100, k = Math.abs(Math.sin(i * 0.47) * Math.cos(i * 0.19 + 1)), near = Math.max(0, 1 - Math.abs(x - level.value) / 22), amp = 0.35 + level.value / 154
  return { height: Math.round(10 + 72 * Math.min(1, (0.2 + 0.45 * k + 0.5 * near) * amp)) + 'px', background: x <= level.value ? '#2FCB7F' : 'rgb(255 255 255 / 0.26)', animationDuration: (2.2 - level.value / 90 + k * 0.4).toFixed(2) + 's', animationDelay: `-${((i * 0.137) % 1.4).toFixed(2)}s`, animationPlayState: p.playing ? 'running' : 'paused' } }))
const tune = (v: number) => { level.value = v; localStorage.setItem('sg-mood', String(v)) }
async function radio(t: Track) { await p.play(await get(`/tracks/${t.id}/radio`), { mode: 'ai', ordered: true, from: `${t.title} radio`, link: `/radio/${t.id}` }) }
const looks: Record<string, [string, number]> = { 'warm-up': ['linear-gradient(135deg, #1D6A48, #17553B)', 90], 'deep-focus': ['linear-gradient(135deg, #17504F, #123F40)', 34], 'wind-down': ['linear-gradient(135deg, #243F52, #1B3141)', 56] }
const wavy = (b: number, a: number) => `M0 ${b}` + Array.from({ length: 8 }, (_, k) => ` q 100 ${k % 2 ? a : -a} 200 0`).join('') + ' V200 H0 z'
</script>
<template>
  <section v-if="mood.length > 2" class="hero">
    <div aria-hidden="true" class="heat" :style="{ opacity: level / 100 }" />
    <div class="heroG">
      <div class="stack" style="align-items: flex-start; gap: 18px"><h1 class="h1">Set the mood</h1><p style="font-size: 17px; color: #d6e7dd">Move the slider to hear music that fits.</p>
        <div style="min-height: 48px; max-width: 100%"><span class="cut" style="display: block; font-size: 19px; font-weight: 700">{{ pick?.title }}</span><span class="cut" style="display: block; color: #c5dace">{{ pick?.artist }}</span></div>
        <button type="button" class="btn main-btn" @click="pick && radio(pick)"><Ic n="play" />Start radio</button></div>
      <div class="flow"><button v-for="x in flow" :key="x.t.id" type="button" class="fl" :style="x.style" :aria-label="`Choose ${x.t.title}, ${x.t.artist}`" @click="tune((x.i / (mood.length - 1)) * 100)"><Cover :id="x.t.cover" big :r="20" /></button></div>
    </div>
    <div style="position: relative; margin-top: 10px">
      <div aria-hidden="true" class="bars"><i v-for="(b, i) in bars" :key="i" :style="b" /></div>
      <div aria-hidden="true" class="pin" :style="{ left: level + '%' }" />
      <input type="range" class="rng" min="0" max="100" :value="level" aria-label="Mood, from calm to energetic" :aria-valuetext="pick ? `${pick.title}, ${pick.artist}` : ''" style="top: 0; height: 84px; cursor: ew-resize" @input="tune(+($event.target as HTMLInputElement).value)">
      <div aria-hidden="true" class="row" style="justify-content: space-between; margin-top: 8px; color: #d6e7dd"><span>Calm</span><span>Energetic</span></div>
    </div>
  </section>
  <h1 v-else-if="albums?.length" class="h1 top">Home</h1>
  <section v-if="albums?.length" class="stack" style="gap: 20px"><div class="between"><h2 class="h2">Recently added</h2><RouterLink to="/library" class="tx" style="display: flex; align-items: center">All albums</RouterLink></div><div class="shelf one"><AlbumCard v-for="(a, i) in albums.slice(0, 6)" :key="a.id" :album="a" :n="i" /></div></section>
  <section v-if="mixes.length" class="stack" style="gap: 20px"><h2 class="h2">Mixes for today</h2><div class="mixes">
    <RouterLink v-for="m in mixes" :key="m.id" :to="`/mix/${m.id}`" class="mix" :style="{ background: looks[m.id][0] }"><svg aria-hidden="true" viewBox="0 0 1600 200" preserveAspectRatio="none"><path class="wv" :d="wavy(90, looks[m.id][1])" fill="rgb(255 255 255 / 0.07)" /><path class="wv w2" :d="wavy(120, looks[m.id][1] * .7)" fill="rgb(255 255 255 / 0.08)" /></svg>
      <span class="wide" style="position: relative; display: block; font-size: 25px; font-weight: 800; line-height: 1.1">{{ m.name }}</span><span style="position: relative; display: block; margin-top: 8px; max-width: 26ch">{{ m.about }} {{ lasts(m.seconds) }}</span></RouterLink></div></section>
  <section v-if="again.length" class="stack" style="gap: 12px"><h2 class="h2">Played recently</h2><ul class="again"><li v-for="(t, i) in again" :key="t.id"><button type="button" class="qr" style="width: 100%; text-align: left" @click="p.play(again, { at: i, from: 'Played recently' })"><Cover :id="t.cover" size="48px" /><span class="grow"><span class="b cut" style="display: block">{{ t.title }}</span><span class="sm mut cut" style="display: block">{{ t.artist }}</span></span></button></li></ul></section>
  <section v-if="albums && !albums.length" class="empty top" style="margin-top: 20px"><h1 class="h2">No music here yet</h1>
    <p v-if="s.me?.role === 'admin'">Add a folder the server can read, or upload files. New music shows up as soon as it has been scanned.</p><p v-else>Ask the person who runs this server to add some.</p>
    <div class="row" style="justify-content: center; gap: 10px; flex-wrap: wrap"><RouterLink v-if="s.me?.canAdd" to="/add" class="btn main-btn">Add music</RouterLink><RouterLink v-if="s.me?.role === 'admin'" to="/server/settings" class="btn">Choose folders</RouterLink></div></section>
</template>
<style scoped>
.hero { position: relative; overflow: hidden; border-radius: 30px; border: 1px solid var(--line); background: linear-gradient(120deg, #15382a, #121b17 70%); padding: 40px 44px 26px } .hero .h1 { font-size: 50px }
.heat { position: absolute; inset: 0; background: linear-gradient(115deg, rgb(47 203 127 / 0.2), transparent 70%); transition: opacity .5s } .heroG { position: relative; display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 24px; align-items: center }
.flow { position: relative; height: 300px; perspective: 900px } .fl { position: absolute; left: 50%; top: 50%; width: 220px; margin: -116px 0 0 -110px; transition: transform .6s cubic-bezier(.2, .9, .25, 1), opacity .45s, filter .45s }
.bars { display: flex; align-items: center; justify-content: space-between; height: 84px } .bars i { width: 5px; border-radius: 3px; animation: eq 1s ease-in-out infinite alternate; transition: height .45s, background .3s } .pin { position: absolute; top: 0; width: 4px; height: 84px; margin-left: -2px; border-radius: 2px; background: #fff }
.one { grid-template-columns: repeat(6, minmax(0, 1fr)) } .mixes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px }
.mix { position: relative; overflow: hidden; min-height: 190px; padding: 24px; border-radius: 24px; color: #fff; transition: transform .3s cubic-bezier(.3, 1.5, .5, 1) } .mix:hover { transform: translateY(-3px) } .mix svg { position: absolute; left: 0; bottom: 0; width: 400%; height: 62% }
.wv { animation: wv 24s linear infinite } .w2 { animation-duration: 36s; animation-direction: reverse } @keyframes wv { to { transform: translateX(-400px) } }
.again { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 16px; margin: 0 -10px }
@media (max-width: 1100px) { .hero { padding: 32px 30px 24px } .hero .h1 { font-size: 44px } .flow { height: 270px } .fl { width: 150px; margin: -81px 0 0 -75px } .one { grid-template-columns: repeat(4, minmax(0, 1fr)) } .one > :nth-child(n + 5) { display: none } .mix { padding: 20px } .again { grid-template-columns: repeat(2, minmax(0, 1fr)) } }
@media (max-width: 640px) { .hero { padding: 24px 18px 18px; border-radius: 26px } .hero .h1 { font-size: 36px } .heroG { grid-template-columns: minmax(0, 1fr) } .flow { order: -1; height: 216px } .fl { width: 160px; margin: -88px 0 0 -80px } .bars i { width: 3px } .mixes, .again { grid-template-columns: minmax(0, 1fr); gap: 16px } .again { gap: 2px } .mix { min-height: 150px } .one { grid-template-columns: repeat(2, minmax(0, 1fr)) } }
</style>
