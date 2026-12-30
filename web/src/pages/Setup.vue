<script setup lang="ts">
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import USwitch from '@nuxt/ui/components/Switch.vue'
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { post } from '../api'
import Gate from '../components/Gate.vue'
import Ln from '../components/Ln.vue'
import { useSession } from '../stores/session'
const s = useSession(), router = useRouter(), step = ref(1), err = ref(''), busy = ref(false), f = reactive({ name: '', username: '', password: '', folder: s.musicDir, watch: true, analyse: true, lyrics: false })
async function next() {
  err.value = ''; busy.value = true
  try {
    if (step.value === 1) { if (!f.name.trim()) throw new Error('Enter a name.'); if (!/^[a-z0-9][a-z0-9._-]{1,31}$/i.test(f.username.trim())) throw new Error('For the username, use 2 to 32 letters, digits, dots, dashes or underscores.'); if (f.password.length < 10) throw new Error('The password needs at least 10 characters.'); step.value = 2 }
    else if (step.value === 2) { if (f.folder.trim() && !(await post('/setup/folder', { folder: f.folder })).exists) throw new Error('The server cannot find this folder. In Docker, it has to be mounted first.'); step.value = 3 }
    else { await post('/setup', f); await s.load(); await router.push('/') }
  } catch (e) { err.value = (e as Error).message } finally { busy.value = false }
}
</script>
<template><Gate><p class="mut" style="margin-bottom: 10px">Step {{ step }} of 3</p><div aria-hidden="true" style="height: 4px; margin-bottom: 28px; border-radius: 2px; background: #2a332e"><div :style="{ width: (step / 3) * 100 + '%', height: '100%', borderRadius: '2px', background: 'var(--green)', transition: 'width .3s' }" /></div>
  <form class="stack" style="gap: 18px" @submit.prevent="next">
    <template v-if="step === 1"><div><h1 class="h1" style="font-size: 34px">Create the administrator account</h1><p class="mut" style="margin-top: 10px">This account manages the server. You can add other people later.</p></div><UFormField label="Name"><UInput v-model="f.name" autocomplete="name" autofocus /></UFormField><UFormField label="Username"><UInput v-model="f.username" autocomplete="username" autocapitalize="off" /></UFormField><UFormField label="Password" help="At least 10 characters."><UInput v-model="f.password" type="password" autocomplete="new-password" /></UFormField></template>
    <template v-else-if="step === 2"><div><h1 class="h1" style="font-size: 34px">Choose your music folder</h1><p class="mut" style="margin-top: 10px">The path as the server sees it. Files stay where they are.</p></div><UFormField label="Folder" help="Leave it empty if you only want to upload files."><UInput v-model="f.folder" placeholder="/music" autofocus /></UFormField><Ln label="Watch this folder" about="Add new files as soon as they appear."><USwitch v-model="f.watch" size="lg" aria-label="Watch this folder" /></Ln></template>
    <template v-else><div><h1 class="h1" style="font-size: 34px">What may the server learn?</h1><p class="mut" style="margin-top: 10px">You can change both later in the settings.</p></div><div><Ln label="Analyse sound" about="For AI Shuffle, mixes and search by description. Runs on this server after downloading a model once."><USwitch v-model="f.analyse" size="lg" aria-label="Analyse sound" /></Ln><Ln label="Fetch lyrics" about="Sends title and artist of your tracks to LRCLIB."><USwitch v-model="f.lyrics" size="lg" aria-label="Fetch lyrics" /></Ln></div></template>
    <p v-if="err" role="alert" class="bad">{{ err }}</p><div class="row" style="gap: 10px; margin-top: 6px"><button class="btn main-btn" :disabled="busy">{{ step === 3 ? 'Finish setup' : 'Continue' }}</button><button v-if="step > 1" type="button" class="btn" @click="step--; err = ''">Back</button></div>
  </form></Gate></template>
