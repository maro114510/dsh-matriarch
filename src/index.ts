/**
 * Lets an agent send a message to another ordinary session, under the sending
 * rule in docs/design/session-messaging.md.
 * @module dsh-matriarch
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-subagent'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'
import { turnOriginProjection } from './turn-origin.ts'

/** Cordis plugin name. */
export const name = 'matriarch'
/** Services the send tool uses. */
export const inject = ['tools', 'sessionController', 'workspaceRegistry', 'sessionProjections']

/** Refusals callers distinguish without parsing a display message. */
export type MatriarchSendErrorCode =
  | 'MATRIARCH_SEND_NO_USER_INPUT'
  | 'MATRIARCH_SEND_RELAY_ENTERED'
  | 'MATRIARCH_SEND_SELF'
  | 'MATRIARCH_SEND_ARCHIVED'

/** A send refused before the target's inbox received anything. */
export class MatriarchSendError extends HarnessError {
  override readonly code: MatriarchSendErrorCode

  /**
   * @param message - actionable description of the refused send.
   * @param code - stable refusal classification.
   */
  constructor(message: string, code: MatriarchSendErrorCode) {
    super(message, code)
    this.name = 'MatriarchSendError'
    this.code = code
  }
}

/** Stop waiting on shared work at cancellation; the operation itself keeps its owner. */
async function untilAborted<Value>(operation: Promise<Value>, signal: AbortSignal): Promise<Value> {
  signal.throwIfAborted()
  const aborted = Promise.withResolvers<never>()
  const onAbort = (): void => { aborted.reject(signal.reason) }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await Promise.race([operation, aborted.promise])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Register the turn-origin projection, then the send tool.
 * @param ctx - context providing the tool registry, Session controller, Workspace registry, and projection registry.
 */
export async function apply(ctx: Context): Promise<void> {
  const turnOrigin = await ctx.sessionProjections.register(turnOriginProjection)

  const assertUnarchived = (id: SessionId): void => {
    if (!ctx.workspaceRegistry.archivedSessionIds.includes(id)) return
    throw new MatriarchSendError(
      `session "${id}" is archived; unarchive it before sending a message`,
      'MATRIARCH_SEND_ARCHIVED',
    )
  }

  ctx.tools.register(defineTool({
    name: 'matriarch_send',
    description: 'Send a message to another ordinary session, including one in another workspace. Use this tool only when the user explicitly asks you to send a message to another session, and never ask the recipient to reply. A result means the recipient accepted the message, not that it acted on it; never resend when the outcome is unknown. A turn that received a message from another session cannot send.',
    parameters: {
      session_id: { type: 'string', required: true, description: 'The target session ID.' },
      message: { type: 'string', required: true, description: 'Message to deliver.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { message_id: { type: 'string', required: true } },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) throw new ToolContextUnavailableError('matriarch_send requires a calling agent')
      const origin = turnOrigin.stateOf(caller.session)
      if (!origin.userInput) {
        throw new MatriarchSendError(
          'matriarch_send works only in a turn the user started by typing; ask the user to send the request again',
          'MATRIARCH_SEND_NO_USER_INPUT',
        )
      }
      if (origin.relay) {
        throw new MatriarchSendError(
          'a message from another session entered this turn, so this turn cannot send; ask the user to send the request again',
          'MATRIARCH_SEND_RELAY_ENTERED',
        )
      }
      const id = args.session_id as SessionId
      if (id === caller.id) throw new MatriarchSendError('matriarch_send requires another session', 'MATRIARCH_SEND_SELF')
      assertUnarchived(id)
      // The controller shares one restoration among its callers and owns the restored Agent.
      const found = await untilAborted(ctx.sessionController.resolveAgent(id), exec.signal)
      if ('error' in found) throw found.error
      exec.signal.throwIfAborted()
      assertUnarchived(id)
      const message = createUserMessage({
        content: [{ type: 'text', text: `Session ${caller.id} sent a message: ` }, { type: 'text', text: args.message }],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: caller.id },
      })
      found.agent.steer(message)
      return { message_id: message.id }
    },
  }))
}
