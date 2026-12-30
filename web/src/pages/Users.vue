<script setup lang="ts">
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import URadioGroup from '@nuxt/ui/components/RadioGroup.vue'
import USlideover from '@nuxt/ui/components/Slideover.vue'
import USwitch from '@nuxt/ui/components/Switch.vue'
import { reactive, ref } from 'vue'
import { ago, api, get, initials, post, tint } from '../api'
import Ln from '../components/Ln.vue'
import ServerHead from '../components/ServerHead.vue'
import { useSession } from '../stores/session'
interface U { id: number; username: string; name: string; role: 'admin' | 'listener'; canAdd: boolean; canEdit: boolean; canDownload: boolean; disabled: boolean; invited: boolean; lastActiveAt: number | null }
const me = useSession(), list = ref<U[]>([]), open = ref(false), cur = ref<U | null>(null), done = ref<{ text: string; link: string } | null>(null), err = ref(''), sure = ref(false), copied = ref(false), busy = ref(false)
const blank = { name: '', username: '', role: 'listener' as U['role'], canAdd: false, canEdit: false, canDownload: true, how: 'link', password: '' }, f = reactive({ ...blank })
const load = async () => { list.value = await get('/users') }
void load()
const start = (u: U | null) => { cur.value = u; Object.assign(f, blank, u ? { name: u.name, username: u.username, role: u.role, canAdd: u.canAdd, canEdit: u.canEdit, canDownload: u.canDownload } : {}); done.value = null; err.value = ''; sure.value = false; copied.value = false; open.value = true }
const last = (u: U) => (u.disabled ? 'Disabled' : u.invited ? 'Invite sent' : ago(u.lastActiveAt))
async function act(fn: () => Promise<void>) { err.value = ''; busy.value = true; try { await fn(); await load() } catch (e) { err.value = (e as Error).message } finally { busy.value = false } }
const save = () => act(async () => {
  const b = { name: f.name, username: f.username, role: f.role, canAdd: f.canAdd, canEdit: f.canEdit, canDownload: f.canDownload }
  if (cur.value) { await api('PATCH', `/users/${cur.value.id}`, b); if (cur.value.id === me.me?.id) await me.load(); open.value = false; return }
  if (f.how === 'pass' && f.password.length < 10) throw new Error('The password needs at least 10 characters.')
  const r = await post('/users', { ...b, ...(f.how === 'pass' ? { password: f.password } : {}) })
  done.value = r.link ? { text: `Send this link to ${f.name}. It works for 7 days.`, link: location.origin + r.link } : { text: `Give ${f.name} the username ${f.username.trim().toLowerCase()} and the temporary password.`, link: '' }
})
const reset = () => act(async () => { const r = await post(`/users/${cur.value!.id}/reset`); done.value = { text: `Send this link to ${cur.value!.name} to choose a new password. It works for 7 days.`, link: location.origin + r.link } })
const toggle = () => act(async () => { await api('PATCH', `/users/${cur.value!.id}`, { disabled: !cur.value!.disabled }); open.value = false })
const remove = () => { if (!sure.value) { sure.value = true; return } void act(async () => { await api('DELETE', `/users/${cur.value!.id}`); open.value = false }) }
async function copy() { try { await navigator.clipboard.writeText(done.value!.link); copied.value = true } catch { const r = document.createRange(); r.selectNodeContents(document.getElementById('invite')!); getSelection()?.removeAllRanges(); getSelection()?.addRange(r) } }
const roles = [{ value: 'listener', label: 'Listener', description: 'Plays music and makes playlists.' }, { value: 'admin', label: 'Administrator', description: 'Also manages users, folders and settings.' }]
const ways = [{ value: 'link', label: 'Send an invite link', description: 'They choose their own password. Works for 7 days.' }, { value: 'pass', label: 'Set a password now', description: 'You pass it on. They change it when they sign in.' }]
const perms = [['canAdd', 'Add music', 'Upload files to the shared library.'], ['canEdit', 'Edit track details', 'Change titles, artists and covers for everyone.'], ['canDownload', 'Download originals', 'Save full-quality files to a device.']] as const
</script>
<template>
  <ServerHead />
  <section class="stack" style="gap: 22px"><div class="between"><p class="mut" style="max-width: 56ch">Everyone shares the music library. Playlists, likes and history are private to each account.</p><button type="button" class="btn main-btn" @click="start(null)">Add user</button></div>
    <table class="t"><thead><tr><th scope="col">User</th><th scope="col" class="no-s" style="width: 20%">Role</th><th scope="col" class="no-m" style="width: 18%">Can add music</th><th scope="col" class="no-s" style="width: 20%">Last active</th><th scope="col" style="width: 76px"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody><tr v-for="u in list" :key="u.id"><td><div class="row" style="gap: 14px"><span class="av" aria-hidden="true" :style="{ width: '42px', height: '42px', background: tint(u.id), opacity: u.disabled ? .45 : 1 }">{{ initials(u.name) }}</span><span style="min-width: 0"><span class="cut" style="display: block; font-weight: 650">{{ u.name }}</span><span class="sm mut cut" style="display: block">{{ u.username }}</span><span class="only-s sm mut"><span>{{ u.role === 'admin' ? 'Administrator' : 'Listener' }}, {{ last(u).toLowerCase() }}</span></span></span></div></td><td class="no-s">{{ u.role === 'admin' ? 'Administrator' : 'Listener' }}</td><td class="no-m mut">{{ u.role === 'admin' || u.canAdd ? 'Yes' : 'No' }}</td><td class="no-s mut">{{ last(u) }}</td><td class="r"><button type="button" class="tx" :aria-label="`Edit ${u.name}`" @click="start(u)">Edit</button></td></tr></tbody></table></section>
  <USlideover v-model:open="open" :title="done ? 'Account ready' : cur ? `Edit ${cur.name}` : 'Add user'" description=" " :ui="{ content: 'max-w-[480px]', description: 'hidden', footer: 'flex-col items-stretch' }">
    <template #body>
      <div v-if="done" class="stack" style="gap: 18px"><p style="font-size: 17px">{{ done.text }}</p><div v-if="done.link" id="invite" class="link">{{ done.link }}</div><div class="row" style="gap: 10px"><button v-if="done.link" type="button" class="btn main-btn" @click="copy">{{ copied ? 'Copied' : 'Copy link' }}</button><button type="button" class="btn" @click="open = false">Done</button></div></div>
      <form v-else id="user" class="stack" style="gap: 24px" @submit.prevent="save"><div class="two"><UFormField label="Name"><UInput v-model="f.name" autocomplete="off" /></UFormField><UFormField label="Username"><UInput v-model="f.username" autocomplete="off" autocapitalize="off" /></UFormField></div>
        <URadioGroup v-model="f.role" legend="Role" :items="roles" variant="card" />
        <div><h3 style="font-weight: 650">Permissions</h3><Ln v-for="[k, l, a] in perms" :key="k" :label="l" :about="a"><USwitch :model-value="f.role === 'admin' || f[k]" :disabled="f.role === 'admin'" size="lg" :aria-label="l" @update:model-value="f[k] = !!$event" /></Ln></div>
        <template v-if="!cur"><URadioGroup v-model="f.how" legend="First sign-in" :items="ways" variant="card" /><UFormField v-if="f.how === 'pass'" label="Temporary password" help="At least 10 characters."><UInput v-model="f.password" type="password" autocomplete="new-password" /></UFormField></template>
        <div v-else><h3 style="font-weight: 650">Access</h3><Ln :label="cur.invited ? 'New invite link' : 'Reset password'" :about="cur.invited ? 'The old link stops working.' : 'Creates a new link and signs out all devices.'"><button type="button" class="tx" @click="reset">{{ cur.invited ? 'Create' : 'Reset' }}</button></Ln><Ln :label="cur.disabled ? 'Enable account' : 'Disable account'" :about="cur.disabled ? 'They can sign in again.' : 'Blocks sign-in and keeps their playlists.'"><button type="button" class="tx" @click="toggle">{{ cur.disabled ? 'Enable' : 'Disable' }}</button></Ln><Ln label="Delete account" about="Removes playlists, likes and history. Music stays."><button type="button" class="tx bad" @click="remove">{{ sure ? 'Confirm delete' : 'Delete' }}</button></Ln></div></form>
    </template>
    <template v-if="!done" #footer><p v-if="err" role="alert" class="bad">{{ err }}</p><div class="row" style="gap: 10px"><button class="btn main-btn" form="user" :disabled="busy">{{ cur ? 'Save changes' : 'Create account' }}</button><button type="button" class="btn" @click="open = false">Cancel</button></div></template>
  </USlideover>
</template>
<style scoped>.link { padding: 16px; border-radius: 12px; background: #0e1210; border: 1px solid var(--line); overflow-wrap: anywhere; user-select: all }</style>
