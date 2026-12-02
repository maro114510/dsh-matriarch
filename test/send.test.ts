import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apply } from '../src/index.ts'

interface SentMessage {
  id: string
  role: string
  content: { type: string, text: string }[]
  source: unknown
}

interface RegisteredTool {
  name: string
  execute(args: unknown, exec: unknown): Promise<unknown>
}

type ResolveResult = { agent: { steer(message: SentMessage): void } } | { error: Error & { code: string } }

/** Mount the plugin on fake services: the caller and the targets the controller can resolve. */
function mount(options: { archived?: string[], resolve?: (id: string) => Promise<ResolveResult> } = {}) {
  const steered = new Map<string, SentMessage[]>()
  const resolved: string[] = []
  const tools = new Map<string, RegisteredTool>()
  const archivedSessionIds = options.archived ?? []
  const resolveAgent = async (id: string): Promise<ResolveResult> => {
    resolved.push(id)
    if (options.resolve !== undefined) return options.resolve(id)
    return { agent: { steer: (message: SentMessage) => { steered.set(id, [...steered.get(id) ?? [], message]) } } }
  }
  apply({
    tools: { register: (tool: RegisteredTool) => { tools.set(tool.name, tool) } },
    sessionController: { resolveAgent },
    workspaceRegistry: { archivedSessionIds },
  } as never)
  const send = (args: unknown, exec: { agent?: { id: string }, signal?: AbortSignal } = { agent: { id: 'caller' } }) =>
    tools.get('matriarch_send')!.execute(args, { signal: new AbortController().signal, ...exec })
  return { send, steered, resolved, archivedSessionIds }
}

describe('matriarch_send', () => {
  it('steers the target session with a relay message attributed to the caller and returns its id', async () => {
    const { send, steered } = mount()

    const result = await send({ session_id: 'target', message: 'Please review.' })

    const messages = steered.get('target') ?? []
    assert.equal(messages.length, 1)
    assert.deepEqual(messages[0]!.content, [
      { type: 'text', text: 'Session caller sent a message: ' },
      { type: 'text', text: 'Please review.' },
    ])
    assert.deepEqual(messages[0]!.source, { kind: 'agent-message', form: 'relay', senderSessionId: 'caller' })
    assert.deepEqual(result, { message_id: messages[0]!.id })
  })
})
