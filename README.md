
<div align="center">

# Oh My Sage

**用说话的方式，创建和修改米家自动化极客版规则**

[![npm](https://img.shields.io/npm/v/oh-my-sage-mcp?label=npm)](https://www.npmjs.com/package/oh-my-sage-mcp)
[![网页版镜像](https://img.shields.io/docker/v/kevinzjyang/oh-my-sage-web?label=%E7%BD%91%E9%A1%B5%E7%89%88%E9%95%9C%E5%83%8F)](https://hub.docker.com/r/kevinzjyang/oh-my-sage-web/tags)
[![MCP 镜像](https://img.shields.io/docker/v/kevinzjyang/oh-my-sage-mcp?label=MCP%20%E9%95%9C%E5%83%8F)](https://hub.docker.com/r/kevinzjyang/oh-my-sage-mcp/tags)
[![MCP](https://img.shields.io/badge/MCP-32_tools-6366f1)](#mcp-工具列表)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

</div>

> **这是 [allocnode/oh-my-sage](https://github.com/allocnode/oh-my-sage) 的 fork。**
> MCP Server 与上游一致，直接装 npm 上的 `oh-my-sage-mcp` 即可；这个 fork 主要加了**能 Docker 部署的网页版**——自带镜像、PWA、明暗主题和手机端布局，在自己的 NAS 上用 `docker compose up -d` 就能起。差异清单见[和上游的区别](#和上游的区别)，源码改动见 [Commits](https://github.com/KevinZjYang/oh-my-sage/commits/main)。

![网页版：一句话需求，Agent 读设备、给方案、校验后写入网关](docs/images/web-create.webp)

Oh My Sage 直接连接局域网里的米家中枢网关。你说想要什么效果，它去读你家的设备和已有规则，给出方案，你确认后自动校验并写进网关，在米家 App 的极客版里立刻能看到。

可以在任何支持 MCP 的 **AI Agent** 里用（腾讯 WorkBuddy、TRAE、Qoder、通义灵码、Kimi Code、Claude Code、Cursor、OpenCode、Codex 等），也可以打开**网页版**在浏览器或手机主屏上直接聊。

## 和上游的区别

| 这个 fork 多出来的 | 说明 |
|------|------|
| **网页版 Docker 镜像** | `kevinzjyang/oh-my-sage-web`，和 MCP 镜像一起由 GitHub Actions 构建，NAS 上只需 `docker compose pull` |
| **一条 compose 起两个服务** | `deploy/docker-compose.yml` 同时定义 MCP（`:3790`）和网页版（`:3000`），共用一份网关地址配置 |
| **PWA** | 网页版可「添加到主屏幕」以独立窗口启动；`/api/` 请求一律不缓存，设备与规则数据始终实时 |
| **明暗主题** | 浅色 / 深色 / 跟随系统三态，登录页、桌面顶栏和手机端都能切，刷新不闪 |
| **手机端布局** | 窄屏改底部四 Tab（对话 / 设备 / 规则 / 历史），切换 Tab 不打断正在输出的回答 |
| **镜像版本自动递增** | 两个镜像按改动范围分别触发构建，版本号取各自 Docker Hub 已发布的最大 patch + 1，跟随 `:latest` 即可 |
| **采纳的修复** | 会话目录不可写时给出可操作的错误提示（不再只有一个 500）；回答正文改由流式事件送达，长回复不再整段卡住 |

MCP 部分（32 个工具、校验、文本格式、自动排版）与上游完全一致，本文档里的 MCP 说明在上游同样适用。上游文档见 [allocnode/oh-my-sage](https://github.com/allocnode/oh-my-sage)。

## 它能做什么

| 你说 | 它会做什么 |
|------|-----------|
| *「客厅有人的时候自动开灯，晚上别太亮」* | 找到人体传感器和灯，读出它们支持的属性，给出两三个方案让你选，选完校验并创建规则 |
| *「冰箱门提醒太吵了，最高音量从 60 降到 50，其他别动」* | 在全部规则里定位那一个节点，只改这一行，其余节点原样保留 |
| *「哪些规则用到了玄关灯？」* | 扫描所有规则，列出引用这个设备的规则和节点 |
| *「回家开灯昨晚为什么没触发？」* | 读网关执行日志，告诉你流程停在了哪个节点 |
| *「离家规则的卡片乱成一团，整理一下」* | 检查重叠和穿过卡片的连线，按连接关系重新排版 |
| *「sleepMode 这个变量没用了，删掉」* | 先扫描全部规则，还有规则在用就拒绝，并告诉你是哪几条 |

AI Agent 里以上都能做。网页版能读写设备和规则、改变量、查日志、整理布局，登录也在网页里完成；**不提供**规则草稿分块上传（长规则分块组装用）、按设备反查引用、多网关切换这三项，遇到时换 AI Agent 里的 MCP 更省事。

---

## 快速开始

先选一条路，两条可以同时用：

| 你的情况 | 走哪条 |
|------|------|
| 只在 AI Agent 里用，用完就退 | [方式一](#方式一装进-ai-agent本机)：两条命令装 stdio MCP |
| 想常驻、多台电脑共用，或者要在浏览器和手机上聊 | [方式二](#方式二docker-compose服务器或-nas)：一条命令起 MCP + 网页版 |
| 只在本机常驻，不想碰 Docker | 方式一里的[「不想每次重启都输登录码」](#不想每次重启都输登录码) |

### 方式一：装进 AI Agent（本机）

#### 准备

1. 一台米家中枢网关，在米家 App 里开启「自动化极客版」。
2. 网关的局域网 IP：米家 App → 中枢网关（多个时选主中枢）→ 右上角「···」→「自动化极客版」，页面上能看到。同一个页面还会显示 **6 位登录码**，连接时再来取，它只能用一次。
3. [Node.js](https://nodejs.org/) 20 或更高版本，终端里运行 `node -v` 能看到版本号即可。

#### 安装（两条命令）

把 `<网关 IP>` 换成你的网关 IP，在终端里依次运行：

```bash
npx -y add-mcp oh-my-sage-mcp -g -n oh-my-sage --env GATEWAY_URL=http://<网关 IP>
npx -y skills add KevinZjYang/oh-my-sage --skill mijia-automation -g
```

- 第一条把 MCP Server 加进 AI Agent 的配置，会列出你电脑上装的 AI Agent，勾选要用的那几个。
- 第二条安装规则 Skill（取自本 fork 仓库），AI 创建和修改规则时要参考它，同样勾选你的 AI Agent。

装完重启 AI Agent，在米家 App 里取一个新的登录码，对它说：

```
帮我连接米家网关，登录码是 <登录码>
```

连上以后直接提需求，比如「客厅有人的时候自动开灯，晚上别太亮」。

<details>
<summary><b>列表里没有我的 AI Agent？手动添加配置</b></summary>

在 AI Agent 的 MCP 设置里选「手动添加」或「编辑 JSON」，粘贴：

```json
{
  "mcpServers": {
    "oh-my-sage": {
      "command": "npx",
      "args": ["-y", "oh-my-sage-mcp"],
      "env": { "GATEWAY_URL": "http://<网关 IP>" }
    }
  }
}
```

不支持 Skill 的 AI Agent，可以把 [SKILL.md](.agents/skills/mijia-automation/SKILL.md) 的内容贴进它的规则文件（比如 `AGENTS.md`）。其他客户端的写法见 [部署指南](deploy/README.md#客户端配置)。

</details>

#### 不想每次重启都输登录码

上面这种方式由 AI Agent 按需启动 MCP Server，AI Agent 一退出连接就断了。改成常驻服务后，网关只登录一次，所有 AI Agent 共用：

![三种部署方式：按需启动、本机常驻、私有服务器](docs/images/deploy.webp)

```bash
npm install -g oh-my-sage-mcp

# Windows（PowerShell，不需要管理员权限）
powershell -ExecutionPolicy Bypass -File "$(npm root -g)/oh-my-sage-mcp/deploy/install-local.ps1" -GatewayUrl "http://<网关 IP>"
# macOS / Linux
bash "$(npm root -g)/oh-my-sage-mcp/deploy/install-local.sh" -g "http://<网关 IP>"

# 把 AI Agent 的配置换成连接这个服务
npx -y add-mcp http://127.0.0.1:3790/mcp -g -n oh-my-sage
```

服务开机登录后自动运行，只对本机开放。要多台电脑共用、或者还想要网页版，走下面的[方式二](#方式二docker-compose服务器或-nas)。脚本参数和客户端配置见 [部署指南](deploy/README.md)。

#### 升级与卸载

| 用法 | 升级 | 卸载 |
|------|------|------|
| 按需启动 | 自动，每次启动都会用 npm 上的最新版 | 删掉 AI Agent 配置里的 `oh-my-sage` |
| 本机常驻 | `npm install -g oh-my-sage-mcp`，再运行一次安装脚本 | 安装脚本加 `-Uninstall`（Windows）或 `-u` 运行，再 `npm uninstall -g oh-my-sage-mcp` |
| 服务器 compose | `docker compose pull && docker compose up -d` | 在 `deploy` 目录运行 `docker compose down` |

Skill 升级：`npx -y skills update mijia-automation -g`；卸载：`npx -y skills remove mijia-automation -g`。MCP 每个版本的改动见 [Releases](https://github.com/KevinZjYang/oh-my-sage/releases)。

---

### 方式二：Docker Compose（服务器或 NAS）

一条 compose 同时起 **MCP**（`:3790`）和**网页版**（`:3000`），网关只登录一次，几台电脑和手机共用。镜像已经在 Docker Hub 上，服务器不用装 Node.js，也不用在服务器上编译——群晖、TrueNAS、普通 Linux 主机都行。

前提：这台机器能访问局域网里的网关，并且装了 Docker 与 Compose v2（`docker compose version` 能打印版本号）。

#### 一、填 compose 文件

```bash
git clone https://github.com/KevinZjYang/oh-my-sage.git
cd oh-my-sage/deploy
```

仓库里的 `deploy/docker-compose.yml` 就是下面这份（注释更全），直接改它的 `<...>` 即可；不想 clone 的，自己存一个 `compose.yaml` 把下面内容粘进去：

```yaml
services:
  oh-my-sage-mcp:
    image: kevinzjyang/oh-my-sage-mcp:latest
    container_name: oh-my-sage-mcp
    restart: unless-stopped
    ports:
      - "3790:3790"
    environment:
      GATEWAY_URL: "http://<网关 IP>"
      MCP_AUTH_TOKEN: "<生成一个随机 token>"
      MCP_HTTP_HOST: 0.0.0.0
      MCP_HTTP_PORT: "3790"
      MCP_ALLOWED_HOSTS: "<服务器 IP>"
    labels:
      com.centurylinklabs.watchtower.enable: "false"

  oh-my-sage-web:
    image: kevinzjyang/oh-my-sage-web:latest
    container_name: oh-my-sage-web
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      LLM_BASE_URL: "https://<OpenAI 兼容接口地址>"
      LLM_MODEL: "<模型名称>"
      LLM_API_KEY: "<你的 API Key>"
      GATEWAY_URL: "http://<网关 IP>"
    volumes:
      - oh-my-sage-web-session:/app/.sessionstore
    labels:
      com.centurylinklabs.watchtower.enable: "false"

volumes:
  oh-my-sage-web-session:
```

最少要改四处：`GATEWAY_URL`（两个服务各一处）、`MCP_AUTH_TOKEN`（`openssl rand -hex 32` 生成，就是下面客户端里 `Bearer` 后面那个访问密码）、`MCP_ALLOWED_HOSTS`（客户端访问服务器用的主机名或 IP，漏填会让 MCP 请求返回 403）、`LLM_BASE_URL` / `LLM_MODEL` / `LLM_API_KEY`（网页版聊天用，见[下一节](#用哪个大模型)）。

**填好真实值后不要把 compose 提交到任何仓库**——里面有 API Key、网关地址和访问密码。

#### 二、启动与验证

```bash
docker compose pull
docker compose up -d

curl -s http://<服务器 IP>:3790/healthz     # {"ok":true,...} 说明 MCP 起来了
curl -sI http://<服务器 IP>:3000 | head -1  # HTTP/1.1 200 OK 说明网页版起来了
```

- **网页版**：浏览器打开 `http://<服务器 IP>:3000`，输入米家登录码开聊。网关地址读服务端环境变量 `GATEWAY_URL`，所以界面上只要 6 位登录码。
- **接进 AI Agent**：每台电脑运行 `npx -y add-mcp http://<服务器 IP>:3790/mcp -g -n oh-my-sage --header "Authorization: Bearer <访问密码>"`；其他客户端的写法见 [部署指南](deploy/README.md#客户端配置)。

镜像目前只发布 `amd64`（x86_64）。ARM 主机（树莓派、部分 ARM 版 NAS）得在仓库根目录自己构建：`docker build -f deploy/Dockerfile.web -t oh-my-sage-web:local .`。其余变量逐项含义见 [部署指南](deploy/README.md#方式三私有服务器docker)。

---

## 网页版

方式二起来之后，网页版是这样用的。

### 作为手机 App 用

网页版是个 PWA，主题和手机端布局都做好了：

- **添加到主屏幕**：手机浏览器里打开后「添加到主屏幕」，之后从桌面图标以独立窗口全屏启动。局域网走的是 `http://`，浏览器在这种非安全上下文里不注册 Service Worker，所以离线打开不可用；设备、规则、聊天这些实时数据本来就不该缓存，影响只在断网时。
- **明暗主题**：登录页角落、桌面顶栏、手机端紧凑顶栏三处都能切浅色 / 深色 / 跟随系统，选择记在浏览器里，刷新不会先闪一下暗色。
- **手机端布局**：窄屏（< 768px）隐藏左侧栏，改成底部「对话 / 设备 / 规则 / 历史」四个 Tab，四个面板都保持挂载，切到「规则」看一眼再切回来，正在输出的回答不会断。

### 用哪个大模型

网页版任何 OpenAI 兼容接口都可以，改 `LLM_*` 三个值后重启容器：

| 服务商 | `LLM_BASE_URL` | `LLM_MODEL` 示例 |
|--------|----------------|-----------------|
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-flash` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen3.8-flash` |
| Kimi | `https://api.moonshot.cn/v1` | `kimi-k3.1-pro` |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` | `glm-5.3-flashx` |
| 豆包（火山方舟） | `https://ark.cn-beijing.volces.com/api/v3` | `doubao-seed-2-1-pro-260628` |
| OpenAI | `https://api.openai.com/v1` | `gpt-6.1-terra` |
| 本地 Ollama | `http://localhost:11434/v1` | 你已拉取的模型名 |

### 升级、备份与排障

- **升级**：`docker compose pull && docker compose up -d`。镜像版本号每次构建自动 +1（见下方说明），compose 跟着 `:latest` 走就不用改文件。NAS 上 `git pull` 可能与本地改过的 compose 冲突，可以先 `git update-index --skip-worktree deploy/docker-compose.yml` 让 git 不再跟踪它。本 fork 另附 `deploy/run.sh`（拉取 + 启动 + 健康检查一条龙），里面的目录路径按你自己的部署改一下。
- **版本号**：两个镜像各自独立计数——查自己已在 Docker Hub 上发布的最大三段式 tag，patch +1，同时推 `:<版本>` 与 `:latest`，实际版本写进 Actions 的 Summary。想固定或回滚，把 compose 里的 `:latest` 换成具体版本号。
- **备份**：聊天历史在命名卷 `oh-my-sage-web-session`（挂到 `/app/.sessionstore`）。容器以 `node` 用户运行，卷的属主要对得上；从更早的镜像升级过来如果聊天报「发送失败」，执行 `docker compose exec -u 0 oh-my-sage-web chown -R node:node /app/.sessionstore` 即可，**别删这个卷**。
- **别暴露到公网**：网页版没有账号系统，登录码只是网关的一次性凭证，不是网页的访问控制。

<details>
<summary><b>不用镜像，直接跑源码（改代码时）</b></summary>

```bash
git clone https://github.com/KevinZjYang/oh-my-sage.git
cd oh-my-sage
npm install
cp .env.example .env    # Windows PowerShell：Copy-Item .env.example .env
# 编辑 .env，填 LLM_BASE_URL / LLM_MODEL / LLM_API_KEY / GATEWAY_URL
npm run dev             # http://localhost:3000
```

长期使用可以 `npm run build` 后 `npm start`。开发模式下 PWA 不生成也不注册，主题和手机端布局照常。

</details>

---

## 写入前一定校验

![展开的执行过程：思考、结构校验、设备能力校验、创建规则](docs/images/web-process.webp)

写入网关之前固定做两项检查，任意一项不通过就不写入，并把原因交给 AI 修正：

- **结构校验**：节点之间的连线是否完整，端口是否接对
- **设备能力校验**：按设备真实的 MIOT Spec 核对属性是否存在、能不能写、取值是否在范围内，引用的变量是否存在

读写规则用一行一个节点的紧凑文本，设备直接写名称，修改只提交变化的几行，并带上读取时的 hash，规则在这期间被改过就拒绝写入：

```text
t   at 20:00:00 -> chk
chk get 客厅吸顶灯 2/1 = true -> off
off set 客厅吸顶灯 2/1 = false
```

完整语法见 [规则文本格式](docs/rule-text-format.md)。

## MCP 工具列表

共 32 个工具。创建和修改规则的工具需要配合 `mijia-automation` Skill。

<details>
<summary><b>展开完整工具列表</b></summary>

<table>
  <thead>
    <tr><th>分类</th><th>工具</th><th>描述</th></tr>
  </thead>
  <tbody>
    <tr>
      <td rowspan="3">连接</td>
      <td><code>mijia_auth</code></td>
      <td>连接米家网关（需 6 位一次性登录码；已连接时无需再次认证。<code>reconnect=true</code> 更换网关或重新登录，新连接成功后才替换原连接）</td>
    </tr>
    <tr>
      <td><code>mijia_disconnect</code></td>
      <td>断开网关连接（共享连接下所有客户端都会断开，需要新的登录码才能重连）</td>
    </tr>
    <tr>
      <td><code>mijia_status</code></td>
      <td>检查连接状态（<code>verify=true</code> 实际询问网关一次，确认连接可用）</td>
    </tr>
    <tr>
      <td rowspan="3">设备</td>
      <td><code>mijia_get_devices</code></td>
      <td>获取设备列表</td>
    </tr>
    <tr>
      <td><code>mijia_get_device</code></td>
      <td>设备详情 + MIOT Spec 能力（默认精简摘要，<code>detail=full</code> 取完整对象，<code>siids</code> 只看指定服务）</td>
    </tr>
    <tr>
      <td><code>mijia_find_device_usage</code></td>
      <td>一次扫描全部规则，找出引用指定设备的规则和节点，并列出残留引用</td>
    </tr>
    <tr>
      <td rowspan="13">规则</td>
      <td><code>mijia_get_graphs</code></td>
      <td>获取规则列表</td>
    </tr>
    <tr>
      <td><code>mijia_get_graph</code></td>
      <td>获取规则详情（<code>format=text</code> 返回紧凑文本，<code>focus</code> 只看相关节点，<code>ifNoneMatch</code> 未变化时只回 hash；返回 <code>hash</code>）</td>
    </tr>
    <tr>
      <td><code>mijia_create_graph</code></td>
      <td>创建规则，可同时创建本规则变量</td>
    </tr>
    <tr>
      <td><code>mijia_patch_graph</code></td>
      <td>增量修改（修改首选）：一次调用完成文本新增/替换、合并、删除、备注操作和建变量，写入前双重校验，只返回改动明细</td>
    </tr>
    <tr>
      <td><code>mijia_put_graph_text</code></td>
      <td>用一份完整紧凑文本替换规则，供本地规则文件同步脚本使用</td>
    </tr>
    <tr>
      <td><code>mijia_query_rules</code></td>
      <td>在服务端按变量、设备、节点类型跨规则查询，只返回命中的节点</td>
    </tr>
    <tr>
      <td><code>mijia_get_log</code></td>
      <td>读取执行日志并在服务端按规则、节点、时间过滤，可只返回各节点执行次数</td>
    </tr>
    <tr>
      <td><code>mijia_update_graph</code></td>
      <td>整图替换（兼容保留）</td>
    </tr>
    <tr>
      <td><code>mijia_delete_graph</code></td>
      <td>删除规则，并清理对应的本规则变量</td>
    </tr>
    <tr>
      <td><code>mijia_toggle_graph</code></td>
      <td>启用/禁用规则</td>
    </tr>
    <tr>
      <td><code>mijia_validate_graph</code></td>
      <td>校验结构完整性（可传已保存规则的 <code>id</code>）</td>
    </tr>
    <tr>
      <td><code>mijia_check_layout</code></td>
      <td>只读检查卡片布局：重叠、可能重叠、穿卡连线和交叉估计；可预览挪动或重排的效果</td>
    </tr>
    <tr>
      <td><code>mijia_validate_graph_capabilities</code></td>
      <td>按真实 MIOT Spec 校验设备能力和变量引用（可传 <code>id</code>，结果看 <code>valid</code> 字段）</td>
    </tr>
    <tr>
      <td rowspan="6">草稿</td>
      <td><code>mijia_graph_draft_begin</code></td>
      <td>开始草稿（超过 10 个节点时分块上传，30 分钟后过期）</td>
    </tr>
    <tr>
      <td><code>mijia_graph_draft_append</code></td>
      <td>追加一批节点（每批最多 25 个）</td>
    </tr>
    <tr>
      <td><code>mijia_graph_draft_edit</code></td>
      <td>按节点 ID 替换、增加或删除草稿节点</td>
    </tr>
    <tr>
      <td><code>mijia_graph_draft_status</code></td>
      <td>查看草稿状态</td>
    </tr>
    <tr>
      <td><code>mijia_graph_draft_commit</code></td>
      <td>校验并提交草稿，创建规则</td>
    </tr>
    <tr>
      <td><code>mijia_graph_draft_discard</code></td>
      <td>丢弃草稿（不删除已创建的规则）</td>
    </tr>
    <tr>
      <td rowspan="6">变量</td>
      <td><code>mijia_get_variables</code></td>
      <td>获取变量列表</td>
    </tr>
    <tr>
      <td><code>mijia_get_variable_value</code></td>
      <td>获取单个变量的当前值</td>
    </tr>
    <tr>
      <td><code>mijia_get_variable_config</code></td>
      <td>获取单个变量的配置</td>
    </tr>
    <tr>
      <td><code>mijia_create_variable</code></td>
      <td>创建变量（id 只能是字母数字）</td>
    </tr>
    <tr>
      <td><code>mijia_set_variable</code></td>
      <td>设置变量值</td>
    </tr>
    <tr>
      <td><code>mijia_delete_variable</code></td>
      <td>删除变量（仍被规则引用时拒绝删除）</td>
    </tr>
    <tr>
      <td>维护</td>
      <td><code>mijia_call_api</code></td>
      <td>直接调用网关原始 API，仅限白名单内的只读方法，用于排障</td>
    </tr>
  </tbody>
</table>

</details>

## 安全说明

- **只在局域网里连网关**，通信用网关自己的登录码认证和加密，不经过云端。唯一的公网请求是校验设备能力时从 `miot-spec.org` 读取设备型号的公开定义；网页版另外会把对话发给你配置的大模型接口。
- **常驻服务监听非本机地址时必须设置访问密码**（`MCP_AUTH_TOKEN`），否则拒绝启动。
- **网页版没有账号系统**，只在内网用，不要映射到公网。
- **排障用的 `mijia_call_api` 只开放只读方法**，不能绕过校验写网关。
- **删除前有检查**：变量还被规则使用时拒绝删除；删除规则时一起清理它自己的变量。

## 常见问题

**登录码提示错误，但我确定没输错？**
登录码只能用一次，不管成功还是失败，用过就作废了。取一个新的再试。

**AI Agent 里看不到 oh-my-sage，或者显示连接失败？**
终端里运行 `npx -y oh-my-sage-mcp --version`。能打印版本号，问题在 AI Agent 的配置；报错的话，多半是 Node.js 低于 20，或者访问不了 npm。

**连不上网关？**
确认电脑（或服务器）和网关在同一个局域网，地址是 `http://` 加网关 IP，并且「自动化极客版」已开启。

**AI 说创建规则需要 Skill？**
MCP 模式下运行安装里的第二条命令装上 `mijia-automation`，再重启 AI Agent。网页版镜像已内置这个 Skill，不需要再装。

**容器起来了，浏览器打开 3000 端口是空白或 502？**
`docker compose logs oh-my-sage-web --tail 80` 看日志。如果聊天气泡提示「发送失败」并伴随 `会话目录不可写`，按[升级、备份与排障](#升级备份与排障)里的 `chown` 处理。页面能不能打开与占位值无关——占位值没替换的表现是：能打开但一问就报模型错误，或者 MCP 客户端收到 403（`MCP_ALLOWED_HOSTS` 填错）。

**网页版能装成 App，但断网打不开？**
局域网是 `http://`，浏览器不在安全上下文里不注册 Service Worker，属于预期行为。想彻底离线可用得配 HTTPS 反代（自签证书也算），本项目没有内置这一段。

---

## 参与贡献

欢迎提 Issue 和 Pull Request。提交前请运行 `npm run lint` 和 `npm run test:unit`，测试不会连接真实网关。

```
.agents/skills/mijia-automation/  规则 Skill
src/core/     共用核心：网关客户端、工具、校验、排版
src/mcp/      MCP Server（stdio / Streamable HTTP）
src/app/ src/components/ src/server/  网页版
deploy/       常驻服务脚本、网页版镜像与 compose，见 deploy/README.md
.github/workflows/   CI、发版与两个镜像的自动构建
```

更多文档：[部署指南](deploy/README.md) · [规则文本格式](docs/rule-text-format.md) · [网关参考](ref/GUIDE.md) · [Release 记录](https://github.com/KevinZjYang/oh-my-sage/releases)

## License

[MIT](LICENSE)。本项目是 [allocnode/oh-my-sage](https://github.com/allocnode/oh-my-sage) 的 fork，同样以 MIT 发布。

## 致谢

[Vercel AI SDK](https://sdk.vercel.ai/) · [Next.js](https://nextjs.org/) · [Ant Design](https://ant.design/) · [Model Context Protocol](https://modelcontextprotocol.io/) · 上游作者 [allocnode](https://github.com/allocnode)
