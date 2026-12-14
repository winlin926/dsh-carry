// Reuse hook slots when a component is invoked again after a simulated action.
const slots: unknown[] = []
let cursor = 0

export function beginRender() {
  cursor = 0
}

export function reset() {
  slots.length = 0
  beginRender()
}

export function useState<T>(initial: T | (() => T)) {
  const slot = cursor++
  if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? (initial as () => T)() : initial
  const set = (next: T | ((prev: T) => T)) => {
    slots[slot] = typeof next === 'function' ? (next as (prev: T) => T)(slots[slot] as T) : next
  }
  return [slots[slot] as T, set] as const
}

export function useRef<T>(initial: T) {
  const slot = cursor++
  slots[slot] ??= { current: initial }
  return slots[slot] as { current: T }
}
