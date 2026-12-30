<script setup lang="ts">
import { useToast } from '@nuxt/ui/composables'
import { computed, onBeforeUnmount, ref } from 'vue'
import { ago, api, bytes, device, get, plural, post } from '../api'
import Cover from '../components/Cover.vue'
import Ln from '../components/Ln.vue'
import ServerHead from '../components/ServerHead.vue'
import Updates from '../components/Updates.vue'
const d = ref<any>(null), toast = useToast(), err = ref('')
let timer: any
const since = (t: number) => (ago(t) === 'Now' ? 'just now' : ago(t).toLowerCase())
const load = async () => { try { d.value = await get('/server'); err.value = '' } catch (e) { err.value = (e as Error).message } }
void load(); timer = setInterval(() => { if (!document.hidden) void load() }, 4000); onBeforeUnmount(() => clearInterval(timer))
const run = async (f: () => Promise<unknown>, done: string) => { try { await f(); toast.add({ title: done }) } catch (e) { toast.add({ title: (e as Error).message, color: 'error' }) } await load() }
const parts = computed(() => { const x = d.value.storage, other = Math.max(0, x.total - x.free - x.music - x.cache); return [['Music', x.music, '#2FCB7F'], ['Streaming cache', x.cache, '#E3B75B'], ['Other files', other, '#7F93A3']] as [string, number, string][] })
const up = computed(() => { const h = d.value.uptime / 3600; return h < 1 ? 'less than an hour' : h < 24 ? plural(Math.floor(h), 'hour') : plural(Math.floor(h / 24), 'day') })
const a = computed(() => d.value.analysis), sound = computed(() => { const x = a.value; return !x.on ? 'Turned off in settings' : `${x.done.toLocaleString('en')} of ${plural(x.total, 'track')}${x.paused ? ', paused' : x.running && x.minutesLeft ? `, about ${plural(x.minutesLeft, 'minute')} left` : ''}${x.failed ? `, ${x.failed} could not be read` : ''}` })
const words = computed(() => { const x = a.value, w = x.words; return w.model === 'unavailable' ? 'The model could not be downloaded. Mood comes from sound alone for now.' : `${plural(w.read, 'track')} with lyrics, ${w.checked.toLocaleString('en')} of ${x.total.toLocaleString('en')} checked${w.model === 'loading' ? ', loading the model' : ''}` })
const model = computed(() => { const x = a.value; return x.model === 'unavailable' ? 'The model could not be downloaded. AI Shuffle and mixes still work with the built-in analysis.' : `${x.embedded.toLocaleString('en')} of ${plural(x.total, 'track')}${x.model === 'loading' ? ', loading the model' : ''}` })
</script>
<template>
  <ServerHead />
  <Updates />
  <p v-if="err" class="bad" role="alert">{{ err }}</p>
  <template v-if="d">
    <section class="between"><div><p style="font-size: 19px; font-weight: 650">{{ d.scan.problem ? 'A folder needs attention.' : 'Everything is running.' }}</p><p v-if="d.scan.problem" style="margin-top: 4px; color: var(--warn)">{{ d.scan.problem }}</p><p class="mut" style="margin-top: 4px">Version {{ d.version }}, up for {{ up }}. {{ plural(d.library.tracks, 'track') }}, {{ plural(d.library.albums, 'album') }}, {{ plural(d.users, 'account') }}.</p></div><RouterLink v-if="d.library.needsInfo" to="/server/untagged" class="tx" style="color: var(--warn); display: flex; align-items: center">{{ plural(d.library.needsInfo, 'track') }} without a title or artist tag</RouterLink></section>
    <section class="stack" style="gap: 14px"><h2 class="h2">Storage</h2><div role="img" :aria-label="`${bytes(d.storage.total - d.storage.free)} of ${bytes(d.storage.total)} used`" class="bar2"><span v-for="[l, v, c] in parts" :key="l" :style="{ width: Math.min(100, (v / d.storage.total) * 100) + '%', background: c }" /></div><ul class="mut" style="display: flex; flex-wrap: wrap; gap: 8px 28px"><li v-for="[l, v, c] in [...parts, ['Free', d.storage.free, '#39423D'] as const]" :key="l" class="row" style="gap: 9px"><i aria-hidden="true" :style="{ width: '12px', height: '12px', borderRadius: '3px', background: c }" />{{ l }} <span style="color: var(--ink); font-weight: 650">{{ bytes(v) }}</span></li></ul></section>
    <div class="cols"><section class="stack" style="gap: 14px"><h2 class="h2">Background jobs</h2><div class="panel">
      <Ln label="Analysing sound"><template #about><span class="num">{{ sound }}</span><span v-if="a.on && a.total" aria-hidden="true" class="prog"><i :style="{ width: (a.done / a.total) * 100 + '%' }" /></span></template><button v-if="a.on && (a.running || a.paused)" type="button" class="btn" @click="run(() => api('PATCH', '/settings', { analysisPaused: !a.paused }), a.paused ? 'Analysis resumed' : 'Analysis paused')">{{ a.paused ? 'Resume' : 'Pause' }}</button><button v-else-if="a.failed" type="button" class="btn" @click="run(() => post('/analysis/retry'), 'Trying again')">Try again</button></Ln>
      <Ln v-if="a.on" label="Learning to match descriptions" :about="model" />
      <Ln v-if="a.on && a.words.on" label="Reading mood from lyrics" :about="words" />
      <Ln label="Folder scan" :about="d.scan.running ? `${d.scan.done} of ${plural(d.scan.total, 'new file')}` : d.scan.finishedAt ? `Last finished ${since(d.scan.finishedAt)}, ${plural(d.scan.added, 'new track')}` : 'Not run yet'"><button type="button" class="btn" :disabled="d.scan.running" @click="run(() => post('/scan'), 'Scan started')">Scan now</button></Ln>
      <Ln label="Backup" :about="d.lastBackup ? `Last one ${since(d.lastBackup)}` : 'None yet'"><button type="button" class="btn" @click="run(() => post('/backups'), 'Backup saved')">Back up now</button></Ln></div></section>
      <section class="stack" style="gap: 14px"><h2 class="h2">Listening now</h2><div class="panel"><p v-if="!d.listening.length" class="mut" style="padding: 14px 0">Nobody is playing anything right now.</p><div v-for="(x, i) in d.listening" :key="i" class="ln" style="justify-content: flex-start; gap: 16px; flex-wrap: nowrap"><div class="row" style="gap: 14px"><Cover :id="x.cover" size="52px" /><span style="min-width: 0"><span class="cut" style="display: block; font-weight: 650">{{ x.title }}</span><span class="sm mut cut" style="display: block">{{ x.artist }}</span></span></div><span class="grow"><span style="display: block">{{ x.user }}, {{ device(x.device) }}</span><span class="sm mut">{{ x.quality }}</span></span></div></div></section></div>
  </template>
</template>
<style scoped>
.bar2 { display: flex; gap: 2px; height: 20px; border-radius: 10px; overflow: hidden; background: #39423d } .cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 40px 28px; align-items: start } .prog { display: block; height: 6px; margin-top: 10px; border-radius: 3px; background: #2a332e; overflow: hidden } .prog i { display: block; height: 100%; background: var(--green) }
@media (max-width: 1100px) { .cols { grid-template-columns: minmax(0, 1fr) } }
</style>
