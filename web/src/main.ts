import '@fontsource-variable/archivo/wdth.css'
import './main.css'
import ui from '@nuxt/ui/vue-plugin'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { onSignedOut } from './api'
import App from './App.vue'
import { router } from './router'
import { usePlayer } from './stores/player'
import { useSession } from './stores/session'

const app = createApp(App).use(createPinia())
onSignedOut.run = () => { const s = useSession(); if (!s.me) return; usePlayer().stop(); void s.forget().then(() => router.push('/sign-in')) }
app.use(router).use(ui).mount('#app')
if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {})
