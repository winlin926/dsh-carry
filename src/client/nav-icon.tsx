import type * as React from 'react'

/**
 * The glyph DSH shows beside the "远程控制" settings section (`settings.section.icon`).
 * The shell supplies `size` and `active`; the outline uses `currentColor`.
 */
export function PhoneIcon(props: { size?: number; active?: boolean }): React.ReactElement {
  const size = props.size ?? 16
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable={false}
    >
      <rect width={14} height={20} x={5} y={2} rx={2} ry={2} />
      <path d="M12 18h.01" />
    </svg>
  )
}
