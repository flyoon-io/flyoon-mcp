# Flyoon MCP

[简体中文](README.zh-CN.md) · [Flyoon](https://flyoon.io) · [npm](https://www.npmjs.com/package/flyoon-mcp) · [Glama](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp) · [VPS directory](https://github.com/flyoon-io/vps-directory) · [Telegram](https://t.me/FlyoonOfficial)

Query VPS prices, stock, routes and provider trust records from your agent. This read-only stdio server runs on Node.js 22+ with zero third-party dependencies and no credentials.

## Connect a client

From a local checkout, run `node src/cli.mjs --version` to check the installation. No build or `npm install` is needed. The client starts the server and communicates over stdin/stdout using MCP `2025-03-26` or `2024-11-05`.

**[Claude Code](https://code.claude.com/docs/en/mcp) or [Codex CLI](https://developers.openai.com/codex/mcp/)** — run the matching command from the repository root.

```sh
claude mcp add --transport stdio flyoon-mcp -- node "$PWD/src/cli.mjs"
codex mcp add flyoon-mcp -- node "$PWD/src/cli.mjs"
```

**[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) or [Cursor](https://cursor.com/docs/context/mcp)** — merge this entry into Claude Desktop’s `claude_desktop_config.json` (Settings → Developer → Edit Config) or Cursor’s `.cursor/mcp.json`. Choose one configuration and restart the client.

**npm** — run directly with `npx -y flyoon-mcp` (published on [npm](https://www.npmjs.com/package/flyoon-mcp) and the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=flyoon)).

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

**Local checkout** — replace the path with the absolute path to your checkout.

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

For Windsurf, Antigravity or another stdio client, use the same command and arguments. If the app can't locate `node` or `npx`, use the executable’s absolute path.

**Agent Skill** — copy [skills/flyoon-vps](skills/flyoon-vps/SKILL.md) into [`~/.agents/skills/`](https://developers.openai.com/codex/skills/) for Codex or [`~/.claude/skills/`](https://code.claude.com/docs/en/skills) for Claude Code. The skill prefers MCP and can also use public Flyoon pages with web access.

Try asking “Compare BandwagonHost and DMIT for CN2 GIA. Cite the plans, distinguish confirmed stock from unknown stock, and check ownership changes.”

## Tools

| Tool | Example arguments | Returns |
| --- | --- | --- |
| `search_vps` | `{"query":"Japan IIJ"}` | Search results in Markdown |
| `get_catalog_summary` | `{"line":"cn2-gia","region":"us-west","limit":5}` | JSON with counts, monthly USD equivalents, vendor and guide links |
| `get_vendor_profile` | `{"slug":"dmit"}` | Ownership, incidents, buyer evidence and plans |
| `get_topic_guide` | `{"slug":"cn2-gia"}` | Route or region guide |
| `compare_vendors` | `{"vendorA":"dmit","vendorB":"bandwagonhost"}` | Head-to-head comparison |

All summary arguments are optional. `line` and `region` filter their respective lists independently. Filter vendors by `vendorQuery` (slug, name or parent) or `ownershipUnchangedOnly`. The vendor limit defaults to 20 (1–100). Totals cover the full snapshot. Confirm the route, billing term and stock on the specific plan before recommending it.

## Resources

| URI | Contents |
| --- | --- |
| `flyoon://llms.txt` | Markdown directory of guides, vendor profiles and comparisons |
| `flyoon://catalog-index` | Complete JSON catalog snapshot, cached in memory for 60 seconds |

## Privacy and limits

The server is 100% read-only. It sends public HTTPS GET requests only to [flyoon.io](https://flyoon.io) and [api.flyoon.io](https://api.flyoon.io/api/v1/catalog-index). Search terms and slugs go to Flyoon. Catalog filters run locally. Keep secrets out of queries.

Requests time out after 15 seconds and never follow redirects. Markdown is truncated with a notice at 128 KiB. Catalogs over 512 KiB and input lines over 1 MiB are rejected. Run `node --test test/server.test.mjs` for the offline suite.

## Try on Glama

Browse the server's tools, inspect its quality score, or test it online with [MCP Inspector](https://glama.ai/mcp/inspector) on the [Flyoon MCP Glama listing](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp).

[![flyoon-mcp MCP server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp)
