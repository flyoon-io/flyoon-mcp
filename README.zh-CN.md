# Flyoon MCP

[English](README.md) · [飞云](https://flyoon.io) · [npm](https://www.npmjs.com/package/flyoon-mcp) · [Glama](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp) · [VPS 商家目录](https://github.com/flyoon-io/vps-directory) · [Telegram 频道](https://t.me/FlyoonOfficial)

让 AI 助手查询 VPS 价格、库存、网络线路和商家信用记录。服务通过标准输入输出（stdio）运行，要求 Node.js 22 或更高版本，只读、零第三方依赖，无需账号或密钥。

## 接入客户端

在仓库根目录执行 `node src/cli.mjs --version` 检查安装。无需构建或执行 `npm install`。客户端会自动启动服务，支持 MCP `2025-03-26` 和 `2024-11-05`。

**[Claude Code](https://code.claude.com/docs/en/mcp) 或 [Codex CLI](https://developers.openai.com/codex/mcp/)** 在仓库根目录运行对应的一行命令。

```sh
claude mcp add --transport stdio flyoon-mcp -- node "$PWD/src/cli.mjs"
codex mcp add flyoon-mcp -- node "$PWD/src/cli.mjs"
```

**[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) 或 [Cursor](https://cursor.com/docs/context/mcp)** 将下方配置合并到 Claude Desktop 的 `claude_desktop_config.json`（设置 → 开发者 → 编辑配置）或 Cursor 的 `.cursor/mcp.json`。任选一种配置，保存后重启客户端。

**npm** 直接使用 `npx -y flyoon-mcp` 启动（已上架 [npm](https://www.npmjs.com/package/flyoon-mcp) 与 [Official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=flyoon)）。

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

**Agent Skill** 将 [skills/flyoon-vps](skills/flyoon-vps/SKILL.md) 整个目录复制到 Codex 的 [`~/.agents/skills/`](https://developers.openai.com/codex/skills/) 或 Claude Code 的 [`~/.claude/skills/`](https://code.claude.com/docs/en/skills)。技能优先调用 MCP，未安装 MCP 时可在支持联网的环境中直接读取飞云公开页面。

试着问：“对比搬瓦工和 DMIT 的 CN2 GIA 套餐，附上来源，区分确认有货和库存未知，再查一下两家是否换过运营方。”

## 工具

| 工具 | 参数示例 | 返回内容 |
| --- | --- | --- |
| `search_vps` | `{"query":"日本 IIJ"}` | Markdown 搜索结果 |
| `get_catalog_summary` | `{"line":"cn2-gia","region":"us-west","limit":5}` | JSON 目录统计、美元折合月价、商家和专题链接 |
| `get_vendor_profile` | `{"slug":"dmit"}` | 运营方变更、事故、认证购买评价和套餐 |
| `get_topic_guide` | `{"slug":"cn2-gia"}` | 线路或地区选购指南 |
| `compare_vendors` | `{"vendorA":"dmit","vendorB":"bandwagonhost"}` | 两家商家的横向对比 |

目录汇总的参数均可省略。`line` 和 `region` 分别筛选线路和地区列表。商家列表可按 `vendorQuery`（标识、名称或母品牌名称）或 `ownershipUnchangedOnly`（运营方未变更）筛选，默认返回 20 家，可设为 1–100 家。总数始终按完整快照统计。推荐前请逐款核对线路、计费周期和库存。

## 资源

| URI | 内容 |
| --- | --- |
| `flyoon://llms.txt` | Markdown 格式的专题、商家档案和对比目录 |
| `flyoon://catalog-index` | 完整 JSON 目录快照，在内存中缓存 60 秒 |

## 隐私与限制

服务只读，仅向 [flyoon.io](https://flyoon.io) 和 [api.flyoon.io](https://api.flyoon.io/api/v1/catalog-index) 发送公开的 HTTPS GET 请求。搜索词和页面标识会发送给飞云，目录筛选在本地完成。请勿在查询中填写敏感信息。

每次请求限时 15 秒，不跟随重定向。Markdown 超过 128 KiB 时会截断并注明。服务拒绝超过 512 KiB 的目录和超过 1 MiB 的输入行。执行 `node --test test/server.test.mjs` 即可离线测试。

## 在 Glama 在线查看与体验

你可以在 [Flyoon MCP 的 Glama 页面](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp) 浏览全部工具定义、查看质量评分，或直接使用 [MCP Inspector](https://glama.ai/mcp/inspector) 在线测试。

[![flyoon-mcp MCP server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp)
