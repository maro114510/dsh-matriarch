/**
 * Lets one chat send messages to the other ordinary sessions of a Web profile.
 * @module dsh-matriarch
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'

/** Cordis plugin name. */
export const name = 'matriarch'
/** Services the send tool uses. */
export const inject = ['tools', 'sessionController', 'workspaceRegistry']

/** Failures callers distinguish without parsing a display message. */
export type MatriarchSendErrorCode = 'MATRIARCH_SEND_SELF'

/** Rejection before the target inbox accepted the message, so a retry repeats no delivery. */
export class MatriarchSendError extends HarnessError {
  override readonly code: MatriarchSendErrorCode

  /**
   * @param message - actionable description of the rejected send.
   * @param code - stable failure classification.
   * @param options - original cause when converting a dependency failure.
   */
  constructor(message: string, code: MatriarchSendErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'MatriarchSendError'
    this.code = code
  }
}

/**
 * Register the send tool.
 * @param ctx - context providing the tool registry, Session controller, and Workspace registry.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'matriarch_send',
    description: 'Send a message to another session.',
    parameters: {
      session_id: { type: 'string', required: true, description: 'The target session ID.' },
      message: { type: 'string', required: true, description: 'Nonblank message to deliver.' },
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
      if (args.message.trim().length === 0) throw new ToolArgsError(['message must contain non-whitespace text'])
      const id = args.session_id as SessionId
      if (id === caller.id) throw new MatriarchSendError('matriarch_send requires another session', 'MATRIARCH_SEND_SELF')
      const found = await ctx.sessionController.resolveAgent(id)
      if ('error' in found) throw found.error
      const message = createUserMessage({
        content: [{ type: 'text', text: `Session ${caller.id} sent a message: ` }, { type: 'text', text: args.message }],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: caller.id },
      })
      found.agent.steer(message)
      return { message_id: message.id }
    },
  }))
}
