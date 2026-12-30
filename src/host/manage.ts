import {
  LocalizedManageError,
  type LocalizedText,
  type ManageActionName,
  type ManageRequestContext,
  type PushSubscriptionPayload,
} from '../shared/manage-contract.js'
import type { HostController, HostControllerOptions } from './controller.js'
import { createHostDirectory, listHostDirectories } from './directory-browser.js'
import {
  handleAddPublicNode,
  handleCheckPublicNode,
  handleRemovePublicNode,
  handleSetCurrentPublicNode,
} from './public-node-actions.js'

type ManageActionSpec = ({ localOnly: LocalizedText } | { access: 'any' | 'device' | 'pairedOrLocal' }) & {
  run: (
    controller: HostController,
    input: Record<string, unknown>,
    local: boolean,
    callerDeviceId?: string,
    afterResponse?: (fn: () => void) => void,
    context?: ManageRequestContext,
  ) => Promise<unknown> | unknown
}

function parsePushSubscription(value: unknown): PushSubscriptionPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new LocalizedManageError('INVALID_INPUT', '推送订阅参数无效。', 'Invalid push subscription payload.', 400)
  }
  const row = value as Record<string, unknown>
  const keys =
    row.keys && typeof row.keys === 'object' && !Array.isArray(row.keys)
      ? (row.keys as Record<string, unknown>)
      : undefined
  if (
    typeof row.endpoint !== 'string' ||
    !row.endpoint.trim() ||
    typeof keys?.p256dh !== 'string' ||
    !keys.p256dh.trim() ||
    typeof keys?.auth !== 'string' ||
    !keys.auth.trim()
  ) {
    throw new LocalizedManageError(
      'INVALID_INPUT',
      '推送订阅缺少 endpoint 或密钥。',
      'Push subscription is missing endpoint or encryption keys.',
      400,
    )
  }
  return {
    endpoint: row.endpoint.trim(),
    keys: { p256dh: keys.p256dh.trim(), auth: keys.auth.trim() },
    ...(typeof row.approvals === 'boolean' ? { approvals: row.approvals } : {}),
    ...(typeof row.taskComplete === 'boolean' ? { taskComplete: row.taskComplete } : {}),
  }
}

const panelStatus: ManageActionSpec['run'] = (controller, input, local, callerDeviceId, _, context) =>
  !local && callerDeviceId && input.mobile === true
    ? controller.mobileStatus(callerDeviceId, input.since, context?.signal)
    : controller.status(local, callerDeviceId)

const ACTIONS = {
  status: {
    access: 'any',
    run: panelStatus,
  },
  requests: {
    access: 'any',
    run: (controller, input, local, _id, _after, context) =>
      controller.requestsStatus(local, input.since, context?.signal),
  },
  start: {
    localOnly: { zh: '远程连接只能在本机面板开启。', en: 'Remote control can only be started on the computer.' },
    run: async (controller, _input, local) => {
      if (!controller.isEnabled()) await controller.start()
      return controller.status(local)
    },
  },
  reloadLanCertificate: {
    localOnly: {
      zh: '局域网证书只能在本机面板重载。',
      en: 'LAN HTTPS certificates can only be reloaded on the computer.',
    },
    run: async (controller, _input, local) => {
      await controller.reloadLanCertificate()
      return controller.status(local)
    },
  },
  selectLanAddress: {
    localOnly: { zh: '局域网地址只能在本机面板选择。', en: 'LAN addresses can only be selected on the computer.' },
    run: (controller, input, local) => {
      controller.selectLanAddress(input.base)
      return controller.status(local)
    },
  },
  switch: {
    localOnly: { zh: '连接模式只能在本机面板切换。', en: 'Connection mode can only be switched on the computer.' },
    run: (controller, _input, local) => controller.switchMode(local),
  },
  stop: {
    localOnly: { zh: '远程连接只能在本机面板关闭。', en: 'Remote control can only be stopped on the computer.' },
    run: async (controller) => {
      await controller.stop()
      return { stopped: true }
    },
  },
  refresh: {
    localOnly: { zh: '配对二维码只能在本机面板刷新。', en: 'Pairing QR codes can only be refreshed on the computer.' },
    run: async (controller, _input, local) => {
      await controller.refresh()
      return controller.status(local)
    },
  },
  approve: {
    localOnly: { zh: '首次配对必须在本机确认。', en: 'New device pairings must be approved on the computer.' },
    run: (controller, input, local) => {
      controller.approvePairing(input)
      return controller.status(local)
    },
  },
  reject: {
    localOnly: { zh: '配对请求由本机处理。', en: 'Pairing requests must be handled on the computer.' },
    run: (controller, input, local) => {
      controller.rejectPairing(String(input.id))
      return controller.status(local)
    },
  },
  revoke: {
    localOnly: {
      zh: '撤销其他设备授权只能在本机面板执行。',
      en: 'Revoking other devices is only allowed on the computer.',
    },
    run: (controller, input) => controller.revokeDevice(String(input.id)),
  },
  rename: {
    localOnly: {
      zh: '修改其他设备名称只能在本机面板执行。',
      en: 'Renaming other devices is only allowed on the computer.',
    },
    run: (controller, input, local) => {
      controller.renameDevice(String(input.id), String(input.name ?? ''))
      return controller.status(local)
    },
  },
  revokeAll: {
    localOnly: { zh: '撤销全部设备只能在本机面板执行。', en: 'Revoking all devices is only allowed on the computer.' },
    run: (controller) => controller.revokeAllDevices(),
  },
  unpairSelf: {
    access: 'device',
    run: (controller, _input, _local, callerDeviceId, afterResponse) =>
      controller.scheduleRevoke(callerDeviceId!, afterResponse),
  },
  renameSelf: {
    access: 'device',
    run: (controller, input, local, callerDeviceId) => {
      controller.renameDevice(callerDeviceId!, String(input.name ?? ''))
      return panelStatus(controller, input, local, callerDeviceId)
    },
  },
  pushSubscribe: {
    access: 'device',
    run: (controller, input, local, callerDeviceId) => {
      controller.pushSubscribe(callerDeviceId!, parsePushSubscription(input.subscription))
      return panelStatus(controller, input, local, callerDeviceId)
    },
  },
  pushUnsubscribe: {
    access: 'device',
    run: (controller, input, local, callerDeviceId) => {
      controller.pushUnsubscribe(callerDeviceId!)
      return panelStatus(controller, input, local, callerDeviceId)
    },
  },
  pushPreferences: {
    access: 'device',
    run: (controller, input, local, callerDeviceId) => {
      controller.pushPreferences(callerDeviceId!, {
        ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
        ...(typeof input.approvals === 'boolean' ? { approvals: input.approvals } : {}),
        ...(typeof input.taskComplete === 'boolean' ? { taskComplete: input.taskComplete } : {}),
      })
      return panelStatus(controller, input, local, callerDeviceId)
    },
  },
  pushHeartbeat: {
    access: 'device',
    run: async (controller, input, _local, callerDeviceId, _after, context) => {
      const state = await controller.pushHeartbeat(
        callerDeviceId!,
        input.visible !== false,
        input.since,
        context?.signal,
      )
      return { ok: true, ...state }
    },
  },
  usage: {
    localOnly: { zh: '该操作仅限本机面板执行。', en: 'This action is only allowed on the computer.' },
    run: (controller, input, local) => {
      if (typeof input.enabled !== 'boolean')
        throw new LocalizedManageError('INVALID_INPUT', '统计设置无效。', 'Invalid usage preference.', 400)
      controller.usage.choose(input.enabled)
      return controller.status(local)
    },
  },
  keepAwake: {
    access: 'pairedOrLocal',
    run: async (controller, input, local, callerDeviceId) => {
      if (typeof input.enabled !== 'boolean') {
        throw new LocalizedManageError('INVALID_INPUT', '防休眠开关参数无效。', 'Invalid keep-awake flag.', 400)
      }
      await controller.setKeepAwake(input.enabled)
      return panelStatus(controller, input, local, callerDeviceId)
    },
  },
  androidAppInfo: {
    access: 'pairedOrLocal',
    run: (controller, _input, local, _callerDeviceId, _afterResponse, context) => {
      // LAN relay availability is a property of this caller's transport, not of the Host's outbound
      // probe. Public/relay/forwarded callers must be offered the GitHub download instead of a LAN
      // button that the prepare action will refuse.
      return controller.androidAppInfo(local || context?.lanDirect === true)
    },
  },
  androidAppPrepareLan: {
    access: 'pairedOrLocal',
    run: (controller, _input, local, _callerDeviceId, _afterResponse, context) => {
      if (!local && context?.lanDirect !== true) {
        throw new LocalizedManageError(
          'LAN_ONLY',
          '局域网高速下载仅支持已配对设备通过局域网直连调用；公网、自建服务器或经代理转发的请求不可用，请改用 GitHub 直连下载。',
          'LAN relay download is only available to paired devices connecting directly over the LAN. Public, relay, or proxied requests must use the GitHub download instead.',
          403,
        )
      }
      return controller.androidAppPrepareLan(local ? undefined : context?.origin)
    },
  },
  listHostDirectories: {
    access: 'pairedOrLocal',
    run: (_controller, input) => {
      if (input.path !== undefined && typeof input.path !== 'string') {
        throw new LocalizedManageError('INVALID_INPUT', '目录路径参数无效。', 'Invalid directory path.', 400)
      }
      return listHostDirectories(input.path)
    },
  },
  createHostDirectory: {
    access: 'pairedOrLocal',
    run: (_controller, input) => {
      if (typeof input.path !== 'string' || typeof input.name !== 'string') {
        throw new LocalizedManageError(
          'INVALID_INPUT',
          '缺少上级目录或文件夹名称。',
          'Parent path and folder name are required.',
          400,
        )
      }
      return createHostDirectory(input.path, input.name)
    },
  },
  preferences: {
    access: 'any',
    run: async (controller, input, local, callerDeviceId) => {
      await controller.updatePreferences(input, local)
      return controller.status(local, callerDeviceId)
    },
  },
  checkPublicUrl: {
    localOnly: { zh: '外网检测只能在本机面板执行。', en: 'Public URL checks can only be run on the computer.' },
    run: async (controller, input, local) => {
      const checkedPublicUrl = await controller.checkPublicUrl(
        typeof input.publicUrl === 'string' ? input.publicUrl : undefined,
      )
      return { ...(await controller.status(local)), checkedPublicUrl }
    },
  },
  quickPublicStart: {
    localOnly: {
      zh: '一键开启外网只能在本机面板执行。',
      en: 'One-click public access can only be started on the computer.',
    },
    run: async (controller, input, local) => {
      const rawProvider = input.provider
      if (rawProvider !== undefined && rawProvider !== 'tailscale' && rawProvider !== 'cloudflared') {
        throw new LocalizedManageError(
          'INVALID_INPUT',
          '不支持的外网通道类型。',
          'Unsupported public tunnel provider.',
          400,
        )
      }
      await controller.quickPublicStart(rawProvider)
      return controller.status(local)
    },
  },
  quickPublicStop: {
    localOnly: {
      zh: '一键开启外网只能在本机面板执行。',
      en: 'One-click public access can only be stopped on the computer.',
    },
    run: async (controller, input, local) => {
      await controller.quickPublicStop(input.cancel === true)
      return controller.status(local)
    },
  },
  addCustomDomain: {
    localOnly: {
      zh: '添加自定义域名只能在本机面板执行。',
      en: 'Custom public domains can only be added on the computer.',
    },
    run: async (controller, input, local) => {
      await controller.addCustomDomain(String(input.publicUrl ?? ''))
      return controller.status(local)
    },
  },
  removeCustomDomain: {
    localOnly: {
      zh: '删除自定义域名只能在本机面板执行。',
      en: 'Custom public domains can only be removed on the computer.',
    },
    run: async (controller, input, local) => {
      await controller.removeCustomDomain(String(input.publicUrl ?? ''))
      return controller.status(local)
    },
  },
  activatePublicDomain: {
    localOnly: {
      zh: '启用自定义域名只能在本机面板执行。',
      en: 'Custom public domains can only be enabled on the computer.',
    },
    run: async (controller, input, local) => {
      await controller.activatePublicDomain(String(input.publicUrl ?? ''))
      return controller.status(local)
    },
  },
  disablePublicAccess: {
    localOnly: { zh: '关闭外网访问只能在本机面板执行。', en: 'Remote access can only be disabled on the computer.' },
    run: async (controller, _input, local) => {
      await controller.disablePublicAccess()
      return controller.status(local)
    },
  },
  probeRoutes: {
    localOnly: { zh: '外网线路测速只能在本机面板执行。', en: 'Route latency checks can only be run on the computer.' },
    run: async (controller, _input, local) => {
      await controller.probeRoutes()
      return controller.status(local)
    },
  },
  certificate: {
    localOnly: { zh: '证书只能在本机面板管理。', en: 'Certificates can only be managed on the computer.' },
    run: (controller, _input, local) => {
      controller.requestCertificate()
      return controller.status(local)
    },
  },
  addPublicNode: {
    localOnly: { zh: '自建服务器只能在本机面板添加。', en: 'Public nodes can only be added on the computer.' },
    run: (controller, input) => handleAddPublicNode(controller.publicNodeDeps(), input),
  },
  checkPublicNode: {
    localOnly: { zh: '自建服务器只能在本机面板检测。', en: 'Public nodes can only be checked on the computer.' },
    run: (controller, input) => handleCheckPublicNode(controller.publicNodeDeps(), input),
  },
  confirmPublicNodeIdentity: {
    localOnly: {
      zh: '自建服务器身份必须在本机面板确认。',
      en: 'Public node identity changes must be confirmed on the computer.',
    },
    run: (controller, input) => handleCheckPublicNode(controller.publicNodeDeps(), input, true),
  },
  setCurrentPublicNode: {
    localOnly: { zh: '自建服务器只能在本机面板切换。', en: 'Public nodes can only be switched on the computer.' },
    run: async (controller, input, local) => {
      if (input.activate === true) {
        await controller.activatePublicNode(String(input.id ?? ''))
      } else {
        await handleSetCurrentPublicNode(controller.publicNodeDeps(), input)
      }
      return controller.status(local)
    },
  },
  removePublicNode: {
    localOnly: { zh: '自建服务器只能在本机面板删除。', en: 'Public nodes can only be removed on the computer.' },
    run: async (controller, input, local) => {
      await handleRemovePublicNode(controller.publicNodeDeps(), input)
      return controller.status(local)
    },
  },
  approveServicePairing: {
    localOnly: { zh: '首次配对必须在本机确认。', en: 'New device pairings must be approved on the computer.' },
    run: (controller, input, local) => {
      controller.approveServicePairing(String(input.id ?? ''))
      return controller.status(local)
    },
  },
  rejectServicePairing: {
    localOnly: { zh: '配对请求由本机处理。', en: 'Pairing requests must be handled on the computer.' },
    run: (controller, input, local) => {
      controller.rejectServicePairing(String(input.id ?? ''))
      return controller.status(local)
    },
  },
} satisfies Record<ManageActionName, ManageActionSpec>

export function createManageHandler(getController: () => HostController): HostControllerOptions['onManage'] {
  return async (input, local, callerDeviceId, afterResponse, context) => {
    const action = typeof input.action === 'string' ? input.action : ''
    const spec: ManageActionSpec | undefined = Object.hasOwn(ACTIONS, action)
      ? ACTIONS[action as ManageActionName]
      : undefined
    if (!spec) {
      throw new LocalizedManageError('UNKNOWN_ACTION', '未知的远程控制操作。', 'Unknown remote-control action.', 400)
    }
    if ('localOnly' in spec) {
      if (!local) throw new LocalizedManageError('LOCAL_ONLY', spec.localOnly.zh, spec.localOnly.en, 403)
    } else if (!callerDeviceId && (spec.access === 'device' || (spec.access === 'pairedOrLocal' && !local))) {
      throw new LocalizedManageError(
        'CALLER_DEVICE_REQUIRED',
        '该操作需要已配对的设备身份，请刷新页面后重试。',
        'This action requires a paired device identity; reload the page and try again.',
        403,
      )
    }
    return spec.run(getController(), input, local, callerDeviceId, afterResponse, context)
  }
}
