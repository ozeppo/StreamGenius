<script setup lang="ts">
import UApp from '@nuxt/ui/components/App.vue'
import { computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { initials, tint } from './api'
import Cover from './components/Cover.vue'
import Dialogs from './components/Dialogs.vue'
import Dock from './components/Dock.vue'
import Eq from './components/Eq.vue'
import Ic from './components/Ic.vue'
import { usePlayer } from './stores/player'
import { useSession } from './stores/session'
import { dialogs } from './dialogs'

const s = useSession(), p = usePlayer(), route = useRoute()
const links = computed(() => [['/', 'Home', 'home'], ['/search', 'Search', 'search'], ['/library', 'Library', 'lib'], ...(s.me?.canAdd ? [['/add', 'Add music', 'add']] : [])])
const active = (to: string) => (to === '/' ? route.path === '/' : route.path.startsWith(to))
let started = false
watch(() => s.me?.id, (id) => { if (id && !started) { started = true; p.init() } if (id) void s.loadUpdate() }, { immediate: true })
setInterval(() => { if (!document.hidden) void s.loadUpdate() }, 30 * 60_000)
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey || !p.now || (e.target as HTMLElement).closest('input, textarea, select, button, a, [role=dialog], [role=menu]')) return
  e.preventDefault(); void p.toggle()
})
</script>
<template>
  <UApp :toaster="{ position: 'top-center' }">
    <RouterView v-if="route.meta.bare || !s.me" />
    <div v-else class="app">
      <nav aria-label="Main menu" class="side no-s">
        <RouterLink to="/" class="logo lab">StreamGenius</RouterLink>
        <RouterLink v-for="[to, l, i] in links" :key="to" :to="to" :title="l" class="nav" :class="{ active: active(to) }"><Ic :n="i" /><span class="lab">{{ l }}</span></RouterLink>
        <div class="lab" style="margin-top: 24px">
          <div class="row" style="justify-content: space-between; padding-left: 12px"><h2 class="b">Playlists</h2><button type="button" class="ib" aria-label="New playlist" style="font-size: 22px; font-weight: 400" @click="dialogs.newPlaylist = []">+</button></div>
          <RouterLink to="/liked" class="nav pl" active-class="active"><span class="av" style="width: 36px; height: 36px; border-radius: 8px; background: #17553b"><Ic n="heart" :s="18" /></span>Liked tracks</RouterLink>
          <RouterLink v-for="x in s.playlists" :key="x.id" :to="`/playlist/${x.id}`" class="nav pl" active-class="active"><Cover :id="x.cover" size="36px" :r="8" /><span class="grow cut">{{ x.name }}</span><Eq v-if="p.fromLink === `/playlist/${x.id}` && p.now" :on="p.playing" /></RouterLink>
        </div>
        <div style="margin-top: auto; padding-top: 14px; display: grid; gap: 4px">
          <RouterLink v-if="s.me.role === 'admin'" to="/server" title="Server" class="nav" active-class="active"><Ic n="server" /><span class="lab">Server</span><span v-if="s.update" class="new"><span class="lab">Update</span><span class="sr-only">available</span></span></RouterLink>
          <RouterLink to="/account" :title="s.me.name" class="nav pl" active-class="active"><span class="av" :style="{ width: '30px', height: '30px', fontSize: '11px', background: tint(s.me.id) }" aria-hidden="true">{{ initials(s.me.name) }}</span><span class="lab cut">{{ s.me.name }}</span></RouterLink>
        </div>
      </nav>
      <main class="main"><RouterView :key="route.path" /></main>
      <div class="fade" aria-hidden="true" />
      <div class="dockw">
        <p v-if="p.problem" role="alert" class="bar bad" style="margin-bottom: 8px; padding: 12px 20px">{{ p.problem }}</p>
        <Dock />
        <nav aria-label="Bottom menu" class="tabbar only-s"><RouterLink v-for="[to, l, i] in links" :key="to" :to="to" :class="{ active: active(to) }"><Ic :n="i" />{{ l === 'Add music' ? 'Add' : l }}</RouterLink><RouterLink to="/account" active-class="active"><span style="position: relative; display: flex"><Ic n="user" /><span v-if="s.update" class="new dot"><span class="sr-only">Update available</span></span></span>Account</RouterLink></nav>
      </div>
    </div>
    <Dialogs v-if="s.me" />
  </UApp>
</template>
