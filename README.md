# Flyoon MCP

[简体中文](README.zh-CN.md) · [Flyoon](https://flyoon.io) · [Setup guide](https://flyoon.io/en/docs/mcp) · [npm](https://www.npmjs.com/package/flyoon-mcp) · [Glama](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp) · [VPS directory](https://github.com/flyoon-io/vps-directory) · [Telegram](https://t.me/FlyoonOfficial)

Query VPS prices, stock, routes and provider trust records with read-only tools. Connect over Streamable HTTP at `https://flyoon.io/mcp` or run the zero-dependency local stdio server with `npx -y flyoon-mcp`. Both support guest previews without a token.

## Connect a client

### Remote MCP (Streamable HTTP, no Node.js required)

Run one command for your CLI client — or open the interactive [Setup guide](https://flyoon.io/en/docs/mcp) for one-click install buttons (Cursor, VS Code, Claude Desktop, LM Studio) and copy-ready snippets for 19 clients (including OMP, OpenCode, Gemini CLI, Antigravity, Windsurf, Zed, Kiro, fx, ChatGPT, Warp, v0, and Replit).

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

For Cursor and other clients that read `mcpServers` JSON manually:

```json
{
  "mcpServers": {
    "flyoon": {
      "url": "https://flyoon.io/mcp"
    }
  }
}
```

In Claude Code’s `.mcp.json`, add `"type": "http"` alongside `url`. In [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)’s `.vscode/mcp.json`, use the top-level key `servers` and set `"type": "http"`. Windsurf uses `serverUrl` and Gemini CLI uses `httpUrl` in place of `url`.

Optionally send `Authorization: Bearer <token>` for full plan pagination and `get_vendor_profile` with `full: true`. Remote and local stdio share the same account quota (60 requests/min and 600/hour). Keep tokens out of URLs, prompts and version control.

### Local stdio (Node.js 22+)

Run the published package directly via `npx -y flyoon-mcp` (listed on [npm](https://www.npmjs.com/package/flyoon-mcp) and the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=flyoon)). The client starts the server and communicates over stdin/stdout using MCP `2025-03-26` or `2024-11-05`.

```sh
# Claude Code
claude mcp add --transport stdio flyoon-mcp -- npx -y flyoon-mcp

# Codex CLI (underscore avoids hyphenated server-name issues)
codex mcp add flyoon_mcp -- npx -y flyoon-mcp

# Pi
pi mcp add flyoon-mcp -- npx -y flyoon-mcp
```

From a local checkout, run `node src/cli.mjs --version` to check the installation (no build or `npm install` needed), and replace `npx -y flyoon-mcp` with `node "$PWD/src/cli.mjs"`.

**[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) or [Cursor](https://cursor.com/docs/context/mcp)** — merge this entry into `claude_desktop_config.json` (Settings → Developer → Edit Config) or `.cursor/mcp.json`, then restart the client.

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

For a local checkout in JSON config, use `"command": "node"` and `"args": ["/absolute/path/to/flyoon-mcp/src/cli.mjs"]`. If a desktop app cannot locate `node` or `npx`, specify the executable’s absolute path.

### Agent Skill

Copy [skills/flyoon-vps](skills/flyoon-vps/SKILL.md) into [`~/.agents/skills/`](https://developers.openai.com/codex/skills/) for Codex or [`~/.claude/skills/`](https://code.claude.com/docs/en/skills) for Claude Code. The skill prefers MCP and can also use public Flyoon pages with web access.

Try asking “Compare BandwagonHost and DMIT for CN2 GIA. Cite the plans, distinguish confirmed stock from unknown stock, and check ownership changes.”

## Optional full catalog access

Generate a read-only `catalog:read` token at [Flyoon account settings](https://flyoon.io/me#api-tokens). Keep it out of version control, prompts and tool arguments, and never expand literal tokens into shell command arguments or history.

Set `FLYOON_API_TOKEN` in your environment before launching the client, then run the command for your CLI (single quotes keep `${FLYOON_API_TOKEN}` literal in config):

```sh
# Claude Code (remote HTTP / local stdio)
claude mcp add --transport http --scope project flyoon https://flyoon.io/mcp --header 'Authorization: Bearer ${FLYOON_API_TOKEN}'
claude mcp add --transport stdio --scope project flyoon-mcp -e 'FLYOON_API_TOKEN=${FLYOON_API_TOKEN}' -- npx -y flyoon-mcp

# Codex CLI (remote HTTP — stores only the variable name; for stdio use env_vars in ~/.codex/config.toml)
codex mcp add flyoon --url https://flyoon.io/mcp --bearer-token-env-var FLYOON_API_TOKEN

# Pi (remote HTTP / local stdio)
pi mcp add flyoon --url https://flyoon.io/mcp --bearer-token-env-var FLYOON_API_TOKEN
pi mcp add flyoon-mcp --env 'FLYOON_API_TOKEN=${FLYOON_API_TOKEN}' -- npx -y flyoon-mcp
```

For other clients (Cursor, VS Code, Claude Desktop, OpenCode, Gemini CLI, OMP, Antigravity, Windsurf, Zed), see the token-ready snippets on the [Setup guide](https://flyoon.io/en/docs/mcp).

**Claude Desktop or private local stdio config** — add this `env` block alongside `command` and `args` in your private local config file and restart the client. Omit either variable to use its default.

```json
{
  "env": {
    "FLYOON_API_TOKEN": "<your-read-only-token>",
    "FLYOON_MAX_RPM": "55"
  }
}
```

| Access | Guest preview (no sign-in) | Read-only PAT (`catalog:read`) |
| --- | --- | --- |
| Data coverage | `search_plans` up to 10 results (`offset: 0` only); `get_vendor_profile` returns a Markdown summary (up to 10 plans and 10 reviews) | Full `search_plans` pagination (20 by default, `limit` 1–100, up to `offset` 2,000); `get_vendor_profile` with `full: true` returns complete JSON |
| Rate limits | Free preview limits for light testing | Account-level quota: 60 requests/min and 600/hour (shared across your tokens) |
| How to authenticate | No setup required | Send `Authorization: Bearer <token>` over HTTP, or set `FLYOON_API_TOKEN` for local stdio |
| Default local stdio pacing | `FLYOON_MAX_RPM` defaults to 30 (1–120) | `FLYOON_MAX_RPM` defaults to 55 (1–120) |

## Tools

| Tool | Example arguments | Returns |
| --- | --- | --- |
| `search_vps` | `{"query":"Japan IIJ"}` | Search results in Markdown |
| `search_plans` | `{"region":"JP","line":"cn2-gia","max_price_usd":12.5,"in_stock":true,"sort":"price_asc"}` | JSON with plans, vendor links, total, `guest_cap` and `has_more` |
| `get_catalog_summary` | `{"line":"cn2-gia","region":"us-west","limit":5}` | JSON with counts, monthly USD equivalents, vendor and guide links |
| `get_vendor_profile` | `{"slug":"dmit"}` or `{"slug":"dmit","full":true}` | Public Markdown or full authenticated JSON |
| `get_topic_guide` | `{"slug":"cn2-gia"}` | Route or region guide |
| `compare_vendors` | `{"vendorA":"dmit","vendorB":"bandwagonhost"}` | Head-to-head comparison |

All `search_plans` filters are optional. For example, `{"region":"JP,HK,US-West","ddos_protected":true,"price_mode":"original"}` selects plans with DDoS protection in any of three regions. The default `price_mode` is `"discounted"`, which uses verified post-promotion prices for sorting and price bounds. Choose `"original"` to use list prices. Use JSON numbers for USD prices.

When `authenticated` and `has_more` are both true, keep the filters and advance `offset` by the number of items returned. Stop on an empty page or before the next `offset` exceeds 2000.

All `get_catalog_summary` arguments are optional. `line` and `region` filter their respective lists independently. Filter vendors by `vendorQuery` (slug, name or parent) or `ownershipUnchangedOnly`. The vendor limit defaults to 20 (1–100). Totals cover the full snapshot. Confirm the route, billing term and stock on the specific plan before recommending it.

## Resources

| URI | Contents |
| --- | --- |
| `flyoon://llms.txt` | Markdown directory of guides, vendor profiles and comparisons |
| `flyoon://catalog-index` | Complete JSON catalog snapshot, cached in memory for 60 seconds |

## Privacy and limits

Remote clients send MCP requests and any configured Authorization header to `https://flyoon.io/mcp`. The hosted endpoint also enforces baseline abuse protection. When rate limited, wait the retry delay returned in HTTP `Retry-After` or the MCP tool error before retrying. The following details apply to local stdio.

The local stdio server sends tool calls and resource reads exclusively to `https://flyoon.io/mcp` as JSON-RPC 2.0 requests over HTTPS POST. Flyoon receives search terms, slugs and filters, including catalog summary filters. With `FLYOON_API_TOKEN` set, the server sends `Authorization: Bearer <token>` only for `search_plans` and `get_vendor_profile` with `full: true`. These calls are never cached, even for guest plan searches.

All other tool calls and both resources are anonymous. Each process caches their results in memory for 60 seconds and shares one request across concurrent identical reads. The catalog index has its own cache. The text cache holds up to 64 results and evicts the least recently used first.

`FLYOON_MAX_RPM` accepts an integer from 1 to 120. Each process limits outgoing requests in a rolling 60-second window. On a local limit or HTTP 429, wait as instructed before retrying. Flyoon’s `Retry-After` sets a shared cooldown of up to 3600 seconds, defaulting to 10 if missing or invalid. Cache hits remain available and cost no quota.

Requests time out after 15 seconds and never follow redirects. The server rejects JSON-RPC responses larger than 512 KiB for public tools and resources, 1.5 MiB for plan searches or 2.5 MiB for full vendor profiles. These limits include the JSON-RPC envelope. If a full profile is too large, omit `full` and page through `search_plans` with `vendor_slug`. Each stdio input line is limited to 1 MiB. Run `npm test` for the offline suite.

## Try on Glama

Browse the hosted connector's tools and endpoint health on the [Flyoon MCP Glama Connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp), or inspect the package score and test it online with [MCP Inspector](https://glama.ai/mcp/inspector) on the [Flyoon MCP Glama Server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp).

[![Flyoon MCP connector](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.flyoon-io/flyoon-mcp)
[![flyoon-mcp MCP server](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp/badges/score.svg)](https://glama.ai/mcp/servers/flyoon-io/flyoon-mcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-flyoon-io-flyoon-mcp-1a438849/badge.svg)](https://www.tensorblock.co/mcp/servers/github-flyoon-io-flyoon-mcp-1a438849)

