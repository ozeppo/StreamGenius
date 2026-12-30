export interface Track {
  id: number; title: string; artist: string; artistId: number; album: string | null; albumId: number | null; cover: string | null
  duration: number; codec: string; lossless: boolean; bpm: number | null; energy: number | null; gain: number; liked: boolean; needsInfo: boolean
  year: number | null; trackNo: number | null; entryId?: number
}
export interface Album { id: number; title: string; artist: string; artistId: number; cover: string | null; year: number | null; tracks: number }
export interface Me { id: number; username: string; name: string; role: 'admin' | 'listener'; crossfade: 0 | 3 | 6; autoplay: boolean; mustChangePassword: boolean; canAdd: boolean; canEdit: boolean; canDownload: boolean }

export class ApiError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status } }
export const onSignedOut = { run: () => {} }

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api${url}`, { method, ...(body === undefined ? {} : body instanceof FormData ? { body } : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })
  } catch { throw new ApiError(0, 'The server is not answering. Check your connection.') }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null
  if (r.ok) return data
  if (r.status === 401 && url !== '/login') onSignedOut.run()
  throw new ApiError(r.status, data?.error ?? 'The server is not answering properly. Try again in a moment.')
}
export const get = <T = any>(url: string) => api<T>('GET', url)
export const post = <T = any>(url: string, body?: unknown) => api<T>('POST', url, body)

export const clock = (s: number) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${p}` : `${m}:${p}` }
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
export const lasts = (s: number) => { const m = Math.round(s / 60); return m < 60 ? plural(Math.max(1, m), 'minute') : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}` }
export const bytes = (n: number) => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1000 && i < 4) { n /= 1000; i++ } return `${n < 10 && i > 1 ? n.toFixed(1) : Math.round(n)} ${u[i]}` }
export function ago(t: number | null) {
  if (!t) return 'Never'
  const m = (Date.now() - t) / 60_000
  if (m < 5) return 'Now'
  if (m < 60) return `${Math.round(m)} minutes ago`
  if (m < 1440) return plural(Math.round(m / 60), 'hour') + ' ago'
  return m < 2880 ? 'Yesterday' : `${Math.floor(m / 1440)} days ago`
}
export function device(ua: string) {
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const o = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'an unknown device'
  return `${b} on ${o}`
}
export const initials = (n: string) => n.trim().split(/\s+/).map((w) => [...w][0]).slice(0, 2).join('').toUpperCase()
export const tint = (id: number) => ['#2D5B47', '#6B4A2E', '#34506B', '#63405A', '#4A5A3A', '#3F5560'][id % 6]
