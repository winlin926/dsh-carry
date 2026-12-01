import * as React from 'react'
import type { ClientLocale, PublicNode, Status } from '../model.js'
import { AdvancedNetworkSection } from './AdvancedNetworkSection.js'
import { PublicNodesSection } from './PublicNodesSection.js'
import { QuickPublicCard } from './QuickPublicCard.js'
import { useText } from './Primitives.js'
import { FixedPublicDomain } from './FixedPublicDomain.js'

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

/** The "Network & public" tab of the computer panel: how this computer is reached from outside the LAN. */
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

  // A node whose identity changed has to be reconfirmed before anything connects through it again.
  const identityChanged = !!currentNode?.identityChange
  React.useEffect(() => {
    if (identityChanged) setKind('relay')
  }, [identityChanged])

  const publicUrl = state.publicUrl ?? ''
  const qp = state.quickPublic
  const quickReady = qp?.phase === 'ready'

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
        {publicUrl || isServiceNode || quickReady || state.mode === 'public' ? (
          <div className="dsrc-toolbar-field">
            {quickReady ? null : (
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
            )}
            {state.mode === 'public' || quickReady ? (
              <>
                <span className="dsrc-field-label">{text('线路偏好', 'Route preference')}</span>
                <fieldset
                  className="dsrc-mode-switch"
                  aria-label={text('线路偏好', 'Route preference')}
                  disabled={disabled}
                >
                  <button
                    type="button"
                    aria-pressed={(state.line ?? 'lan') === 'lan'}
                    onClick={() => {
                      void act('preferences', { line: 'lan' })
                    }}
                  >
                    {text('局域网优先', 'LAN first')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={(state.line ?? 'lan') === 'public'}
                    onClick={() => {
                      void act('preferences', { line: 'public' })
                    }}
                  >
                    {text('公网优先', 'Public first')}
                  </button>
                </fieldset>
              </>
            ) : null}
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
