// A linked desktop Host can start in the middle of a rebuild. Keep each
// live entry readable until its complete replacement is on the same volume.
import { renameSync, statSync } from 'node:fs'

const entries = ['boot.js', 'client.js', 'index.js']
for (const entry of entries) {
  if (!statSync(`lib/.stage/${entry}`).size) throw new Error(`Empty build output: ${entry}`)
}
for (const entry of entries) renameSync(`lib/.stage/${entry}`, `lib/${entry}`)
