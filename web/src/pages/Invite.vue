<script setup lang="ts">
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { get, post } from '../api'
import Gate from '../components/Gate.vue'
import { useSession } from '../stores/session'
const s = useSession(), route = useRoute(), router = useRouter(), d = ref<any>(null), gone = ref(''), err = ref(''), password = ref(''), busy = ref(false)
const url = `/invites/${encodeURIComponent(String(route.params.token))}`
get(url).then((r) => { d.value = r }).catch((e) => { gone.value = e.message })
async function go() { err.value = ''; busy.value = true; try { await post(url, { password: password.value }); await s.forget(); await s.load(); await router.push('/') } catch (e) { err.value = (e as Error).message } finally { busy.value = false } }
</script>
<template><Gate><template v-if="d"><h1 class="h1" style="font-size: 38px">{{ d.kind === 'join' ? `Welcome, ${d.name}` : 'Choose a new password' }}</h1><p class="mut" style="margin: 10px 0 28px">{{ d.kind === 'join' ? `Choose a password for ${d.serverName}.` : `For your account on ${d.serverName}.` }} Your username is <b style="color: var(--ink)">{{ d.username }}</b>.</p><form class="stack" style="gap: 18px" @submit.prevent="go"><input type="text" :value="d.username" autocomplete="username" hidden><UFormField label="Password" help="At least 10 characters."><UInput v-model="password" type="password" autocomplete="new-password" autofocus /></UFormField><p v-if="err" role="alert" class="bad">{{ err }}</p><button class="btn main-btn" style="min-height: 50px" :disabled="busy">{{ d.kind === 'join' ? 'Start listening' : 'Save password' }}</button></form></template>
  <template v-else-if="gone"><h1 class="h1" style="font-size: 34px">This link no longer works</h1><p class="mut" style="margin: 10px 0 24px">{{ gone }}</p><RouterLink to="/sign-in" class="btn">Go to sign in</RouterLink></template></Gate></template>
