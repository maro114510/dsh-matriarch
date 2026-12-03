# dsh-matriarch

[English](README.md)

无需离开当前聊天，就能让一个 DeepSeek Harness 会话向另一个会话下达指令。

本软件包新增 `matriarch_send`，这个工具可以向另一个普通会话发送消息。DSH 0.2.2 没有这样的工具，而 DSH 0.2.3 alpha 版自带的工具不限制转发链。`matriarch_send` 会拒绝任何未经你新输入、就把转发继续传下去的发送，因此两个会话无法互相不断唤醒。设计说明见 [docs/design/session-messaging.md](docs/design/session-messaging.md)。

## 工具

| 参数 | 含义 |
|---|---|
| `session_id` | 目标会话，可以位于其他工作区 |
| `message` | 要投递的文本 |

返回结果为 `{ "message_id": "..." }`。它只表示目标的收件箱已接收该消息，并不表示目标已据此行动或已回复。

| 目标状态 | 结果 |
|---|---|
| 空闲 | 开始一个回合 |
| 运行中 | 在下一步读取该消息 |
| 休眠 | 恢复，然后开始一个回合 |

目标看到的消息形如 `Session <caller id> sent a message: <message>`。

出现以下情况时，发送会被拒绝，目标不会收到任何内容：

| 拒绝原因 | 错误码 |
|---|---|
| 发送方当前回合不是由你输入触发的，例如它是子智能体或定时触发的回合 | `MATRIARCH_SEND_NO_USER_INPUT` |
| 来自另一个会话的消息进入了发送方的当前回合 | `MATRIARCH_SEND_RELAY_ENTERED` |
| 目标就是发送方自己 | `MATRIARCH_SEND_SELF` |
| 目标已归档 | `MATRIARCH_SEND_ARCHIVED` |
| 在恢复目标的过程中，发送方的回合被取消 | 取消原因 |

未知会话或子智能体会话会以 DSH 返回的错误失败。

## 安装

需要 DSH 0.2.2-rc.5 或更高的 0.2 版本。

```sh
dsh plugin --profile web add dsh-matriarch
```

该条目默认禁用，因为任何能看到此工具的智能体都可以向任意普通会话发送消息。请在 `~/.dsh/profiles/web/cordis.patch.yml` 中启用，然后重启该 profile：

```yaml
- id: matriarch
  disabled: false
```

## 使用

在任何持有该工具的会话中输入内容，并指明目标会话的 ID：

> Send session-1234 "run the tests and summarize the failures".

要查看目标做了什么，请打开目标会话。

## 限制

- 转发的文本会保留在目标的上下文中。之后你向目标输入内容时，该回合可能会沿用残留的文本并继续发送。每一次这样的转发都需要你的输入。
- 由你发起的回合在持续期间可以发送任意多次。
- 能够读取 DSH Host 凭据的智能体，例如通过 shell，可以冒用你的身份向其他会话输入内容。本插件无法阻止这一点。
- 一旦你运行的版本自带了同等限制，就请改用 DSH 自己的发送工具。

## 开发

需要 Node 26 和 pnpm。

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## 许可证

[MIT](LICENSE)
