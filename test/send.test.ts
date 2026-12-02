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

  for (const message of ['', ' ', '\t\n']) {
    it(`rejects the blank message ${JSON.stringify(message)} without resolving the target`, async () => {
      const { send, resolved } = mount()

      await assert.rejects(send({ session_id: 'target', message }), { name: 'ToolArgsError', code: 'INVALID_ARGS' })
      assert.deepEqual(resolved, [])
    })
  }

  it('rejects a call that has no calling agent without resolving the target', async () => {
    const { send, resolved } = mount()

    await assert.rejects(
      send({ session_id: 'target', message: 'Hello' }, {}),
      { name: 'ToolContextUnavailableError', code: 'TOOL_CONTEXT_UNAVAILABLE' },
    )
    assert.deepEqual(resolved, [])
  })

  it('rejects a send to the calling session itself without resolving it', async () => {
    const { send, resolved } = mount()

    await assert.rejects(send({ session_id: 'caller', message: 'Hello' }), { code: 'MATRIARCH_SEND_SELF' })
    assert.deepEqual(resolved, [])
  })

  it('rejects an archived target without resolving it', async () => {
    const { send, resolved } = mount({ archived: ['target'] })

    await assert.rejects(send({ session_id: 'target', message: 'Hello' }), { code: 'MATRIARCH_SEND_ARCHIVED' })
    assert.deepEqual(resolved, [])
  })

  it('rejects a target archived while it was being resolved without steering it', async () => {
    const steer: SentMessage[] = []
    const archived: string[] = []
    const { send } = mount({
      archived,
      resolve: async () => {
        archived.push('target')
        return { agent: { steer: (message: SentMessage) => { steer.push(message) } } }
      },
    })

    await assert.rejects(send({ session_id: 'target', message: 'Hello' }), { code: 'MATRIARCH_SEND_ARCHIVED' })
    assert.deepEqual(steer, [])
  })

  it('rejects a subagent session that only its parent may address', async () => {
    const busy = Object.assign(new Error('subagent Sessions require their durable parent address'), { code: 'session/agent-busy' })
    const { send } = mount({ resolve: async () => ({ error: busy }) })

    await assert.rejects(send({ session_id: 'child', message: 'Hello' }), { code: 'MATRIARCH_SEND_SUBAGENT_OWNED' })
  })

  it('passes on a resolution failure other than a subagent target unchanged', async () => {
    const notFound = Object.assign(new Error('session "missing" not found'), { code: 'session/not-found' })
    const { send } = mount({ resolve: async () => ({ error: notFound }) })

    await assert.rejects(send({ session_id: 'missing', message: 'Hello' }), notFound)
  })

  it('stops waiting with the cancellation reason when the call is cancelled during a resolution that never ends', async () => {
    const controller = new AbortController()
    const cancelled = new Error('cancelled by the user')
    const stillWaiting = new Error('still waiting for the resolution')
    const { send } = mount({
      resolve: () => {
        controller.abort(cancelled)
        return new Promise(() => {})
      },
    })

    const sending = send({ session_id: 'target', message: 'Hello' }, { agent: { id: 'caller' }, signal: controller.signal })
    const deadline = new Promise((_resolve, reject) => { setTimeout(() => { reject(stillWaiting) }, 100).unref() })
    await assert.rejects(Promise.race([sending, deadline]), cancelled)
  })
})
