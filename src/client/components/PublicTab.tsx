import * as React from 'react'
import type { ClientLocale, PublicNode, Status } from '../model.js'
import { AdvancedNetworkSection } from './AdvancedNetworkSection.js'
import { FixedPublicDomain } from './FixedPublicDomain.js'
import { CardIcon, NodeIcon, useText } from './Primitives.js'
import { PublicNodesSection } from './PublicNodesSection.js'
import { QuickPublicCard } from './QuickPublicCard.js'

/** Fixed public domain behind a self-managed proxy or tunnel, or a self-hosted relay node. */
export type PublicKind = 'domain' | 'relay'

interface PublicTabProps {
  state: Status
  currentNode: PublicNode | null
  domainInput: React.RefObject<HTMLInputElement | null>
  disabled: boolean
  workingAction: string
  workingNode: string
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  setPublicEnabled: (enabled: boolean) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

/** The "Network & public" tab of the computer panel: one-click hero at top, adaptive progressive disclosure for pro setups. */
export function PublicTab({
  state,
  currentNode,
  domainInput,
  disabled,
  workingAction,
  workingNode,
  feedback,
  copy,
  setPublicEnabled,
  act,
  locale,
}: PublicTabProps): React.ReactElement {
  const text = useText(locale)
  const isServiceNode = currentNode?.kind === 'service'
  const [kind, setKind] = React.useState<PublicKind>(() => (isServiceNode ? 'relay' : 'domain'))
  const hasProConfig = Boolean(state.savedPublicUrl || (state.publicNodes?.list?.length ?? 0) > 0 || state.serviceNode)
  const [proOpen, setProOpen] = React.useState<boolean>(() => hasProConfig)

  // A node whose identity changed or a blocked fixed-domain setup expands the pro area automatically.
  const identityChanged = !!currentNode?.identityChange
  const domainBlocked = state.mode === 'public' && !state.publicUrl && !isServiceNode
  React.useEffect(() => {
    if (identityChanged) {
      setKind('relay')
      setProOpen(true)
    } else if (domainBlocked) {
      setProOpen(true)
    }
  }, [identityChanged, domainBlocked])

  const publicUrl = state.publicUrl ?? ''
  const qp = state.quickPublic
  const quickReady = qp?.phase === 'ready'

  const proSummary = isServiceNode
    ? text('已配置自托管中继', 'Self-hosted relay configured')
    : state.savedPublicUrl
      ? text('已配置自定义域名', 'Custom domain configured')
      : text('可选', 'Optional')

  return (
    <div className="dsrc-stack">
      <QuickPublicCard
        state={state}
        disabled={disabled}
        workingAction={workingAction}
        feedback={feedback}
        copy={copy}
        act={act}
        locale={locale}
      />

      <details
        className="dsrc-surface dsrc-pro-disclosure"
        data-section="pro-public"
        open={proOpen}
        onToggle={(event) => setProOpen(event.currentTarget.open)}
      >
        <summary>
          <span className="dsrc-settings-title">
            <CardIcon tone="indigo">
              <NodeIcon />
            </CardIcon>
            {text(
              '使用自有域名、反向代理或自托管中继（专业配置）',
              'Use your own domain, reverse proxy, or self-hosted relay (Advanced)',
            )}
          </span>
          <span className={`dsrc-summary-value${identityChanged || domainBlocked ? ' dsrc-needs-attention' : ''}`}>
            {identityChanged
              ? text('节点身份待确认', 'Node identity needs review')
              : domainBlocked
                ? text('需要填写域名', 'Domain required')
                : proSummary}
          </span>
        </summary>

        <div className="dsrc-pro-body">
          <div className="dsrc-public-toolbar">
            <div className="dsrc-toolbar-field">
              <span className="dsrc-field-label">{text('接入方式', 'Access method')}</span>
              <fieldset className="dsrc-mode-switch" aria-label={text('公网接入方式', 'Public access method')}>
                <button type="button" aria-pressed={kind === 'domain'} onClick={() => setKind('domain')}>
                  {text('固定公网域名（反代 / 隧道）', 'Fixed public domain (proxy / tunnel)')}
                </button>
                <button type="button" aria-pressed={kind === 'relay'} onClick={() => setKind('relay')}>
                  {text('自托管中继（remote-server）', 'Self-hosted relay (remote-server)')}
                </button>
              </fieldset>
            </div>
            {(publicUrl || isServiceNode || state.mode === 'public') && !quickReady ? (
              <div className="dsrc-toolbar-field">
                <label className="dsrc-check">
                  <input
                    type="checkbox"
                    checked={state.mode === 'public'}
                    disabled={disabled}
                    onChange={(event) => {
                      void setPublicEnabled(event.target.checked)
                    }}
                  />
                  {text('启用公网入口', 'Enable public entry')}
                </label>
              </div>
            ) : null}
          </div>

          <FixedPublicDomain
            state={state}
            domainInput={domainInput}
            disabled={disabled}
            workingAction={workingAction}
            feedback={feedback}
            copy={copy}
            act={act}
            locale={locale}
            visible={kind === 'domain'}
            quickReady={quickReady}
            collapsedGateway={isServiceNode && !publicUrl}
          />
          {kind === 'relay' ? (
            <div className="dsrc-public-relay">
              <PublicNodesSection
                state={state}
                disabled={disabled}
                workingAction={workingAction}
                workingNode={workingNode}
                act={act}
                locale={locale}
              />
              {state.mode === 'public' && isServiceNode ? (
                <p className="dsrc-note">
                  {text(
                    '升级后的自托管节点支持局域网直连和公网自动切换。',
                    'Upgraded self-hosted nodes support LAN direct + public failover.',
                  )}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </details>

      <AdvancedNetworkSection
        state={state}
        disabled={disabled}
        workingAction={workingAction}
        act={act}
        locale={locale}
      />
    </div>
  )
}
