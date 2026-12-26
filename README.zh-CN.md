# Flyoon MCP

[English](README.md) · [飞云](https://flyoon.io) · [接入指南](https://flyoon.io/docs/mcp) · [npm](https://www.npmjs.com/package/flyoon-mcp) · [Glama](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp) · [VPS 商家目录](https://github.com/flyoon-io/vps-directory) · [Telegram 频道](https://t.me/FlyoonOfficial)

让 AI 助手只读查询 VPS 价格、库存、网络线路和商家信用记录。可通过 Streamable HTTP 连接 `https://flyoon.io/mcp`，也可用 `npx -y flyoon-mcp` 在本地运行零第三方依赖的 stdio 服务。两种方式均可免令牌预览。

## 接入客户端

### 远程 MCP（Streamable HTTP，无需 Node.js）

在 Claude Code 中运行以下命令。

```sh
claude mcp add --transport http flyoon https://flyoon.io/mcp
```

Cursor 等支持 `mcpServers` 和 `url` 的客户端可使用以下配置。

```json
{
  "mcpServers": {
    "flyoon": {
      "url": "https://flyoon.io/mcp"
    }
  }
}
```

Claude Code 的 `.mcp.json` 需在 `url` 旁添加 `"type": "http"`。[VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) 的 `.vscode/mcp.json` 使用顶层键 `servers`，并指定 `"type": "http"`。若 Windsurf 使用 `serverUrl`，请将 `url` 改为该键。

可在客户端设置请求头 `Authorization: Bearer <your-read-only-token>`，启用套餐分页和 `get_vendor_profile` 的 `full: true`。两种方式共享同一账号每分钟 60 次、每小时 600 次的配额。请勿将令牌放入 URL、提示词或版本库。

### 本地 stdio（Node.js 22 或更高版本）

在仓库根目录执行 `node src/cli.mjs --version` 检查安装。无需构建或执行 `npm install`。客户端会自动启动服务，支持 MCP `2025-03-26` 和 `2024-11-05`。

**[Claude Code](https://code.claude.com/docs/en/mcp) 或 [Codex CLI](https://developers.openai.com/codex/mcp/)** 在仓库根目录运行对应的一行命令。

```sh
claude mcp add --transport stdio flyoon-mcp -- node "$PWD/src/cli.mjs"
codex mcp add flyoon-mcp -- node "$PWD/src/cli.mjs"
```

**[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) 或 [Cursor](https://cursor.com/docs/context/mcp)** 将下方配置合并到 Claude Desktop 的 `claude_desktop_config.json`（设置 → 开发者 → 编辑配置）或 Cursor 的 `.cursor/mcp.json`。任选一种配置，保存后重启客户端。

**npm** 直接使用 `npx -y flyoon-mcp` 启动（已上架 [npm](https://www.npmjs.com/package/flyoon-mcp) 与 [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=flyoon)）。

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

**本地仓库** 将路径替换为实际的绝对路径。

```json
{
  "mcpServers": {
    "flyoon-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/flyoon-mcp/src/cli.mjs"]
    }
  }
}
```

Windsurf、Antigravity 等支持 stdio 的客户端也可使用相同的命令和参数。如果客户端找不到 `node` 或 `npx`，请填写对应的可执行文件绝对路径。

### Agent Skill

将 [skills/flyoon-vps](skills/flyoon-vps/SKILL.md) 整个目录复制到 Codex 的 [`~/.agents/skills/`](https://developers.openai.com/codex/skills/) 或 Claude Code 的 [`~/.claude/skills/`](https://code.claude.com/docs/en/skills)。技能优先调用 MCP，未安装 MCP 时可在支持联网的环境中直接读取飞云公开页面。

试着问：“对比搬瓦工和 DMIT 的 CN2 GIA 套餐，附上来源，区分确认有货和库存未知，再查一下两家是否换过运营方。”

## 可选的完整目录访问权限

在[飞云个人中心](https://flyoon.io/me#api-tokens)生成权限为 `catalog:read` 的只读令牌。请勿将令牌提交到版本库或填入提示词、工具参数。切勿在 Shell 命令参数中展开令牌，以免其他进程读取。

**Claude Code** 启动前设置环境变量 `FLYOON_API_TOKEN`。在项目的 `.mcp.json` 中任选以下一种配置替代访客配置，保留变量引用，由 [Claude Code 自动展开](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcp-json)。

**远程 MCP**

```json
{
  "mcpServers": {
    "flyoon": {
      "type": "http",
      "url": "https://flyoon.io/mcp",
      "headers": { "Authorization": "Bearer ${FLYOON_API_TOKEN}" }
    }
  }
}
```

**本地 stdio**

```json
{
  "mcpServers": {
    "flyoon-mcp": {
      "command": "npx",
      "args": ["-y", "flyoon-mcp"],
      "env": { "FLYOON_API_TOKEN": "${FLYOON_API_TOKEN}" }
    }
  }
}
```

**Claude Desktop 或 Cursor（本地 stdio）** 在本机私有配置中，将下面的 `env` 与 `command`、`args` 放在同一层。替换令牌占位符后重启客户端。两个变量均可省略，省略时使用默认值。

```json
{
  "env": {
    "FLYOON_API_TOKEN": "<your-read-only-token>",
    "FLYOON_MAX_RPM": "55"
  }
}
```

| | 访客 | 配置令牌后 |
| --- | --- | --- |
| `search_plans` | 最多 10 条，仅限 `offset: 0` | 默认 20 条，`limit` 可设为 1–100，`offset` 可设为 0–2000 |
| `get_vendor_profile` | 公开 Markdown 预览，套餐和评价各最多 10 条 | 默认仍返回预览，`full: true` 返回含全部套餐、事件和评价的 JSON |
| 本地默认每分钟请求数 | 30 | 55 |
| 飞云请求上限 | 目录读取每分钟 40 次，筛选搜索另限每分钟 15 次、每 10 分钟 40 次 | 同一账号的所有令牌共享每分钟 60 次、每小时 600 次的配额 |

## 工具

| 工具 | 参数示例 | 返回内容 |
| --- | --- | --- |
| `search_vps` | `{"query":"日本 IIJ"}` | Markdown 搜索结果 |
| `search_plans` | `{"region":"JP","line":"cn2-gia","max_price_usd":12.5,"in_stock":true,"sort":"price_asc"}` | JSON 套餐列表、商家链接、总数、`guest_cap` 和 `has_more` |
| `get_catalog_summary` | `{"line":"cn2-gia","region":"us-west","limit":5}` | JSON 目录统计、美元折合月价、商家和专题链接 |
| `get_vendor_profile` | `{"slug":"dmit"}` 或 `{"slug":"dmit","full":true}` | 公开 Markdown 或需令牌的完整 JSON 档案 |
| `get_topic_guide` | `{"slug":"cn2-gia"}` | 线路或地区选购指南 |
| `compare_vendors` | `{"vendorA":"dmit","vendorB":"bandwagonhost"}` | 两家商家的横向对比 |

`search_plans` 的筛选条件均可省略。可将 `q`、`vendor_slug`、`region`、`datacenter`、`line` 与库存、IP、线路优化、价格、硬件、流量及商家信用条件组合使用。例如，`min_ram_mb: 2048`、`min_rating: 4` 和 `exclude_ownership_changed: true` 会同时作用于同一批套餐。美元价格请使用 JSON 数字。

若 `authenticated` 和 `has_more` 均为 `true`，保持筛选条件不变，将 `offset` 加上本页实际返回的条数即可翻页。遇到空页或下一页的 `offset` 将超过 2000 时停止翻页。

`get_catalog_summary` 的参数均可省略。`line` 和 `region` 分别筛选线路和地区列表。商家列表可按 `vendorQuery`（标识、名称或母品牌名称）或 `ownershipUnchangedOnly`（运营方未变更）筛选，默认返回 20 家，可设为 1–100 家。总数始终按完整快照统计。推荐前请逐款核对线路、计费周期和库存。

## 资源

| URI | 内容 |
| --- | --- |
| `flyoon://llms.txt` | Markdown 格式的专题、商家档案和对比目录 |
| `flyoon://catalog-index` | 完整 JSON 目录快照，在内存中缓存 60 秒 |

## 隐私与限制

远程客户端会将 MCP 请求及已配置的 Authorization 请求头发送到 `https://flyoon.io/mcp`。以下说明适用于本地 stdio。

服务仅向飞云发送 HTTPS GET 请求。搜索词、套餐筛选条件和页面标识会发送给飞云，目录汇总筛选在本地完成。只有 `search_plans` 和完整商家档案请求会向 `api.flyoon.io` 发送 Bearer 令牌。公开 Markdown 和 `catalog-index` 请求始终匿名。每个进程在内存中缓存公开目录和最多 64 个 Markdown 地址，有效期 60 秒。套餐查询和完整商家档案均不缓存。

`FLYOON_MAX_RPM` 可设为 1–120 的整数。每个进程按最近 60 秒内实际发出的请求数滚动限流。达到本地上限或收到 HTTP 429 时，请按提示等待后再试。收到 429 后，所有上游请求共用 `Retry-After` 指定的冷却时间，最长 3600 秒，缺失或无效时为 10 秒。冷却期间仍可读取缓存，命中缓存不占配额。

每次请求限时 15 秒，不跟随重定向。Markdown 超过 128 KiB 时会截断并注明。公开目录上限为 512 KiB，套餐 JSON 和单行输入上限均为 1 MiB。若完整商家档案的 JSON 超过 2 MiB，请省略 `full` 获取摘要，再用 `search_plans` 按 `vendor_slug` 分页查询套餐。执行 `node --test test/server.test.mjs` 即可离线测试。

## 在 Glama 在线查看与体验

你可以在 [Flyoon MCP Glama Connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp) 查看远程连接器的工具定义与在线健康状态，或在 [Flyoon MCP Glama Server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp) 浏览质量评分并使用 [MCP Inspector](https://glama.ai/mcp/inspector) 在线测试。

[![Flyoon MCP connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp)
[![flyoon-mcp MCP server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp)
