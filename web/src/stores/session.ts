import { defineStore } from 'pinia'
import { get, post, type Me } from '../api'

export const useSession = defineStore('session', {
  state: () => ({ ready: false, me: null as Me | null, needsSetup: false, update: false, serverName: 'StreamGenius', musicDir: '', playlists: [] as { id: number; name: string; tracks: number; cover: string | null }[] }),
  actions: {
    async load() {
      const b = await get('/bootstrap')
      Object.assign(this, { me: b.user, needsSetup: b.needsSetup, serverName: b.serverName, musicDir: b.musicDir ?? '', ready: true })
      if (b.user) await this.loadPlaylists()
    },
    /** Whether a newer version is waiting. Only administrators may ask. */
    async loadUpdate() { if (this.me?.role === 'admin') this.update = await get('/updates').then((u) => u.available, () => this.update) },
    async loadPlaylists() { this.playlists = await get('/playlists') },
    /** Another account on this device must not see what the last one kept for offline use. */
    async forget() {
      this.me = null; this.playlists = []; this.update = false
      localStorage.removeItem('sg-queue'); localStorage.removeItem('sg-offline')
      if ('caches' in window) await Promise.all(['sg-data-1', 'sg-music-1'].map((c) => caches.delete(c)))
    },
    async signOut() { await post('/logout').catch(() => {}); await this.forget() },
  },
})
