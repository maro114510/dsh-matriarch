# Session messaging

## Intent

A User who runs several DeepSeek Harness sessions side by side can tell one session to instruct another, without opening the other session.

When goals conflict, prefer them in this order.

1. A session that received a relay never keeps a chain of relays going without new User input.
2. Few parts. Build nothing that DSH itself provides.

Out of scope:

| Not handled here | Who handles it |
|---|---|
| Finding the Target's session ID | The User supplies it |
| Checking that the Target carried out the instruction | The User looks at the Target session |
| Listing, reading, or creating sessions, and notifications | The DSH Web GUI |
| Marking one session as the commander | Nobody. Every session that holds the tool follows the same rule |
| Any way to send that does not go through `matriarch_send` | DSH and other plugins |

## Participants and terms

| Name | Meaning |
|---|---|
| User | The person who owns the DSH profile and types into the Web GUI |
| Sender session | The session whose agent calls `matriarch_send` |
| Target session | The session the Sender session addresses |
| DSH Host | The DSH process that stores sessions, resolves a session ID to a live agent, and knows which sessions are archived |
| `matriarch_send` | The one tool this plugin adds. It decides whether a send is accepted |

Three terms are judged from the message source the DSH Host records.

| Term | Meaning | Recorded as |
|---|---|---|
| User input | A message the User typed into a session's composer | Source `kind` is `user`, with an `rpcId` and without a `principal` |
| Relay | A message one session's agent addressed to another session, whichever tool sent it | Source `kind` is `agent-message` |
| Enters a turn | The DSH Host recorded the message as part of that turn. A message still waiting in the inbox has not entered | A `user/message` event after the turn's start |

A message that cannot be shown to be User input is not User input. A task handed to a subagent, a scheduled task, a goal round, a retry, and an answer to a question all fall here.

`matriarch_send` delivers its text as a relay that carries the Sender session's ID. It never delivers it as User input.

## Main flows

### One send, and the attempt to pass it on

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant A as Sender session
    participant M as matriarch_send
    participant B as Target session
    U-)A: User input asking to instruct the Target
    A->>M: send text to the Target
    M-)B: relay, placed in the inbox
    M-->>A: message ID
    B->>B: run a turn that holds the relay
    opt the Target's agent tries to pass the instruction on
        B->>M: send text to a third session
        M-->>B: refused, a relay entered this turn
    end
```

### Checks inside `matriarch_send`

The checks run in this order. A refused send puts nothing in the Target's inbox, and the first three checks run before the DSH Host touches the Target, so they never restore a dormant session.

```mermaid
sequenceDiagram
    autonumber
    participant S as Sender session
    participant M as matriarch_send
    participant H as DSH Host
    participant T as Target session
    S->>M: send text to the Target
    M->>H: which messages entered the Sender's open turn?
    H-->>M: their sources
    break no User input entered the turn, or a relay entered it
        M-->>S: refused, with the reason
    end
    break the Target is the Sender session
        M-->>S: refused, with the reason
    end
    M->>H: is the Target archived?
    H-->>M: archived or not
    break the Target is archived
        M-->>S: refused, with the reason
    end
    M->>H: resolve the Target
    H-->>M: the Target's live agent, or an error
    break the DSH Host returned an error
        M-->>S: the DSH Host's error, unchanged
    end
    M->>H: is the Target archived?
    H-->>M: archived or not
    break the Target was archived meanwhile, or the Sender's turn was cancelled
        M-->>S: refused, with the reason
    end
    M-)T: relay, placed in the inbox
    Note over M,T: matriarch_send does not wait for the Target, and nothing comes back
    M-->>S: message ID
```

### What the Target does with an accepted relay

```mermaid
sequenceDiagram
    autonumber
    participant M as matriarch_send
    participant H as DSH Host
    participant T as Target session
    M->>H: resolve the Target
    opt the Target is dormant
        H->>T: restore from its log
    end
    H-->>M: the Target's live agent
    M-)T: relay, placed in the inbox as steering
    alt the Target is idle
        T->>T: start a new turn that holds the relay
    else the Target is running a step
        T->>T: finish the current step
        T->>T: take every steering message waiting in the inbox, in arrival order
        T->>T: continue the same turn with them
    end
```

A restored Target stays loaded afterwards.

What a relay meets in the inbox of a running Target:

| Already waiting or happening | What happens to the relay |
|---|---|
| Other steering messages, such as earlier relays | The relay waits behind them. The next step boundary takes all of them together, in arrival order. The inbox has no size limit |
| Prompts the User queued for later turns | The relay enters the current turn first. A turn does not end while steering is waiting, so queued prompts run after it |
| The Target waits for an answer or an approval | The current step does not end until that settles, so the relay waits until then |
| The User presses Stop before the relay is taken | The relay stays in the inbox and enters the Target's next turn |

A relay that enters a running turn can change the direction of the work in progress.

## Sending rule

`matriarch_send` accepts a send only when all four conditions hold.

| Condition | Reason |
|---|---|
| User input entered the Sender's open turn | One User input enters one turn, so the number of turns that can send is bounded by the number of User inputs. Detours through a subagent or a scheduled task are closed as well |
| No relay entered the Sender's open turn | An agent that saw a relay cannot pass it on. The condition also covers a relay that enters a running turn, so two turns the User started cannot keep interrupting each other with relays. A relay still waiting in the inbox does not count, because the agent has not seen it and it did not shape the send |
| The Target is not the Sender session | The send is pointless, and the relay arriving at the Sender would block the rest of its own sends |
| The Target is not archived, checked both before and after the DSH Host resolves it | The DSH Host refuses to run a step in an archived session. The relay would not run, yet the send would report success and a dormant session would have been restored. Resolution takes time, and the Target can be archived meanwhile |

Guarantees:

- A turn that a relay entered sends nothing afterwards.
- The number of turns that send never exceeds the number of User inputs.

Both hold whichever sessions hold the tool. They cover sends through `matriarch_send` only. They trust the DSH Host's record, so they do not hold against an agent that can pose as the User.

What a User sees as a result:

- A subagent cannot send unless the User types into the subagent's session directly.
- A session that received a relay cannot send until the User types into it and starts a turn that no relay enters. A message from a subagent to its parent is a relay too.

## Interface

| Input | Output |
|---|---|
| The Target's session ID, and the text | The ID of the accepted message |

Success means the relay was placed in the Target's inbox. It does not mean the Target ran it or finished. The DSH Host can discard a relay in the inbox before it runs.

`matriarch_send` never resends. Resending an instruction whose outcome is unknown can run it twice. The tool description tells the agent the same.

Failures other than a refusal by the sending rule, none of which put anything in the Target's inbox:

- The DSH Host cannot resolve the Target: its error is returned unchanged. An unknown session ID and a subagent's session ID fall here.
- The calling agent cannot be identified: refused.
- The Sender's turn was cancelled: nothing is sent.

The tool name starts with `matriarch_` so that it does not collide with the DSH send tool when both are enabled.

Facts for the checks are derived from the Sender session's log, through the mechanism the DSH Host provides for derived values. The plugin keeps no state that the log cannot rebuild, because DSH treats the session log as the only source of truth.

The plugin ships disabled. The User chooses in the profile which sessions hold the tool.

## Accepted risks

| Risk | What can happen | Limit |
|---|---|---|
| A manipulated send | Even in a turn that User input entered, hostile text in a tool result, such as a fetched web page, can steer the agent into sending. If the Target runs without approvals, this leads to arbitrary commands | The turn that receives the relay cannot send. The tool description tells the agent to send only when the User asks, and never to ask for a reply |
| Relay text stays in the session | The relay's text remains in the Target's context. When the User later types into the Target, that new turn may follow the leftover text and send | One hop per User input |
| No limit on sends within one turn | A turn that User input entered can send any number of times, to any number of sessions | Only while that turn lasts |
| A relay blocks sending | Any session that holds the tool can stop another session's open turn from sending, by relaying to it | Sending works again in the next turn that no relay enters |
| An agent that can pose as the User | An agent that can read the DSH Host's credentials, for example through a shell, can type into other sessions as the User. That input is recorded as User input | Not preventable here. Such an agent can drive other sessions without this plugin |

## Appendix: tracking upstream DSH

DSH is under active development, and its plugin surface changes between releases. Before changing this design or its implementation, read upstream through the newest alpha tag, not only the release the profile runs.

What to compare each time:

| Question | Where to look upstream |
|---|---|
| Does DSH ship its own send tool, and what does it refuse? | `docs/user/session-control.md` and `packages/session/tool-session-control` |
| Does DSH limit relay chains or the send rate? | The delivery limits in `docs/user/session-control.md` |
| Are the message source kinds this rule reads unchanged? | The `user`, `agent-message`, and `retry` sources in `packages/api/session-controller` and `packages/subagent/subagent` |
| Is the mechanism for derived values unchanged? | `packages/session/session-projection` |

Upstream at `dsh-v0.2.3-alpha.3` ships `session_send_message`, disabled by default. It refuses a send to the calling session and to an archived session, and its documentation states that the runtime applies no rate or hop limit. The first two conditions of the sending rule are what this plugin adds. When upstream ships an equivalent limit, retire `matriarch_send` in favor of the upstream tool.

## References

- [DSH send tool user guide](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.3/docs/user/session-control.md)
- [DSH design note: event-sourced sessions](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/.agents/notes/implemented/architecture/2026-06-11-event-sourced-sessions.md)
- [DSH design note: no new synchronous reads of session events](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md)
