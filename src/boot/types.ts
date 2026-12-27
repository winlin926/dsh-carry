/** The direct line is offered per boot: its signaling route, and which line this phone prefers. */
export interface BootDirect {
  signal: string
  preference: 'lan' | 'public'
}

export interface BootContext {
  fingerprint?: string
  direct?: BootDirect
  entry?: 'lan' | 'public'
  version?: string
}

export type SayFn = (zh: string, en: string) => string
