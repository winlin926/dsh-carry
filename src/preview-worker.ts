import { PREVIEW_WORKER_PATH, unifiedWorkerScript } from './pwa-paths.js'

export { PREVIEW_WORKER_PATH }

export function previewWorkerScript(): string {
  return unifiedWorkerScript()
}
