/**
 * Host-only projection of what entered a session's open turn: whether User
 * input did, and whether a relay from another session did.
 * @module dsh-matriarch/turn-origin
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

/** What entered the open turn so far; both false between turns. */
export interface TurnOrigin {
  readonly userInput: boolean
  readonly relay: boolean
}

const NONE: TurnOrigin = Object.freeze({ userInput: false, relay: false })
const USER: TurnOrigin = Object.freeze({ userInput: true, relay: false })
const RELAY: TurnOrigin = Object.freeze({ userInput: false, relay: true })
const BOTH: TurnOrigin = Object.freeze({ userInput: true, relay: true })

function of(userInput: boolean, relay: boolean): TurnOrigin {
  return userInput ? (relay ? BOTH : USER) : (relay ? RELAY : NONE)
}

const turnOriginSchema = z.object({ userInput: z.boolean(), relay: z.boolean() }).strict()

/**
 * Whether a message source is input the User typed into a composer. A subagent
 * task, plan-mode text, and goal attachments also use `kind: 'user'` but carry
 * no composer request id; a non-owner peer carries a `principal`.
 */
function isUserInput(source: Record<string, unknown>): boolean {
  return source.kind === 'user' && typeof source.rpcId === 'string' && source.principal === undefined
}

/** The `matriarchTurnOrigin` unit. */
export const turnOriginProjection = {
  key: 'matriarchTurnOrigin',
  stateVersion: 1,
  stateSchema: turnOriginSchema,
  init: () => NONE,
  apply: (state: TurnOrigin, event: SessionEvent): TurnOrigin => {
    switch (event.type) {
      case 'turn/start':
      case 'turn/end':
        return NONE
      case 'user/message': {
        const source = event.data.source as unknown as Record<string, unknown>
        if (isUserInput(source)) return of(true, state.relay)
        if (source.kind === 'agent-message') return of(state.userInput, true)
        return state
      }
      default:
        return state
    }
  },
} satisfies ProjectionDefinition<'matriarchTurnOrigin', TurnOrigin>
