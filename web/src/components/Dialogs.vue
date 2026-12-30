<script setup lang="ts">
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import UModal from '@nuxt/ui/components/Modal.vue'
import { useToast } from '@nuxt/ui/composables'
import { reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { api, post } from '../api'
import { dialogs } from '../dialogs'
import { usePlayer } from '../stores/player'
import { useSession } from '../stores/session'
const s = useSession(), p = usePlayer(), router = useRouter(), toast = useToast()
const f = reactive({ title: '', artist: '', album: '', year: '', trackNo: '' }), name = ref(''), err = ref('')
watch(() => dialogs.edit, (t) => { err.value = ''; if (t) Object.assign(f, { title: t.title, artist: t.needsInfo && t.artist === 'Unknown artist' ? '' : t.artist, album: t.album ?? '', year: t.year ?? '', trackNo: t.trackNo ?? '' }) })
watch(() => dialogs.newPlaylist, () => { name.value = ''; err.value = '' })
async function save() {
  const t = dialogs.edit!
  try {
    const r = await api('PATCH', `/tracks/${t.id}`, { title: f.title, artist: f.artist, album: f.album || null, year: Number(f.year) || null, trackNo: Number(f.trackNo) || null })
    for (const x of [t, ...p.queue]) if (x.id === t.id) Object.assign(x, { title: r.title, artist: r.artist, artistId: r.artistId, album: r.album, albumId: r.albumId, cover: r.cover, year: r.year, trackNo: r.trackNo, needsInfo: false })
    dialogs.edit = null; dialogs.edited++; toast.add({ title: 'Details saved' })
  } catch (e) { err.value = (e as Error).message }
}
async function create() {
  const ids = dialogs.newPlaylist!
  try { const r = await post('/playlists', { name: name.value, ...(ids.length ? { trackIds: ids } : {}) }); dialogs.newPlaylist = null; await s.loadPlaylists(); if (ids.length) toast.add({ title: `Added to ${r.name}` }); else void router.push(`/playlist/${r.id}`) } catch (e) { err.value = (e as Error).message }
}
</script>
<template>
  <UModal :open="!!dialogs.edit" title="Edit details" description="Changes show for everyone. The file itself stays as it is." @update:open="dialogs.edit = null">
    <template #body><form id="edit" class="stack" style="gap: 16px" @submit.prevent="save">
      <UFormField label="Title"><UInput v-model="f.title" /></UFormField><UFormField label="Artist"><UInput v-model="f.artist" /></UFormField><UFormField label="Album"><UInput v-model="f.album" /></UFormField>
      <div class="two"><UFormField label="Year"><UInput v-model="f.year" inputmode="numeric" /></UFormField><UFormField label="Track number"><UInput v-model="f.trackNo" inputmode="numeric" /></UFormField></div><p v-if="err" role="alert" class="bad">{{ err }}</p>
    </form></template>
    <template #footer><button class="btn main-btn" form="edit">Save changes</button><button type="button" class="btn" @click="dialogs.edit = null">Cancel</button></template>
  </UModal>
  <UModal :open="!!dialogs.newPlaylist" title="New playlist" description="Only you can see it." @update:open="dialogs.newPlaylist = null">
    <template #body><form id="newpl" @submit.prevent="create"><UFormField label="Name"><UInput v-model="name" autofocus /></UFormField><p v-if="err" role="alert" class="bad" style="margin-top: 10px">{{ err }}</p></form></template>
    <template #footer><button class="btn main-btn" form="newpl">Create playlist</button><button type="button" class="btn" @click="dialogs.newPlaylist = null">Cancel</button></template>
  </UModal>
</template>
