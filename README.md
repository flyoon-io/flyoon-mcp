# Flyoon MCP

[简体中文](README.zh-CN.md) · [Flyoon](https://flyoon.io) · [Setup guide](https://flyoon.io/en/docs/mcp) · [npm](https://www.npmjs.com/package/flyoon-mcp) · [Glama](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp) · [VPS directory](https://github.com/flyoon-io/vps-directory) · [Telegram](https://t.me/FlyoonOfficial)

Query VPS prices, stock, routes and provider trust records with read-only tools. Connect over Streamable HTTP at `https://flyoon.io/mcp` or run the zero-dependency local stdio server with `npx -y flyoon-mcp`. Both support guest previews without a token.

## Connect a client

### Remote MCP (Streamable HTTP, no Node.js required)

For Claude Code, run this in your terminal.

```sh
claude mcp add --transport http flyoon https://flyoon.io/mcp
```

For Cursor and other clients that accept `mcpServers` and `url`, use this configuration.

```json
{
  "mcpServers": {
    "flyoon": {
      "url": "https://flyoon.io/mcp"
    }
  }
}
```

In Claude Code’s `.mcp.json`, add `"type": "http"` alongside `url`. In [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)’s `.vscode/mcp.json`, use the top-level key `servers` and set `"type": "http"`. If Windsurf expects `serverUrl`, use that key in place of `url`.

Optionally set the client header `Authorization: Bearer <your-read-only-token>` for plan pagination and `get_vendor_profile` with `full: true`. Both modes share the same account limits of 60/min and 600/hour. Keep tokens out of URLs, prompts and version control.

### Local stdio (Node.js 22+)

From a local checkout, run `node src/cli.mjs --version` to check the installation. No build or `npm install` is needed. The client starts the server and communicates over stdin/stdout using MCP `2025-03-26` or `2024-11-05`.

**[Claude Code](https://code.claude.com/docs/en/mcp) or [Codex CLI](https://developers.openai.com/codex/mcp/)** — run the matching command from the repository root.

```sh
claude mcp add --transport stdio flyoon-mcp -- node "$PWD/src/cli.mjs"
codex mcp add flyoon-mcp -- node "$PWD/src/cli.mjs"
```

**[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) or [Cursor](https://cursor.com/docs/context/mcp)** — merge this entry into Claude Desktop’s `claude_desktop_config.json` (Settings → Developer → Edit Config) or Cursor’s `.cursor/mcp.json`. Choose one configuration and restart the client.

**npm** — run directly with `npx -y flyoon-mcp` (published on [npm](https://www.npmjs.com/package/flyoon-mcp) and the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=flyoon)).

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

### Agent Skill

Copy [skills/flyoon-vps](skills/flyoon-vps/SKILL.md) into [`~/.agents/skills/`](https://developers.openai.com/codex/skills/) for Codex or [`~/.claude/skills/`](https://code.claude.com/docs/en/skills) for Claude Code. The skill prefers MCP and can also use public Flyoon pages with web access.

Try asking “Compare BandwagonHost and DMIT for CN2 GIA. Cite the plans, distinguish confirmed stock from unknown stock, and check ownership changes.”

## Optional full catalog access

Generate a read-only `catalog:read` token at [Flyoon account settings](https://flyoon.io/me#api-tokens). Keep it out of version control, prompts and tool arguments. Never expand secrets into shell command arguments because other processes may see them.

**Claude Code** — set `FLYOON_API_TOKEN` in the environment before launch. Replace the guest setup with one of these project `.mcp.json` entries. Leave the variable reference intact for [Claude Code to expand](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcp-json).

**Remote MCP**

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

**Local stdio**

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

**Claude Desktop or Cursor (local stdio)** — add this `env` block alongside `command` and `args` in your private server configuration. Replace the placeholder locally and restart the client. Omit either variable to use its default.

```json
{
  "env": {
    "FLYOON_API_TOKEN": "<your-read-only-token>",
    "FLYOON_MAX_RPM": "55"
  }
}
```

| | Guest | With token |
| --- | --- | --- |
| `search_plans` | Up to 10 results, `offset: 0` only | 20 by default, `limit` 1–100, `offset` 0–2000 |
| `get_vendor_profile` | Public Markdown preview, up to 10 plans and 10 reviews | Same preview by default. `full: true` returns all plans, events and reviews as JSON |
| Default local requests/minute | 30 | 55 |
| Flyoon request limits | Catalog reads 40/min. Filtered searches also limited to 15/min and 40 per 10 minutes | 60/min and 600/hour shared across all tokens on the account |

## Tools

| Tool | Example arguments | Returns |
| --- | --- | --- |
| `search_vps` | `{"query":"Japan IIJ"}` | Search results in Markdown |
| `search_plans` | `{"region":"JP","line":"cn2-gia","max_price_usd":12.5,"in_stock":true,"sort":"price_asc"}` | JSON with plans, vendor links, total, `guest_cap` and `has_more` |
| `get_catalog_summary` | `{"line":"cn2-gia","region":"us-west","limit":5}` | JSON with counts, monthly USD equivalents, vendor and guide links |
| `get_vendor_profile` | `{"slug":"dmit"}` or `{"slug":"dmit","full":true}` | Public Markdown or full authenticated JSON |
| `get_topic_guide` | `{"slug":"cn2-gia"}` | Route or region guide |
| `compare_vendors` | `{"vendorA":"dmit","vendorB":"bandwagonhost"}` | Head-to-head comparison |

All `search_plans` filters are optional. Combine `q`, `vendor_slug`, `region`, `datacenter` and `line` with stock, IP, routing, price, hardware, traffic and vendor trust filters. For example, `min_ram_mb: 2048`, `min_rating: 4` and `exclude_ownership_changed: true` narrow the same set of plans. Use JSON numbers for USD prices.

When `authenticated` and `has_more` are both true, keep the filters and advance `offset` by the number of items returned. Stop on an empty page or before the next `offset` exceeds 2000.

All `get_catalog_summary` arguments are optional. `line` and `region` filter their respective lists independently. Filter vendors by `vendorQuery` (slug, name or parent) or `ownershipUnchangedOnly`. The vendor limit defaults to 20 (1–100). Totals cover the full snapshot. Confirm the route, billing term and stock on the specific plan before recommending it.

## Resources

| URI | Contents |
| --- | --- |
| `flyoon://llms.txt` | Markdown directory of guides, vendor profiles and comparisons |
| `flyoon://catalog-index` | Complete JSON catalog snapshot, cached in memory for 60 seconds |

## Privacy and limits

Remote clients send MCP requests and any configured Authorization header to `https://flyoon.io/mcp`. The following details apply to local stdio.

The server sends only HTTPS GET requests to Flyoon. Search terms, plan filters and slugs go to Flyoon. Summary filters run locally. Only `search_plans` and full vendor requests send a Bearer token to `api.flyoon.io`. Public Markdown and `catalog-index` never receive credentials. Each process caches the public index and up to 64 Markdown URLs for 60 seconds. Plan searches and full profiles are uncached.

`FLYOON_MAX_RPM` accepts an integer from 1 to 120. Each process limits outgoing requests in a rolling 60-second window. On a local limit or HTTP 429, wait as instructed before retrying. Flyoon’s `Retry-After` sets a shared cooldown of up to 3600 seconds, defaulting to 10 if missing or invalid. Cache hits remain available and cost no quota.

Requests time out after 15 seconds and never follow redirects. Markdown is truncated with a notice at 128 KiB. The public index is limited to 512 KiB. Plan JSON and input lines are each limited to 1 MiB. If full vendor JSON exceeds 2 MiB, omit `full` for the summary and page through `search_plans` with `vendor_slug`. Run `node --test test/server.test.mjs` for the offline suite.

## Try on Glama

Browse the hosted connector's tools and endpoint health on the [Flyoon MCP Glama Connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp), or inspect the package score and test it online with [MCP Inspector](https://glama.ai/mcp/inspector) on the [Flyoon MCP Glama Server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp).

[![Flyoon MCP connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp)
[![flyoon-mcp MCP server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp)
