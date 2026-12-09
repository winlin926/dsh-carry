import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const MAX_RENAME_ATTEMPTS = 6

export interface AtomicWriteOptions {
  mode?: number
}

function isTransientRenameError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' && TRANSIENT_RENAME_CODES.has(code)
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4)
  Atomics.wait(new Int32Array(sab), 0, 0, ms)
}

function sleepAsync(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Atomically write a file by writing to a sibling temp file and renaming into place,
 * with transient-error backoff for Windows AV/indexer file locking.
 */
export function writeFileAtomicSync(
  file: string,
  content: string | Uint8Array,
  options: AtomicWriteOptions = {},
): void {
  const mode = options.mode ?? 0o600
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, content, { mode })
    let lastError: unknown
    for (let attempt = 0; attempt < MAX_RENAME_ATTEMPTS; attempt += 1) {
      try {
        renameSync(temporary, file)
        lastError = undefined
        break
      } catch (error) {
        lastError = error
        if (!isTransientRenameError(error) || attempt === MAX_RENAME_ATTEMPTS - 1) throw error
        sleepSync(15 * (attempt + 1))
      }
    }
    if (lastError) throw lastError
    try {
      chmodSync(file, mode)
    } catch {
      /* chmod may be a no-op or unsupported on some filesystems */
    }
  } catch (error) {
    try {
      rmSync(temporary, { force: true })
    } catch {
      /* ignore cleanup error */
    }
    throw error
  }
}

/**
 * Asynchronous atomic file write with sibling temp file + Windows transient rename retries.
 */
export async function writeFileAtomic(
  file: string,
  content: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const mode = options.mode ?? 0o600
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, content, { mode })
    for (let attempt = 0; attempt < MAX_RENAME_ATTEMPTS; attempt += 1) {
      try {
        await rename(temporary, file)
        break
      } catch (error) {
        if (!isTransientRenameError(error) || attempt === MAX_RENAME_ATTEMPTS - 1) throw error
        await sleepAsync(15 * (attempt + 1))
      }
    }
    await chmod(file, mode).catch(() => undefined)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}
