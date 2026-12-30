<script setup lang="ts">
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import USelect from '@nuxt/ui/components/Select.vue'
import USwitch from '@nuxt/ui/components/Switch.vue'
import { useToast } from '@nuxt/ui/composables'
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ago, api, device, get, initials, post, tint } from '../api'
import Grp from '../components/Grp.vue'
import Ic from '../components/Ic.vue'
import Ln from '../components/Ln.vue'
import { usePlayer } from '../stores/player'
import { useSession } from '../stores/session'
const s = useSession(), p = usePlayer(), router = useRouter(), toast = useToast(), me = s.me!, f = reactive({ name: me.name, username: me.username }), pw = reactive({ current: '', password: '' }), err = ref(''), perr = ref(''), list = ref<any[]>([])
const load = async () => { list.value = await get('/me/sessions') }
void load()
const put = async (b: object) => { s.me = await api('PATCH', '/me', b) }
async function profile() { err.value = ''; try { await put(f); toast.add({ title: 'Profile saved' }) } catch (e) { err.value = (e as Error).message } }
async function change() { perr.value = ''; try { await post('/me/password', pw); Object.assign(pw, { current: '', password: '' }); s.me!.mustChangePassword = false; toast.add({ title: 'Password changed' }); await load() } catch (e) { perr.value = (e as Error).message } }
async function out() { p.stop(); await s.signOut(); await router.push('/sign-in') }
</script>
<template>
  <p v-if="s.me?.mustChangePassword" role="status" class="panel top" style="margin-top: 20px; padding: 16px 24px; border-color: var(--warn)">You are using a temporary password. Choose your own below to continue.</p>
  <template v-if="s.me">
    <section class="between top"><div class="row" style="gap: 20px"><span class="av" aria-hidden="true" :style="{ width: '76px', height: '76px', fontSize: '24px', background: tint(s.me.id) }">{{ initials(s.me.name) }}</span><div style="min-width: 0"><h1 class="h1" style="font-size: 36px">{{ s.me.name }}</h1><p class="mut" style="margin-top: 4px">{{ s.me.username }}, {{ s.me.role === 'admin' ? 'Administrator' : 'Listener' }}</p></div></div><button type="button" class="btn" @click="out">Sign out</button></section>
    <RouterLink v-if="s.me.role === 'admin'" to="/server" class="only-s panel b" style="align-items: center; gap: 14px; min-height: 56px"><Ic n="server" />Manage server<span v-if="s.update" class="new" style="margin-left: auto">Update available</span></RouterLink>
    <Grp title="Profile" about="Shown to others on this server."><form style="padding: 16px 0" @submit.prevent="profile"><div class="two"><UFormField label="Name"><UInput v-model="f.name" autocomplete="name" /></UFormField><UFormField label="Username"><UInput v-model="f.username" autocomplete="username" autocapitalize="off" /></UFormField></div><p v-if="err" role="alert" class="bad" style="margin-top: 12px">{{ err }}</p><button class="btn main-btn" style="margin-top: 16px">Save profile</button></form></Grp>
    <Grp title="Password" about="Changing it signs out your other devices."><form style="padding: 16px 0" @submit.prevent="change"><div class="two"><UFormField label="Current password"><UInput v-model="pw.current" type="password" autocomplete="current-password" /></UFormField><UFormField label="New password" help="At least 10 characters."><UInput v-model="pw.password" type="password" autocomplete="new-password" /></UFormField></div><p v-if="perr" role="alert" class="bad" style="margin-top: 12px">{{ perr }}</p><button class="btn" style="margin-top: 16px">Change password</button></form></Grp>
    <Grp title="Playback" about="Only for your account."><Ln label="Crossfade" about="Blend the end of one track into the next."><USelect :model-value="s.me.crossfade" :items="[{ value: 0, label: 'Off' }, { value: 3, label: '3 seconds' }, { value: 6, label: '6 seconds' }]" aria-label="Crossfade" @update:model-value="put({ crossfade: $event })" /></Ln><Ln label="Keep playing" about="Continue with similar music when the queue ends."><USwitch :model-value="s.me.autoplay" size="lg" aria-label="Keep playing" @update:model-value="put({ autoplay: $event })" /></Ln></Grp>
    <Grp title="Devices" about="Where you are signed in."><Ln v-for="x in list" :key="x.id" :label="device(x.userAgent)" :about="x.current ? 'This device' : `Active ${ago(x.lastSeenAt).toLowerCase()}`"><button v-if="!x.current" type="button" class="tx" @click="api('DELETE', `/me/sessions/${x.id}`).then(load)">Sign out</button></Ln></Grp>
  </template>
</template>
