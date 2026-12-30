import { beforeAll, expect, test } from 'vitest'
import { PASSWORD, sandbox, setup, start } from './helper.ts'

sandbox()
let as: Awaited<ReturnType<typeof start>>['as'], admin: ReturnType<typeof as>
const listener = { name: 'Bo', username: 'bo', role: 'listener', canAdd: false, canEdit: false, canDownload: false }
beforeAll(async () => { ({ as } = await start()); admin = await setup(as) })

test('setup works once, and everything else needs a sign-in', async () => {
  expect((await as()('POST', '/api/setup', { name: 'X', username: 'xx', password: PASSWORD })).status).toBe(409)
  for (const url of ['/api/albums', '/api/users', '/api/server', '/api/uploads', '/api/tracks/1/stream', '/api/settings', '/api/backups/x']) expect((await as()('GET', url)).status, url).toBe(401)
  expect((await admin('GET', '/api/users')).json).toHaveLength(1)
})

test('an invited person sets a password, and the link works once', async () => {
  const { json } = await admin('POST', '/api/users', listener)
  const token = json.link.split('/').pop()
  expect((await as()('POST', '/api/login', { username: 'bo', password: '' })).status).toBe(401)
  expect((await as()('GET', `/api/invites/${token}`)).json).toMatchObject({ kind: 'join', username: 'bo' })
  expect((await as()('POST', `/api/invites/${token}`, { password: 'short' })).status).toBe(400)
  const joined = await as()('POST', `/api/invites/${token}`, { password: 'another long one' })
  expect(joined.status).toBe(200)
  expect((await as()('POST', `/api/invites/${token}`, { password: 'another long one' })).status).toBe(404)
  const bo = as(joined.cookie)
  expect((await bo('GET', '/api/albums')).status).toBe(200)
  for (const [m, url] of [['GET', '/api/users'], ['GET', '/api/server'], ['GET', '/api/settings'], ['POST', '/api/backups'], ['GET', '/api/uploads'], ['DELETE', '/api/tracks/1']]) expect((await bo(m, url)).status, url).toBe(403)
})

test('usernames are unique and the only administrator cannot be lost', async () => {
  expect((await admin('POST', '/api/users', { ...listener, username: 'BO' })).status).toBe(409)
  const me = (await admin('GET', '/api/users')).json[0]
  expect((await admin('DELETE', `/api/users/${me.id}`)).status).toBe(409)
  expect((await admin('PATCH', `/api/users/${me.id}`, { role: 'listener' })).status).toBe(409)
  expect((await admin('PATCH', `/api/users/${me.id}`, { disabled: true })).status).toBe(409)
  // Someone who has not accepted the invite yet cannot take over.
  await admin('POST', '/api/users', { ...listener, username: 'cy', role: 'admin' })
  expect((await admin('DELETE', `/api/users/${me.id}`)).status).toBe(409)
})

test('disabling an account signs it out, and playlists stay private', async () => {
  const bo = as((await as()('POST', '/api/login', { username: 'bo', password: 'another long one' })).cookie)
  const id = (await bo('POST', '/api/playlists', { name: 'Mine' })).json.id
  expect((await admin('GET', `/api/playlists/${id}`)).status).toBe(404)
  expect((await admin('DELETE', `/api/playlists/${id}`)).status).toBe(404)
  const user = (await admin('GET', '/api/users')).json.find((u: any) => u.username === 'bo')
  await admin('PATCH', `/api/users/${user.id}`, { disabled: true })
  expect((await bo('GET', '/api/playlists')).status).toBe(401)
  expect((await as()('POST', '/api/login', { username: 'bo', password: 'another long one' })).status).toBe(403)
})

test('changing the password signs out other devices', async () => {
  const other = as((await as()('POST', '/api/login', { username: 'ada', password: PASSWORD })).cookie)
  expect((await admin('POST', '/api/me/password', { current: 'wrong', password: 'brand new password' })).status).toBe(400)
  expect((await admin('POST', '/api/me/password', { current: PASSWORD, password: 'brand new password' })).status).toBe(200)
  expect((await other('GET', '/api/albums')).status).toBe(401)
  expect((await admin('GET', '/api/albums')).status).toBe(200)
})

test('requests from other sites are refused', async () => {
  expect((await admin('POST', '/api/playlists', { name: 'x' }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
})

test('password guessing is slowed down', async () => {
  const codes: number[] = []
  for (let i = 0; i < 12; i++) codes.push((await as()('POST', '/api/login', { username: 'ada', password: 'nope' })).status)
  expect(codes).toContain(429)
})
