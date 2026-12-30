import { analyseAll, stopHelpers } from './analysis.ts'
import { buildApp } from './app.ts'
import { config, dataDir, ensureDirs, VERSION } from './config.ts'
import { openDb, run, sqlite } from './db.ts'
import { refreshWatcher, scan, stopWatcher, uploadFolder } from './library.ts'
import { backupIfDue } from './server-admin.ts'
import { checkIfDue } from './updates.ts'
import { resumeUploads } from './uploads.ts'

ensureDirs()
openDb()
const app = await buildApp(true)
await app.listen({ host: config.host, port: config.port })
console.log(`StreamGenius ${VERSION} is running on port ${config.port}. Data: ${dataDir}`)

uploadFolder()
refreshWatcher()
resumeUploads()
void scan()
void checkIfDue()
const hourly = () => {
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now())
  run('DELETE FROM invites WHERE expires_at < ?', Date.now())
  backupIfDue().catch((e) => console.error('Backup failed:', e.message))
  void checkIfDue()
  void scan().then(() => analyseAll())
}
setTimeout(hourly, 60_000)
setInterval(hourly, 3_600_000)

let closing = false
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, async () => {
  if (closing) process.exit(1)
  closing = true
  setTimeout(() => process.exit(0), 5000).unref()
  await stopWatcher(); await stopHelpers(); await app.close(); sqlite.close(); process.exit(0)
})
