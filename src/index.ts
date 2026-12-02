/**
 * Lets one chat send messages to the other ordinary sessions of a Web profile.
 * @module dsh-matriarch
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'matriarch'
/** Services the send tool uses. */
export const inject = ['tools', 'sessionController']

/**
 * Register the send tool.
 * @param ctx - context providing the tool registry and the Session controller.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'matriarch_send',
    description: 'Send a message to another ordinary session, including one in another workspace. Use this tool only when the user explicitly asks you to send a message to another session, and never ask the recipient to reply. A result means the recipient accepted the message, not that it acted on it.',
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
      const found = await ctx.sessionController.resolveAgent(args.session_id as SessionId)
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
