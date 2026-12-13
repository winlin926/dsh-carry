/** Records appended to .carry-preview/events.jsonl, one JSON per line. */

export interface TargetInfo {
  selector: string
  tag: string
  id?: string
  classes: string[]
  text: string
  /** Element markup with input values stripped, capped at 400 chars. */
  outerHTML: string
}

export interface RectInfo {
  x: number
  y: number
  w: number
  h: number
}

export interface ViewportInfo {
  w: number
  h: number
  dpr: number
  /** env(safe-area-inset-*) in CSS px; all zero unless the page opts into viewport-fit=cover. */
  safeArea: { t: number; r: number; b: number; l: number }
  viewportFit: boolean
  /** window.visualViewport, so an AI can tell when the soft keyboard shrinks the visible area. */
  visual?: { w: number; h: number; offsetTop: number; scale: number }
}

export interface ConsoleEntry {
  level: string
  text: string
  at: number
}

export interface NetworkEntry {
  method: string
  url: string
  status: number
  ok: boolean
  ms: number
}

export interface FeedbackRecord {
  type: 'feedback'
  id: string
  at: number
  url: string
  note: string
  target: TargetInfo
  rect: RectInfo
  viewport: ViewportInfo
  console: ConsoleEntry[]
  network: NetworkEntry[]
  ua: string
}

export interface AckRecord {
  type: 'ack'
  id: string
  at: number
  by: 'mcp'
}

export interface SessionRecord {
  type: 'session'
  at: number
  cwd: string
  upstream: number
  cmd: string
}

export type EventRecord = FeedbackRecord | AckRecord | SessionRecord

/** Written once per run so the MCP process can find and authenticate the session. */
export interface StateFile {
  v: 1
  port: number
  upstream: number
  token: string
  startedAt: number
  pid: number
  urls: { local: string; lan: string[]; public?: string }
}
