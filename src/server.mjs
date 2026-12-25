import { createFlyoonClient, planProperties } from "./flyoon.mjs";

export const SERVER_INFO = { name: "flyoon-mcp", version: "0.2.1" };
export const MAX_LINE_BYTES = 1024 * 1024;
const versions = ["2025-03-26", "2024-11-05"];
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const slug = { type: "string", minLength: 1, maxLength: 64, pattern: "^[a-z0-9-]+$" };

function tool(name, description, properties, required = Object.keys(properties)) {
  return {
    name, description, annotations,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
  };
}

const tools = [
  tool("search_vps", "Search Flyoon for VPS plans, pricing, stock, locations and routes. Returns Markdown.", {
    query: { type: "string", minLength: 1, maxLength: 200 },
  }),
  tool("get_catalog_summary", "List vendor and topic slugs, starting prices and trust data as JSON. Line and region filters narrow their own lists independently of vendors. Totals cover the whole catalog.", {
    line: { type: "string", minLength: 1, maxLength: 64, description: "Network line key, e.g. cn2-gia." },
    region: { type: "string", minLength: 1, maxLength: 64, description: "Region key, e.g. US-West or JP." },
    ownershipUnchangedOnly: { type: "boolean", default: false, description: "Only vendors with no reported ownership change." },
    vendorQuery: { type: "string", minLength: 1, maxLength: 100, description: "Substring of vendor slug, name or parent name." },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 20, description: "Maximum vendors to return." },
  }, []),
  tool("get_vendor_profile", "Read a vendor's ownership history, incidents, verified buyer reviews and plans by vendor slug.", {
    slug,
    full: {
      type: "boolean", default: false,
      description: "Requires FLYOON_API_TOKEN. Returns complete JSON (all plans, events and reviews) bypassing the 10-item guest preview cap.",
    },
  }, ["slug"]),
  tool("get_topic_guide", "Read a VPS selection guide by topic slug from flyoon://llms.txt, e.g. cn2-gia or jp.", { slug }),
  tool("compare_vendors", "Compare plans, pricing and trust records for two distinct vendor slugs in either order.", {
    vendorA: slug, vendorB: slug,
  }),
  tool("search_plans", "Filter and sort VPS plans as JSON. Guests see up to 10 results at offset 0. Set FLYOON_API_TOKEN for full pagination.", planProperties, []),
];

const resources = [
  {
    uri: "flyoon://llms.txt",
    name: "Flyoon llms.txt Index",
    description: "Machine-readable directory of Flyoon VPS guides, provider dossiers, and comparisons.",
    mimeType: "text/markdown",
  },
  {
    uri: "flyoon://catalog-index",
    name: "Flyoon Catalog Index",
    description: "Live JSON snapshot of tracked VPS providers, network lines, and regions.",
    mimeType: "application/json",
  },
];

function failure(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export function invalidRequest(id = null) {
  return failure(id, -32600, "Invalid Request");
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function createMcpServer(client = createFlyoonClient()) {
  let initialized = false;

  async function handleMessage(msg) {
    if (!Array.isArray(msg)) return handleSingle(msg);
    if (!msg.length || msg.length > 64 || msg.some(item => isObject(item) && item.method === "initialize")) {
      return invalidRequest();
    }
    const results = (await Promise.all(msg.map(handleSingle))).filter(r => r !== null);
    return results.length ? results : null;
  }

  async function handleSingle(msg) {
    if (!isObject(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return invalidRequest();
    }
    const { id, method, params } = msg;
    if (!Object.hasOwn(msg, "id") || id === undefined) return null;
    if (typeof id !== "string" && !Number.isFinite(id)) return invalidRequest();
    const ok = result => ({ jsonrpc: "2.0", id, result });
    const invalidParams = () => failure(id, -32602, "Invalid params");
    if (params !== undefined && !isObject(params)) return invalidParams();
    if (!initialized && (method.startsWith("tools/") || method.startsWith("resources/"))) {
      return failure(id, -32600, "Server not initialized");
    }
    if (["tools/list", "resources/list", "resources/templates/list"].includes(method)
        && params?.cursor !== undefined && typeof params.cursor !== "string") return invalidParams();

    switch (method) {
      case "initialize":
        if (!isObject(params) || typeof params.protocolVersion !== "string" || !params.protocolVersion
            || !isObject(params.capabilities) || !isObject(params.clientInfo)
            || typeof params.clientInfo.name !== "string" || !params.clientInfo.name) return invalidParams();
        if (initialized) return invalidRequest(id);
        initialized = true;
        return ok({
          protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
          capabilities: { tools: {}, resources: {} },
          serverInfo: SERVER_INFO,
        });
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools });
      case "tools/call": {
        if (!isObject(params) || typeof params.name !== "string") return invalidParams();
        const spec = tools.find(t => t.name === params.name);
        if (!spec) return failure(id, -32602, "Unknown tool");
        const args = params.arguments === undefined ? {} : params.arguments;
        if (!isObject(args) || Object.keys(args).some(key => !Object.hasOwn(spec.inputSchema.properties, key))) {
          return invalidParams();
        }
        try {
          const text = await client[spec.name](args);
          return ok({ content: [{ type: "text", text }] });
        } catch (error) {
          return ok({ content: [{ type: "text", text: error?.message ?? "Tool execution failed." }], isError: true });
        }
      }
      case "resources/list":
        return ok({ resources });
      case "resources/templates/list":
        return ok({ resourceTemplates: [] });
      case "resources/read": {
        if (!isObject(params) || typeof params.uri !== "string" || !params.uri) return invalidParams();
        const resource = resources.find(r => r.uri === params.uri);
        if (!resource) {
          return { jsonrpc: "2.0", id, error: { code: -32002, message: "Resource not found", data: { uri: params.uri } } };
        }
        const { uri, mimeType } = resource;
        try {
          const text = uri === "flyoon://llms.txt"
            ? await client.readLlmsIndex()
            : JSON.stringify(await client.readCatalogIndex());
          return ok({ contents: [{ uri, mimeType, text }] });
        } catch (error) {
          return failure(id, -32603, error?.message ?? "Resource read failed.");
        }
      }
      default:
        return failure(id, -32601, "Method not found");
    }
  }

  function handleLine(line) {
    if (Buffer.byteLength(line) > MAX_LINE_BYTES) return invalidRequest();
    if (!line.trim()) return null;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return failure(null, -32700, "Parse error");
    }
    return handleMessage(message);
  }

  return { handleMessage, handleLine };
}
