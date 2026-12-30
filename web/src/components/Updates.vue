<script setup lang="ts">
import UModal from '@nuxt/ui/components/Modal.vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import { ago, get, post } from '../api'
import { useSession } from '../stores/session'
interface Info { version: string; commit: string | null; on: boolean; checkedAt: number | null; problem: string | null; available: boolean; commits: { title: string; at: string }[]; link: string | null; canInstall: boolean; run: { state: 'idle' | 'waiting' | 'running' | 'done' | 'failed'; step: string | null; problem: string | null; log: string[] } }
const s = useSession(), u = ref<Info | null>(null), away = ref(false), err = ref(''), busy = ref(false), ask = ref(false)
let timer: any, gone = false, watched = false
const going = computed(() => !!u.value && ['waiting', 'running'].includes(u.value.run.state))
function take(x: Info) {
  // This page belongs to the old version, so load it again.
  if (watched && x.run.state === 'done') { location.reload(); return }
  u.value = x; s.update = x.available; away.value = false
  if (going.value) watched = true
}
async function load() {
  clearTimeout(timer)
  // While the server restarts it does not answer, and that is fine.
  try { take(await get('/updates')) } catch { if (going.value) away.value = true }
  if (!gone) timer = setTimeout(load, going.value ? 3000 : 60_000)
}
void load(); onBeforeUnmount(() => { gone = true; clearTimeout(timer) })
async function act(url: string) { busy.value = true; err.value = ''; try { take(await post(url)) } catch (e) { err.value = (e as Error).message } finally { busy.value = false } void load() }
const install = () => { ask.value = false; void act('/updates/install') }
const head = computed(() => { const r = u.value!.run; return r.state === 'waiting' ? 'Starting the update' : r.state === 'running' ? 'Updating StreamGenius' : r.state === 'failed' ? 'The update did not work' : u.value!.available ? 'An update is ready' : 'StreamGenius is up to date' })
const since = computed(() => { const t = u.value?.checkedAt; return !t ? 'Not checked yet' : ago(t) === 'Now' ? 'Checked just now' : `Checked ${ago(t).toLowerCase()}` })
</script>
<template>
  <section v-if="u && (going || u.run.state === 'failed' || u.available)" class="panel stack card" :class="{ hot: u.available || going }" aria-labelledby="up-h">
    <div class="between"><div style="flex: 1 1 260px; min-width: 0"><h2 id="up-h" class="h2">{{ head }}</h2>
      <p v-if="going" role="status" class="mut" style="margin-top: 6px">{{ away ? 'Restarting. This page comes back on its own.' : (u.run.step ?? 'A backup has been made.') }}</p>
      <p v-else-if="u.run.state === 'failed'" role="alert" class="bad" style="margin-top: 6px">{{ u.run.problem }}</p>
      <p v-else class="mut" style="margin-top: 6px">{{ u.canInstall ? 'Your music, accounts and settings stay as they are.' : 'This server cannot be updated from here. Run the install script again on the machine.' }}</p></div>
      <button v-if="!going && u.available && u.canInstall" type="button" class="btn main-btn" :disabled="busy" @click="ask = true">{{ u.run.state === 'failed' ? 'Try again' : 'Update now' }}</button><button v-else-if="!going && !u.available" type="button" class="btn" :disabled="busy" @click="act('/updates/check')">Check for updates</button></div>
    <div v-if="going" class="run" aria-hidden="true"><i /></div>
    <details v-if="u.run.state === 'failed' && u.run.log.length"><summary class="tx" style="display: inline-flex; align-items: center; cursor: pointer">Show the log</summary><pre tabindex="0">{{ u.run.log.join('\n') }}</pre></details>
    <div v-else-if="!going && u.commits.length"><h3 class="b">What changed</h3><ul class="list"><li v-for="(c, i) in u.commits" :key="i">{{ c.title }}</li></ul><a v-if="u.link" :href="u.link" target="_blank" rel="noreferrer" class="tx" style="display: inline-flex; align-items: center">See everything on GitHub</a></div>
    <p v-if="err" role="alert" class="bad">{{ err }}</p>
  </section>
  <section v-else-if="u" class="between"><p class="mut">{{ u.commit ? `${u.checkedAt && !u.problem ? 'StreamGenius is up to date. ' : ''}${since}${u.on ? '' : '. Looking for updates is off in the settings'}.` : 'This copy was not installed with an install script, so it cannot look for updates.' }}<span v-if="err || u.problem" role="alert" class="bad" style="display: block">{{ err || u.problem }}</span></p><button v-if="u.commit" type="button" class="btn" :disabled="busy" @click="act('/updates/check')">{{ busy ? 'Checking' : 'Check for updates' }}</button></section>
  <UModal v-model:open="ask" title="Update StreamGenius now?" description="Building the new version takes a few minutes and playback goes on meanwhile. Then the server restarts and music stops for everyone for about a minute. A backup is made first."><template #footer><button type="button" class="btn main-btn" @click="install">Update now</button><button type="button" class="btn" @click="ask = false">Not now</button></template></UModal>
</template>
<style scoped>
.card { display: flex; gap: 16px; padding: 22px 24px } .hot { border-color: color-mix(in srgb, var(--green) 45%, transparent) }
.list { margin-top: 6px; padding-left: 18px; list-style: disc; color: var(--mut) } .list li { margin: 4px 0; overflow-wrap: anywhere }
pre { max-height: 280px; margin-top: 10px; padding: 14px; overflow: auto; border-radius: 12px; background: #0b100d; font-size: 12.5px; white-space: pre-wrap; overflow-wrap: anywhere }
.run { height: 6px; border-radius: 3px; overflow: hidden; background: #2a332e } .run i { display: block; width: 30%; height: 100%; border-radius: 3px; background: var(--green); animation: go 1.8s ease-in-out infinite alternate } @keyframes go { to { transform: translateX(233%) } }
@media (prefers-reduced-motion: reduce) { .run i { width: 100%; opacity: .5; animation: none } }
</style>
