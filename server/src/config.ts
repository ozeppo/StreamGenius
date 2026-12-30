import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const env = process.env
export const VERSION = '2.0.0'
export const dataDir = resolve(env.DATA_DIR ?? './data')
export const config = {
  host: env.HOST ?? '0.0.0.0',
  port: Number(env.PORT ?? 8420),
  // Only turn this on behind a reverse proxy that sets X-Forwarded-* itself.
  trustProxy: env.TRUST_PROXY === 'true',
  // Offered as the default folder in first-time setup.
  musicDir: env.MUSIC_DIR ? resolve(env.MUSIC_DIR) : '',
  uploadDir: resolve(env.UPLOAD_DIR ?? `${dataDir}/uploads`),
  maxUploadBytes: Number(env.MAX_UPLOAD_MB ?? 1024) * 1024 * 1024,
  webDir: resolve(import.meta.dirname, '../../web/dist'),
  dbFile: `${dataDir}/streamgenius.db`,
  coverDir: `${dataDir}/covers`,
  cacheDir: `${dataDir}/cache`,
  stagingDir: `${dataDir}/staging`,
  backupDir: `${dataDir}/backups`,
  // Where the update script on the machine reports to. Unset when the app cannot start updates.
  updateDir: env.UPDATE_DIR ? resolve(env.UPDATE_DIR) : '',
  updateRequest: `${dataDir}/update-request`,
  buildFile: resolve(import.meta.dirname, '../../build.json'),
  modelDir: resolve(env.MODEL_DIR ?? `${dataDir}/models`),
}

export function ensureDirs() {
  for (const d of [dataDir, config.uploadDir, config.coverDir, config.cacheDir, config.stagingDir, config.backupDir, config.modelDir])
    mkdirSync(d, { recursive: true })
}

/** The sound model. Vectors are stored with this name, so changing it makes the library be analysed again. */
export const MODEL = env.CLAP_MODEL ?? 'Xenova/larger_clap_music_and_speech'
/** Reads the mood of lyrics in about 50 languages. The numbers in mood-weights.json only fit this model. */
export const WORDS_MODEL = env.WORDS_MODEL ?? 'Xenova/paraphrase-multilingual-mpnet-base-v2'

// The library that runs the model reports usage to Microsoft unless told not to. Set here, before any
// worker starts, because only the main thread's environment reaches native code.
env.ORT_DISABLE_TELEMETRY = '1'
