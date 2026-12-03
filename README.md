# dsh-matriarch

[![ci](https://github.com/maro114510/dsh-matriarch/actions/workflows/ci.yml/badge.svg)](https://github.com/maro114510/dsh-matriarch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/maro114510/dsh-matriarch)](LICENSE)

Tell one DeepSeek Harness session to instruct another, from the chat you are already in.

This package adds `matriarch_send`, a tool that sends a message to another ordinary session. DSH 0.2.2 has no such tool, and the one DSH 0.2.3 alphas ship applies no limit on relay chains. `matriarch_send` refuses any send that would pass a relay on without new input from you, so two sessions cannot keep waking each other. The design is in [docs/design/session-messaging.md](docs/design/session-messaging.md).

## The tool

| Argument | Meaning |
|---|---|
| `session_id` | The target session. It may be in another workspace |
| `message` | Text to deliver |

The result is `{ "message_id": "..." }`. It means the target's inbox accepted the message, not that the target acted on it or replied.

| Target state | What happens |
|---|---|
| Idle | Starts a turn |
| Running | Reads the message at its next step |
| Dormant | Resumes, then starts a turn |

The target sees the message as `Session <caller id> sent a message: <message>`.

A send is refused, and nothing reaches the target, when:

| Refusal | Error code |
|---|---|
| You did not type into the sender's current turn, for example it is a subagent or a scheduled turn | `MATRIARCH_SEND_NO_USER_INPUT` |
| A message from another session entered the sender's current turn | `MATRIARCH_SEND_RELAY_ENTERED` |
| The target is the sender itself | `MATRIARCH_SEND_SELF` |
| The target is archived | `MATRIARCH_SEND_ARCHIVED` |
| The sender's turn was cancelled while the target was being resumed | The cancellation reason |

An unknown session or a subagent session fails with the error DSH returns.

## Install

Requires DSH 0.2.2-rc.5 or a later 0.2 release.

```sh
dsh plugin --profile web add dsh-matriarch
```

The row ships disabled, because any agent that sees the tool can message any ordinary session. Enable it in `~/.dsh/profiles/web/cordis.patch.yml`, then restart the profile:

```yaml
- id: matriarch
  disabled: false
```

## Use

Type into any session that holds the tool, and name the target session's ID:

> Send session-1234 "run the tests and summarize the failures".

To see what the target did, open the target session.

## Compatibility

| DSH version | Status | Basis |
|---|---|---|
| 0.2.2-rc.5 | Checked | CI typechecks, tests, and builds against the DSH packages pinned at this version |
| `>=0.2.2-rc.5 <0.3.0-0` | Declared supported range | `engines.dsh` and the peer dependencies in `package.json` |
| Outside that range | Not supported | The declared range excludes it |

## Limits

- A relay's text stays in the target's context. When you later type into the target, that turn may follow the leftover text and send. Each such hop needs your input.
- A turn you started can send any number of times while it lasts.
- An agent that can read the DSH Host's credentials, for example through a shell, can type into other sessions as you. This plugin cannot prevent that.
- Move to DSH's own send tool once a release you run ships an equivalent limit.

## Develop

Requires Node 26 and pnpm.

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## License

[MIT](LICENSE)
