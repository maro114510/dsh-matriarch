# dsh-matriarch

One DeepSeek Harness chat that leads every other session, the way the matriarch leads an orca pod.

This package adds the one piece DSH 0.2.2 lacks for that: `matriarch_send`, a tool that sends a message to another ordinary session. Listing and reading sessions need no plugin, and starting new work uses the built-in subagent tools.

```mermaid
flowchart LR
    U[You] --> M[Matriarch chat]
    M -->|matriarch_send| S[Other sessions]
    M -->|subagent| W[New work]
    M -->|read logs| S
```

## The tool

| Argument | Meaning |
|---|---|
| `session_id` | The target session. It may be in another workspace |
| `message` | Text to deliver |

The result is `{ "message_id": "..." }`. It means the target accepted the message, not that it acted on it or replied.

| Target state | What happens |
|---|---|
| Running | Reads the message at its next step |
| Idle | Starts a turn |
| Dormant | Resumes, then starts a turn |

The tool runs no checks of its own. An unknown or subagent session fails with the error DSH returns. The tool does not stop a send to the calling session itself, to an archived session, or of a blank message, so the rules below forbid them.

The target sees the message as `Session <caller id> sent a message: <message>`.

## Install

Requires DSH 0.2.2-rc.5 or a later 0.2 release, Node 26, and pnpm.

```sh
pnpm install
pnpm build
dsh plugin --profile web add "$PWD"
```

The row ships disabled, because any agent that sees the tool can message any ordinary session. Enable it in `~/.dsh/profiles/web/cordis.patch.yml`, then restart the profile:

```yaml
- id: matriarch
  disabled: false
```

## Set up the matriarch chat

1. Make a folder for it, such as `~/matriarch`, so that it gets a workspace of its own.
2. Put the `AGENTS.md` below in that folder. DSH loads it into every session started there.
3. Start a session in that folder.

````markdown
# Matriarch

You lead the other DSH sessions on this machine. You answer about them, and you send them instructions only when asked.

## List sessions

```sh
ls -dt ~/.dsh/sessions/*/session-* | head -20
```

The parent folder name is the working directory, with `/` written as `-`.

## Read a session

```sh
zstd -dc ~/.dsh/sessions/<folder>/<session>/session.v4.jsonl.zstd | tail -n 20
```

Read only. Never write under `~/.dsh/sessions`.

## Rules

- Answer from the list first, and read a session only when asked about it.
- Send with `matriarch_send` only when asked, and never ask the recipient to reply.
- Never send to this session itself, to an archived session, or an empty message.
- Report a send as accepted, never as done.
- Start new work with the subagent tool.
- Do not poll. Read again only when asked.
````

## Limits

- Reading logs depends on the internal log format, which a DSH release can change.
- Nothing limits how often two sessions message each other. The tool description and the rules above are the only guard.
- DSH 0.2.3 ships an official `session_send_message`. Move to it once it reaches a release you run.

## Develop

```sh
pnpm typecheck
pnpm test
pnpm build
```

## License

[MIT](LICENSE)
