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

interface FakeEvent {
  type: string
  data: { source?: Record<string, unknown> }
}

interface FakeSession {
  header: Record<string, unknown>
  events: FakeEvent[]
}

interface ProjectionDefinition {
  init(header: unknown, inheritedEventCount: number): unknown
  apply(state: unknown, event: FakeEvent): unknown
}

type ResolveResult = { agent: { steer(message: SentMessage): void } } | { error: Error & { code: string } }

const turnStart: FakeEvent = { type: 'turn/start', data: {} }
const turnEnd: FakeEvent = { type: 'turn/end', data: {} }
const userInput: FakeEvent = { type: 'user/message', data: { source: { kind: 'user', rpcId: 'rpc-1' } } }
const relay: FakeEvent = {
  type: 'user/message',
  data: { source: { kind: 'agent-message', form: 'relay', senderSessionId: 'other' } },
}
const subagentTask: FakeEvent = { type: 'user/message', data: { source: { kind: 'user' } } }
const peerInput: FakeEvent = {
  type: 'user/message',
  data: { source: { kind: 'user', rpcId: 'rpc-2', principal: { kind: 'peer' } } },
}
const scheduled: FakeEvent = { type: 'user/message', data: { source: { kind: 'schedule' } } }

/** A sender whose open turn the User started and nothing else entered. */
const userTurn: FakeEvent[] = [turnStart, userInput]

/** Mount the plugin on fake services: the caller's session log and the targets the controller can resolve. */
async function mount(options: {
  callerEvents?: FakeEvent[]
  archived?: string[]
  resolve?: (id: string) => Promise<ResolveResult>
} = {}) {
  const steered = new Map<string, SentMessage[]>()
  const resolved: string[] = []
  const tools = new Map<string, RegisteredTool>()
  const archivedSessionIds = options.archived ?? []
  const callerSession: FakeSession = { header: {}, events: options.callerEvents ?? userTurn }
  const resolveAgent = async (id: string): Promise<ResolveResult> => {
    resolved.push(id)
    if (options.resolve !== undefined) return options.resolve(id)
    return { agent: { steer: (message: SentMessage) => { steered.set(id, [...steered.get(id) ?? [], message]) } } }
  }
  const sessionProjections = {
    register: async (definition: ProjectionDefinition) => ({
      stateOf: (session: FakeSession) =>
        session.events.reduce((state, event) => definition.apply(state, event), definition.init(session.header, 0)),
      dispose: async () => {},
    }),
  }
  await apply({
    tools: { register: (tool: RegisteredTool) => { tools.set(tool.name, tool) } },
    sessionController: { resolveAgent },
    workspaceRegistry: { archivedSessionIds },
    sessionProjections,
  } as never)
  const caller = { id: 'caller', session: callerSession }
  const send = (args: unknown, exec: { agent?: unknown, signal?: AbortSignal } = { agent: caller }) =>
    tools.get('matriarch_send')!.execute(args, { signal: new AbortController().signal, ...exec })
  return { send, steered, resolved, caller }
}

describe('matriarch_send', () => {
  it('steers the target session with a relay message attributed to the caller and returns its id', async () => {
    const { send, steered } = await mount()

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

  it('rejects a call that has no calling agent without resolving the target', async () => {
    const { send, resolved } = await mount()

    await assert.rejects(
      send({ session_id: 'target', message: 'Hello' }, {}),
      { name: 'ToolContextUnavailableError', code: 'TOOL_CONTEXT_UNAVAILABLE' },
    )
    assert.deepEqual(resolved, [])
  })

  it('passes on a resolution failure unchanged', async () => {
    const notFound = Object.assign(new Error('session "missing" not found'), { code: 'session/not-found' })
    const { send } = await mount({ resolve: async () => ({ error: notFound }) })

    await assert.rejects(send({ session_id: 'missing', message: 'Hello' }), notFound)
  })

  describe('refuses before resolving the target', () => {
    const cases: [string, FakeEvent[], string][] = [
      ['a turn a relay started', [turnStart, relay], 'MATRIARCH_SEND_NO_USER_INPUT'],
      ['a User turn a relay entered later', [turnStart, userInput, relay], 'MATRIARCH_SEND_RELAY_ENTERED'],
      ['a subagent task, which has no composer request id', [turnStart, subagentTask], 'MATRIARCH_SEND_NO_USER_INPUT'],
      ['input from a peer other than the User', [turnStart, peerInput], 'MATRIARCH_SEND_NO_USER_INPUT'],
      ['a scheduled turn after a User turn ended', [turnStart, userInput, turnEnd, turnStart, scheduled], 'MATRIARCH_SEND_NO_USER_INPUT'],
      ['a turn after a relayed turn ended, started by a relay again', [turnStart, relay, turnEnd, turnStart, relay], 'MATRIARCH_SEND_NO_USER_INPUT'],
    ]
    for (const [name, callerEvents, code] of cases) {
      it(`a send from ${name}`, async () => {
        const { send, resolved, steered } = await mount({ callerEvents })

        await assert.rejects(send({ session_id: 'target', message: 'Hello' }), { code })
        assert.deepEqual(resolved, [])
        assert.equal(steered.size, 0)
      })
    }

    it('a send to the calling session itself', async () => {
      const { send, resolved } = await mount()

      await assert.rejects(send({ session_id: 'caller', message: 'Hello' }), { code: 'MATRIARCH_SEND_SELF' })
      assert.deepEqual(resolved, [])
    })

    it('a send to an archived session', async () => {
      const { send, resolved } = await mount({ archived: ['target'] })

      await assert.rejects(send({ session_id: 'target', message: 'Hello' }), { code: 'MATRIARCH_SEND_ARCHIVED' })
      assert.deepEqual(resolved, [])
    })
  })

  it('accepts a send from a User turn after an earlier relayed turn ended', async () => {
    const { send, steered } = await mount({ callerEvents: [turnStart, relay, turnEnd, turnStart, userInput] })

    await send({ session_id: 'target', message: 'Hello' })

    assert.equal(steered.get('target')?.length, 1)
  })

  it('refuses without steering a target archived while it was being resolved', async () => {
    const steer: SentMessage[] = []
    const archived: string[] = []
    const { send } = await mount({
      archived,
      resolve: async () => {
        archived.push('target')
        return { agent: { steer: (message: SentMessage) => { steer.push(message) } } }
      },
    })

    await assert.rejects(send({ session_id: 'target', message: 'Hello' }), { code: 'MATRIARCH_SEND_ARCHIVED' })
    assert.deepEqual(steer, [])
  })

  it('stops with the cancellation reason, and never steers, when the turn is cancelled during resolution', async () => {
    const steer: SentMessage[] = []
    const controller = new AbortController()
    const cancelled = new Error('cancelled by the user')
    let finishResolution = (): void => {}
    const { send, caller } = await mount({
      resolve: () => new Promise((resolve) => {
        finishResolution = () => { resolve({ agent: { steer: (message: SentMessage) => { steer.push(message) } } }) }
        controller.abort(cancelled)
      }),
    })

    const sending = send({ session_id: 'target', message: 'Hello' }, { agent: caller, signal: controller.signal })
    const stillWaiting = new Error('still waiting for the resolution')
    const deadline = new Promise((_resolve, reject) => { setTimeout(() => { reject(stillWaiting) }, 100).unref() })
    await assert.rejects(Promise.race([sending, deadline]), cancelled)
    finishResolution()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(steer, [])
  })
})
