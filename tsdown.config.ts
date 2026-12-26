import { inlineAssets } from './scripts/inline-assets.mjs'
import type { UserConfig } from 'tsdown'

export const bootConfig: UserConfig = {
  entry: { boot: 'src/boot/entry.ts' },
  outDir: 'lib',
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  plugins: [inlineAssets],
  clean: false,
  dts: false,
  fixedExtension: false,
  globalName: '__dshBootBundle',
  deps: { onlyBundle: false },
  outputOptions: { entryFileNames: 'boot.js', codeSplitting: false },
}

const host: UserConfig = {
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: 'esm',
  platform: 'node',
  define: { 'process.env.DSH_CARRY_STATS_ORIGIN': JSON.stringify(process.env.DSH_CARRY_STATS_ORIGIN || '') },
  target: 'es2024',
  plugins: [inlineAssets],
  clean: false,
  dts: false,
  fixedExtension: false,
  deps: {
    neverBundle: ['@deepseek-ai/cordis', '@deepseek-ai/schemastery', '@deepseek-ai/dsh-host-webserver', 'ws', 'undici'],
    onlyBundle: false,
  },
}

const client: UserConfig = {
  entry: { client: 'lib/types/client/index.js' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  plugins: [inlineAssets],
  clean: false,
  dts: false,
  fixedExtension: false,
  // qrcode is used by the Android download dialog; bundle its browser build so the Web client does not need a host module factory.
  deps: { neverBundle: ['react', 'react/jsx-runtime'], alwaysBundle: ['qrcode'], onlyBundle: false },
  alias: { qrcode: 'qrcode/lib/browser.js' },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: 'window.__ModuleLoader__.load({ id: "@winlin926/dsh-carry", factory: (require) => {',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    footer: 'return module.exports; } });',
  },
}

export default [host, client, bootConfig]
