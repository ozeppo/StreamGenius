<script setup lang="ts">
import UInput from '@nuxt/ui/components/Input.vue'
import UModal from '@nuxt/ui/components/Modal.vue'
import USelect from '@nuxt/ui/components/Select.vue'
import USwitch from '@nuxt/ui/components/Switch.vue'
import { useToast } from '@nuxt/ui/composables'
import { computed, ref } from 'vue'
import { api, bytes, get, plural, post } from '../api'
import Grp from '../components/Grp.vue'
import Ln from '../components/Ln.vue'
import ServerHead from '../components/ServerHead.vue'
const d = ref<any>(null), toast = useToast(), path = ref(''), adding = ref(false), err = ref(''), restoring = ref(false), pick = ref(''), dropId = ref(0)
const load = async () => { d.value = await get('/settings') }
void load()
const s = computed(() => d.value.settings)
const say = (e: unknown) => toast.add({ title: (e as Error).message, color: 'error' })
async function set(k: string, v: unknown) { const old = s.value[k]; s.value[k] = v; try { d.value.settings = await api('PATCH', '/settings', { [k]: v }) } catch (e) { s.value[k] = old; say(e) } }
async function addFolder() { err.value = ''; try { await post('/folders', { path: path.value }); adding.value = false; path.value = ''; toast.add({ title: 'Folder added, scanning it now' }); await load() } catch (e) { err.value = (e as Error).message } }
async function drop(id: number) { if (dropId.value !== id) { dropId.value = id; return } dropId.value = 0; try { await api('DELETE', `/folders/${id}`) } catch (e) { say(e) } await load() }
async function restore() { err.value = ''; try { await post(`/backups/${pick.value}/restore`); location.reload() } catch (e) { err.value = (e as Error).message } }
const quality = [{ value: 'original', label: 'Original' }, { value: '256', label: 'Up to 256 kbps' }, { value: '160', label: 'Up to 160 kbps' }, { value: '96', label: 'Up to 96 kbps' }]
</script>
<template>
  <ServerHead />
  <template v-if="d">
    <p class="mut" style="margin-top: -18px">Changes are saved as you make them.</p>
    <Grp title="Library" about="Where the music lives.">
      <Ln v-for="f in d.folders" :key="f.id" :label="f.path"><template #about><span :class="{ bad: !f.exists }">{{ f.exists ? plural(f.tracks, 'track') + (f.uploads ? ', uploads go here' : '') : 'The server cannot find this folder' }}</span></template><button v-if="!f.uploads" type="button" class="tx" :class="{ bad: dropId === f.id }" @click="drop(f.id)">{{ dropId === f.id ? 'Confirm: remove its tracks from playlists too' : 'Remove' }}</button></Ln>
      <Ln label="Watch folders" about="Add new files as soon as they appear."><USwitch :model-value="s.watch" size="lg" aria-label="Watch folders" @update:model-value="set('watch', $event)" /></Ln>
      <Ln label="Add another folder" about="The server must be able to read it. In Docker, mount it first."><button v-if="!adding" type="button" class="btn" @click="adding = true">Add folder</button></Ln>
      <form v-if="adding" class="stack" style="gap: 10px; padding-bottom: 16px" @submit.prevent="addFolder"><div class="row" style="gap: 10px"><UInput v-model="path" placeholder="/music/more" aria-label="Folder path on the server" autofocus /><button class="btn main-btn">Add</button></div><p v-if="err" role="alert" class="bad">{{ err }}</p></form>
      <Ln label="Server name" about="Shown on the sign-in page."><UInput :model-value="s.serverName" aria-label="Server name" class="w-56! flex-none" @change="set('serverName', ($event.target as HTMLInputElement).value)" /></Ln>
    </Grp>
    <Grp title="Streaming" about="Originals are never changed.">
      <Ln label="Quality at home" about="For devices on the same network."><USelect :model-value="s.qualityHome" :items="quality" aria-label="Quality at home" @update:model-value="set('qualityHome', $event)" /></Ln>
      <Ln label="Quality away from home" about="Used on mobile data and other networks."><USelect :model-value="s.qualityAway" :items="quality" aria-label="Quality away from home" @update:model-value="set('qualityAway', $event)" /></Ln>
      <Ln label="Even out loudness" about="Keep every track at a similar volume."><USwitch :model-value="s.loudness" size="lg" aria-label="Even out loudness" @update:model-value="set('loudness', $event)" /></Ln>
      <Ln label="Cache limit" about="Converted copies kept for faster playback."><USelect :model-value="s.cacheLimitGb" :items="[5, 20, 50, 100].map((n) => ({ value: n, label: `${n} GB` }))" aria-label="Cache limit" @update:model-value="set('cacheLimitGb', $event)" /></Ln>
    </Grp>
    <Grp title="Recognition" about="What the server learns about your files.">
      <Ln label="Analyse sound" about="Needed for AI Shuffle, mixes and search by description. Runs on this server. The sound model is downloaded once from Hugging Face."><USwitch :model-value="s.analyse" size="lg" aria-label="Analyse sound" @update:model-value="set('analyse', $event)" /></Ln>
      <Ln label="Identify files online" about="Finds the title and artist of files without tags. Sends an audio fingerprint to AcoustID, not the file. New uploads are checked on their own; for your library, start it from the list of tracks without tags."><USwitch :model-value="s.identify" size="lg" aria-label="Identify files online" @update:model-value="set('identify', $event)" /></Ln>
      <Ln v-if="s.identify" label="AcoustID key" about="Free, from acoustid.org under “Register an application”. The personal key of your account there does not work."><UInput :model-value="s.acoustidKey" aria-label="AcoustID key" class="w-56! flex-none" autocomplete="off" @change="set('acoustidKey', ($event.target as HTMLInputElement).value)" /></Ln>
      <Ln label="Read mood from lyrics" about="Helps AI Shuffle keep a song about loss away from a party track. Runs on this server and downloads a second model of 280 MB once."><USwitch :model-value="s.lyricMood" size="lg" aria-label="Read mood from lyrics" @update:model-value="set('lyricMood', $event)" /></Ln>
      <Ln label="Fetch lyrics" about="Looks up title and artist on LRCLIB for every track whose file has no lyrics of its own."><USwitch :model-value="s.lyrics" size="lg" aria-label="Fetch lyrics" @update:model-value="set('lyrics', $event)" /></Ln>
    </Grp>
    <Grp title="Updates" about="New versions of StreamGenius.">
      <Ln label="Look for updates" about="Asks GitHub twice a day. Nothing is installed until an administrator starts it under Overview."><USwitch :model-value="s.updates" size="lg" aria-label="Look for updates" @update:model-value="set('updates', $event)" /></Ln>
    </Grp>
    <Grp title="Backups" about="Accounts, playlists and settings. Music files are not included.">
      <Ln label="Daily backup" about="The last 7 are kept."><USwitch :model-value="s.backup" size="lg" aria-label="Daily backup" @update:model-value="set('backup', $event)" /></Ln>
      <Ln label="Restore" about="Replaces current accounts and playlists."><button type="button" class="btn" :disabled="!d.backups.length" @click="err = ''; pick = d.backups[0].name; restoring = true">Choose backup</button></Ln>
    </Grp>
    <UModal v-model:open="restoring" title="Restore a backup" description="Accounts, playlists and settings go back to how they were. The current state is saved as a new backup first."><template #body><div class="stack" style="gap: 4px"><label v-for="b in d.backups" :key="b.name" class="row" style="gap: 12px; min-height: 48px; cursor: pointer"><input v-model="pick" type="radio" name="backup" :value="b.name" style="accent-color: var(--green); width: 18px; height: 18px"><span class="grow">{{ new Date(b.at).toLocaleString() }}</span><span class="mut">{{ bytes(b.size) }}</span><a :href="`/api/backups/${b.name}`" class="tx" style="display: flex; align-items: center">Download</a></label></div><p v-if="err" role="alert" class="bad" style="margin-top: 10px">{{ err }}</p></template><template #footer><button type="button" class="btn main-btn" @click="restore">Restore this backup</button><button type="button" class="btn" @click="restoring = false">Cancel</button></template></UModal>
  </template>
</template>
