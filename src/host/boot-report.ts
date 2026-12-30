import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '../shared/atomic-file.js'

/** One JSON line per remote boot report; the oldest lines drop once the file passes 256 KB. */
const BOOT_REPORT_LIMIT = 256 * 1024
const writeQueues = new Map<string, Promise<void>>()

function redactText(value: string): string {
  return value
    .replace(/https?:\/\/[^\s]+/gi, (raw) => {
      try {
        const url = new URL(raw)
        return url.origin + url.pathname
      } catch {
        return '[URL]'
      }
    })
    .replace(/(\/rc\/(?:workspace-preview|app-download)\/)[^\s?#]*/gi, '$1[redacted]')
    .replace(/(?:#|\?)\S+/g, '[redacted]')
    .replace(/\bbearer\s+[^\s,;]+/gi, '[redacted]')
    .replace(/\b(?:cookie|authorization)\s*[:=].*/gi, '[redacted]')
    .replace(
      /\b(?:dsh_rc(?:_https?_\d+)?|dsh_session|token|pair|ticket|key|pin|password)\s*[:=]\s*[^\s,;]+/gi,
      '[redacted]',
    )
}

function redactBootReport(report: Record<string, unknown>): Record<string, unknown> {
  const text = (value: unknown, limit: number) =>
    typeof value === 'string' ? redactText(value).slice(0, limit) : undefined
  const address = (origin: unknown, path: unknown, rev?: unknown) => {
    try {
      const url = new URL(String(path ?? '/'), String(origin))
      if (!['http:', 'https:'].includes(url.protocol)) return {}
      return {
        origin: url.origin,
        path: redactText(url.pathname).slice(0, 3000),
        ...(typeof rev === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(rev) ? { rev } : {}),
      }
    } catch {
      return {}
    }
  }
  const number = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined
  const errors = Array.isArray(report.errors)
    ? report.errors
        .slice(0, 6)
        .filter((value): value is string => typeof value === 'string')
        .map((value) => redactText(value).slice(0, 400))
    : []
  return {
    ...address(report.origin, report.path),
    viewport: text(report.viewport, 60),
    ua: text(report.ua, 300),
    phase: text(report.phase, 32),
    result: text(report.result, 32),
    durationMs: number(report.durationMs),
    completedResources: number(report.completedResources),
    mounted: report.mounted === true,
    errors,
    resources: Array.isArray(report.resources)
      ? report.resources.slice(0, 12).flatMap((value) => {
          if (!value || typeof value !== 'object') return []
          const resource = value as Record<string, unknown>
          return [
            {
              ...address(resource.origin, resource.path, resource.rev),
              result: text(resource.result, 20),
              durationMs: number(resource.durationMs),
            },
          ]
        })
      : [],
  }
}

function truncateBootReports(previous: string): string {
  if (previous.length <= BOOT_REPORT_LIMIT) return previous
  const tailStart = previous.length - Math.floor(BOOT_REPORT_LIMIT / 2)
  const newline = previous.indexOf('\n', tailStart)
  return newline === -1 ? previous.slice(tailStart) : previous.slice(newline + 1)
}

export function appendBootReport(
  file: string,
  report: Record<string, unknown>,
  device: { id: string; name: string } | undefined,
): Promise<void> {
  const line = `${JSON.stringify({ time: new Date().toISOString(), device: device && { id: device.id, name: redactText(device.name) }, ...redactBootReport(report) })}\n`
  const previousQueue = writeQueues.get(file) ?? Promise.resolve()
  const next = previousQueue
    .catch(() => undefined)
    .then(async () => {
      let previous = ''
      try {
        previous = await readFile(file, 'utf8')
      } catch {
        /* the first report creates the file */
      }
      const kept = truncateBootReports(previous)
      await writeFileAtomic(file, kept + line, { mode: 0o600 })
    })
  const tracked = next
    .catch(() => undefined)
    .finally(() => {
      if (writeQueues.get(file) === tracked) writeQueues.delete(file)
    })
  writeQueues.set(file, tracked)
  return next
}
