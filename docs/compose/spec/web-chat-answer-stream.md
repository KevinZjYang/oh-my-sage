---
feature: web-chat-answer-stream
status: delivered
updated: 2026-12-01
source: main
---

# 网页版聊天回答没有文字

## Report

**What was built** — 正文不再依赖流末尾那一条事件，也不会因为 TCP 分片被丢掉。客户端新增 `src/lib/sse.ts`（带跨 chunk 缓冲与 `TextDecoder{stream:true}` 的增量 SSE 解析器）和 `src/lib/chatStream.ts`（本轮助手状态机：`text` 增量累积成正文，`complete` 只做定稿，工具结果按 `toolCallId` 配对，空选项的 `waiting_input` 也保留问题）。`Chat.tsx` 改为边流边把正文渲染进气泡，折叠面板只留工具标签；`ask_user` 选项为空时也出卡片（问题 + 「也可直接输入自定义回复」）。服务端 `agent.ts` 把 `text-delta` 作为 `text` 事件下发（不再伪装成 `thinking`），`tool_start` / `tool_result` 补发 `toolCallId`，落库不再写入重复的 `thinking` 字段。`needsUserInput` 回合仍不发 `complete`，但正文已由 `text` 事件送达并落库。

**Verification** —
- `node node_modules/typescript/bin/tsc --noEmit` → PASS（exit 0）
- `npm.cmd run lint`（next lint）→ PASS，无 warning 无 error
- `npm.cmd run test:unit` → PASS，209 tests / 208 pass / 1 skip / 0 fail（改动前基线 189 / 188 / 1；新增 20 个用例：`tests/web/sse.test.ts` 7、`tests/web/chatStream.test.ts` 11、`tests/server/agent-text-stream.test.ts` 2）
- 浏览器实测（Playwright，`next dev` + 页面内伪造 `/api/chat` SSE 响应，1348 字节按 97 字节一段切分，必然切断中文）：正文气泡逐字等于期望文本（162 字符）、无 U+FFFD；两个工具的结果故意乱序返回，标签为 `get_devices=success` / `get_graph=error`（按到达顺序配对会正好反过来，证明 `toolCallId` 生效）；`ask_user` 选项卡片出现两个按钮与提示文案。截图已确认。
- 独立 review 两轮：第一轮抓到 2 个 critical（`agent.ts` 被 GBK 写回产生 92 个 U+FFFD；`toolCallId` 从未真正下发导致单测假阴性），均已修复；第二轮确认两项已修好、minor 全部落地、无阻塞项。
- 未在真实网关 / 真实 LLM 上验证：本机无 `.env`，端到端链条由 mock LLM 服务端测试 + 浏览器伪流覆盖。

## [S1] Problem

网页版聊天里，Agent 跑完一轮工具后经常只剩一个可折叠的「执行过程」标签行，下面**没有正文气泡**，也没有 `ask_user` 的选项卡片。用户看到的是「工具都调用完了，但一句话都没说」。现象是间歇性的，同一句话重试有时又有正文。

截图对应的是提示词规定的标准流程（`src/server/ai/prompts.ts:51-56`）：`get_devices → get_device → activate_skill → get_graphs → get_graph ×2 → ask_user`，也就是模型正常产出了方案与选项，但界面把它们丢了。

两个独立缺陷叠加造成这个结果：

1. **正文只在最后一刻一次性下发。** `src/server/agent/agent.ts:370-374` 把模型的每个 `text-delta` 当作 `thinking` 事件下发，前端塞进折叠的「思考」面板（`src/components/Chat.tsx:485-496`）；真正显示成回答的正文，只由末尾那一条 `complete` 事件的 `message` 承载（`agent.ts:443`）。而 `needsUserInput` 分支（`agent.ts:420-433`）直接 `return`，根本不发 `complete`。所以正文是否出现，取决于末尾那一条事件是否到达。
2. **客户端 SSE 解析没有跨 chunk 缓冲。** `src/components/Chat.tsx:195-239`：`decoder.decode(value)` 不带 `{stream:true}`，每个网络 chunk 直接按 `\n` 切开解析，`JSON.parse` 失败就整条丢弃（只 `console.warn`）。事件边界和 TCP 分片边界无关，被切断的那条就永久丢失。丢得最狠的恰好是整轮最大的两条事件——承载全部正文的 `complete`、以及末尾的 `waiting_input`；工具标签因为是小事件、先到先渲染（`tool_start` 到达即出标签），于是界面只剩下「执行过程」。

次生问题（同一段代码）：

- `Chat.tsx:213-219` 的 `tool_result` 用 `lastIndex` 回填，模型并行发起多个工具调用时结果会错配到别的工具上（服务端已用 `toolCallId` 的 Map 修过同类问题，见 `agent.ts:363-402` 与 `tests/server/agent-parallel-tools.test.ts`）。
- `Chat.tsx:226-227` 只有 `options` 非空才记 `waitingInput`；模型发 `ask_user` 但选项为空时，界面既没有正文也没有卡片，完全静默。
- 折叠面板里那块「思考」其实是正文的副本（`fullText` 与 `thinkingText` 同时累加同一份 delta），把正文重复展示了一遍。

## [S2] Design

### S2.1 客户端 SSE 增量解析器

新增 `src/lib/sse.ts`，把「字节块 → 完整事件载荷」做成纯函数式的有状态解析器：

- `createSseParser()` 返回 `{ push(chunk: Uint8Array): string[], flush(): string[] }`。
- 解码用 `new TextDecoder().decode(chunk, {stream: true})`，避免多字节 UTF-8 字符被 chunk 边界切断变成乱码。
- 用字符串缓冲累积，按 SSE 事件分隔符（`\n\n` / `\r\n\r\n`）切出完整事件块，**未凑齐的尾串留在缓冲里等下一个 chunk**。
- 一个事件块内收集所有 `data:` 行（冒号后的单个前导空格可有可无），按行用 `\n` 拼接；`event:` / `id:` / `retry:` 与以 `:` 开头的注释行忽略；无 `data:` 行的块不产出载荷。
- `flush()` 冲掉解码器残留，并把剩余缓冲当作最后一个事件处理（服务端每条事件都以 `\n\n` 收尾，正常路径下残留为空）。
- 解析器不认识业务语义：`[DONE]` 由调用方判断。

### S2.2 回合状态机

新增 `src/lib/chatStream.ts`，把「流事件 → 本轮助手状态」从组件里抽出来，做成可单测的纯函数：

```ts
interface TurnState {
    answer: string;              // 正文（渲染进气泡）
    thinking: string;            // 兼容旧服务端的 thinking 事件
    toolCalls: StreamToolCall[]; // 执行过程标签
    waiting: { question: string; options: string[] } | null;
    error: string | null;
    finished: boolean;
}
createTurnState(): TurnState
applyAgentEvent(state: TurnState, event: unknown): TurnState   // 返回新对象，不改入参
```

事件语义（`applyAgentEvent`）：

- `text`：`answer += content`。这是正文的唯一来源，边到边渲染。
- `thinking`：旧服务端把正文也发成 `thinking`（版本错配：PWA 缓存的旧客户端 / 未重启的旧服务端），因此 `thinking += content` **并同时** `answer += content`，保证旧服务端下正文照样出现在气泡里。
- `tool_start`：追加一条 `{toolCallId, tool, args, success: false}`。
- `tool_result`：优先按 `toolCallId` 回填；找不到（该 `tool_start` 丢了）才回填最后一条还没有结果的条目；连条目都没有时补一条，保证标签不消失。`success = result?.success !== false`。- `complete`：`message` 非空时**覆盖** `answer`（服务端全量文本更权威，也顺手消掉 `thinking` 兼容路径可能造成的重复）；`message` 为空时保留已累积的 `answer`——这一条是本次修复的核心：丢 `complete` 不再等于没有正文。置 `finished = true`。
- `waiting_input`：`waiting = {question: question ?? '', options: options ?? []}`，置 `finished = true`。
- `error`：记 `error`，置 `finished = true`。
- 其他/未知 `type`：原样返回（前向兼容）。

### S2.3 服务端正文事件与 ask_user 分支

`src/server/agent/agent.ts`：

- `text-delta` 分支改为 `yield {type: 'text', content: chunk.textDelta}`（`AgentOutput` 里本就有这个成员，`agent.ts:19`）。正文从此在流里连续下发，不再伪装成 `thinking`。
- 删掉 `thinkingText` 以及落库时的 `thinking` 字段写入（它本来就是 `fullText` 的副本）；`SessionMessage.thinking` 字段保留，只用于读取历史会话。
- `Agent.chat()` 由累加 `thinking` 改为累加 `text`。
- `needsUserInput` 分支保持「不发 `complete`、直接 `return`」的语义不变：正文已经通过 `text` 事件流式送达，前端由 S2.2 的状态机持有，不再依赖 `complete`。
- `tool_start` / `tool_result` 事件补下发 `toolCallId`（`AgentOutput` 类型同步声明为必填）：服务端本来就按 `toolCallId` 管理并行调用，但事件里没带，客户端只能退化成按到达顺序配对，并行调用时 args 会配到别人的 result 上。

### S2.4 Chat 组件接线

`src/components/Chat.tsx`：

- 用一个 `streamTurn`（`TurnState`）替换 `streamThinking` / `streamToolCalls` / `streamFinalContent` 三个状态；读流改成 `parser.push(value)` + `applyAgentEvent`，流结束后 `parser.flush()` 再消费一次。
- 流式渲染：正文直接用 `streamTurn.answer` 渲染进气泡（边流边出字），折叠面板只放工具标签，去掉「思考」块（旧服务端的 `thinking` 已经并进 `answer`，历史消息里的思考块照旧显示）。
- 流结束后：助手消息正文取 `streamTurn.answer`，`process.toolCalls` 取回填好的标签；`waiting_input` 一律写入 `waitingInput`——选项为空时卡片只显示问题与「也可直接输入自定义回复」，不再静默。等待选择的回合也会落一条带正文的助手消息（改动前服务端不发 `complete`，这里必然为空串），这样「方案写在正文里 + 选项在卡片里」的回合在界面上不会凭空少掉正文。
- 选项卡片渲染条件由 `waitingInput.options.length > 0` 改为 `waitingInput` 存在即显示。
- `handleStop` / 会话切换 / 发送新消息时重置成 `createTurnState()`。
- `JSON.parse` 失败仍只 warn（此时已是真正的脏数据，不再承担丢事件的职责）。

### S2.5 回归测试

- `tests/web/sse.test.ts`：单块完整事件；事件跨 chunk 切断；中文在多字节中间被切断（不得出现 U+FFFD）；一个 chunk 塞多条事件加前后残片；注释行 / `[DONE]` / 空行不产出载荷；`\r\n\r\n` 分隔；`flush()` 收尾。
- `tests/web/chatStream.test.ts`：正文增量累积；`complete.message` 覆盖累积值；`complete.message` 为空时保留累积正文（关键回归）；`tool_result` 按 `toolCallId` 乱序回填不错配；`waiting_input` 空选项仍保留问题；**端到端**：把一轮完整对话按路由的 `data: ...\n\n` 包装成字节流，用极端切分（如每 97 字节一刀）喂进解析器 + 状态机，最终正文与原文逐字相同。
- `tests/server/agent-text-stream.test.ts`：沿用 `tests/server/agent-parallel-tools.test.ts` 的本地 mock LLM 手法。用例一：两步对话（正文 + 工具调用 + 正文收尾）必须产出 `text` 事件且不再产出 `thinking`，`complete.message` 含两段正文，落库 `content` 非空。用例二：`ask_user` 触发 `needsUserInput` 的回合必须产出 `waiting_input`（带选项）并且调用前的正文已经通过 `text` 事件送达、落库 `content` 非空、没有 `complete`。

## [S3] Out of Scope

- 不改提示词、不改模型、不改任何工具的行为与参数。
- 不改 MCP 模式的输出（`src/mcp/` 不经过这条链路）。
- 不做流的中断重连 / 断点续传 / 事件序号校验；不引入 SSE 的 `event:` / `id:` 字段（仍只用 `data:`）。
- 不加「本轮没有文字回复」之类的占位提示（用户已明确选掉这一档）；模型真的一个字都没写时，界面仍只显示执行过程。
- 不动历史会话里已有 `thinking` 的展示与回放。
- 不改 `/api/chat` 的 SSE 帧格式与错误处理路径。

## Tasks

- [x] T1: 特性文档 — acceptance: `docs/compose/spec/web-chat-answer-stream.md` 与实施一致 (covers: S1)
- [x] T2: SSE 增量解析器 — acceptance: 事件被任意切分后仍能完整还原，中文无乱码，`tests/web/sse.test.ts` 全绿 (covers: S2.1)
- [x] T3: 回合状态机 — acceptance: `complete` 丢失时 `answer` 仍保留正文；并行工具结果按 `toolCallId` 配对；空选项 `waiting_input` 仍带问题；`tests/web/chatStream.test.ts` 全绿 (covers: S2.2)
- [x] T4: 服务端正文事件 — acceptance: 一轮含工具调用的对话产出 `text` 事件、不产出 `thinking`；`ask_user` 回合产出 `waiting_input` 且落库正文非空；`tests/server/agent-text-stream.test.ts` 全绿 (covers: S2.3)
- [x] T5: Chat 组件接线上新链路 — acceptance: 正文边流边渲染进气泡，折叠面板只剩工具标签，空选项的 ask_user 出卡片 (covers: S2.4, depends: T2, T3)
- [x] T6: 验证与 review — acceptance: `npx tsc --noEmit`、`npm run lint`、`npm run test:unit` 全绿，独立子代理 review 无 critical (depends: T1, T2, T3, T4, T5)

## Journey log

- 定位方法：客户端只对「事件被切断」这一件事 `console.warn`，而被切断的偏偏是最大的两条事件（`complete` 承载全量正文、`waiting_input` 在末尾），工具标签是小事件且 `tool_start` 到达即渲染——这个「标签在、正文没」的组合本身就是分片丢弃的指纹，而不是模型没说话。
- 写 mock LLM 测试时踩到：`node:test` 里一旦抛的是 uncaughtException（而不是断言失败），`finally` 里的 `server.close()` 不会执行，进程会一直挂着且看不到失败原因；用 `tsx --test --test-force-exit --test-reporter=tap` 才能拿到 `error: 'res.write is not a function'` 这类真话。以后调这条链路先上 force-exit 再看输出。
- 第一次改 `agent.ts` 时图省事用 `(Get-Content -Raw) -replace ... | Set-Content` 做批量替换，结果整个文件被按 GBK 写回，92 个 U+FFFD 散落到注释和**发给 LLM 的压缩提示词**里，而 tsc / lint / 单测全绿、完全看不出来（由独立 review 发现）。结论：PowerShell 不做 UTF-8 源码编辑，改源码只用编辑器工具（`edit`），并养成改完 `U+FFFD` 计数对比基线的习惯。
- review 抓住的第二个真问题：客户端按 `toolCallId` 配对，但服务端事件里根本没这个字段，于是生产路径永远退化成按到达顺序配对，而单测自己伪造了该字段，形成假阴性。跨端事件协议的测试必须以服务端 `yield` 的真实形状为准。
