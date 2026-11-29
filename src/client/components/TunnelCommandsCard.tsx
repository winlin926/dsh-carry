import type { ClientLocale, Status } from '../model.js'
import { ActionFeedback, CardIcon, InfoTip, NodeIcon, useText } from './Primitives.js'

interface TunnelCommandsCardProps {
  state: Status
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  locale?: ClientLocale
}

export function TunnelCommandsCard({ state, locale, feedback, copy }: TunnelCommandsCardProps) {
  const text = useText(locale)
  const port = state.publicPort
  const tunnelCommands = [
    {
      id: 'cmd-ssh',
      label: text('SSH 反向隧道（搭配 VPS Caddy）', 'SSH reverse tunnel (with VPS Caddy)'),
      cmd: `ssh -NT -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -R 127.0.0.1:${port}:127.0.0.1:${port} user@your-vps`,
    },
    {
      id: 'cmd-cf',
      label: text(
        `Cloudflare Named Tunnel（转发到 http://127.0.0.1:${port}）`,
        `Cloudflare Named Tunnel (route to http://127.0.0.1:${port})`,
      ),
      cmd: 'cloudflared tunnel run <tunnel-name>',
    },
    {
      id: 'cmd-ts-serve',
      label: text('Tailscale Serve（仅 Tailnet 内）', 'Tailscale Serve (Tailnet only)'),
      cmd: `tailscale serve --bg http://127.0.0.1:${port}`,
    },
    {
      id: 'cmd-ts-funnel',
      label: text('Tailscale Funnel（公网 HTTPS）', 'Tailscale Funnel (public HTTPS)'),
      cmd: `tailscale funnel --bg http://127.0.0.1:${port}`,
    },
  ]

  return (
    <section className="dsrc-surface dsrc-public-card" data-section="tunnel-commands">
      <div className="dsrc-card-head">
        <CardIcon tone="teal">
          <NodeIcon />
        </CardIcon>
        <h3>{text('常用反代 / 隧道接入命令', 'Common tunnel & proxy commands')}</h3>
        <InfoTip
          text={text(
            '命令需在电脑终端运行，插件不保存 SSH 密钥或服务器凭据。',
            'Run these in your computer terminal; this plugin does not store SSH keys or server credentials.',
          )}
        />
        <span className="dsrc-tag">{`${text('端口', 'Port')} ${port}`}</span>
      </div>
      <div className="dsrc-cmd-list">
        {tunnelCommands.map((item) => (
          <div key={item.id} className="dsrc-cmd-item">
            <span className="dsrc-field-label">{item.label}</span>
            <div className="dsrc-cmd-row">
              <code className="dsrc-cmd-code">{item.cmd}</code>
              <div className="dsrc-action-with-feedback">
                <button
                  type="button"
                  className="dsrc-button"
                  onClick={() => {
                    void copy(item.cmd, item.id)
                  }}
                >
                  {text('复制', 'Copy')}
                </button>
                <ActionFeedback feedback={feedback} target={item.id} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
