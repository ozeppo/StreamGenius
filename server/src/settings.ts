import { z } from 'zod'
import { all, run } from './db.ts'

export const settingsSchema = z.object({
  serverName: z.string().trim().min(1).max(60),
  watch: z.boolean(),
  qualityHome: z.enum(['original', '256', '160', '96']),
  qualityAway: z.enum(['original', '256', '160', '96']),
  loudness: z.boolean(),
  cacheLimitGb: z.number().int().min(1).max(2000),
  analyse: z.boolean(),
  analysisPaused: z.boolean(),
  identify: z.boolean(),
  acoustidKey: z.string().trim().max(64),
  lyrics: z.boolean(),
  lyricMood: z.boolean(),
  backup: z.boolean(),
  updates: z.boolean(),
})
export type Settings = z.infer<typeof settingsSchema>

const defaults: Settings = {
  serverName: 'StreamGenius', watch: true, qualityHome: 'original', qualityAway: '160', loudness: true, cacheLimitGb: 20,
  analyse: true, analysisPaused: false, identify: false, acoustidKey: '', lyrics: false, lyricMood: true, backup: true, updates: true,
}

export function getSettings(): Settings {
  const s: Record<string, unknown> = { ...defaults }
  for (const r of all<{ key: string; value: string }>('SELECT key, value FROM settings')) if (r.key in defaults) s[r.key] = JSON.parse(r.value)
  return s as Settings
}
export function saveSettings(patch: Partial<Settings>) {
  for (const [k, v] of Object.entries(patch))
    if (v !== undefined) run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v))
}
