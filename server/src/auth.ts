import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { config } from './config.ts'
import { db, one, run, tx } from './db.ts'
import { fail, idOf, parse } from './http.ts'
import { addFolder } from './library.ts'
import { invites, sessions, users } from './schema.ts'
import { getSettings, saveSettings } from './settings.ts'

export type User = typeof users.$inferSelect
declare module 'fastify' {
  interface FastifyRequest { user: User; sessionId: number }
  interface FastifyContextConfig { public?: boolean; admin?: boolean }
}

const DAY = 86_400_000
const COOKIE = 'sg_session'
const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number, opt: object) => Promise<Buffer>
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
export const sha = (s: string) => createHash('sha256').update(s).digest('hex')
export const token = () => randomBytes(24).toString('base64url')

export async function hashPassword(pw: string) {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await scryptAsync(pw.normalize('NFKC'), salt, 32, COST)).toString('base64')}`
}
export async function checkPassword(pw: string, stored: string | null) {
  // Hash even when there is nothing to compare with, so timing does not reveal which usernames exist.
  const [salt, hash] = (stored ?? `${'A'.repeat(22)}==.${'A'.repeat(43)}=`).split('.').map((x) => Buffer.from(x, 'base64'))
  return timingSafeEqual(await scryptAsync(pw.normalize('NFKC'), salt, 32, COST), hash) && stored !== null
}

export const passwordRule = z.string().min(10, 'The password needs at least 10 characters.').max(200)
export const nameRule = z.string().trim().min(1, 'Enter a name.').max(60)
export const usernameRule = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{1,31}$/, 'Use 2 to 32 letters, digits, dots, dashes or underscores.')

export const can = {
  add: (u: User) => u.role === 'admin' || u.canAdd,
  edit: (u: User) => u.role === 'admin' || u.canEdit,
  download: (u: User) => u.role === 'admin' || u.canDownload,
}
export const publicUser = (u: User) => ({
  id: u.id, username: u.username, name: u.name, role: u.role, crossfade: u.crossfade, autoplay: u.autoplay, mustChangePassword: u.mustChangePassword,
  canAdd: can.add(u), canEdit: can.edit(u), canDownload: can.download(u),
})

function startSession(req: FastifyRequest, reply: FastifyReply, userId: number, keep = true) {
  const t = token()
  const expiresAt = Date.now() + (keep ? 90 : 1) * DAY
  db.insert(sessions).values({ tokenHash: sha(t), userId, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300), expiresAt }).run()
  run('UPDATE users SET last_active_at = ? WHERE id = ?', Date.now(), userId)
  reply.setCookie(COOKIE, t, { path: '/', httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https', ...(keep ? { expires: new Date(expiresAt) } : {}) })
}

export function createInvite(userId: number, kind: 'join' | 'reset') {
  const t = token()
  tx(() => {
    db.delete(invites).where(eq(invites.userId, userId)).run()
    db.insert(invites).values({ tokenHash: sha(t), userId, kind, expiresAt: Date.now() + 7 * DAY }).run()
  })
  return `/${kind}/${t}`
}

const needsSetup = () => !one('SELECT 1 FROM users LIMIT 1')
const strict = { rateLimit: { max: 10, timeWindow: '1 minute' } }

export function authHook(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return
    // SameSite=Lax cookies plus this check stop other sites from sending changes on someone's behalf.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Cross-site request refused.')
    const t = req.cookies[COOKIE]
    if (t) {
      const now = Date.now()
      const row = db.select().from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(eq(sessions.tokenHash, sha(t))).get()
      if (row && row.sessions.expiresAt > now && !row.users.disabled) {
        req.user = row.users
        req.sessionId = row.sessions.id
        if (now - row.sessions.lastSeenAt > 60_000) {
          run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', now, req.sessionId)
          run('UPDATE users SET last_active_at = ? WHERE id = ?', now, req.user.id)
        }
      }
    }
    const c = req.routeOptions.config
    if (c.public) return
    if (!req.user) fail(401, 'Sign in first.')
    if (c.admin && req.user.role !== 'admin') fail(403, 'Only an administrator can do this.')
  })
}

export async function authRoutes(app: FastifyInstance) {
  const open = { config: { public: true } }
  const guarded = { config: { public: true, ...strict } }

  app.get('/api/bootstrap', open, async (req) => ({
    needsSetup: needsSetup(), serverName: getSettings().serverName, user: req.user ? publicUser(req.user) : null,
    ...(needsSetup() ? { musicDir: config.musicDir } : {}),
  }))

  app.post('/api/setup', guarded, async (req, reply) => {
    if (!needsSetup()) fail(409, 'This server is already set up.')
    const b = parse(z.object({
      name: nameRule, username: usernameRule, password: passwordRule, folder: z.string().trim().default(''),
      watch: z.boolean().default(true), analyse: z.boolean().default(true), lyrics: z.boolean().default(false),
    }), req.body)
    if (b.folder && !existsSync(b.folder)) fail(400, `The server cannot find the folder ${b.folder}.`)
    const passwordHash = await hashPassword(b.password)
    const user = tx(() => {
      if (!needsSetup()) return fail(409, 'This server is already set up.')
      saveSettings({ watch: b.watch, analyse: b.analyse, lyrics: b.lyrics })
      return db.insert(users).values({ name: b.name, username: b.username, passwordHash, role: 'admin' }).returning().get()
    })
    if (b.folder) addFolder(b.folder)
    startSession(req, reply, user.id)
    return publicUser(user)
  })

  app.post('/api/setup/folder', guarded, async (req) => {
    if (!needsSetup()) fail(409, 'This server is already set up.')
    const { folder } = parse(z.object({ folder: z.string().trim().min(1) }), req.body)
    return { exists: existsSync(folder) }
  })

  app.post('/api/login', guarded, async (req, reply) => {
    const b = parse(z.object({ username: z.string().trim().toLowerCase().max(64), password: z.string().max(200), keep: z.boolean().default(true) }), req.body)
    const user = db.select().from(users).where(eq(users.username, b.username)).get()
    if (!(await checkPassword(b.password, user?.passwordHash ?? null)) || !user) return fail(401, 'Wrong username or password.')
    if (user.disabled) fail(403, 'This account is disabled. Ask your administrator.')
    startSession(req, reply, user.id, b.keep)
    return publicUser(user)
  })

  app.post('/api/logout', open, async (req, reply) => {
    if (req.sessionId) db.delete(sessions).where(eq(sessions.id, req.sessionId)).run()
    reply.clearCookie(COOKIE, { path: '/' })
    return { ok: true }
  })

  const invite = (t: string) => {
    const row = db.select().from(invites).innerJoin(users, eq(users.id, invites.userId)).where(eq(invites.tokenHash, sha(t))).get()
    return row && row.invites.expiresAt > Date.now() && !row.users.disabled ? row : fail(404, 'This link has expired. Ask your administrator for a new one.')
  }
  app.get('/api/invites/:token', guarded, async (req) => {
    const r = invite((req.params as { token: string }).token)
    return { kind: r.invites.kind, name: r.users.name, username: r.users.username, serverName: getSettings().serverName }
  })
  app.post('/api/invites/:token', guarded, async (req, reply) => {
    const { password } = parse(z.object({ password: passwordRule }), req.body)
    const r = invite((req.params as { token: string }).token)
    const passwordHash = await hashPassword(password)
    tx(() => {
      if (!db.delete(invites).where(eq(invites.tokenHash, r.invites.tokenHash)).run().changes) fail(404, 'This link was already used.')
      db.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, r.users.id)).run()
      db.delete(sessions).where(eq(sessions.userId, r.users.id)).run()
    })
    startSession(req, reply, r.users.id)
    return publicUser(r.users)
  })

  app.patch('/api/me', async (req) => {
    const b = parse(z.object({ name: nameRule, username: usernameRule, crossfade: z.union([z.literal(0), z.literal(3), z.literal(6)]), autoplay: z.boolean() }).partial(), req.body)
    if (b.username && db.select().from(users).where(and(eq(users.username, b.username), ne(users.id, req.user.id))).get()) fail(409, 'That username is taken.')
    return publicUser(Object.keys(b).length ? db.update(users).set(b).where(eq(users.id, req.user.id)).returning().get() : req.user)
  })
  app.post('/api/me/password', { config: strict }, async (req) => {
    const b = parse(z.object({ current: z.string(), password: passwordRule }), req.body)
    if (!(await checkPassword(b.current, req.user.passwordHash))) fail(400, 'The current password is wrong.')
    const passwordHash = await hashPassword(b.password)
    db.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, req.user.id)).run()
    db.delete(sessions).where(and(eq(sessions.userId, req.user.id), ne(sessions.id, req.sessionId))).run()
    return { ok: true }
  })
  app.get('/api/me/sessions', async (req) =>
    db.select({ id: sessions.id, userAgent: sessions.userAgent, lastSeenAt: sessions.lastSeenAt, expiresAt: sessions.expiresAt }).from(sessions).where(eq(sessions.userId, req.user.id)).all()
      .filter((s) => s.expiresAt > Date.now()).map((s) => ({ ...s, current: s.id === req.sessionId })).sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt))
  app.delete('/api/me/sessions/:id', async (req) => {
    db.delete(sessions).where(and(eq(sessions.id, idOf(req)), eq(sessions.userId, req.user.id))).run()
    return { ok: true }
  })
}
