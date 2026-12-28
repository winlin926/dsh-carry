import { diagnostic, localizedMessage, type ClientLocale, type Status } from './model.js'

const urlOrigin = (raw: string | null | undefined): string => {
  if (!raw) return ''
  try {
    return new URL(raw).origin
  } catch {
    return raw.trim()
  }
}

/** The domain a manual public-URL check targeted, normalized to an origin for comparing with status. */
export function manualCheckTarget(fields: Record<string, unknown>, data: Status): string {
  const raw =
    typeof fields.publicUrl === 'string' && fields.publicUrl
      ? fields.publicUrl
      : (data.publicUrl ?? data.savedPublicUrl ?? '')
  return urlOrigin(raw)
}

/**
 * A failed manual check is stale once the Host reports that same entry healthy again: the periodic
 * probe refreshes `publicUrlCheck` for the active entry, and route probes record every domain.
 * A stale node-check flag is deliberately not a recovery signal: it may predate the failed check.
 */
export function manualCheckRecovered(data: Status, target: string): boolean {
  if (!target) return false
  if (urlOrigin(data.publicUrl) === target && data.publicUrlCheck?.reachable === true) return true
  return data.routeProbes?.domainResults?.[target]?.ok === true
}

function keepAwakeFeedback(
  enabled: boolean,
  data: Pick<Status, 'enabled' | 'keepAwakeState'>,
  { text, locale, showToast }: Pick<Parameters<typeof panelFeedback>[4], 'text' | 'locale' | 'showToast'>,
) {
  if (enabled) {
    if (data.keepAwakeState?.error) {
      showToast(localizedMessage(data.keepAwakeState.errorLocalized, data.keepAwakeState.error, locale) ?? '', 4200)
    } else {
      showToast(
        data.enabled
          ? text('防休眠已开启', 'Keep awake on')
          : text('防休眠已待命 · 连接开启后生效', 'Keep awake armed'),
      )
    }
  } else {
    showToast(text('防休眠已关闭', 'Keep awake off'))
  }
}

/** Map successful commands to user feedback independently of polling and revision ownership. */
export function panelFeedback(
  action: string,
  fields: Record<string, unknown>,
  data: Status,
  previous: Status | null,
  ui: {
    text: (zh: string, en: string) => string
    locale?: ClientLocale
    showToast: (message: string, durationMs?: number) => void
    setError: (message: string) => void
    refreshSoon: () => void
  },
) {
  const { text, locale, showToast, setError, refreshSoon } = ui
  if (action === 'start') {
    showToast(text('远程连接已开启', 'Remote connection enabled'))
  } else if (action === 'keepAwake' && data.local) {
    keepAwakeFeedback(fields.enabled === true, data, ui)
  } else if (action === 'certificate')
    showToast(
      text('证书申请或续期已开始，状态会自动更新。', 'Certificate request started; status updates automatically.'),
    )
  else if (action === 'reloadLanCertificate')
    showToast(
      text(
        '局域网 HTTPS 证书已重载，新连接将使用更新后的证书。',
        'LAN HTTPS certificate reloaded for new connections.',
      ),
    )
  else if (action === 'switch')
    showToast(
      text('已提交切换，当前访问即将断开。请使用新入口重新连接。', 'Switch queued; reconnect through the new entry.'),
    )
  else if (action === 'selectLanAddress' && fields.base)
    showToast(text(`已选择网卡地址 ${String(fields.base)}`, `Selected network address ${String(fields.base)}`))
  else if (action === 'addCustomDomain') showToast(text('已添加到自定义域名列表。', 'Custom domain added.'))
  else if (action === 'removeCustomDomain') showToast(text('已移除自定义域名。', 'Custom domain removed.'))
  else if (action === 'activatePublicDomain')
    showToast(text('自定义域名已保存并启用。', 'Custom domain saved & enabled.'))
  else if (action === 'disablePublicAccess')
    showToast(text('已关闭外网连接，回到局域网模式。', 'Public access turned off; back to LAN.'))
  else if (action === 'checkPublicUrl') {
    const chk = data.checkedPublicUrl ?? data.publicUrlCheck
    if (chk?.reachable) showToast(text('域名可用', 'Domain reachable'))
    else
      setError(
        chk?.error
          ? diagnostic(chk.error, locale, 'Check the domain and forwarding settings.')
          : text('电脑暂时无法验证外网，可用手机流量试连。', 'Try the public address using mobile data.'),
      )
  } else if (action === 'probeRoutes') {
    const probes = data.routeProbes
    const bestId = probes?.bestId
    const bestMs = bestId ? probes?.results[bestId]?.ms : undefined
    const labels: Record<string, string> = {
      tailscale: text('Tailscale 固定地址', 'Tailscale'),
      cloudflared: text('Cloudflare 临时通道', 'Cloudflare'),
      domain: text('自定义域名', 'Custom domain'),
      relay: text('自建服务器', 'Self-hosted server'),
    }
    if (bestId && bestMs !== undefined) {
      showToast(
        text(
          `测速完成，当前最快：${labels[bestId]}（${bestMs} ms）`,
          `Fastest route: ${labels[bestId]} (${bestMs} ms)`,
        ),
      )
    } else {
      showToast(text('测速完成，暂无可用外网线路。', 'Latency test completed; no reachable public route.'))
    }
  } else if (action === 'stop' || action === 'quickPublicStop') {
    if (fields.cancel === true) {
      if (data.quickPublic?.phase === 'idle') showToast(text('已取消开启外网。', 'Remote access setup canceled.'))
    } else if (data.quickPublic?.phase !== 'error') {
      showToast(
        previous?.quickPublic?.provider === 'cloudflared'
          ? text(
              '临时外网地址已失效，下次开启后需用新二维码重新配对。',
              'Temporary public address expired. Scan the new QR code next time.',
            )
          : text('远程连接已关闭，设备授权保留。', 'Remote Control is disabled. Paired devices retained.'),
      )
    }
  } else if (['preferences', 'rename', 'renameSelf'].includes(action)) {
    showToast(
      action === 'preferences'
        ? fields.hostAlias !== undefined
          ? text('电脑名称已保存', 'Computer name saved')
          : fields.publicPort !== undefined
            ? fields.publicPort === null
              ? text(`转发端口已恢复默认（${data.publicPort}）`, `Port reset to default (${data.publicPort})`)
              : text(
                  `转发端口已更新为 127.0.0.1:${data.publicPort}`,
                  `Forward port updated to 127.0.0.1:${data.publicPort}`,
                )
            : text('设置已保存。', 'Settings saved.')
        : text('设备名称已更新。', 'Device renamed.'),
    )
    refreshSoon()
  } else if (['approve', 'reject', 'revoke', 'revokeAll', 'checkPublicNode'].includes(action)) {
    if (action === 'checkPublicNode') showToast(text('节点检测正常。', 'Node healthy.'))
    refreshSoon()
  } else if (action === 'addPublicNode') {
    showToast(text('节点已添加并通过检测。', 'Node added and verified.'))
    refreshSoon()
  } else if (action === 'setCurrentPublicNode') {
    showToast(text('已切换当前使用的自建服务器。', 'Switched self-hosted server.'))
  } else if (action === 'confirmPublicNodeIdentity') {
    showToast(text('节点身份已确认，正在重新检测。', 'Node identity confirmed; probing again.'))
    refreshSoon()
  } else if (action === 'removePublicNode') {
    if (data.serviceNode?.unregisterNotice) return
    showToast(
      text(
        '自建服务器已删除，通过它的设备授权已撤销。',
        'Public node removed and its authorized devices were revoked.',
      ),
    )
  } else if (action === 'approveServicePairing') {
    showToast(text('设备已确认，可以通过该节点继续连接。', 'Device approved. It can now connect through this node.'))
  } else if (action === 'rejectServicePairing') {
    showToast(text('已拒绝该设备的配对请求。', 'Pairing request declined.'))
  } else if (action === 'quickPublicStart') {
    showToast(text('正在开启外网通道：检测工具、建立通道、核验连接…', 'Opening remote tunnel: check, connect, verify…'))
  }
}
