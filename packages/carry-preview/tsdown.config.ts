import type { UserConfig } from 'tsdown'

const overlay: UserConfig = {
  entry: { overlay: 'src/overlay/index.ts' },
  outDir: 'dist',
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  clean: false,
  dts: false,
  fixedExtension: false,
  deps: { onlyBundle: false },
  outputOptions: { entryFileNames: 'overlay.js', codeSplitting: false },
}

export default [overlay]
