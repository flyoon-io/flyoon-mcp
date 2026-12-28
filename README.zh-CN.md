# Flyoon MCP

[English](README.md) · [飞云](https://flyoon.io) · [接入指南](https://flyoon.io/docs/mcp) · [npm](https://www.npmjs.com/package/flyoon-mcp) · [Glama](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp) · [VPS 商家目录](https://github.com/flyoon-io/vps-directory) · [Telegram 频道](https://t.me/FlyoonOfficial)

让 AI 助手只读查询 VPS 价格、库存、网络线路和商家信用记录。可通过 Streamable HTTP 连接 `https://flyoon.io/mcp`，也可用 `npx -y flyoon-mcp` 在本地运行零第三方依赖的 stdio 服务。两种方式均可免令牌预览。

## 接入客户端

### 远程 MCP（Streamable HTTP，无需 Node.js）

CLI 客户端直接运行下方一行命令即可接入；如需一键安装按钮（Cursor、VS Code、Claude Desktop、LM Studio）或查看 19 个客户端（含 OMP、OpenCode、Gemini CLI、Antigravity、Windsurf、Zed、Kiro、fx、ChatGPT、Warp、v0、Replit）的专属配置，请前往交互式[接入指南](https://flyoon.io/docs/mcp)。

```sh
# Claude Code
claude mcp add --transport http flyoon https://flyoon.io/mcp

# Codex CLI
codex mcp add flyoon --url https://flyoon.io/mcp

# Pi
pi mcp add flyoon --url https://flyoon.io/mcp

# VS Code
code --add-mcp '{"name":"flyoon","type":"http","url":"https://flyoon.io/mcp"}'
```

Cursor 等手动编辑 `mcpServers` JSON 的客户端可使用以下配置：

```json
{
  "mcpServers": {
    "flyoon": {
      "url": "https://flyoon.io/mcp"
    }
  }
}
```

Claude Code 的 `.mcp.json` 需在 `url` 旁添加 `"type": "http"`。[VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) 的 `.vscode/mcp.json` 使用顶层键 `servers` 并指定 `"type": "http"`。Windsurf 使用 `serverUrl`，Gemini CLI 使用 `httpUrl`。

可选配置请求头 `Authorization: Bearer <token>`，启用套餐完整翻页与 `get_vendor_profile` 的 `full: true`。远程与本地 stdio 共享同一账号每分钟 60 次、每小时 600 次的配额。请勿将令牌放入 URL、提示词或版本库。

### 本地 stdio（Node.js 22+）

直接使用 `npx -y flyoon-mcp` 运行（已上架 [npm](https://www.npmjs.com/package/flyoon-mcp) 与 [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=flyoon)）。客户端会自动启动服务，通过 stdin/stdout 支持 MCP `2025-03-26` 和 `2024-11-05`。

```sh
# Claude Code
claude mcp add --transport stdio flyoon-mcp -- npx -y flyoon-mcp

# Codex CLI（使用下划线避开连字符服务名问题）
codex mcp add flyoon_mcp -- npx -y flyoon-mcp

# Pi
pi mcp add flyoon-mcp -- npx -y flyoon-mcp
```

若从本地源码运行，执行 `node src/cli.mjs --version` 检查安装（无需构建或 `npm install`），将命令中的 `npx -y flyoon-mcp` 替换为 `node "$PWD/src/cli.mjs"`。

**[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) 或 [Cursor](https://cursor.com/docs/context/mcp)** 将下方配置合并到 `claude_desktop_config.json`（设置 → 开发者 → 编辑配置）或 `.cursor/mcp.json`，保存后重启客户端。

```json
{
  "mcpServers": {
    "flyoon-mcp": {
      "command": "npx",
      "args": ["-y", "flyoon-mcp"]
    }
  }
}
```

JSON 配置若指向本地源码，请将 `command` 设为 `"node"`、`args` 设为 `["/absolute/path/to/flyoon-mcp/src/cli.mjs"]`。如果桌面端找不到 `node` 或 `npx`，请填写可执行文件的绝对路径。

### Agent Skill

将 [skills/flyoon-vps](skills/flyoon-vps/SKILL.md) 整个目录复制到 Codex 的 [`~/.agents/skills/`](https://developers.openai.com/codex/skills/) 或 Claude Code 的 [`~/.claude/skills/`](https://code.claude.com/docs/en/skills)。技能优先调用 MCP，未安装 MCP 时可在支持联网的环境中直接读取飞云公开页面。

试着问：“对比搬瓦工和 DMIT 的 CN2 GIA 套餐，附上来源，区分确认有货和库存未知，再查一下两家是否换过运营方。”

## 可选的完整目录访问权限

在[飞云个人中心](https://flyoon.io/me#api-tokens)生成权限为 `catalog:read` 的只读令牌。请勿将令牌提交到版本库或填入提示词、工具参数，切勿在 Shell 命令参数中展开明文令牌，避免令牌进入命令历史或被其他进程读取。

启动客户端前先设置环境变量 `FLYOON_API_TOKEN`，再运行对应 CLI 命令（单引号保留 `${FLYOON_API_TOKEN}` 占位符）：

```sh
# Claude Code（远程 HTTP / 本地 stdio）
claude mcp add --transport http --scope project flyoon https://flyoon.io/mcp --header 'Authorization: Bearer ${FLYOON_API_TOKEN}'
claude mcp add --transport stdio --scope project flyoon-mcp -e 'FLYOON_API_TOKEN=${FLYOON_API_TOKEN}' -- npx -y flyoon-mcp

# Codex CLI（远程 HTTP，仅保存变量名；本地 stdio 请在 ~/.codex/config.toml 中使用 env_vars）
codex mcp add flyoon --url https://flyoon.io/mcp --bearer-token-env-var FLYOON_API_TOKEN

# Pi（远程 HTTP / 本地 stdio）
pi mcp add flyoon --url https://flyoon.io/mcp --bearer-token-env-var FLYOON_API_TOKEN
pi mcp add flyoon-mcp --env 'FLYOON_API_TOKEN=${FLYOON_API_TOKEN}' -- npx -y flyoon-mcp
```

Cursor、VS Code、Claude Desktop、OpenCode、Gemini CLI、OMP、Antigravity、Windsurf、Zed 等其他客户端的令牌配置，请前往[接入指南](https://flyoon.io/docs/mcp)切换查看。

**Claude Desktop 或私有本地 stdio 配置** 在本机私有配置文件中，将下面的 `env` 与 `command`、`args` 放在同一层，替换令牌占位符后重启客户端。两个变量均可省略，省略时使用默认值。

```json
{
  "env": {
    "FLYOON_API_TOKEN": "<your-read-only-token>",
    "FLYOON_MAX_RPM": "55"
  }
}
```

| 对比项 | 访客预览（免登录） | 只读 PAT（`catalog:read`） |
| --- | --- | --- |
| 数据范围 | `search_plans` 最多 10 条预览（仅 `offset: 0`）；`get_vendor_profile` 返回 Markdown 摘要（套餐与评价各前 10 条） | `search_plans` 支持完整翻页（默认 20 条，`limit` 1–100，`offset` 上限 2,000）；`get_vendor_profile` 支持 `full: true` 返回完整 JSON 档案 |
| 调用配额 | 免费体验限流，适合轻量试用 | 账号级独立配额：每分钟 60 次、每小时 600 次（同一账号下所有令牌共享） |
| 配置方式 | 无需配置，添加端点即可使用 | HTTP 请求头传 `Authorization: Bearer <token>`，本地 stdio 设置 `FLYOON_API_TOKEN` |
| 本地 stdio 默认节流 | `FLYOON_MAX_RPM` 默认 30（可设 1–120） | `FLYOON_MAX_RPM` 默认 55（可设 1–120） |

## 工具

| 工具 | 参数示例 | 返回内容 |
| --- | --- | --- |
| `search_vps` | `{"query":"日本 IIJ"}` | Markdown 搜索结果 |
| `search_plans` | `{"region":"JP","line":"cn2-gia","max_price_usd":12.5,"in_stock":true,"sort":"price_asc"}` | JSON 套餐列表、商家链接、总数、`guest_cap` 和 `has_more` |
| `get_catalog_summary` | `{"line":"cn2-gia","region":"us-west","limit":5}` | JSON 目录统计、美元折合月价、商家和专题链接 |
| `get_vendor_profile` | `{"slug":"dmit"}` 或 `{"slug":"dmit","full":true}` | 公开 Markdown 或需令牌的完整 JSON 档案 |
| `get_topic_guide` | `{"slug":"cn2-gia"}` | 线路或地区选购指南 |
| `compare_vendors` | `{"vendorA":"dmit","vendorB":"bandwagonhost"}` | 两家商家的横向对比 |

`search_plans` 的筛选条件均可省略。例如，`{"region":"JP,HK,US-West","ddos_protected":true,"price_mode":"original"}` 会查询这三个地区中具备 DDoS 防护的套餐。`price_mode` 默认为 `"discounted"`，按已核实的优惠价排序和筛选价格区间。设为 `"original"` 时使用原价。美元价格请使用 JSON 数字。

若 `authenticated` 和 `has_more` 均为 `true`，保持筛选条件不变，将 `offset` 加上本页实际返回的条数即可翻页。遇到空页或下一页的 `offset` 将超过 2000 时停止翻页。

`get_catalog_summary` 的参数均可省略。`line` 和 `region` 分别筛选线路和地区列表。商家列表可按 `vendorQuery`（标识、名称或母品牌名称）或 `ownershipUnchangedOnly`（运营方未变更）筛选，默认返回 20 家，可设为 1–100 家。总数始终按完整快照统计。推荐前请逐款核对线路、计费周期和库存。

## 资源

| URI | 内容 |
| --- | --- |
| `flyoon://llms.txt` | Markdown 格式的专题、商家档案和对比目录 |
| `flyoon://catalog-index` | 完整 JSON 目录快照，在内存中缓存 60 秒 |

## 隐私与限制

远程客户端会将 MCP 请求及已配置的 Authorization 请求头发送到 `https://flyoon.io/mcp`。托管服务同时具备基础防滥用保护；触发限流时请按 HTTP `Retry-After` 或 MCP 工具错误提示中的等待秒数重试。以下说明适用于本地 stdio。

本地 stdio 服务只向 `https://flyoon.io/mcp` 发送 HTTPS POST 请求，以 JSON-RPC 2.0 调用工具和读取资源。飞云会收到搜索词、页面标识和筛选条件，包括目录汇总的筛选条件。配置 `FLYOON_API_TOKEN` 后，仅 `search_plans` 和设置了 `full: true` 的 `get_vendor_profile` 会携带 `Authorization: Bearer <token>` 请求头。套餐查询和完整商家档案均不缓存，访客查询套餐时也一样。

其他工具和两项资源始终匿名访问。每个进程在内存中缓存结果 60 秒，并将相同的并发请求合并为一次。目录索引单独缓存。文本缓存最多保留 64 条结果，优先淘汰最久未使用的条目。

`FLYOON_MAX_RPM` 可设为 1–120 的整数。每个进程按最近 60 秒内实际发出的请求数滚动限流。达到本地上限或收到 HTTP 429 时，请按提示等待后再试。收到 429 后，所有上游请求共用 `Retry-After` 指定的冷却时间，最长 3600 秒，缺失或无效时为 10 秒。冷却期间仍可读取缓存，命中缓存不占配额。

每次请求限时 15 秒，不跟随重定向。公开工具和资源的响应上限为 512 KiB，套餐查询为 1.5 MiB，完整商家档案为 2.5 MiB。上限按整个 JSON-RPC 响应计算，超限时报错。若完整档案过大，请省略 `full` 获取摘要，再用 `search_plans` 按 `vendor_slug` 分页查询套餐。stdio 单行输入上限为 1 MiB。执行 `npm test` 即可离线测试。

## 在 Glama 在线查看与体验

你可以在 [Flyoon MCP Glama Connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp) 查看远程连接器的工具定义与在线健康状态，或在 [Flyoon MCP Glama Server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp) 浏览质量评分并使用 [MCP Inspector](https://glama.ai/mcp/inspector) 在线测试。

[![Flyoon MCP connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp)
[![flyoon-mcp MCP server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-flyoon-io-flyoon-mcp-1a438849/badge.svg)](https://www.tensorblock.co/mcp/servers/github-flyoon-io-flyoon-mcp-1a438849)

