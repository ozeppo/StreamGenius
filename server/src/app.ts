import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify from 'fastify'
import { existsSync } from 'node:fs'
import { aiRoutes } from './ai.ts'
import { authHook, authRoutes } from './auth.ts'
import { catalogRoutes } from './catalog.ts'
import { config } from './config.ts'
import { idOf } from './http.ts'
import { identifyRoutes } from './identify.ts'
import { tracksByIds } from './library.ts'
import { lyricsFor } from './online.ts'
import { adminRoutes, recent } from './server-admin.ts'
import { getSettings } from './settings.ts'
import { streamRoutes } from './stream.ts'
import { updateRoutes } from './updates.ts'
import { uploadRoutes } from './uploads.ts'
import { userRoutes } from './users.ts'

const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"

export async function buildApp(log = false) {
  const app = Fastify({ logger: log ? { level: process.env.LOG_LEVEL ?? 'warn' } : false, trustProxy: config.trustProxy, bodyLimit: 1024 * 1024 })
  app.setErrorHandler((e: Error & { status?: number; statusCode?: number }, req, reply) => {
    const status = e.status ?? e.statusCode ?? 500
    if (status >= 500) { req.log.error(e); if (!log) console.error(e) }
    void reply.code(status).type('application/json').send({ error: status >= 500 ? 'Something went wrong on the server. The log has the details.' : status === 429 ? 'Too many attempts. Wait a minute and try again.' : e.message })
  })
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'same-origin').header('content-security-policy', CSP)
    if (req.url.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
  })
  await app.register(cookie)
  await app.register(multipart)
  await app.register(rateLimit, { global: false })
  authHook(app)

  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }))
  for (const r of [authRoutes, userRoutes, catalogRoutes, streamRoutes, aiRoutes, uploadRoutes, identifyRoutes, updateRoutes, adminRoutes]) await app.register(r)
  app.get('/api/tracks/:id/lyrics', async (req) => ({ lyrics: await lyricsFor(idOf(req)), searching: getSettings().lyrics }))
  app.get('/api/history', async (req) => tracksByIds(req.user.id, recent(req.user.id)))
  app.get('/api/player', async () => ({ loudness: getSettings().loudness }))

  if (existsSync(config.webDir)) await app.register(fastifyStatic, { root: config.webDir, wildcard: false, setHeaders: (res, path) => { res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache') } })
  app.setNotFoundHandler({}, (req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/assets/') && existsSync(config.webDir)) return reply.header('cache-control', 'no-cache').sendFile('index.html')
    return reply.code(404).send({ error: 'Not found.' })
  })
  return app
}
