import type { EventEmitter } from 'node:events'

interface Socket extends Pick<EventEmitter, 'once' | 'off'> {
  readonly readyState: number
  readonly OPEN: number
  ping(): void
}

const pending = new WeakMap<Socket, Promise<boolean>>()

/** Probe the browser leg only. An idle chat need not produce any application messages. */
export function muxAlive(socket: Socket): Promise<boolean> {
  if (socket.readyState !== socket.OPEN) return Promise.resolve(false)
  const existing = pending.get(socket)
  if (existing) return existing
  const check = new Promise<boolean>((resolve) => {
    const finish = (alive: boolean) => {
      clearTimeout(timer)
      socket.off('pong', pong)
      socket.off('close', lost)
      resolve(alive)
    }
    const pong = () => finish(true)
    const lost = () => finish(false)
    const timer = setTimeout(lost, 1800)
    socket.once('pong', pong)
    socket.once('close', lost)
    try {
      socket.ping()
    } catch {
      lost()
    }
  }).finally(() => pending.delete(socket))
  pending.set(socket, check)
  return check
}
