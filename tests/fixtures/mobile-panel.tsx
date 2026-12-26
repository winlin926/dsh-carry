import { vi } from 'vitest'
import { render } from '@testing-library/react'
import { MobileControlCenter, type MobileControlCenterProps } from '../../src/client/components/MobileControlCenter.js'
import type { DshCarryNativeBridge } from '../../src/shared/native-bridge.js'
import { makeMobileStatus } from './panel-status.js'
import { en } from './panel.js'

export function mobile(options: Partial<MobileControlCenterProps> = {}) {
  const command = vi.fn(async () => true)
  const props: MobileControlCenterProps = {
    state: makeMobileStatus(),
    remote: { phase: 'connected', route: 'direct' },
    disabled: false,
    workingAction: '',
    feedback: null,
    connectionState: 'ready',
    connectionLabel: 'Connected',
    copy: vi.fn(),
    act: command,
    locale: en,
    ...options,
  }
  const view = render(<MobileControlCenter {...props} />)
  return {
    command,
    ...view,
    update: (next: Partial<MobileControlCenterProps>) => view.rerender(<MobileControlCenter {...props} {...next} />),
  }
}

export function native(overrides: Partial<DshCarryNativeBridge> = {}) {
  const bridge: DshCarryNativeBridge = {
    getBridgeVersion: () => 1,
    getPlatform: () => 'android',
    getAppVersion: () => '',
    setKeepScreenOn: () => true,
    ...overrides,
  }
  vi.stubGlobal('dshCarryNative', bridge)
}
