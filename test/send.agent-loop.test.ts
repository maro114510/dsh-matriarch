import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { AgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as matriarch from '../src/index.ts'

type Agent = Awaited<ReturnType<AgentLoopTestHarness['create']>>

/** What the scripted model answers to one request: a tool call, or the closing text. */
type ModelStep =
  | { call: { name: string, args: Record<string, string> }, before?: () => Promise<void> }
  | { text: string }

/** Answers each session's model requests from its own script, and fails a request the script does not cover. */
class ScriptedModel extends LlmAdapter {
  readonly requests = new Map<string, number>()
  readonly #scripts: Record<string, ModelStep[]>

  constructor(scripts: Record<string, ModelStep[]>) {
    super()
    this.#scripts = scripts
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const session = options.sessionId as string
    const index = this.requests.get(session) ?? 0
    this.requests.set(session, index + 1)
    const step = this.#scripts[session]?.[index]
    if (step === undefined) throw new Error(`session "${session}" has no scripted answer for model request ${index + 1}`)
    if ('text' in step) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: step.text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: step.text } }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    await step.before?.()
    const block = { type: 'tool-call' as const, id: ToolCallId(`call-${session}-${index + 1}`), name: step.call.name, arguments: JSON.stringify(step.call.args) }
    yield { type: 'block-start', index: 0, blockType: 'tool-call' }
    yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

const sendTo = (session: string, message: string): ModelStep => ({ call: { name: 'matriarch_send', args: { session_id: session, message } } })

/**
 * Mount DSH's own agent loop, tool registry, and session projections with this
 * plugin, and create one real agent per session id. The session controller and
 * workspace registry belong to the DSH Host, so they are the only fakes: the
 * controller resolves the harness's agents and no session is archived.
 */
async function mountWorld(t: TestContext, scripts: Record<string, ModelStep[]>) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  const model = new ScriptedModel(scripts)
  ctx.llm.registerAdapter(['scripted'], model)
  ctx.tools.register(defineContentToolFixture({
    name: 'look_around',
    description: 'Return a fixed answer.',
    parameters: {},
    execute: async () => [{ type: 'text', text: 'nothing new' }],
  }))
  const agents = new Map<string, Agent>()
  ctx.provide('sessionController')
  ctx.provide('workspaceRegistry')
  ctx.set('sessionController', { resolveAgent: async (id: string) => ({ agent: agents.get(id) }) } as never)
  ctx.set('workspaceRegistry', { archivedSessionIds: [] } as never)
  await ctx.plugin(matriarch)
  const logs = new Map<string, SessionEvent[]>()
  ctx.on('session/event', (session, event) => { logs.set(session.id, [...logs.get(session.id) ?? [], event]) })
  const harness = await mountAgentLoopTestHarness(ctx)
  for (const id of Object.keys(scripts)) {
    agents.set(id, await harness.create(SessionId(id), { provider: 'scripted', model: 'scripted-model' }))
  }
  return {
    model,
    agent: (id: string): Agent => agents.get(id)!,
    log: (id: string): SessionEvent[] => logs.get(id) ?? [],
  }
}

/** What the User typing into a session's composer enters into it. */
const userInput = (text: string) => createUserMessage({
  content: [{ type: 'text', text }],
  source: { kind: 'user', rpcId: `rpc-${text}` },
})

const toolResults = (log: SessionEvent[]) => log.filter((event): event is SessionEvent<'tool/result'> => event.type === 'tool/result').map(event => event.data)
const relaysIn = (log: SessionEvent[]) => log.filter((event): event is SessionEvent<'user/message'> => event.type === 'user/message' && event.data.source.kind === 'agent-message').map(event => event.data)
const textOf = (content: readonly { type: string }[]) => content.map(block => 'text' in block ? block.text : '').join('')

describe('matriarch_send inside DSH\'s agent loop', () => {
  it('delivers the send of a turn the User started to the target session as a relay carrying the sender', async (t) => {
    const world = await mountWorld(t, {
      alpha: [sendTo('beta', 'Please review.'), { text: 'Sent.' }],
      beta: [{ text: 'Reviewed.' }],
    })

    world.agent('alpha').followup(userInput('tell beta to review'))
    await world.agent('alpha').whenIdle()
    await world.agent('beta').whenIdle()

    const [result] = toolResults(world.log('alpha'))
    assert.equal(result!.message.isError, false)
    const delivered = relaysIn(world.log('beta'))
    assert.equal(delivered.length, 1)
    const relay = delivered[0]!
    assert.deepEqual(JSON.parse(textOf(result!.message.content)), { message_id: relay.id })
    assert.deepEqual(relay.source, { kind: 'agent-message', form: 'relay', senderSessionId: 'alpha' })
    assert.equal(textOf(relay.content), 'Session alpha sent a message: Please review.')
    assert.equal(world.log('beta').filter(event => event.type === 'turn/start').length, 1)
  })

  it('refuses the send of a turn that only a relay started, and puts nothing in the third session', async (t) => {
    const world = await mountWorld(t, {
      alpha: [sendTo('beta', 'Pass this on to gamma.'), { text: 'Sent.' }],
      beta: [sendTo('gamma', 'Passing it on.'), { text: 'Could not pass it on.' }],
      gamma: [],
    })

    world.agent('alpha').followup(userInput('tell beta to pass it on'))
    await world.agent('alpha').whenIdle()
    await world.agent('beta').whenIdle()

    assert.equal(relaysIn(world.log('beta')).length, 1)
    const [refusal] = toolResults(world.log('beta'))
    assert.equal(refusal!.message.isError, true)
    assert.equal(refusal!.error?.code, 'MATRIARCH_SEND_NO_USER_INPUT')
    assert.equal(world.log('gamma').filter(event => event.type === 'user/message').length, 0)
    assert.equal(world.model.requests.get('gamma'), undefined)
  })

  it('refuses the send of a turn the User started once a relay has entered that turn', async (t) => {
    const stepOneReached = Promise.withResolvers<void>()
    const releaseStepOne = Promise.withResolvers<void>()
    const world = await mountWorld(t, {
      alpha: [sendTo('beta', 'Change of plan.'), { text: 'Sent.' }],
      beta: [
        { call: { name: 'look_around', args: {} }, before: async () => { stepOneReached.resolve(); await releaseStepOne.promise } },
        sendTo('gamma', 'Passing it on.'),
        { text: 'Could not send.' },
      ],
      gamma: [],
    })

    world.agent('beta').followup(userInput('look around, then tell gamma'))
    await stepOneReached.promise
    world.agent('alpha').followup(userInput('tell beta to change plan'))
    await world.agent('alpha').whenIdle()
    releaseStepOne.resolve()
    await world.agent('beta').whenIdle()

    const betaLog = world.log('beta')
    assert.equal(betaLog.filter(event => event.type === 'turn/start').length, 1)
    assert.equal(relaysIn(betaLog).length, 1)
    const refusal = toolResults(betaLog).at(-1)
    assert.equal(refusal?.message.isError, true)
    assert.equal(refusal?.error?.code, 'MATRIARCH_SEND_RELAY_ENTERED')
    assert.equal(world.log('gamma').filter(event => event.type === 'user/message').length, 0)
    assert.equal(world.model.requests.get('gamma'), undefined)
  })
})
