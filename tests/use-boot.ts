import { inject, vi } from 'vitest'

vi.mock('../src/boot-bundle.js', () => ({ readBootBundle: () => inject('bootBundle') }))
