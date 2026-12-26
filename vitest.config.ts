import { inlineAssets } from './scripts/inline-assets.mjs'
import { defineConfig } from 'vitest/config'

// The public entry is a fixed port in production; tests use their own so a running DSH
// (which may hold the real port) does not make the suite fail.
// The Host names the profile; a suite that runs on a machine with DSH_PROFILE set must still
// get the fixture directory the tests write to, so the profile is pinned here too.
export default defineConfig({
  plugins: [{ ...inlineAssets, enforce: 'pre' }],
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    globalSetup: ['./tests/setup-boot.ts'],
    setupFiles: ['./tests/use-boot.ts'],
    testTimeout: 15000,
    env: { DSH_RC_PUBLIC_PORT: '45871', DSH_PROFILE: 'default' },
  },
})
