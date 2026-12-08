---
feature: web-skill-packaging
status: delivered
updated: 2026-12-02
source: main
---

# 网页版镜像缺少规则 Skill

## Report

**What was built** — 网页版镜像现在带 `mijia-automation` 规则 Skill。`.dockerignore` 不再排除 `.agents`（该目录 14 个文件约 125 KB，随构建上下文一起进，MCP 镜像仍只 `COPY src` 不受影响）；`deploy/Dockerfile.web` 运行阶段在 `USER node` 之前 `COPY --from=build --chown=node:node /app/.agents ./.agents`，落点正是 `loader.ts` 期望的 `process.cwd()/.agents/skills`。`docker-images-web.yml` 的 `paths` 补 `.agents/**` 与 `.dockerignore`、`docker-images-mcp.yml` 补 `.dockerignore`，使 skill 内容变化会触发镜像重建。文档侧 `deploy/README.md` 与根 `README.md` 的 FAQ 都改为区分模式（MCP 装 skill，网页镜像自带）。同一分支合并了上游 `0f1d1a0..fb41cbd` 4 个提交（仅改 skill 的两个中文文档）。

**Verification** —
- `node node_modules/typescript/bin/tsc --noEmit` → PASS（exit 0）
- `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.mcp.json` → PASS（exit 0）
- `npm.cmd run lint` → PASS，No ESLint warnings or errors
- `npm.cmd run test:unit` → PASS，209 tests / 208 pass / 1 skip / 0 fail
- 探针（真实 loader，`npx tsx -e`）：仓库根作为 cwd → 加载 `mijia-automation`，13 个 resources、正文 19974 字节，frontmatter 解析正常（证明上游改动未破坏 skill）
- 探针：只含 `.agents` 的临时目录作为 cwd → 仍加载 `mijia-automation`，证明运行阶段只要有 `/app/.agents` 就够
- 两个 workflow YAML 用 `yaml` 包解析 → PASS，`paths` 列表含新增项
- 独立 review（general 子代理两轮）：无 critical；第一轮 1 项 major（发布 workflow `paths` 漏 `.agents/**`）已修并复查通过
- 推 `main` 到 fork（`358fa1e`）后 CI 实构建：`Docker Images (Web)` 成功，日志含 `#17 [stage-1 8/9] COPY --from=build --chown=node:node /app/.agents ./.agents`，导出 manifest `sha256:69bbb3f7…` 与 Docker Hub 上 `0.1.5` / `latest` 的 digest 一致（2026-12-08T10:46Z 推送）；`Docker Images (MCP)` 同批成功，也是 `0.1.5`
- 同批 `CI` 运行结论为 failure，但属既存问题：三个 `macos-latest` job 为 `cancelled`，与改动前 `95c06bc` 那次运行的签名完全相同（`PRE-EXISTING: ci-macos-cancelled`），其余 job 全 success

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

### S2.4 镜像重建的触发路径包含 skill

skill 打进镜像之后，"改 skill 不重建镜像"会让镜像用户永远停在旧版知识上。`.github/workflows/docker-images-web.yml` 的 `on.push.paths` 增加 `.agents/**`（skill 内容）与 `.dockerignore`（构建上下文规则），MCP 侧同步补 `.dockerignore`：两个镜像共用同一构建上下文，ignore 规则变化会改变镜像内容。

## [S3] Out of Scope

- 不改 `.dockerignore` 的其他条目，也不为 web 镜像单独引入 `deploy/Dockerfile.web.dockerignore`（Dockerfile 专属 ignore 文件会整份覆盖根 `.dockerignore`，需要复制全部规则，漂移风险大于收益）。
- 不让 MCP 镜像携带 skill：MCP 服务端不读它，skill 的发布线是客户端安装。
- 不改 loader 逻辑、不改 `prompts.ts` 里对 `activate_skill` 的硬编码。
- 不给 `ci.yml` 增加"构建 web 镜像并断言 `/app/.agents` 存在"的守卫：那是一整次 Next.js 全量构建，成本高于本次收益，本次只记录为后续项。
- 不把 `docs/rule-text-format.md` 搬进或复制到 `.agents/skills/mijia-automation/references/`：复制会产生两份会漂移的语法文档；`read_skill_file` 又禁止读 skill 目录之外（`loader.ts:271`），所以搬 `docs/` 进镜像也无效。正确修法（把语法正文移进 `references/`、让 `docs/` 反向引用）属于 skill 内容重构，另行处理。
- 不改上游合入的 `SKILL.md` 里关于 `mijia_update_graph` 是否支持 `variables` 的措辞（原文写"需按当前 MCP 版本核对"，属让模型自查而非错误断言；本仓库 `src/mcp/tools/graph.ts:665` 确认不支持）。动它会与上游产生无谓分歧。
- 本机无 Docker，镜像构建验证不在本地完成，交由 CI（`.github/workflows/docker-images-web.yml`）与用户侧确认；spec 的 Report 会如实标注这一点。

## Tasks

- [x] T1: 特性文档 — acceptance: `docs/compose/spec/web-skill-packaging.md` 存在且与实施一致 (covers: S1)
- [x] T2: `.dockerignore` 保留 `.agents` — acceptance: 该文件不再有独立的 `.agents` 排除行，且有注释说明为什么保留 (covers: S2.1)
- [x] T3: web 运行阶段拷贝 skill — acceptance: `deploy/Dockerfile.web` 有 `COPY --from=build --chown=node:node /app/.agents ./.agents`，位置在 `USER node` 之前 (covers: S2.2, depends: T2)
- [x] T4: 部署文档说明 — acceptance: `deploy/README.md` 网页版段落写明镜像自带 skill、`skills add` 只针对 MCP；根 `README.md` 的同类 FAQ 同步区分模式 (covers: S2.3)
- [x] T5: 镜像重建触发路径 — acceptance: `docker-images-web.yml` 的 `paths` 含 `.agents/**` 与 `.dockerignore`，`docker-images-mcp.yml` 含 `.dockerignore`，两个 YAML 均可解析 (covers: S2.4)
- [x] T6: 验证与 review — acceptance: 合并后 `npx tsc --noEmit`、`npx tsc --noEmit -p tsconfig.mcp.json`、`npm run lint`、`npm run test:unit` 通过；SKILL.md（含上游改动）能被 loader 正常解析；独立子代理 review 无 critical (depends: T3, T4, T5)

## Journey log

- 上游 4 个提交（`0f1d1a0..fb41cbd`）只改 `.agents/skills/mijia-automation/` 下两个文档，不动 `src/mcp`、不动版本号。查这个问题的过程中发现文档更新与镜像分发是两条独立发布线：skill 走客户端的 `skills add KevinZjYang/oh-my-sage`，所以上游修正必须合进 fork 的 main 才能到用户手里。
- 上游文档里"`mijia_patch_graph` 没有 `variables` 参数"的说法与本仓库代码矛盾（`src/mcp/tools/graph.ts:270,298,321` 早已支持），合并后本地文档与代码恢复一致。
- 第一轮 review 报出的 major 是本 spec 之前没想到的：只把 skill 拷进镜像不够，`docker-images-web.yml` 的 `paths` 不含 `.agents/**` 时，正是"只改 skill"这种提交不会重建镜像。凡把代码之外的资源打进镜像，都要同步发布 workflow 的 `paths`。
- 第二轮 review 指出我把"已记入 spec / Journey log"当成已完成的陈述写在了消息里，但当时工作树里并没有这些条目。教训：声称"已记录"之前先落盘，否则 review 会重复提出同一项。
- 一个既存缺口（不由本改动引入，因此不在本次范围）：`SKILL.md:209` 用链接指向仓库内 `docs/rule-text-format.md`，而 `prompts.ts:127` 又让模型"见 Skill 中的「规则文本格式」"——技能正文里并没有这一节。任何模式下模型都读不到那个链接（web 端无文件系统工具，`read_skill_file` 又受限在 skill 目录内），所以网页版用户拿到的语法知识只能靠 `get_graph format="text"` 的输出反推。
