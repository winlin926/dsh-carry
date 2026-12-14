import * as React from 'react'
import { DEVICE_NAME_MAX_LENGTH, HOST_ALIAS_MAX_LENGTH } from '../../shared/manage-contract.js'
import type { ClientLocale } from '../model.js'
import { useText } from './Primitives.js'

export function useInlineEdit() {
  const [editing, setEditing] = React.useState(false)
  const input = React.useRef<HTMLInputElement>(null)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const wasEditing = React.useRef(false)

  React.useEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    } else if (wasEditing.current) {
      trigger.current?.focus({ preventScroll: true })
    }
    wasEditing.current = editing
  }, [editing])

  return { editing, input, trigger, begin: () => setEditing(true), finish: () => setEditing(false) }
}

export function handleEditKey(event: React.KeyboardEvent, disabled: boolean, save: () => void, cancel: () => void) {
  if (event.key !== 'Escape' && (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement))) return
  event.stopPropagation()
  if (event.nativeEvent.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (disabled) return
  if (event.key === 'Escape') cancel()
  else save()
}

interface NameEditorProps {
  kind: 'host' | 'device'
  name: string
  editor: ReturnType<typeof useInlineEdit>
  disabled: boolean
  onSave: (value: string) => Promise<boolean>
  locale?: ClientLocale
}

export function NameEditor({ kind, name, editor, disabled, onSave, locale }: NameEditorProps): React.ReactElement {
  const text = useText(locale)
  const host = kind === 'host'
  const label = host ? text('电脑名称', 'Computer name') : text('设备名称', 'Device name')
  const save = async () => {
    const input = editor.input.current
    if (disabled || !input) return
    const next = input.value.trim()
    if (!next) {
      input.setCustomValidity(
        host ? text('请输入电脑名称', 'Enter a computer name') : text('请输入设备名称', 'Enter a device name'),
      )
      input.reportValidity()
      return
    }
    if (next === name || (await onSave(next))) editor.finish()
    else input.focus()
  }

  return (
    <fieldset
      className="dsrc-name-edit"
      aria-label={label}
      onKeyDown={(event) => handleEditKey(event, disabled, save, editor.finish)}
    >
      <input
        ref={editor.input}
        className={host ? 'dsrc-host-input' : 'dsrc-rename'}
        aria-label={label}
        defaultValue={name}
        maxLength={host ? HOST_ALIAS_MAX_LENGTH : DEVICE_NAME_MAX_LENGTH}
        readOnly={disabled}
        onInput={(event) => event.currentTarget.setCustomValidity('')}
      />
      <button
        type="button"
        aria-label={host ? text('保存电脑名称', 'Save computer name') : text('保存设备名称', 'Save device name')}
        title={text('保存', 'Save')}
        disabled={disabled}
        onClick={() => void save()}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="m4 10 4 4 8-9" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={
          host
            ? text('取消修改电脑名称', 'Cancel renaming computer')
            : text('取消修改设备名称', 'Cancel renaming device')
        }
        title={text('取消', 'Cancel')}
        disabled={disabled}
        onClick={editor.finish}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M5 5l10 10M5 15 15 5" />
        </svg>
      </button>
    </fieldset>
  )
}
