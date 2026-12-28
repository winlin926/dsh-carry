import type { SayFn } from './types.js'

type Prompt = { session: string; rpcId: unknown; child: boolean }

export function readPrompt(body: string): Prompt | undefined {
  try {
    const { rpcId, payload, type } = JSON.parse(body) ?? {}
    const request = payload?.args?.request
    const session = request?.sessionId ?? request?.childSessionId
    if (type === 'client-request' && typeof session === 'string' && session && rpcId != null)
      return { session, rpcId, child: !!request.childSessionId }
  } catch {
    // Unrecognized requests follow the normal write path.
  }
}

/** DSH owns the editor and clears it on acceptance. Keep only unsettled session IDs,
 * never a replay queue, message contents or attachments. */
export function createPromptDelivery(
  say: SayFn,
  connected: () => boolean,
  show: (text: string, acknowledge?: () => void) => void,
) {
  const sending = new Set<string>()
  const uncertain = new Set<string>()
  const warning = say(
    '上一条消息可能已送达。请核对对话和排队消息，再决定是否重发。',
    'Your last message may have arrived. Check the chat and queue before sending it again.',
  )
  const remind = (session: string) => show(warning, connected() ? () => uncertain.delete(session) : undefined)
  return {
    resume() {
      const session = uncertain.values().next().value
      if (session === undefined) return false
      remind(session)
      return true
    },
    async submit(
      { session, rpcId, child }: Prompt,
      signal: AbortSignal | undefined,
      send: (signal: AbortSignal) => Promise<Response>,
    ) {
      signal?.throwIfAborted()
      if (!connected()) {
        const text = say(
          '消息未发送，可继续编辑。连接恢复后请手动发送。',
          'Not sent. Keep editing and send when reconnected.',
        )
        show(text)
        throw new Error(text)
      }
      if (uncertain.has(session)) {
        remind(session)
        throw new Error(warning)
      }
      if (sending.has(session)) throw new Error(say('消息正在发送。', 'Message already sending.'))
      const controller = new AbortController()
      const stop = () => controller.abort()
      sending.add(session)
      window.addEventListener('offline', stop)
      window.addEventListener('dsh-rc-entry-changed', stop)
      try {
        const response = await send(signal ? AbortSignal.any([signal, controller.signal]) : controller.signal)
        if (response.status >= 500 || response.status === 408) throw new Error(warning)
        if (response.ok) {
          const ack = await response.clone().json()
          const result = ack?.result
          const accepted = child ? typeof result?.value?.messageId === 'string' : result?.value?.accepted === true
          const settled =
            result?.ok === true ? accepted : result?.ok === false && typeof result.error?.code === 'string'
          if (ack?.type !== 'server-response' || ack.rpcId !== rpcId || !settled) throw new Error(warning)
        }
        return response
      } catch (error) {
        if ((error as { directUnsent?: boolean })?.directUnsent) throw error
        uncertain.add(session)
        remind(session)
        throw new Error(warning, { cause: error })
      } finally {
        sending.delete(session)
        window.removeEventListener('offline', stop)
        window.removeEventListener('dsh-rc-entry-changed', stop)
      }
    },
  }
}
