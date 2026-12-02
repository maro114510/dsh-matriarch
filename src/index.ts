/**
 * Lets one chat send messages to the other ordinary sessions of a Web profile.
 * @module dsh-matriarch
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-workspace'

/** Cordis plugin name. */
export const name = 'matriarch'
/** Services the send tool uses. */
export const inject = ['tools', 'sessionController', 'workspaceRegistry']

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
      const caller = exec.agent!
      const id = args.session_id as SessionId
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
