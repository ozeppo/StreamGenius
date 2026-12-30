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
// After an update, pages of the old version are gone from the server. Load the new one, but never in a loop.
addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('sg-reload') ?? 0)
  if (!navigator.onLine || Date.now() - last < 30_000) return
  e.preventDefault(); sessionStorage.setItem('sg-reload', String(Date.now())); location.reload()
})
app.use(router).use(ui).mount('#app')
if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {})
