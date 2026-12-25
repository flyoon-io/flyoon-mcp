import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };
import server from "../server.json" with { type: "json" };
import { createFlyoonClient } from "../src/flyoon.mjs";
import { createMcpServer, SERVER_INFO } from "../src/server.mjs";

const web = "https://flyoon.io";
const catalogURL = "https://api.flyoon.io/api/v1/catalog-index";
const catalog = {
  generated_at: "2026-12-25T00:00:00Z",
  total_vendors: 3, total_plans: 42, in_stock_plans: 18,
  lines: [{ key: "CN2_GIA", min_monthly_usd_cents: 1299 }, { key: "IIJ" }],
  regions: [{ key: "US-West", min_monthly_usd_cents: 500 }, { key: "JP" }],
  vendors: [
    { slug: "dmit", name: "DMIT", ownership_changed: true, min_monthly_usd_cents: 699 },
    { slug: "bandwagonhost", name: "搬瓦工", parent_vendor_name: "Example Group", ownership_changed: false, min_monthly_usd_cents: 250 },
    { slug: "demo", name: "Example Hosting", ownership_changed: null, min_monthly_usd_cents: null },
  ],
};

const message = (method, params, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const init = { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test" } };

async function setup(respond = () => { throw new Error("Unexpected fetch"); }, now) {
  const requests = [];
  const client = createFlyoonClient({
    now,
    fetch(url, options) {
      requests.push({ url, options });
      return respond(url);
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
      capabilities: { tools: {}, resources: {} }, serverInfo: { name: "flyoon-mcp", version: "0.1.0" },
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
    ["tools/call", { name: "search_vps", arguments: { query: "jp", url: "https://example.org" } }],
    ["resources/read"], ["resources/read", {}], ["resources/read", { uri: 1 }], ["resources/read", { uri: "" }],
    ["tools/list", { cursor: 1 }], ["resources/list", { cursor: 1 }], ["resources/templates/list", { cursor: 1 }],
  ]) {
    assert.deepEqual((await rpc(method, params)).error, { code: -32602, message: "Invalid params" });
  }
  assert.deepEqual((await rpc("resources/templates/list", { cursor: "abc" })).result, { resourceTemplates: [] });
  assert.equal(requests.length, 0);
});

test("advertises five read-only tools with strict input schemas", async () => {
  const { rpc } = await setup();
  const { tools } = (await rpc("tools/list")).result;
  assert.deepEqual(tools.map(t => t.name), [
    "search_vps", "get_catalog_summary", "get_vendor_profile", "get_topic_guide", "compare_vendors",
  ]);
  for (const t of tools) {
    assert.ok(t.description);
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.deepEqual(t.annotations, {
      readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true,
    });
  }
});

test("search encodes trimmed Unicode exactly once, preserves Markdown and cites empty results", async () => {
  const bodies = ["# JP\n\n[Plan](https://flyoon.io/)", " ", "No results found.", "# Search results\n\nNo results found.\n\n"];
  const { requests, call } = await setup(() => new Response(bodies.shift()));
  assert.equal(success(await call("search_vps", { query: "  日本 & CN2+? #  " })), "# JP\n\n[Plan](https://flyoon.io/)");
  assert.equal(requests[0].url, web + "/.well-known/search?q=%E6%97%A5%E6%9C%AC%20%26%20CN2%2B%3F%20%23");
  for (const query of ["unknown", "q".repeat(200), "unlisted"]) {
    assert.ok(success(await call("search_vps", { query })).endsWith("Source: " + web + "/.well-known/search?q=" + query));
  }
  for (const { options } of requests) {
    assert.equal(options.redirect, "manual");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.method ?? "GET", "GET");
  }
});

test("malformed arguments fail before any fetch", async () => {
  const { call, requests, client } = await setup();
  for (const query of ["", "  ", "a".repeat(201), 1, {}, null, undefined, "\ud800"]) {
    toolError(await call("search_vps", { query }), /query/);
  }
  toolError(await call("search_vps", null), /query/);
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

test("catalog normalizes independent filters, formats dollars, preserves totals and expires at 60 s", async () => {
  let now = 0;
  const { requests, call } = await setup(() => Response.json(catalog), () => now);
  const summary = async args => JSON.parse(success(await call("get_catalog_summary", args)));
  const filtered = await summary({ line: "cn2-gia", region: "us-west", ownershipUnchangedOnly: true, vendorQuery: " exAMPLE " });
  assert.equal(filtered.source, web);
  assert.equal(filtered.generated_at, catalog.generated_at);
  assert.deepEqual(filtered.totals, { vendors: 3, active_plans: 42, lines: 2, regions: 2 });
  for (const [rows, path, price] of [
    [filtered.lines, "/vps/cn2-gia", "$12.99"],
    [filtered.regions, "/vps/us-west", "$5.00"],
    [filtered.vendors, "/vendors/bandwagonhost", "$2.50"],
  ]) {
    assert.equal(rows.length, 1);
    assert.equal(rows[0].url, web + path);
    assert.equal(rows[0].llms_url, web + "/llms" + path);
    assert.equal(rows[0].min_monthly_usd, price);
  }
  assert.equal(filtered.lines[0].key, "CN2_GIA");
  assert.equal(filtered.regions[0].key, "US-West");
  for (const region of ["us_west", "us west"]) {
    assert.deepEqual((await summary({ region })).regions, filtered.regions);
  }
  now = 59_999;
  assert.equal((await summary({ vendorQuery: "WAGON" })).vendors[0].slug, "bandwagonhost");
  assert.equal((await summary({ vendorQuery: "hosting" })).vendors[0].min_monthly_usd, null);
  assert.equal((await summary({ vendorQuery: "example", limit: 1 })).vendors.length, 1);
  assert.equal((await summary({ line: "cn2 gia", region: "jp" })).regions[0].key, "JP");
  assert.deepEqual((await summary({ line: "missing" })).lines, []);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, catalogURL);
  assert.equal(requests[0].options.redirect, "manual");
  assert.ok(requests[0].options.signal instanceof AbortSignal);
  now++;
  const full = success(await call("get_catalog_summary"));
  assert.equal(full, JSON.stringify(JSON.parse(full), null, 2));
  assert.equal(JSON.parse(full).vendors.length, 3);
  assert.equal(requests.length, 2);
});

test("placeholder regions have no topic URLs", async () => {
  const regions = [{ key: "OTHER" }, { key: "MULTI" }];
  const { call } = await setup(() => Response.json({ ...catalog, regions }));
  const summary = JSON.parse(success(await call("get_catalog_summary")));
  assert.deepEqual(summary.regions.map(r => [r.slug, r.url, r.llms_url]), [["other", null, null], ["multi", null, null]]);
});

test("profile, topic and comparison use canonical Markdown paths and actionable 404 errors", async () => {
  const { call } = await setup(url => new Response(url));
  const missing = await setup(() => new Response(null, { status: 404 }));
  for (const [name, args, path, hint] of [
    ["get_vendor_profile", { slug: " DMIT " }, "/llms/vendors/dmit", /get_catalog_summary/],
    ["get_topic_guide", { slug: " CN2-GIA " }, "/llms/vps/cn2-gia", /flyoon:\/\/llms.txt/],
    ["compare_vendors", { vendorA: "DMIT", vendorB: "bandwagonhost" }, "/llms/compare/bandwagonhost-vs-dmit", /not found/],
  ]) {
    assert.equal(success(await call(name, args)), web + path);
    toolError(await missing.call(name, args), hint);
  }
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

test("Markdown stops reading at 128 KiB without splitting UTF-8 or truncating an exact fit", async () => {
  const prefix = "x".repeat(128 * 1024 - 1);
  let cancelled = false;
  const { call } = await setup(() => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from(prefix));
      controller.enqueue(Buffer.from("日extra"));
    },
    cancel() { cancelled = true; },
  })));
  const body = success(await call("get_topic_guide", { slug: "jp" }));
  assert.equal(body, prefix + "\n\n[Truncated at 128 KiB.]");
  assert.ok(cancelled);
  const exact = await setup(() => new Response(prefix + "x"));
  assert.equal(await exact.client.readLlmsIndex(), prefix + "x");
  const emoji = await setup(() => new Response(prefix + "😀"));
  assert.equal(await emoji.client.readLlmsIndex(), prefix + "\n\n[Truncated at 128 KiB.]");
});

test("oversized, malformed and invalid catalogs are never cached", async () => {
  const valid = JSON.stringify(catalog);
  const exact = valid + " ".repeat(512 * 1024 - Buffer.byteLength(valid));
  const invalid = [
    { generated_at: "" }, { total_vendors: undefined }, { total_plans: undefined },
    { total_vendors: -1 }, { total_plans: Number.MAX_SAFE_INTEGER + 1 }, { vendors: [{ slug: "../evil" }] },
  ];
  let body;
  const { call, requests } = await setup(() => new Response(body));
  for (const [input, pattern] of [[exact + " ", /512 KiB/], ["{", /JSON/], ["{}", /catalog/]]) {
    body = input;
    toolError(await call("get_catalog_summary"), pattern);
  }
  for (const fields of invalid) {
    body = JSON.stringify({ ...catalog, ...fields });
    toolError(await call("get_catalog_summary"), /Invalid Flyoon catalog index/);
  }
  body = exact;
  success(await call("get_catalog_summary"));
  assert.equal(requests.length, 4 + invalid.length);
});

test("resources return Markdown and the complete catalog, sharing the summary cache", async () => {
  const snapshot = { ...catalog, vendors: Array(105).fill(catalog.vendors[0]), total_vendors: 105 };
  const { rpc, call, requests } = await setup(url => url === catalogURL ? Response.json(snapshot) : new Response("# Flyoon"));
  const { resources } = (await rpc("resources/list")).result;
  assert.deepEqual(resources.map(r => r.uri), ["flyoon://llms.txt", "flyoon://catalog-index"]);
  const read = async uri => (await rpc("resources/read", { uri })).result.contents[0];
  assert.deepEqual(await read("flyoon://llms.txt"), { uri: "flyoon://llms.txt", mimeType: "text/markdown", text: "# Flyoon" });
  assert.equal(requests[0].url, web + "/llms.txt");
  assert.equal(JSON.parse(success(await call("get_catalog_summary"))).vendors.length, 20);
  assert.equal(JSON.parse(success(await call("get_catalog_summary", { limit: 100 }))).vendors.length, 100);
  const index = await read("flyoon://catalog-index");
  assert.equal(index.mimeType, "application/json");
  assert.equal(index.uri, "flyoon://catalog-index");
  assert.deepEqual(JSON.parse(index.text), snapshot);
  const uri = "https://example.org";
  assert.deepEqual((await rpc("resources/read", { uri })).error, {
    code: -32002, message: "Resource not found", data: { uri },
  });
  assert.equal(requests.length, 2);
});

function runCli(input, options = []) {
  const result = spawnSync(process.execPath, [...options, "src/cli.mjs"], {
    cwd: new URL("../", import.meta.url), input, encoding: "utf8", timeout: 10_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.ok(result.stdout.endsWith("\n"));
  return result.stdout.slice(0, -1).split("\n").map(line => JSON.parse(line));
}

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
  assert.equal(replies[2].result.tools.length, 5);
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
  const mock = 'globalThis.fetch = () => new Promise(resolve => setTimeout(() => resolve(new Response("done")), 100))';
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
