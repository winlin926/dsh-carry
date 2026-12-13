export interface FixtureRequest {
  url: string
  host?: string
  origin?: string
  cookie?: string
  encoding?: string
  upgrade?: boolean
}

export interface FixtureServer {
  ready: Promise<{ port: number }>
  requests: FixtureRequest[]
  close: () => Promise<unknown>
}

export function startDevServer(port?: number): FixtureServer
