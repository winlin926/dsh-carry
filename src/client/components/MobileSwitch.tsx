import * as React from 'react'

export function BellIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  )
}

export function SwitchRow({
  title,
  icon,
  note,
  action,
  checked,
  disabled,
  unavailable,
  busy,
  onChange,
  nested,
}: {
  title: string
  icon?: React.ReactNode
  note?: string
  action?: string
  checked?: boolean
  disabled?: boolean
  unavailable?: boolean
  busy?: boolean
  onChange: ((enabled: boolean) => void) | ((enabled: boolean) => Promise<boolean> | undefined)
  nested?: boolean
}) {
  // Only reversible writes return a promise. Permission prompts keep their confirmed state.
  const [pending, setPending] = React.useState<boolean>()
  const caption = (
    <span className="dsrc-m-copy">
      <strong>{title}</strong>
      {note && <span>{note}</span>}
    </span>
  )
  if (checked === undefined) {
    return (
      <div className="dsrc-m-row" aria-busy={!unavailable}>
        {icon}
        {caption}
        <span className="dsrc-m-switch" aria-hidden="true">
          {unavailable ? '—' : '…'}
        </span>
      </div>
    )
  }
  const value = pending ?? checked
  const saving = busy || pending !== undefined
  const change = (next: boolean) => {
    const write = onChange(next)
    if (!write) return
    setPending(next)
    void write.finally(() => setPending(undefined))
  }
  return (
    <label className={nested ? 'dsrc-m-row is-sub' : 'dsrc-m-row'} aria-busy={saving}>
      {icon}
      {caption}
      <input
        className="dsrc-m-switch"
        type="checkbox"
        role="switch"
        data-action={action}
        aria-checked={value}
        aria-busy={saving}
        checked={value}
        disabled={disabled || saving}
        onChange={(event) => change(event.currentTarget.checked)}
      />
    </label>
  )
}
