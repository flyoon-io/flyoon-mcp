import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };
import server from "../server.json" with { type: "json" };
import { createFlyoonClient } from "../src/flyoon.mjs";
import { createMcpServer, SERVER_INFO } from "../src/server.mjs";

delete process.env.FLYOON_API_TOKEN;
delete process.env.FLYOON_MAX_RPM;

const endpoint = "https://flyoon.io/mcp";
const token = "fly_pat_" + "Ab7_-".repeat(8) + "XyZ";
const sorts = ["recommended", "price_asc", "price_desc", "rating_desc", "operating_years_desc", "updated_desc"];
const catalog = { vendors: [{ slug: "dmit" }], lines: [{ key: "CN2_GIA" }], regions: [{ key: "JP" }] };

function envelope({ id, params }, text) {
  const result = params.uri
    ? { contents: [{ uri: params.uri, text }] }
    : { content: [{ type: "text", text }] };
  return { jsonrpc: "2.0", id, result };
}

const message = (method, params, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const init = { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test" } };

async function setup(respond = () => { throw new Error("Unexpected fetch"); }, now, config) {
  const requests = [];
  const client = createFlyoonClient({
    ...config,
    now,
    fetch(url, options) {
      const request = JSON.parse(options.body);
      requests.push({ url, options, ...request });
      const reply = respond(request);
      return typeof reply === "string" ? Response.json(envelope(request, reply)) : reply;
    },
  });
  const server = createMcpServer(client);
  const rpc = (method, params) => server.handleMessage(message(method, params));
  assert.ok((await rpc("initialize", init)).result);
  const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
  return { client, server, requests, rpc, call };
}

function success(result) {
  assert.equal(result.isError, undefined, result.content[0].text.slice(0, 100));
  assert.equal(result.content[0].type, "text");
  return result.content[0].text;
}

function toolError(result, pattern = /./) {
  assert.equal(result.isError, true);
  assert.equal(result.content[0].type, "text");
  assert.match(result.content[0].text, pattern);
}

test("npm, MCP Registry and runtime metadata agree", () => {
  const [npm] = server.packages;
  assert.equal(pkg.name, npm.identifier);
  assert.equal(pkg.version, server.version);
  assert.equal(pkg.version, npm.version);
  assert.equal(pkg.mcpName, server.name);
  assert.equal(SERVER_INFO.version, pkg.version);
  assert.equal(server.$schema, "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json");
  assert.equal(npm.transport.type, "stdio");
  const remote = server.remotes.find(r => r.type === "streamable-http" && r.url === "https://flyoon.io/mcp");
  assert.ok(remote);
  const auth = remote.headers.find(h => h.name === "Authorization");
  assert.ok(auth);
  assert.equal(auth.format, "string");
  assert.equal(auth.isRequired, false);
  assert.equal(auth.isSecret, true);
  assert.deepEqual(npm.environmentVariables.map(({ name, format, isRequired, isSecret }) =>
    [name, format, isRequired, isSecret]), [
    ["FLYOON_API_TOKEN", "string", false, true],
    ["FLYOON_MAX_RPM", "number", false, false],
  ]);
  assert.ok(npm.environmentVariables.every(v => v.description.trim()));
});

test("ping works before initialization and invalid handshakes leave the server uninitialized", async () => {
  const server = createMcpServer();
  const rpc = (method, params) => server.handleMessage(message(method, params));
  assert.deepEqual((await rpc("ping")).result, {});
  for (const params of [
    {}, { ...init, protocolVersion: "" }, { ...init, capabilities: [] }, { ...init, clientInfo: { name: "" } },
  ]) {
    assert.equal((await rpc("initialize", params)).error.code, -32602);
  }
  for (const method of ["tools/list", "resources/list"]) {
    assert.deepEqual((await rpc(method)).error, { code: -32600, message: "Server not initialized" });
  }
  assert.ok((await rpc("initialize", init)).result);
});

test("negotiates both versions or falls back to March 2025 only once per server", async () => {
  for (const protocolVersion of ["2025-03-26", "2024-11-05", "future"]) {
    const server = createMcpServer();
    const request = message("initialize", { ...init, protocolVersion });
    assert.deepEqual((await server.handleMessage(request)).result, {
      protocolVersion: protocolVersion === "2024-11-05" ? protocolVersion : "2025-03-26",
      capabilities: { tools: {}, resources: {} }, serverInfo: { name: "flyoon-mcp", version: "0.2.2" },
    });
    assert.equal((await server.handleMessage(request)).error.code, -32600);
  }
});

test("notifications are silent and batches preserve just the request replies in order", async () => {
  const { server, requests } = await setup();
  for (const method of ["notifications/initialized", "notifications/cancelled", "tools/call"]) {
    assert.equal(await server.handleMessage({ jsonrpc: "2.0", method }), null);
  }
  assert.equal(await server.handleMessage({ jsonrpc: "2.0", method: "ping", id: undefined }), null);
  const ping = message("ping", {}, 0);
  const notification = { jsonrpc: "2.0", method: "notifications/initialized" };
  assert.deepEqual(await server.handleMessage([ping, notification, message("unknown")]), [
    { jsonrpc: "2.0", id: 0, result: {} },
    { jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" } },
  ]);
  assert.equal(await server.handleMessage([notification]), null);
  assert.equal((await server.handleMessage(Array(64).fill(ping))).length, 64);
  for (const batch of [[], Array(65).fill(ping), [ping, message("initialize", init)]]) {
    assert.deepEqual(await server.handleMessage(batch), {
      jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" },
    });
  }
  assert.equal(requests.length, 0);
});

test("parse, request, method and parameter errors are distinct", async () => {
  const { server, rpc } = await setup();
  assert.equal(await server.handleLine("  "), null);
  assert.equal((await server.handleLine("字".repeat(350_000))).error.code, -32600);
  assert.deepEqual(await server.handleLine("{"), {
    jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" },
  });
  for (const msg of [
    null, 2, {}, { method: "ping" }, message(7), message("ping", {}, {}), message("ping", {}, null), message("ping", {}, Infinity),
  ]) {
    assert.equal((await server.handleMessage(msg)).error.code, -32600);
  }
  assert.equal((await rpc("unknown")).error.code, -32601);
  for (const name of ["unknown", "toString", "__proto__"]) {
    assert.deepEqual((await rpc("tools/call", { name })).error, { code: -32602, message: "Unknown tool" });
  }
});

test("invalid protocol parameters fail before tool execution or resource lookup", async () => {
  const { rpc, requests } = await setup();
  for (const [method, params] of [
    ["ping", null], ["ping", []], ["tools/call", {}], ["tools/call", { name: 10 }],
    ["tools/call", { name: "search_vps", arguments: [] }],
    ["tools/call", { name: "search_plans", arguments: null }],
    ["tools/call", { name: "search_vps", arguments: { query: "jp", url: "https://example.org" } }],
    ["resources/read"], ["resources/read", {}], ["resources/read", { uri: 1 }], ["resources/read", { uri: "" }],
    ["tools/list", { cursor: 1 }], ["resources/list", { cursor: 1 }], ["resources/templates/list", { cursor: 1 }],
  ]) {
    assert.deepEqual((await rpc(method, params)).error, { code: -32602, message: "Invalid params" });
  }
  assert.deepEqual((await rpc("resources/templates/list", { cursor: "abc" })).result, { resourceTemplates: [] });
  assert.equal(requests.length, 0);
});

test("advertises six read-only tools with strict input schemas", async () => {
  const { rpc } = await setup();
  const { tools } = (await rpc("tools/list")).result;
  assert.deepEqual(tools.map(t => t.name), [
    "search_vps", "get_catalog_summary", "get_vendor_profile", "get_topic_guide", "compare_vendors", "search_plans",
  ]);
  const profile = tools.find(t => t.name === "get_vendor_profile").inputSchema;
  assert.deepEqual(profile.required, ["slug"]);
  assert.equal(profile.properties.full.default, false);
  const plans = tools.find(t => t.name === "search_plans").inputSchema;
  assert.deepEqual(plans.required, []);
  assert.equal(plans.properties.offset.maximum, 2000);
  assert.equal(plans.properties.limit.maximum, 100);
  assert.deepEqual(plans.properties.sort.enum, sorts);
  assert.equal(plans.properties.region.maxLength, 2111);
  assert.deepEqual(plans.properties.ddos_protected, { type: "boolean" });
  assert.deepEqual(plans.properties.price_mode.enum, ["discounted", "original"]);
  assert.equal(plans.properties.price_mode.default, "discounted");
  assert.deepEqual(tools.find(t => t.name === "get_catalog_summary").inputSchema.properties.region, plans.properties.region);
  for (const name of ["min_price_usd", "max_price_usd"]) {
    assert.deepEqual(plans.properties[name], { type: "number", minimum: 0, maximum: 1_000_000_000 });
  }
  assert.equal(plans.properties.min_vcpu.maximum, 1_000_000_000);
  for (const t of tools) {
    assert.ok(t.description);
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.deepEqual(t.annotations, {
      readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true,
    });
  }
});

test("all tools and resources use only the hosted JSON-RPC endpoint with selective authorization", async () => {
  let now = 0;
  const { requests, rpc, call } = await setup(({ params }) => {
    if (params.uri === "flyoon://catalog-index") return JSON.stringify(catalog);
    return "Remote result for " + (params.name ?? params.uri);
  }, () => now, { token });
  const tools = [
    ["search_vps", { query: "  日本 & CN2+? #  " }, { query: "日本 & CN2+? #" }],
    ["get_catalog_summary", { line: "cn2-gia", region: "JP,HK", ownershipUnchangedOnly: true, vendorQuery: "DMIT", limit: 2 }],
    ["get_vendor_profile", { slug: " DMIT " }, { slug: "dmit" }],
    ["get_topic_guide", { slug: " CN2-GIA " }, { slug: "cn2-gia" }],
    ["compare_vendors", { vendorA: "DMIT", vendorB: "bandwagonhost" }, { vendorA: "bandwagonhost", vendorB: "dmit" }],
    ["search_plans", { offset: 20 }],
    ["get_vendor_profile", { slug: "dmit", full: true }],
  ];
  const { resources } = (await rpc("resources/list")).result;
  assert.deepEqual(resources.map(r => r.uri), ["flyoon://llms.txt", "flyoon://catalog-index"]);
  for (now of [0, 59_999, 60_000]) {
    for (const [name, args] of tools) {
      assert.equal(success(await call(name, args)), "Remote result for " + name);
    }
    for (const { uri, mimeType } of resources) {
      const text = uri === "flyoon://catalog-index" ? JSON.stringify(catalog) : "Remote result for " + uri;
      assert.deepEqual((await rpc("resources/read", { uri })).result.contents, [{ uri, mimeType, text }]);
    }
  }
  const expected = [
    ...tools.map(([name, args, normalized = args]) => ({ name, arguments: normalized })),
    ...resources.map(({ uri }) => ({ uri })),
  ];
  assert.deepEqual(requests.map(r => r.params), [...expected, expected[5], expected[6], ...expected]);
  assert.equal(new Set(requests.map(r => r.id)).size, requests.length);
  for (const { url, options, jsonrpc, method, params } of requests) {
    assert.equal(url, endpoint);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "manual");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(jsonrpc, "2.0");
    assert.equal(method, params.uri ? "resources/read" : "tools/call");
    const headers = new Headers(options.headers);
    assert.equal(headers.get("content-type"), "application/json");
    assert.equal(headers.get("accept"), "application/json");
    assert.equal(headers.get("mcp-protocol-version"), "2025-03-26");
    const auth = params.name === "search_plans" || (params.name === "get_vendor_profile" && params.arguments.full);
    assert.equal(headers.get("authorization"), auth ? "Bearer " + token : null);
    assert.ok(!options.body.includes(token));
  }
});

test("malformed arguments fail before any fetch", async () => {
  const { call, requests, client } = await setup();
  for (const query of ["", "  ", "a".repeat(201), 1, {}, null, undefined, "\ud800"]) {
    toolError(await call("search_vps", { query }), /query/);
  }
  toolError(await call("search_vps"), /query/);
  for (const args of [
    { line: 1 }, { region: " " }, { ownershipUnchangedOnly: "false" }, { vendorQuery: "x".repeat(101) },
    { limit: 0 }, { limit: 101 }, { limit: 1.5 }, { limit: "1" },
  ]) toolError(await call("get_catalog_summary", args));
  for (const slug of ["../secret", "foo/bar", "foo%2fbar", "foo_bar", "", "a".repeat(65), 7]) {
    toolError(await call("get_vendor_profile", { slug }));
    toolError(await call("get_topic_guide", { slug }));
    toolError(await call("compare_vendors", { vendorA: "dmit", vendorB: slug }));
  }
  await assert.rejects(client.get_vendor_profile({ slug: "../secret" }), /Invalid slug/);
  toolError(await call("compare_vendors", { vendorA: " DMIT", vendorB: "dmit " }), /distinct/);
  assert.equal(requests.length, 0);
});

test("catalog summaries cache by filter and use remote text verbatim", async () => {
  const { call, requests } = await setup(({ params }) => `{ "count": ${params.arguments.limit} }\n`);
  const summary = async args => success(await call("get_catalog_summary", args));
  assert.equal(await summary({ limit: 1, vendorQuery: " DMIT " }), '{ "count": 1 }\n');
  assert.equal(await summary({ vendorQuery: "DMIT", limit: 1 }), '{ "count": 1 }\n');
  assert.equal(await summary({ limit: 2 }), '{ "count": 2 }\n');
  assert.deepEqual(requests[0].params.arguments, { vendorQuery: "DMIT", limit: 1 });
  assert.equal(requests.length, 2);
});

test("tool and JSON-RPC errors propagate without poisoning the cache", async () => {
  const { call, rpc, requests } = await setup(request => {
    if (request.params.uri || request.id === 1) {
      return Response.json({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: "Catalog offline" } });
    }
    const reply = envelope(request, request.id === 2 ? "Unknown topic" : "# JP");
    reply.result.isError = request.id === 2;
    return Response.json(reply);
  });
  const guide = () => call("get_topic_guide", { slug: "jp" });
  toolError(await guide(), /^Catalog offline$/);
  toolError(await guide(), /^Unknown topic$/);
  assert.equal(success(await guide()), "# JP");
  assert.deepEqual((await rpc("resources/read", { uri: "flyoon://llms.txt" })).error,
    { code: -32603, message: "Catalog offline" });
  const uri = "https://example.org";
  assert.deepEqual((await rpc("resources/read", { uri })).error, {
    code: -32002, message: "Resource not found", data: { uri },
  });
  assert.equal(requests.length, 4);
});

test("redirects, transport failures and unexpected errors cannot terminate the server", async () => {
  const { call, requests, client, rpc } = await setup(() => Response.redirect("https://example.org/", 307));
  toolError(await call("search_vps", { query: "JP" }), /307/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.redirect, "manual");
  await assert.rejects(client.readLlmsIndex(), /307/);
  assert.equal((await rpc("resources/read", { uri: "flyoon://llms.txt" })).error.code, -32603);
  const offline = await setup(() => { throw new Error("offline"); });
  toolError(await offline.call("search_vps", { query: "JP" }), /failed/);
  const server = createMcpServer({ search_vps() { throw new Error("unexpected"); } });
  await server.handleMessage(message("initialize", init));
  toolError((await server.handleMessage(message("tools/call", { name: "search_vps" }))).result, /unexpected/);
  assert.deepEqual((await server.handleMessage(message("ping"))).result, {});
});

test("invalid envelopes, missing text and invalid catalog data are never cached", async () => {
  const replies = [
    new Response("{"), Response.json(null), Response.json({ jsonrpc: "1.0", id: 3, result: {} }),
    Response.json({ jsonrpc: "2.0", id: 999, result: { content: [{ text: "wrong id" }] } }),
    Response.json({ jsonrpc: "2.0", id: 5, result: { content: [{ text: 42 }] } }),
    Response.json({ jsonrpc: "2.0", id: 6, result: { contents: [] } }),
    "{", "null", "{}", ...Object.keys(catalog).map(field => JSON.stringify({ ...catalog, [field]: {} })),
    JSON.stringify(catalog),
  ];
  const { call, client } = await setup(() => replies.shift());
  for (let i = 0; i < 5; i++) toolError(await call("get_catalog_summary"), /Invalid Flyoon/);
  await assert.rejects(client.readLlmsIndex(), /Invalid Flyoon MCP/);
  await assert.rejects(client.readCatalogIndex(), /Invalid Flyoon JSON/);
  while (replies.length > 1) await assert.rejects(client.readCatalogIndex(), /Invalid Flyoon catalog/);
  assert.deepEqual(await client.readCatalogIndex(), catalog);
});

test("response byte limits include the envelope, accept exact fits and cancel oversized streams", async () => {
  for (const [read, kib, error] of [
    [client => client.readCatalogIndex(), 512, /512 KiB/],
    [client => client.readLlmsIndex(), 512, /512 KiB/],
    [client => client.get_vendor_profile({ slug: "dmit" }), 512, /512 KiB/],
    [client => client.search_plans(), 1536, /1.5 MiB/],
    [client => client.get_vendor_profile({ slug: "dmit", full: true }), 2560, /2.5 MiB/],
  ]) {
    let cancelled = false;
    const { client } = await setup(request => {
      const text = request.params.uri === "flyoon://catalog-index" ? JSON.stringify(catalog) : "日本";
      const json = JSON.stringify(envelope(request, text));
      const bytes = Buffer.from(json + " ".repeat(kib * 1024 - Buffer.byteLength(json)));
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          if (request.id === 1) controller.enqueue(Buffer.from(" "));
          else controller.close();
        },
        cancel() { cancelled = true; },
      }));
    }, undefined, { token });
    await assert.rejects(read(client), error);
    assert.ok(cancelled);
    assert.ok(await read(client));
  }
});

test("invalid configuration fails at creation and exits the CLI on stderr without exposing credentials", () => {
  const tokenError = "Invalid FLYOON_API_TOKEN format.";
  const rpmError = "FLYOON_MAX_RPM must be an integer from 1 to 120.";
  for (const invalid of [
    "short", token.replace("fly_pat_", "foo_pat_"), token.slice(0, -1), token + "X", token.replace("-", "."),
    "fly_session_" + "a".repeat(43), token.replace("_-", " /"),
  ]) {
    assert.throws(() => createFlyoonClient({ token: invalid }), { message: tokenError });
  }
  for (const maxRpm of [0, -1, 121, 1.2, "1.0", "0x10", "2e1", "5rpm", true]) {
    assert.throws(() => createFlyoonClient({ maxRpm }), { message: rpmError });
  }
  for (const [env, error] of [
    [{ FLYOON_API_TOKEN: token + "!" }, tokenError],
    [{ FLYOON_API_TOKEN: token, FLYOON_MAX_RPM: "121" }, rpmError],
  ]) {
    const result = spawnSync(process.execPath, ["src/cli.mjs"], {
      cwd: new URL("../", import.meta.url), input: "", encoding: "utf8", env: { ...process.env, ...env },
    });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, error + "\n");
  }
});

test("guest plan calls remain anonymous and uncached, pagination and full profiles require a token", async () => {
  const { call, requests } = await setup(() => '{"guest_cap":10}', undefined, { token: "  " });
  toolError(await call("search_plans", { offset: 1 }), /Pagination.*FLYOON_API_TOKEN/);
  toolError(await call("get_vendor_profile", { slug: "dmit", full: true }), /full=true.*FLYOON_API_TOKEN/);
  assert.equal(requests.length, 0);
  for (let i = 0; i < 2; i++) {
    assert.equal(success(await call("search_plans", { offset: 0 })), '{"guest_cap":10}');
  }
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => !new Headers(r.options.headers).has("authorization")));
});

test("plan filters preserve JSON types including false, zero and small prices", async () => {
  const { call, requests } = await setup(() => "plans", undefined, { token: ` ${token} \n` });
  const filters = {
    q: "日本 & VPS", vendor_slug: " DMIT ", region: "JP,HK,US-West", datacenter: "Tokyo", line: "cn2-gia",
    ddos_protected: false, price_mode: "original",
    china_optimized: true, native_ip: true, streaming_unlock: false, residential_ip: false, in_stock: true,
    exclude_out_of_stock: false, exclude_ownership_changed: true, min_price_usd: 1e-7, max_price_usd: 12.5,
    min_vcpu: 2, min_ram_mb: 512, min_disk_gb: 10, min_bandwidth_mbps: 100, min_traffic_gb: 0,
    min_operating_years: 3, traffic_direction: "bidirectional", min_rating: 4.5, sort: "price_asc", limit: 50, offset: 20,
  };
  assert.equal(success(await call("search_plans", filters)), "plans");
  assert.deepEqual(requests[0].params.arguments, { ...filters, vendor_slug: "dmit", line: "CN2_GIA" });
  assert.equal(new Headers(requests[0].options.headers).get("authorization"), "Bearer " + token);
});

test("plan sorts, defaults and multi-region filters match the hosted service", async () => {
  const { client, requests } = await setup(() => "plans");
  for (const sort of sorts) {
    await client.search_plans({ region: undefined, sort, limit: undefined, offset: undefined });
    assert.deepEqual(requests.at(-1).params.arguments, { sort });
  }
  const region = Array(64).fill("a".repeat(32)).join(",");
  await client.search_plans({ region, ddos_protected: true, price_mode: "discounted" });
  assert.deepEqual(requests.at(-1).params.arguments, { region, ddos_protected: true, price_mode: "discounted" });
});

test("invalid plan filters and non-boolean full never reach Flyoon", async () => {
  const { call, client, rpc, requests } = await setup();
  for (const args of [
    { q: " " }, { vendor_slug: "../bad" }, { region: 42 }, { datacenter: "x".repeat(65) }, { line: null },
    { region: "JP,,HK" }, { region: "JP,".repeat(64) + "HK" }, { region: "日".repeat(11) },
    { region: "a".repeat(2112) }, { ddos_protected: 1 }, { price_mode: "sale" },
    { in_stock: "true" }, { china_optimized: 0 }, { min_vcpu: -1 }, { min_ram_mb: 0.1 }, { min_disk_gb: "2" },
    { min_rating: 0 }, { min_rating: 5.1 }, { min_rating: "4" }, { sort: "price" }, { traffic_direction: "down" },
    { min_price_usd: -1 }, { max_price_usd: Infinity }, { min_price_usd: "" }, { min_price_usd: "0x10" },
    { min_price_usd: true }, { min_price_usd: 10, max_price_usd: 2 }, { max_price_usd: "12.50" },
    { sort: "value_desc" }, { min_vcpu: 1e25 }, { min_ram_mb: 1_000_000_001 }, { max_price_usd: 1_000_000_001 },
    { limit: 0 }, { limit: 101 }, { offset: -1 }, { offset: 2001 }, { offset: "0" },
  ]) toolError(await call("search_plans", args));
  const unknown = { name: "search_plans", arguments: { extra: true } };
  assert.equal((await rpc("tools/call", unknown)).error.code, -32602);
  await assert.rejects(client.search_plans(unknown.arguments), /Unknown/);
  toolError(await call("get_vendor_profile", { slug: "dmit", full: "true" }), /boolean/);
  assert.equal(requests.length, 0);
});

test("all tools reject credentials in raw arguments before normalization or fetch", async () => {
  const { requests, call } = await setup(undefined, undefined, { token });
  for (const [name, args] of [
    ["search_vps", { query: token }], ["search_plans", { q: token }], ["search_plans", { line: token }],
    ["get_vendor_profile", { slug: token }], ["get_catalog_summary", { vendorQuery: " " + token }],
    ["get_topic_guide", { slug: token }], ["compare_vendors", { vendorA: "dmit", vendorB: token }],
  ]) {
    const result = await call(name, args);
    toolError(result, /credentials/);
    assert.ok(!JSON.stringify(result).includes(token));
  }
  assert.equal(requests.length, 0);
});

test("401 points to token settings only when a credential was sent", async () => {
  const { call } = await setup(() => new Response(token, { status: 401 }), undefined, { token });
  const rejected = /rejected or expired.*https:\/\/flyoon\.io\/me#api-tokens/;
  toolError(await call("search_plans"), rejected);
  toolError(await call("get_vendor_profile", { slug: "dmit", full: true }), rejected);
  toolError(await call("get_vendor_profile", { slug: "dmit", full: false }), /HTTP 401/);
});

test("credentials cannot escape through raw, decoded or error responses, including anonymous calls", async () => {
  const { call, rpc } = await setup(request => {
    const { id } = request;
    if (request.params.uri === "flyoon://catalog-index") {
      return JSON.stringify({ ...catalog, note: token }).replace("fly_pat_", "\\u0066ly_pat_");
    }
    if (id === 1) return new Response("invalid JSON " + token);
    if (id === 2) throw new Error(token);
    if (id === 3) return token;
    const reply = envelope(request, token);
    reply.result.isError = true;
    if (id === 4) return Response.json(reply);
    if (id === 5) return new Response(JSON.stringify(reply).replace("fly_pat_", "\\u0066ly_pat_"));
    return Response.json({ jsonrpc: "2.0", id, error: { code: -32603, message: token } });
  }, undefined, { token });
  toolError(await call("search_plans"), /^Flyoon returned credentials in the response\.$/);
  toolError(await call("search_plans"), /^Flyoon request failed or timed out\.$/);
  for (let i = 0; i < 3; i++) {
    toolError(await call("get_topic_guide", { slug: "jp" }), /^Flyoon returned credentials in the response\.$/);
  }
  for (const uri of ["flyoon://llms.txt", "flyoon://catalog-index"]) {
    const result = await rpc("resources/read", { uri });
    assert.equal(result.error.message, "Flyoon returned credentials in the response.");
  }
});

test("the sliding window charges only upstream requests and releases each slot after 60 seconds", async () => {
  let now = 0;
  const { client, requests } = await setup(({ params }) => params.uri === "flyoon://catalog-index" ? JSON.stringify(catalog) : "# OK",
    () => now, { maxRpm: "2" });
  await client.readCatalogIndex();
  await client.readCatalogIndex();
  now = 10_500;
  await client.readLlmsIndex();
  await client.readLlmsIndex();
  await assert.rejects(client.get_topic_guide({ slug: "jp" }), /Local rate limit reached \(2 req\/min\). Wait 50s/);
  assert.equal(requests.length, 2);
  now = 60_000;
  await client.get_topic_guide({ slug: "jp" });
  await assert.rejects(client.readCatalogIndex(), /Wait 11s/);
  now = 70_500;
  await client.readCatalogIndex();
  assert.equal(requests.length, 4);
});

test("concurrent cold and expired public reads share a slot, including failed reads", async () => {
  for (const index of [true, false]) {
    let now = 0;
    let fail = true;
    const { client, requests } = await setup(() => {
      if (fail) return index ? "{}" : new Response(null, { status: 503 });
      return index ? JSON.stringify(catalog) : "# JP";
    }, () => now, { maxRpm: 2 });
    const read = () => index ? client.readCatalogIndex() : client.get_topic_guide({ slug: "jp" });
    const pair = () => [read(), read()];
    await Promise.all(pair().map(promise => assert.rejects(promise, index ? /Invalid Flyoon catalog/ : /503/)));
    assert.equal(requests.length, 1);
    fail = false;
    for (const count of [2, 3]) {
      const [a, b] = await Promise.all(pair());
      assert.deepEqual(a, b);
      assert.deepEqual(b, index ? catalog : "# JP");
      assert.equal(requests.length, count);
      now += 60_000;
    }
  }
});

test("guest and token budgets trim RPM settings and apply to concurrent requests", async () => {
  for (const [credential, maxRpm, limit] of [["", "   ", 30], [token, undefined, 55], ["", " 55 ", 55]]) {
    const { client, requests } = await setup(() => "plans",
      () => 0, { token: credential, maxRpm });
    const calls = Array.from({ length: limit }, () => client.search_plans());
    await assert.rejects(client.search_plans(), new RegExp(limit + " req/min"));
    await Promise.all(calls);
    assert.equal(requests.length, limit);
  }
});

test("429 cools down all upstream calls for Retry-After seconds while cached reads still work", async () => {
  let now = 0;
  const { client, requests } = await setup(({ params }) => params.name === "search_plans"
    ? new Response(null, { status: 429, headers: { "Retry-After": "30" } }) : "OK", () => now);
  await client.readLlmsIndex();
  await assert.rejects(client.search_plans(), /Rate limited by Flyoon. Wait 30s.*FLYOON_API_TOKEN.*flyoon\.io\/me/);
  assert.equal(await client.readLlmsIndex(), "OK");
  now = 29_999;
  await assert.rejects(client.get_topic_guide({ slug: "jp" }), /Wait 1s/);
  assert.equal(requests.length, 2);
  now++;
  assert.equal(await client.get_topic_guide({ slug: "jp" }), "OK");
  assert.equal(requests.length, 3);
});

test("a second in-flight 429 cannot shorten an existing cooldown", async () => {
  const waits = ["45", "2"];
  const { client, requests } = await setup(() => new Response("busy", {
    status: 429, headers: { "Retry-After": waits.shift() },
  }), () => 0);
  await Promise.all([
    assert.rejects(client.search_plans(), /Wait 45s/),
    assert.rejects(client.readLlmsIndex(), /Wait 45s/),
  ]);
  await assert.rejects(client.readCatalogIndex(), /Wait 45s/);
  assert.equal(requests.length, 2);
});

test("Retry-After zero still fails the request but permits an immediate retry", async () => {
  const { client, requests } = await setup(() => new Response(null, { status: 429, headers: { "Retry-After": "0" } }),
    () => 0);
  await assert.rejects(client.search_plans(), /Retry shortly.*FLYOON_API_TOKEN/);
  await assert.rejects(client.readLlmsIndex(), /Retry shortly/);
  assert.equal(requests.length, 2);
});

test("429 and subsequent retries report the longer of the upstream and local waits", async () => {
  for (const raw of ["0", "5"]) {
    let now = 0;
    const { client, requests } = await setup(() => new Response(null, { status: 429, headers: { "Retry-After": raw } }),
      () => now, { maxRpm: 1 });
    await assert.rejects(client.search_plans(), /Rate limited by Flyoon. Wait 60s/);
    now = 1000;
    await assert.rejects(client.readLlmsIndex(), /Wait 59s/);
    assert.equal(requests.length, 1);
  }
});

test("429 bounds seconds and HTTP dates, defaults invalid values and omits the guest hint with a token", async t => {
  const wall = Date.UTC(2026, 11, 25, 0, 0, 0, 500);
  t.mock.method(Date, "now", () => wall);
  const date = seconds => new Date(wall + seconds * 1000).toUTCString();
  for (const [raw, seconds] of [
    [undefined, 10], ["", 10], ["-45", 10], ["1.5", 10], ["30s", 10], ["3601", 3600],
    ["Fri, 25 Dec 2026 00:00:17 GMT", 17], ["Friday, 25-Dec-26 00:00:18 GMT", 18],
    ["Fri Dec 25 00:00:19 2026", 19], ["2026-12-25T00:00:20Z", 10], [date(-1), 10], [date(7200), 3600],
  ]) {
    const headers = raw === undefined ? {} : { "retry-after": raw };
    const { client } = await setup(() => new Response(null, { status: 429, headers }),
      () => 0, { token });
    await assert.rejects(client.search_plans(), { message: `Rate limited by Flyoon. Wait ${seconds}s before retrying.` });
  }
});

test("64-entry text LRU keeps recently used results without extending TTL or evicting the catalog", async () => {
  let now = 0;
  const { client, requests } = await setup(({ params }) => params.uri ? JSON.stringify(catalog) : params.arguments.query,
    () => now, { maxRpm: 120 });
  const read = n => client.search_vps({ query: String(n) });
  await client.readCatalogIndex();
  for (let i = 0; i < 64; i++) await read(i);
  now = 59_999;
  await read(0);
  await read(64);
  await read(0);
  await client.readCatalogIndex();
  assert.equal(requests.length, 66);
  await read(1);
  assert.equal(requests.length, 67);
  now++;
  await read(0);
  assert.equal(requests.length, 68);
});

function runCli(input, options = [], env = {}) {
  const result = spawnSync(process.execPath, [...options, "src/cli.mjs"], {
    cwd: new URL("../", import.meta.url), input, encoding: "utf8", timeout: 10_000, env: { ...process.env, ...env },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.ok(result.stdout.endsWith("\n"));
  return result.stdout.slice(0, -1).split("\n").map(line => JSON.parse(line));
}

test("stdio uses the configured PAT and local RPM budget", () => {
  const mock = `${envelope}
    globalThis.fetch = (url, options) => options.headers.Authorization === "Bearer " + process.env.FLYOON_API_TOKEN
      ? Response.json(envelope(JSON.parse(options.body), '{"authenticated":true}')) : new Response(null, { status: 401 })`;
  const input = [message("initialize", init), ...[2, 3].map(id => message("tools/call", { name: "search_plans" }, id))]
    .map(msg => JSON.stringify(msg)).join("\n");
  const replies = runCli(input, ["--import", "data:text/javascript," + encodeURIComponent(mock)],
    { FLYOON_API_TOKEN: token, FLYOON_MAX_RPM: "1" });
  assert.equal(JSON.parse(success(replies.find(r => r.id === 2).result)).authenticated, true);
  toolError(replies.find(r => r.id === 3).result, /1 req\/min/);
  assert.ok(!JSON.stringify(replies).includes(token));
});

test("stdio preserves Unicode separators and bare CR inside an LF-delimited frame", () => {
  const id = "飞\u2028云\u2029";
  const replies = runCli([
    "", "  ", JSON.stringify(message("initialize", init)),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    JSON.stringify(message("ping", {}, id)).replace("{", "{\r"), JSON.stringify(message("tools/list", {}, 3)),
    JSON.stringify(message("resources/list", {}, 4)),
  ].join("\r\n") + "\r\n");
  assert.deepEqual(replies.map(r => r.id), [1, id, 3, 4]);
  assert.ok(replies.every(r => r.jsonrpc === "2.0"));
  assert.deepEqual(replies[0].result.serverInfo, SERVER_INFO);
  assert.deepEqual(replies[1].result, {});
  assert.equal(replies[2].result.tools.length, 6);
  assert.equal(replies[3].result.resources.length, 2);
});

test("stdio accepts 1 MiB, skips oversized lines once through LF or EOF and recovers", () => {
  const ping = JSON.stringify(message("ping"));
  const exact = ping.padEnd(1024 * 1024);
  const invalid = { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
  const ok = { jsonrpc: "2.0", id: 1, result: {} };
  assert.deepEqual(runCli(exact + "\r\n" + exact + " \n" + ping), [ok, invalid, ok]);
  assert.deepEqual(runCli("字".repeat(400_000) + "\n{\n" + ping + "\n" + "x".repeat(2 ** 21)), [
    invalid, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, ok, invalid,
  ]);
});

test("stdio answers ping before a slow tool and finishes the tool after EOF", () => {
  const mock = `${envelope}
    globalThis.fetch = (url, options) => new Promise(resolve =>
      setTimeout(() => resolve(Response.json(envelope(JSON.parse(options.body), "done"))), 100))`;
  const input = [
    message("initialize", init),
    message("tools/call", { name: "search_vps", arguments: { query: "jp" } }, 2),
    message("ping", {}, 3),
  ].map(msg => JSON.stringify(msg)).join("\n") + "\n";
  const replies = runCli(input, ["--import", "data:text/javascript," + encodeURIComponent(mock)]);
  assert.deepEqual(replies.map(r => r.id), [1, 3, 2]);
  assert.deepEqual(replies[1].result, {});
  assert.equal(success(replies[2].result), "done");
});
