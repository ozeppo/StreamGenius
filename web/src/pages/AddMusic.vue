<script setup lang="ts">
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import UModal from '@nuxt/ui/components/Modal.vue'
import { useToast } from '@nuxt/ui/composables'
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { api, get, plural, post } from '../api'
import Cover from '../components/Cover.vue'
import Eq from '../components/Eq.vue'
import { useSession } from '../stores/session'
interface U { id: number; filename: string; status: 'scanning' | 'identified' | 'review' | 'unknown' | 'failed'; title: string | null; artist: string | null; album: string | null; cover: string | null }
const s = useSession(), toast = useToast(), list = ref<U[]>([]), over = ref(false), err = ref(''), saving = ref(false)
const send = reactive({ total: 0, done: 0, part: 0 }), edit = ref<U | null>(null), f = reactive({ title: '', artist: '', album: '' }), ferr = ref('')
let timer: any, gone = false
async function load() { clearTimeout(timer); list.value = await get('/uploads').catch(() => list.value); if (!gone && list.value.some((u) => u.status === 'scanning')) timer = setTimeout(load, 1200) }
void load(); onBeforeUnmount(() => { gone = true; clearTimeout(timer) })
const ready = computed(() => list.value.filter((u) => u.status === 'identified').length), busy = computed(() => list.value.filter((u) => u.status === 'scanning').length)
const AUDIO = /\.(mp3|flac|m4a|m4b|aac|ogg|oga|opus|wav|aiff?|wma|ape|wv|alac)$/i

const one = (file: File) => new Promise<void>((ok, no) => {
  // fetch cannot report upload progress, XMLHttpRequest can.
  const x = new XMLHttpRequest(), b = new FormData(); b.append('f', file)
  x.open('POST', '/api/uploads'); x.upload.onprogress = (e) => { send.part = e.loaded / (e.total || 1) }
  x.onload = () => { send.part = 0; let m = ''; try { m = JSON.parse(x.responseText).error } catch { m = x.status === 413 ? `${file.name} is larger than the server allows.` : 'The upload failed.' } if (x.status < 300) ok(); else no(new Error(m)) }
  x.onerror = () => no(new Error('The connection was lost during the upload.')); x.send(b)
})
async function upload(files: File[]) {
  err.value = ''
  const music = files.filter((x) => AUDIO.test(x.name))
  if (!music.length) { err.value = files.length ? 'None of these are music files the server can read.' : ''; return }
  send.total += music.length
  for (const x of music) { try { await one(x) } catch (e) { err.value = (e as Error).message } send.done++; void load() }
  if (send.done >= send.total) send.total = send.done = 0
}
async function dropped(e: DragEvent) {
  over.value = false
  const files: File[] = [], roots = [...(e.dataTransfer?.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter((x) => !!x)
  if (!roots.length) return upload([...(e.dataTransfer?.files ?? [])])
  const walk = async (x: FileSystemEntry): Promise<void> => {
    if (x.isFile) return void files.push(await new Promise<File>((ok, no) => (x as FileSystemFileEntry).file(ok, no)))
    const r = (x as FileSystemDirectoryEntry).createReader()
    for (;;) { const part = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no)); if (!part.length) return; for (const p of part) await walk(p) }
  }
  for (const x of roots) await walk(x).catch(() => {})
  await upload(files)
}
const open = (u: U) => { edit.value = u; ferr.value = ''; Object.assign(f, { title: u.title ?? '', artist: u.artist ?? '', album: u.album ?? '' }) }
async function saveEdit() { try { await api('PATCH', `/uploads/${edit.value!.id}`, { ...f, album: f.album || null }); edit.value = null; await load() } catch (e) { ferr.value = (e as Error).message } }
const drop = async (u: U) => { await api('DELETE', `/uploads/${u.id}`); await load() }
async function save() { saving.value = true; try { const r = await post('/uploads/save'); toast.add({ title: `${plural(r.trackIds.length, 'track')} added to the library` }); await load() } catch (e) { err.value = (e as Error).message } finally { saving.value = false } }
const scan = async () => { await post('/scan'); toast.add({ title: 'Scanning folders' }) }
</script>
<template>
  <section class="stack top" style="gap: 22px"><h1 class="h1">Add music</h1>
    <label class="drop" :class="{ over }" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="dropped"><span><span class="wide" style="display: block; font-size: 24px; line-height: 1.2; font-weight: 750">Drop files or whole folders</span><span class="mut" style="display: block; margin-top: 6px">FLAC, MP3, AAC, OGG, WAV. Originals stay untouched.</span></span><span class="btn main-btn">Choose files</span><input type="file" multiple accept="audio/*,.flac,.opus,.ape,.wv,.alac,.m4b" class="sr-only" @change="upload([...(($event.target as HTMLInputElement).files ?? [])]); ($event.target as HTMLInputElement).value = ''"></label>
    <div v-if="send.total" role="status"><p class="num">Uploading {{ Math.min(send.done + 1, send.total) }} of {{ send.total }}</p><div class="prog"><i :style="{ width: ((send.done + send.part) / send.total) * 100 + '%' }" /></div></div><p v-if="err" role="alert" class="bad">{{ err }}</p></section>
  <section v-if="list.length" class="stack" style="gap: 18px"><div class="between"><div><h2 class="h2">Check before saving</h2><p class="mut" style="margin-top: 4px">{{ ready }} of {{ plural(list.length, 'file') }} ready{{ busy ? `, ${busy} still in progress` : '' }}.</p></div><button type="button" class="btn main-btn" :disabled="!ready || saving" @click="save">{{ saving ? 'Saving' : `Save ${plural(ready, 'track')}` }}</button></div>
    <table class="t"><thead><tr><th scope="col" class="no-s" style="width: 32%">File</th><th scope="col">Identified as</th><th scope="col" style="width: 190px" class="st">Status</th></tr></thead><tbody><tr v-for="u in list" :key="u.id" class="tr"><td class="no-s mut cut">{{ u.filename }}</td>
      <td><div class="row" style="gap: 16px"><span v-if="u.status === 'scanning'" class="scan" aria-hidden="true" /><Cover v-else :id="u.cover" size="46px" /><span class="grow"><span class="b cut" style="display: block">{{ u.status === 'scanning' ? 'Listening to it' : u.status === 'failed' ? 'Not a readable music file' : u.title }}</span><span class="sm mut cut" style="display: block">{{ u.status === 'scanning' ? 'Reading tags and sound' : u.status === 'failed' ? 'Remove it from this list' : u.artist ? u.artist + (u.album ? `, ${u.album}` : '') : 'Enter a title and artist' }}</span><span class="only-s mut" style="font-size: 13px"><span class="cut">{{ u.filename }}</span></span></span></div></td>
      <td style="padding: 0 12px"><div class="row" style="gap: 14px"><Eq v-if="u.status === 'scanning'" on /><button v-else-if="u.status === 'identified'" type="button" class="tx" style="color: var(--green)" @click="open(u)">Ready</button><button v-else-if="u.status === 'review'" type="button" class="tx" style="color: var(--warn)" @click="open(u)">Confirm</button><button v-else-if="u.status === 'unknown'" type="button" class="tx" @click="open(u)">Fill in</button><button v-if="u.status !== 'scanning'" type="button" class="tx mut" :class="{ 'no-s': u.status !== 'failed' }" @click="drop(u)">Remove</button></div></td></tr></tbody></table></section>
  <section v-if="s.me?.role === 'admin'" class="between panel" style="padding: 24px 26px"><div><h2 class="h2">Folders on the server</h2><p class="mut" style="margin-top: 6px; max-width: 60ch">New files in your music folders show up in the library on their own. You can also check right now.</p></div><button type="button" class="btn" @click="scan">Scan now</button></section>
  <UModal :open="!!edit" title="Track details" :description="edit?.filename" @update:open="edit = null"><template #body><form id="up" class="stack" style="gap: 16px" @submit.prevent="saveEdit"><UFormField label="Title"><UInput v-model="f.title" /></UFormField><UFormField label="Artist"><UInput v-model="f.artist" /></UFormField><UFormField label="Album"><UInput v-model="f.album" /></UFormField><p v-if="ferr" role="alert" class="bad">{{ ferr }}</p></form></template>
    <template #footer><button class="btn main-btn" form="up">Confirm details</button><button type="button" class="btn" @click="drop(edit!); edit = null">Remove file</button></template></UModal>
</template>
<style scoped>
.drop { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 22px; padding: 38px; border-radius: 26px; border: 1px solid rgb(255 255 255 / 0.2); background: #151c18; cursor: pointer; transition: border-color .2s, background .2s } .drop:hover, .drop.over { border-color: var(--green); background: #17261e } .drop:focus-within { outline: 3px solid var(--focus); outline-offset: 3px }
.prog { height: 6px; margin-top: 8px; border-radius: 3px; background: #2a332e; overflow: hidden } .prog i { display: block; height: 100%; background: var(--green) } .scan { width: 46px; height: 46px; flex: none; border-radius: 10px; background: linear-gradient(110deg, #0e3a2a 30%, #2a6b4c 50%, #0e3a2a 70%) 0 0 / 300% 100%; animation: sh 2.4s linear infinite } @keyframes sh { to { background-position: -200% 0 } }
@media (max-width: 640px) { .drop { padding: 24px } .st { width: 92px !important } }
</style>
