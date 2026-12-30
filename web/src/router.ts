import { createRouter, createWebHistory } from 'vue-router'
import { useSession } from './stores/session'

declare module 'vue-router' { interface RouteMeta { open?: boolean; admin?: boolean; bare?: boolean; title?: string } }
export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: () => { document.querySelector('.main')?.scrollTo(0, 0) },
  routes: [
    { path: '/', component: () => import('./pages/Home.vue'), meta: { title: 'Home' } },
    { path: '/search', component: () => import('./pages/Search.vue'), meta: { title: 'Search' } },
    { path: '/library/:tab(albums|artists|tracks|playlists)?', component: () => import('./pages/Library.vue'), meta: { title: 'Library' } },
    { path: '/:kind(album|playlist|mix|radio)/:id', component: () => import('./pages/Collection.vue') },
    { path: '/:kind(liked)', component: () => import('./pages/Collection.vue') },
    { path: '/artist/:id', component: () => import('./pages/Artist.vue') },
    { path: '/add', component: () => import('./pages/AddMusic.vue'), meta: { title: 'Add music' } },
    { path: '/player', component: () => import('./pages/Player.vue'), meta: { bare: true } },
    { path: '/server', component: () => import('./pages/Overview.vue'), meta: { admin: true, title: 'Server' } },
    { path: '/server/untagged', component: () => import('./pages/Untagged.vue'), meta: { admin: true, title: 'Tracks without tags' } },
    { path: '/server/users', component: () => import('./pages/Users.vue'), meta: { admin: true, title: 'Users' } },
    { path: '/server/settings', component: () => import('./pages/Settings.vue'), meta: { admin: true, title: 'Settings' } },
    { path: '/account', component: () => import('./pages/Account.vue'), meta: { title: 'Account' } },
    { path: '/sign-in', component: () => import('./pages/SignIn.vue'), meta: { open: true, bare: true, title: 'Sign in' } },
    { path: '/setup', component: () => import('./pages/Setup.vue'), meta: { open: true, bare: true, title: 'Setup' } },
    { path: '/:kind(join|reset)/:token', component: () => import('./pages/Invite.vue'), meta: { open: true, bare: true, title: 'Choose a password' } },
    { path: '/:rest(.*)*', redirect: '/' },
  ],
})
router.beforeEach(async (to) => {
  const s = useSession()
  if (!s.ready) await s.load()
  if (s.needsSetup) return to.path === '/setup' ? true : '/setup'
  if (to.path === '/setup') return '/'
  if (!s.me && !to.meta.open) return { path: '/sign-in', query: to.fullPath === '/' ? {} : { to: to.fullPath } }
  if (s.me && to.path === '/sign-in') return '/'
  if (s.me?.mustChangePassword && to.path !== '/account' && !to.meta.open) return '/account'
  if (to.meta.admin && s.me?.role !== 'admin') return '/'
})
router.afterEach((to) => { if (to.meta.title) document.title = `${to.meta.title} – StreamGenius` })
