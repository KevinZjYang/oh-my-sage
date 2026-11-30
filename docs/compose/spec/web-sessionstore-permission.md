---
feature: web-sessionstore-permission
status: delivered
updated: 2026-12-01
source: main
---

# 网页版会话目录不可写导致聊天 500

## Report

**What was built** — Docker 网页版聊天 500 的根因是会话卷属主为 root、容器以 `node` 运行导致 `createSession()` 写入 `EACCES`。本次修好三个可自查性问题：`SessionStore` 构造时校验目录可写并抛出带绝对路径、errno 与 `chown -R node:node` 提示的中文错误；`POST /api/chat` 的 500 响应体返回不带 `Error: ` 前缀的真实原因；聊天页读取该响应体并展示，读不到时回退原状态码文案（对齐 `src/app/page.tsx` 的写法，并在读取被 abort 时正确让位给「停止」流程）。`deploy/README.md` 与 `deploy/docker-compose.yml` 补上卷属主要求与 EACCES 排障条目。根因本身靠运维命令 `docker compose exec -u 0 oh-my-sage-web chown -R node:node /app/.sessionstore` 消除，代码不自动改权限。

**Verification** —
- `node node_modules/typescript/bin/tsc --noEmit` → PASS（exit 0）
- `npm.cmd run lint`（next lint）→ PASS，无 warning 无 error
- `npm.cmd run test:unit` → PASS，189 tests / 188 pass / 1 skip / 0 fail
- 探针：`new SessionStore('<文件路径>/sub')` → `会话目录不可写：<绝对路径>（errno: ENOTDIR），请确认运行用户对其有写权限（Docker 部署可执行 chown -R node:node <绝对路径>）`；可写目录构造正常
- 探针：桩网关下调用 `POST /api/chat`，预流路径 200、会话创建成功；缺 LLM 配置时错误走 SSE `error` 事件（证明 500 只可能来自预流阶段，本次改动未影响正常流）
- 独立 review（general 子代理）：无 critical，2 项 major 中「errno 被吞」已修（现为 `（errno: ...）`），「文档未定稿」由本节解决；2 项 minor 采纳（`errorMessage` 重命名、AbortError 透传），另 2 项记录备查
- 未在真实 Docker 环境验证 chown 后的恢复效果（本机无 Docker），由用户在 NAS 上确认

## [S1] Problem

Docker 部署的网页版在聊天框发送消息时，前端只弹出 `发送失败: HTTP error! status: 500`。服务端日志显示真实原因是会话目录不可写：

```
Chat API error: Error: EACCES: permission denied, open '/app/.sessionstore/session_xxx.jsonl'
    at a.createSession (src/server/session/store.ts)
    at POST (src/app/api/chat/route.ts)
```

成因：`deploy/Dockerfile.web` 的镜像预建 `/app/.sessionstore` 并 `chown node:node`，容器以 `USER node` 运行；但用户在更早的镜像版本上创建过命名卷，卷根目录属主是 `root`，Docker 不会在挂载时纠正已存在卷的属主，于是 `createSession()` 写第一个 jsonl 就 `EACCES`。路由外层 `catch` 把异常转成 500，`POST /api/chat` 在流开始前就失败。

两个次生问题让故障难以自查：

1. `src/components/Chat.tsx:168` 只把 HTTP 状态码拼进提示，服务端返回的 `{error: "..."}` 被丢弃——用户看不到 `EACCES` 和路径。同类错误在 `src/app/page.tsx:180` 是会显示 `result.error` 的，两处行为不一致。
2. `SessionStore` 直接让 `fs` 的原始异常上浮，即使拿到消息也只是裸的 `EACCES ... open '...'`，不含"谁不可写、怎么修"。

## [S2] Design

### S2.1 会话目录不可写时给出可操作错误

`SessionStore`（`src/server/session/store.ts`）构造时把 `ensureDir()` 改为"建目录 + 校验可写"一步：

- `fs.mkdirSync(baseDir, {recursive: true})`（目录已存在时为 no-op），随后 `fs.accessSync(baseDir, fs.constants.W_OK)`。
- 任一步抛错时，抛出固定文案：`会话目录不可写：<baseDir>（errno: <code>），请确认运行用户对其有写权限（Docker 部署可执行 chown -R node:node <baseDir>）`。带上 errno 是因为 `EROFS` / `ENOSPC` / SELinux 拒绝都不是 chown 能解决的，只提示权限会引向无效操作。
- 不改变正常路径行为：目录存在且可写时构造函数行为与之前完全一致。

`getSessionStore()` 只在构造成功时缓存实例，因此修好权限后**无需重启容器**，下一个请求会自动重建 store 并恢复。

### S2.2 500 响应透出真实错误文本

`POST /api/chat`（`src/app/api/chat/route.ts`）外层 `catch` 已返回 `{error: String(error)}`，改为 `{error: error instanceof Error ? error.message : String(error)}`，去掉 `Error: ` 前缀，让响应体里的文本可以直接给人看。

### S2.3 聊天页展示服务端错误详情

`src/components/Chat.tsx` 的 `if (!response.ok)` 分支改为先尝试读取响应 JSON：

- 读到 `error` 字段（字符串）就用它作为抛出的错误消息；
- 读不到（非 JSON、无该字段、解析失败）时回退到现有文案 `HTTP error! status: <status>`；
- 读响应体期间抛出的 `AbortError` 原样上抛，让用户点「停止」时仍走中止分支，不误报失败。

提示仍是 `发送失败: <message>`，与 `page.tsx` 展示 `result.error` 的做法保持一致。此改动只影响失败分支，成功的 SSE 流程不动。

### S2.4 部署文档补充权限说明

`deploy/README.md`：

- 「方式三：私有服务器（Docker）」段落补一句：网页版会话历史落在命名卷 `oh-my-sage-web-session`（挂到 `/app/.sessionstore`），容器以 `node` 用户运行，卷属主必须是 `node`。
- 「排障」新增条目：`POST /api/chat` 500 且日志为 `EACCES ... /app/.sessionstore/...` 时，执行 `docker compose exec -u 0 oh-my-sage-web chown -R node:node /app/.sessionstore`；修完不必重启容器，也不要删卷（卷里是历史会话）。

`deploy/docker-compose.yml` 的卷挂载处加一行注释，提示属主要求与修复命令。

## [S3] Out of Scope

- 不改变镜像的用户模型（不引入 root 入口脚本自动 `chown`，也不切换到其他存储后端）。该选项已与用户讨论过，本次不采纳。
- 不改动其他 API 路由的 500 文案与前端错误展示（`/api/devices`、`/api/sessions` 等保持现状）。
- 不为权限校验补自动化测试：`chmod` 在 Windows 上对目录无效，无法写出跨平台可靠的用例（现状 `tests/` 全绿且不触碰真实网关）。

## Tasks

- [x] T1: 特性文档 — acceptance: `docs/compose/spec/web-sessionstore-permission.md` 存在且描述与实施一致 (covers: S1)
- [x] T2: `SessionStore` 不可写时报可操作错误 — acceptance: 目录不可写时构造函数抛出的消息含目录绝对路径与 `chown -R node:node` 提示；可写目录行为不变 (covers: S2.1)
- [x] T3: `/api/chat` 500 响应体为纯错误消息 — acceptance: 响应 JSON 的 `error` 不含 `Error: ` 前缀 (covers: S2.2)
- [x] T4: 聊天页展示服务端错误 — acceptance: 服务端返回 `{error}` 时 toast 显示该文本；无 body 时仍是 `HTTP error! status: <code>` (covers: S2.3, depends: T3)
- [x] T5: 部署文档与 compose 注释 — acceptance: `deploy/README.md` 排障含 EACCES 条目，Docker 段落说明卷属主要求；compose 卷挂载处有注释 (covers: S2.4)
- [x] T6: 验证与 review — acceptance: `npx tsc --noEmit`、`npm run lint` 通过，独立子代理 review 无 critical (depends: T2, T4, T5)

## Journey log

- 定位过程：`/api/chat` 的流内异常会转成 SSE `error` 事件、HTTP 200，所以 500 必然发生在流开始之前（请求体解析、`new Agent()`、`loadSession()` 读历史、`createSession()` 写文件）。服务端日志确认落在最后一个：新建会话时 `writeFileSync` 撞 `EACCES`。
- review 带回来的两个坑，后续动这块代码要留意：只读目录用裸 `catch` 包住会连 `EROFS` / `ENOSPC` 一起说成"权限问题"，必须把 errno 透出去；前端在 `!response.ok` 分支读响应体时若裸 catch 会把 `AbortError` 吞掉，导致「停止」被误判成「发送失败」。
