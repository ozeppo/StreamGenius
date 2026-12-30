<script setup lang="ts">
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import USwitch from '@nuxt/ui/components/Switch.vue'
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { post } from '../api'
import Gate from '../components/Gate.vue'
import { useSession } from '../stores/session'
const s = useSession(), route = useRoute(), router = useRouter(), f = reactive({ username: '', password: '', keep: true }), err = ref(''), busy = ref(false)
async function go() { err.value = ''; busy.value = true; try { await post('/login', f); await s.load(); const to = String(route.query.to ?? '/'); await router.push(/^\/(?!\/)/.test(to) ? to : '/') } catch (e) { err.value = (e as Error).message } finally { busy.value = false } }
</script>
<template><Gate><h1 class="h1" style="font-size: 40px">Sign in</h1><p class="mut" style="margin: 8px 0 28px">to {{ s.serverName }}</p><form class="stack" style="gap: 18px" @submit.prevent="go"><UFormField label="Username"><UInput v-model="f.username" autocomplete="username" autocapitalize="off" autofocus /></UFormField><UFormField label="Password"><UInput v-model="f.password" type="password" autocomplete="current-password" /></UFormField><label class="row" style="justify-content: space-between; min-height: 44px">Keep me signed in<USwitch v-model="f.keep" size="lg" aria-label="Keep me signed in" /></label><p v-if="err" role="alert" class="bad">{{ err }}</p><button class="btn main-btn" style="min-height: 50px" :disabled="busy">Sign in</button><p class="mut" style="margin-top: 6px">Forgot your password? Ask the person who runs this server for a reset link.</p></form></Gate></template>
