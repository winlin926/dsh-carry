import { build } from 'tsdown'
import type { TestProject } from 'vitest/node'
import { bootConfig } from '../tsdown.config.js'

declare module 'vitest' {
  interface ProvidedContext {
    bootBundle: string
  }
}

export default async function setup(project: TestProject): Promise<void> {
  // A linked desktop plugin may be serving lib/boot.js during this run.
  const bundles = await build({ ...bootConfig, config: false, logLevel: 'silent', write: false, clean: false })
  const entry = bundles.flatMap((bundle) => bundle.chunks).find((chunk) => chunk.fileName === 'boot.js')
  if (entry?.type !== 'chunk' || !entry.code) throw new Error('Missing test boot bundle')
  project.provide('bootBundle', entry.code)
}
