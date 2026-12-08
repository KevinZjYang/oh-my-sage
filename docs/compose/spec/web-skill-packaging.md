---
feature: web-skill-packaging
status: in-progress
updated: 2026-12-02
source: chore/web-skill-package
---

# 网页版镜像缺少规则 Skill

## Report
[Not finalized yet]

## [S1] Problem

用 `deploy/docker-compose.yml` 部署的网页版，AI 完全拿不到 `mijia-automation` 的规则知识，但它并不知道自己拿不到。

`.agents/skills/` 不进任何镜像：`.dockerignore` 排除了 `.agents`，`deploy/Dockerfile.web` 的运行阶段只拷 `.next` / `public` / `node_modules` / `package.json` / `next.config.js`，`deploy/docker-compose.yml` 也没有 skill 挂载卷。于是容器内：

- `src/server/skills/loader.ts:157` 读 `process.cwd()/.agents/skills`（即 `/app/.agents/skills`）——不存在，`scanSkillsDirectory` 返回空数组。
- `src/server/skills/loader.ts:165` 的用户级回退读 `HOME`，`node` 用户在 alpine 下是 `/home/node`——也没有。
- `getSkills()` 返回 `[]`，`formatSkillCatalogForPrompt()` 返回空字符串，系统提示里的 skill 目录整段消失。
- 但 `src/server/ai/prompts.ts:44,108,127` 仍硬编码让模型 `activate_skill("mijia-automation")`，走到 `src/server/ai/tools-adapter.ts:452` 返回 `success: false, error: 'Skill "mijia-automation" 不存在。可用的 Skills: '`。

结果：网页版建规则时缺节点语义、连线约束、变量创建方式这些知识，模型只能靠自身先验硬猜，且会把 "Skill 不存在" 当成环境噪声忽略。

MCP 镜像不受此问题影响：skill 在 MCP 模式下由客户端侧单独安装（`README.md:78` 的 `npx -y skills add`），服务端本来就不读它。npm 包同理（`files: ['dist', 'deploy']`）。

## [S2] Design

### S2.1 `.agents` 保留在构建上下文中

`.dockerignore` 删除 `.agents` 一行，并在原注释处说明原因。

取这个做法而不是 `!.agents/skills` 取反，是因为取反语义依赖 moby/patternmatcher 的父目录例外判定，属于"读代码才能确定"的行为；而 `.agents` 一共 14 个文件、约 125 KB，两个镜像共用同一构建上下文，留着它对 MCP 镜像只是上下文体积的零点几个百分点（`Dockerfile` 只 `COPY src`，不会把 `.agents` 带进镜像）。

注意 `*.md` 那行不受影响：`.dockerignore` 的 `*.md` 按 Go `filepath.Match` 语义只匹配上下文根目录，`docs.docker.com` 明确写明"子目录下的 markdown 仍然包含"，因此 `.agents/skills/**/*.md` 不会被它误伤。

### S2.2 运行阶段携带 skill

`deploy/Dockerfile.web` 运行阶段增加：

```dockerfile
COPY --from=build --chown=node:node /app/.agents ./.agents
```

从构建阶段取而不是从上下文直接取，是为了与既有 `--from=build` 拷法保持一致；`--chown=node:node` 是必须的，`loader.ts` 用 `fs.readFileSync` 读文件，容器以 `USER node` 运行，属主错会变成 EACCES。

`/app/.agents` 正是 `loader.ts:157` 的 `process.cwd()/.agents/skills` 期望位置，因此不需要新增环境变量或改 loader 逻辑。

### S2.3 部署文档说明网页镜像自带 skill

`deploy/README.md` 的网页版段落补一句：网页镜像已内置 `mijia-automation`，用镜像部署时不需要再执行 `skills add`；那条命令只针对 MCP 模式。

避免用户按根 README 的 MCP 快速开始去装一个网页版根本不读的 skill。

## [S3] Out of Scope

- 不改 `.dockerignore` 的其他条目，也不为 web 镜像单独引入 `deploy/Dockerfile.web.dockerignore`（Dockerfile 专属 ignore 文件会整份覆盖根 `.dockerignore`，需要复制全部规则，漂移风险大于收益）。
- 不让 MCP 镜像携带 skill：MCP 服务端不读它，skill 的发布线是客户端安装。
- 不改 loader 逻辑、不改 `prompts.ts` 里对 `activate_skill` 的硬编码。
- 本机无 Docker，镜像构建验证不在本地完成，交由 CI（`.github/workflows/docker-images-web.yml`）与用户侧确认；spec 的 Report 会如实标注这一点。

## Tasks

- [ ] T1: 特性文档 — acceptance: `docs/compose/spec/web-skill-packaging.md` 存在且与实施一致 (covers: S1)
- [ ] T2: `.dockerignore` 保留 `.agents` — acceptance: 该文件不再有独立的 `.agents` 排除行，且有注释说明为什么保留 (covers: S2.1)
- [ ] T3: web 运行阶段拷贝 skill — acceptance: `deploy/Dockerfile.web` 有 `COPY --from=build --chown=node:node /app/.agents ./.agents`，位置在 `USER node` 之前 (covers: S2.2, depends: T2)
- [ ] T4: 部署文档说明 — acceptance: `deploy/README.md` 网页版段落写明镜像自带 skill、`skills add` 只针对 MCP (covers: S2.3)
- [ ] T5: 验证与 review — acceptance: 合并后 `npx tsc --noEmit`、`npx tsc --noEmit -p tsconfig.mcp.json`、`npm run lint`、`npm run test:unit` 通过；SKILL.md（含上游改动）能被 loader 正常解析；独立子代理 review 无 critical (depends: T3, T4)

## Journey log

- 上游 4 个提交（`0f1d1a0..fb41cbd`）只改 `.agents/skills/mijia-automation/` 下两个文档，不动 `src/mcp`、不动版本号。查这个问题的过程中发现文档更新与镜像分发是两条独立发布线：skill 走客户端的 `skills add KevinZjYang/oh-my-sage`，所以上游修正必须合进 fork 的 main 才能到用户手里。
- 上游文档里"`mijia_patch_graph` 没有 `variables` 参数"的说法与本仓库代码矛盾（`src/mcp/tools/graph.ts:270,298,321` 早已支持），合并后本地文档与代码恢复一致。
