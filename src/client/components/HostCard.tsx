import * as React from 'react'
import { latencyTone, noop, type ClientLocale, type RemoteSnapshot, type Status } from '../model.js'
import { updateCard, type PluginUpdate, type UpdateSnapshot } from '../plugin-update.js'
import { ActionFeedback, CardIcon, GearIcon, InfoTip, StatusNote, UpdateIcon, useText } from './Primitives.js'

const DETAIL_EN: Record<string, string> = {
  '请通过 DSH 插件管理器手动更新。': 'Update manually through DSH Plugin Manager.',
  '当前面板没有连到 DSH 插件管理器，可能是宿主版本较旧或面板在受限环境下打开。':
    'DSH Plugin Manager is unavailable in this panel (older Host or restricted environment).',
  '当前安装方式（本地链接或 Git 固定提交）不提供自动更新。':
    'Automatic updates are not available for local link or pinned Git installations.',
  '当前安装方式不提供自动更新。': 'Automatic updates are not available for this installation method.',
  '更新由 DSH 插件管理器安装；完成后可能需要手动重启 DSH。':
    'Installed by DSH Plugin Manager; you may need to restart DSH afterward.',
  '更新完成后可能需要手动重启 DSH，远程连接会在重启期间暂时断开。':
    'You may need to restart DSH after updating; remote connections will briefly disconnect during restart.',
  '插件管理器正在安装；请不要关闭 DSH。': 'Plugin Manager is installing the update; keep DSH open.',
  '现在可以手动重启 DSH；重启后本面板会显示新版本。':
    'You can restart DSH now; this panel will show the new version after restart.',
  '上一次更新已经完成，不需要重复安装。': 'The previous update already finished; no need to install again.',
  'DSH 安装缺少内置运行时（找不到 pnpm），请重装或修复 DSH 后重试。':
    'DSH is missing its bundled runtime (pnpm not found). Reinstall or repair DSH and try again.',
  '插件管理器没有返回原因。': 'Plugin Manager did not return a reason.',
  '无法解析 DSH 插件管理器。': 'Could not resolve DSH Plugin Manager.',
  '插件管理器拒绝了本次查询。': 'Plugin Manager rejected the request.',
  '无法连接插件管理器。': 'Could not connect to Plugin Manager.',
  '插件管理器拒绝了版本查询。': 'Plugin Manager rejected the version lookup.',
  '无法读取可用版本。': 'Could not read available versions.',
  '插件管理器没有找到可用的发行版本。': 'Plugin Manager found no available releases.',
  '插件管理器没有完成安装。': 'Plugin Manager did not complete the installation.',
}

function localizedDetail(detail: string, text: (zh: string, en: string) => string): string {
  if (!detail) return ''
  const exact = DETAIL_EN[detail]
  if (exact) return text(detail, exact)
  const missingPkg = detail.match(/^插件管理器里没有 (.+)，可能不是通过插件源安装的。$/)
  if (missingPkg)
    return text(
      detail,
      `${missingPkg[1]} is not registered in Plugin Manager; it may not have been installed from a registry.`,
    )
  if (detail.startsWith('读取版本列表时网络出错。')) {
    const suffix = detail.slice('读取版本列表时网络出错。'.length).trim()
    return text(
      detail,
      suffix
        ? `Network error while fetching available versions. ${suffix}`
        : 'Network error while fetching available versions.',
    )
  }
  const uncertainSuffix = '请打开 DSH 插件管理器确认已安装版本；确认前不要重复更新。'
  if (detail.endsWith(uncertainSuffix)) {
    const prefix = detail.slice(0, detail.length - uncertainSuffix.length).trim()
    const enSuffix = 'Open DSH Plugin Manager to check the installed version before retrying.'
    return text(detail, prefix ? `${prefix} ${enSuffix}` : enSuffix)
  }
  return detail
}

export function localizedCardText(snapshot: UpdateSnapshot, text: (zh: string, en: string) => string) {
  const card = updateCard(snapshot)
  const version = snapshot.installed ?? text('未知', 'Unknown')
  let action = card.action
  if (action === '确认更新') action = text('确认更新', 'Confirm update')
  else if (action === '重新检查') action = text('重新检查', 'Retry check')
  else if (action === '检查更新') action = text('检查更新', 'Check for updates')
  else if (action && snapshot.latest) action = text(`更新到 ${snapshot.latest}`, `Update to ${snapshot.latest}`)

  let status = card.status
  if (status === '尚未检查更新') status = text('尚未检查更新', 'Not checked yet')
  else if (status === '正在检查更新…') status = text('正在检查更新…', 'Checking for updates…')
  else if (status === '已是最新版本') status = text('已是最新版本', 'Up to date')
  else if (status === '请通过 DSH 插件管理器手动更新')
    status = text('请通过 DSH 插件管理器手动更新', 'Update manually through DSH Plugin Manager')
  else if (status === '检查更新失败') status = text('检查更新失败', 'Update check failed')
  else if (status === '更新失败') status = text('更新失败', 'Update failed')
  else if (status === '更新结果不确定') status = text('更新结果不确定', 'Update status uncertain')
  else if (status.startsWith('已取消更新，仍在 '))
    status = text(status, `Update cancelled; still on ${snapshot.installed ?? 'the current version'}.`)
  else if (snapshot.phase === 'available' && snapshot.confirm && snapshot.latest)
    status = text(`确认更新到 ${snapshot.latest}？`, `Update to ${snapshot.latest}?`)
  else if (snapshot.phase === 'available' && snapshot.latest)
    status = text(`可更新到 ${snapshot.latest}`, `Update available: ${snapshot.latest}`)
  else if (snapshot.phase === 'updating' && snapshot.latest)
    status = text(`正在更新到 ${snapshot.latest}…`, `Updating to ${snapshot.latest}…`)
  else if (snapshot.phase === 'installed' && snapshot.installed)
    status = status.includes('重启')
      ? text(
          `已更新到 ${snapshot.installed}，重启 DSH 后生效`,
          `Updated to ${snapshot.installed} (restart DSH to apply)`,
        )
      : text(`已更新到 ${snapshot.installed}`, `Updated to ${snapshot.installed}`)

  const detail = localizedDetail(card.detail, text)
  return { ...card, version, status, detail, action }
}

/** Read by a panel without an update store (the phone); it never reaches the screen. */
const NO_UPDATE = {} as UpdateSnapshot

/** True only when the phone opened this panel from the active self-hosted relay origin (never LAN or gateway). */
export function canSwitchRelayHost(state: Status, pageOrigin = globalThis.location?.origin): boolean {
  if (state.local) return false
  const relayOrigin = state.serviceNode?.origin
  if (!relayOrigin || !pageOrigin) return false
  try {
    return new URL(relayOrigin).origin === new URL(pageOrigin).origin
  } catch {
    return false
  }
}

/**
 * This computer: host name, fingerprint and plugin version, with the update controls merged in.
 * Only the computer panel wires the update store; a phone session gets the read-only facts.
 */
export function HostCard({
  state,
  remote,
  store,
  feedback,
  copy,
  locale,
}: {
  state: Status
  remote?: RemoteSnapshot | null
  store: PluginUpdate | null
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const updateState = React.useSyncExternalStore(
    React.useCallback((notify: () => void) => store?.subscribe(notify) ?? noop, [store]),
    () => store?.snapshot() ?? NO_UPDATE,
  )
  const node = state.node

  const hostRows = (
    <div className="dsrc-host-rows">
      <div className="dsrc-host-row">
        <span className="dsrc-kv-label">{text('主机', 'Host')}</span>
        <span className="dsrc-host-val">
          {node.name}
          <span className="dsrc-tag">
            {node.kind === 'gateway' ? text('隧道网关', 'Tunnel gateway') : text('自托管服务', 'Self-hosted relay')}
          </span>
        </span>
      </div>
      <div className="dsrc-host-row">
        <span className="dsrc-kv-label">{text('主机指纹', 'Host fingerprint')}</span>
        <span className="dsrc-host-val">
          <code title={node.fingerprint}>{node.fingerprintGroups}</code>
          {store ? (
            <span className="dsrc-action-with-feedback">
              <button
                type="button"
                className="dsrc-mini-btn"
                onClick={() => {
                  void copy(node.fingerprintGroups, 'fingerprint')
                }}
              >
                {text('复制', 'Copy')}
              </button>
              <ActionFeedback feedback={feedback} target="fingerprint" />
            </span>
          ) : null}
        </span>
      </div>
    </div>
  )

  if (!state.local) {
    const directMs =
      typeof remote?.directLatencyMs === 'number' &&
      Number.isFinite(remote.directLatencyMs) &&
      remote.directLatencyMs > 0
        ? Math.round(remote.directLatencyMs)
        : undefined
    const upstreamMs =
      typeof remote?.upstreamLatencyMs === 'number' &&
      Number.isFinite(remote.upstreamLatencyMs) &&
      remote.upstreamLatencyMs > 0
        ? Math.round(remote.upstreamLatencyMs)
        : undefined
    const routeLatencies: Array<{ key: string; label: string; ms: number }> = []
    if (directMs !== undefined)
      routeLatencies.push({ key: 'direct', label: text('局域网直连', 'Direct LAN'), ms: directMs })
    if (upstreamMs !== undefined) routeLatencies.push({ key: 'public', label: text('公网', 'Public'), ms: upstreamMs })

    return (
      <section
        className="dsrc-surface dsrc-bento-card"
        data-section="settings-readonly"
        aria-label={text('本机设置', 'Host settings')}
      >
        <div className="dsrc-bento-head">
          <div className="dsrc-card-head">
            <CardIcon tone="slate">
              <GearIcon />
            </CardIcon>
            <h3>{text('本机信息', 'This host')}</h3>
            <InfoTip
              text={text(
                '固定域名、公网节点、开机自启与证书管理只能在电脑端 DSH 修改。',
                'Fixed domains, public nodes, startup preferences, and certificates can only be changed on the computer.',
              )}
            />
          </div>
          {canSwitchRelayHost(state) ? (
            <a href="/hosts" className="dsrc-switch-host-link" data-action="switch-host">
              {text('切换电脑 →', 'Switch host →')}
            </a>
          ) : null}
        </div>
        {hostRows}
        {routeLatencies.length ? (
          <div className="dsrc-host-row" data-section="mobile-latency">
            <span className="dsrc-kv-label">{text('线路延迟', 'Route latency')}</span>
            <span className="dsrc-latency-row">
              {routeLatencies.map((item) => (
                <span key={item.key} className="dsrc-latency-pill" data-tone={latencyTone(item.ms)} data-way={item.key}>
                  <span className="dsrc-latency-dot" aria-hidden="true" />
                  <span>{item.label}</span>
                  <span className="dsrc-latency-ms">{`${item.ms} ms`}</span>
                </span>
              ))}
            </span>
          </div>
        ) : null}
        <div className="dsrc-setting-row">
          <StatusNote
            label={text('连接方式', 'Connection mode')}
            value={state.mode === 'public' ? text('公网连接', 'Public connection') : text('同一 Wi‑Fi', 'Same Wi‑Fi')}
          />
          {state.mode === 'public' ? (
            <StatusNote
              label={text('线路偏好', 'Route preference')}
              value={state.line === 'public' ? text('公网优先', 'Public first') : text('局域网优先', 'LAN first')}
            />
          ) : null}
        </div>
      </section>
    )
  }

  const card = localizedCardText(updateState, text)
  const working = updateState.busy
  const detailInline =
    updateState.phase === 'available' ||
    updateState.phase === 'updating' ||
    updateState.phase === 'installed' ||
    updateState.phase === 'error'
  const actOnCard = () => {
    if (updateState.confirm) void store?.update()
    else if (updateState.phase === 'available') store?.ask()
    else void store?.check(true)
  }

  return (
    <section className="dsrc-surface dsrc-bento-card" data-section="host" data-phase={updateState.phase}>
      <div className="dsrc-bento-head">
        <div className="dsrc-card-head">
          <CardIcon tone="slate">
            <UpdateIcon />
          </CardIcon>
          <h3>{text('本机与版本', 'This host & version')}</h3>
          {card.detail && !detailInline ? <InfoTip text={card.detail} /> : null}
          <span
            className="dsrc-tag"
            data-tone={card.tone}
            title={text(`当前版本 ${card.version}`, `Version ${card.version}`)}
          >
            {`v${card.version}`}
          </span>
        </div>
        {updateState.confirm ? (
          <button type="button" className="dsrc-button" disabled={working} onClick={() => store?.cancel()}>
            {text('取消', 'Cancel')}
          </button>
        ) : null}
        {card.action ? (
          <button
            type="button"
            className={updateState.confirm ? 'dsrc-button dsrc-primary' : 'dsrc-mini-btn'}
            disabled={working}
            onClick={actOnCard}
          >
            {working
              ? updateState.phase === 'checking'
                ? text('正在检查…', 'Checking…')
                : text('正在更新…', 'Updating…')
              : card.action}
          </button>
        ) : null}
      </div>
      {hostRows}
      <p className="dsrc-update-status" data-tone={card.tone} role="status">
        {working && !card.action ? text('正在处理，请不要关闭 DSH…', 'Working, keep DSH open…') : card.status}
      </p>
      {card.detail && detailInline ? <p className="dsrc-muted">{card.detail}</p> : null}
    </section>
  )
}
