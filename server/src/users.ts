import type { FastifyInstance } from 'fastify'
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { createInvite, hashPassword, nameRule, passwordRule, usernameRule, type User } from './auth.ts'
import { all, db, one } from './db.ts'
import { fail, idOf, parse } from './http.ts'
import { sessions, users } from './schema.ts'

const fields = z.object({
  name: nameRule, username: usernameRule, role: z.enum(['admin', 'listener']),
  canAdd: z.boolean(), canEdit: z.boolean(), canDownload: z.boolean(),
})
const find = (id: number): User => db.select().from(users).where(eq(users.id, id)).get() ?? fail(404, 'That account does not exist.')
const free = (username: string, id = 0) => {
  if (db.select().from(users).where(and(eq(users.username, username), ne(users.id, id))).get()) fail(409, 'That username is taken.')
}
const keepOneAdmin = (u: User) => {
  if (u.role === 'admin' && !u.disabled && !one("SELECT 1 FROM users WHERE role = 'admin' AND disabled = 0 AND password_hash IS NOT NULL AND id <> ?", u.id))
    fail(409, 'This is the only administrator. Make someone else one first.')
}

export async function userRoutes(app: FastifyInstance) {
  const admin = { config: { admin: true } }
  app.get('/api/users', admin, async () => all(`SELECT id, username, name, role, can_add canAdd, can_edit canEdit, can_download canDownload, disabled,
    last_active_at lastActiveAt, password_hash IS NULL invited FROM users ORDER BY created_at, id`)
    .map((u: any) => ({ ...u, canAdd: !!u.canAdd, canEdit: !!u.canEdit, canDownload: !!u.canDownload, disabled: !!u.disabled, invited: !!u.invited })))

  app.post('/api/users', admin, async (req) => {
    const b = parse(fields.extend({ password: passwordRule.optional() }), req.body)
    free(b.username)
    const { password, ...rest } = b
    const passwordHash = password ? await hashPassword(password) : null
    free(b.username)
    const u = db.insert(users).values({ ...rest, passwordHash, mustChangePassword: !!password }).returning().get()
    return { id: u.id, link: password ? null : createInvite(u.id, 'join') }
  })

  app.patch('/api/users/:id', admin, async (req) => {
    const u = find(idOf(req))
    const b = parse(fields.extend({ disabled: z.boolean() }).partial(), req.body)
    if (b.username) free(b.username, u.id)
    if ((b.role && b.role !== 'admin') || b.disabled) keepOneAdmin(u)
    if (Object.keys(b).length) db.update(users).set(b).where(eq(users.id, u.id)).run()
    if (b.disabled) db.delete(sessions).where(eq(sessions.userId, u.id)).run()
    return { ok: true }
  })

  app.post('/api/users/:id/reset', admin, async (req) => {
    const u = find(idOf(req))
    db.delete(sessions).where(and(eq(sessions.userId, u.id), ne(sessions.id, req.sessionId))).run()
    return { link: createInvite(u.id, u.passwordHash ? 'reset' : 'join') }
  })

  app.delete('/api/users/:id', admin, async (req) => {
    const u = find(idOf(req))
    keepOneAdmin(u)
    db.delete(users).where(eq(users.id, u.id)).run()
    return { ok: true }
  })
}
