import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { AckRecord, EventRecord, FeedbackRecord, SessionRecord, StateFile } from './types.js'

const MAX_BYTES = 512 * 1024
const KEEP_LINES = 200

export const STATE_DIR_NAME = '.carry-preview'

/** Append-only event log plus the run state the MCP process reads. */
export class Store {
  readonly eventsPath: string
  readonly statePath: string

  constructor(readonly dir: string) {
    this.eventsPath = join(dir, 'events.jsonl')
    this.statePath = join(dir, 'state.json')
    mkdirSync(dir, { recursive: true })
    const ignore = join(dir, '.gitignore')
    // The log lives inside the user's project; keep it out of their commits without touching their .gitignore.
    if (!existsSync(ignore)) writeFileSync(ignore, '*\n')
  }

  append(record: EventRecord): void {
    appendFileSync(this.eventsPath, JSON.stringify(record) + '\n')
    this.rotate()
  }

  writeState(state: StateFile): void {
    writeFileSync(this.statePath, JSON.stringify(state))
  }

  readState(): StateFile | undefined {
    try {
      return JSON.parse(readFileSync(this.statePath, 'utf8')) as StateFile
    } catch {
      return undefined
    }
  }

  /** Every parseable line; a torn write from a crash is skipped instead of failing the read. */
  readAll(): EventRecord[] {
    if (!existsSync(this.eventsPath)) return []
    const records: EventRecord[] = []
    for (const line of readFileSync(this.eventsPath, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        records.push(JSON.parse(line) as EventRecord)
      } catch {
        continue
      }
    }
    return records
  }

  feedback(): { items: FeedbackRecord[]; resolved: Set<string> } {
    const items: FeedbackRecord[] = []
    const resolved = new Set<string>()
    for (const record of this.readAll()) {
      if (record.type === 'feedback') items.push(record)
      else if (record.type === 'ack') resolved.add(record.id)
    }
    return { items, resolved }
  }

  ack(id: string): void {
    this.append({ type: 'ack', id, at: Date.now(), by: 'mcp' } satisfies AckRecord)
  }

  session(record: Omit<SessionRecord, 'type' | 'at'>): void {
    this.append({ type: 'session', at: Date.now(), ...record })
  }

  private rotate(): void {
    let size = 0
    try {
      size = statSync(this.eventsPath).size
    } catch {
      return
    }
    if (size <= MAX_BYTES) return
    const lines = readFileSync(this.eventsPath, 'utf8').split('\n').filter(Boolean).slice(-KEEP_LINES)
    writeFileSync(this.eventsPath, lines.length ? lines.join('\n') + '\n' : '')
  }
}

/** Walk up from a start directory looking for a run state; CARRY_PREVIEW_DIR wins when set. */
export function findStateDir(start = process.cwd()): string | undefined {
  const explicit = process.env.CARRY_PREVIEW_DIR
  if (explicit) return explicit
  let dir = resolve(start)
  for (let depth = 0; depth < 8; depth++) {
    const candidate = join(dir, STATE_DIR_NAME)
    if (existsSync(join(candidate, 'state.json'))) return candidate
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}
