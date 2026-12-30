<script setup lang="ts">
import UDropdownMenu from '@nuxt/ui/components/DropdownMenu.vue'
import { useToast } from '@nuxt/ui/composables'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { post, type Track } from '../api'
import { dialogs } from '../dialogs'
import { usePlayer } from '../stores/player'
import { useSession } from '../stores/session'
import Ic from './Ic.vue'
const props = defineProps<{ t: Track; extra?: { label: string; onSelect: () => void }[]; size?: number }>()
const p = usePlayer(), s = useSession(), router = useRouter(), toast = useToast()
const add = async (id: number, name: string) => { await post(`/playlists/${id}/tracks`, { trackIds: [props.t.id] }); toast.add({ title: `Added to ${name}` }); void s.loadPlaylists() }
const items = computed(() => [
  [{ label: 'Play next', onSelect: () => p.add([props.t], true) }, { label: 'Add to queue', onSelect: () => p.add([props.t]) }, { label: 'Start radio', onSelect: () => router.push(`/radio/${props.t.id}`) }],
  [{ label: 'Add to playlist', children: [[{ label: 'New playlist', onSelect: () => { dialogs.newPlaylist = [props.t.id] } }], s.playlists.map((x) => ({ label: x.name, onSelect: () => add(x.id, x.name) }))] }, { label: props.t.liked ? 'Remove from liked' : 'Like', onSelect: () => p.like(props.t) }, ...(props.extra ?? [])],
  [{ label: 'Go to artist', onSelect: () => router.push(`/artist/${props.t.artistId}`) }, ...(props.t.albumId ? [{ label: 'Go to album', onSelect: () => router.push(`/album/${props.t.albumId}`) }] : [])],
  [...(s.me?.canEdit ? [{ label: 'Edit details', onSelect: () => { dialogs.edit = props.t } }] : []), ...(s.me?.canDownload ? [{ label: 'Download original', onSelect: () => { location.href = `/api/tracks/${props.t.id}/download` } }] : [])],
].filter((g) => g.length))
</script>
<template><UDropdownMenu :items="items" :content="{ align: 'end' }" :ui="{ content: 'min-w-52' }"><button type="button" class="ib" :style="{ width: (size ?? 44) + 'px', height: (size ?? 44) + 'px' }" :aria-label="`Options for ${t.title}`" @click.stop><Ic n="more" /></button></UDropdownMenu></template>
