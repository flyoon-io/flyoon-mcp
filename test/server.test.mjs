import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import pkg from "../package.json" with { type: "json" };
import server from "../server.json" with { type: "json" };
import { createFlyoonClient } from "../src/flyoon.mjs";
import { createMcpServer, SERVER_INFO } from "../src/server.mjs";

delete process.env.FLYOON_API_TOKEN;
delete process.env.FLYOON_MAX_RPM;

const web = "https://flyoon.io";
const api = "https://api.flyoon.io/api/v1";
const catalogURL = api + "/catalog-index";
const token = "fly_pat_" + "Ab7_-".repeat(8) + "XyZ";
const sorts = ["recommended", "price_asc", "price_desc", "rating_desc", "operating_years_desc", "updated_desc"];
const page = { total: 15, offset: 0, limit: 10, guest_cap: 10, items: [{ id: 1, vendor_slug: "dmit" }] };
const authPage = { ...page, guest_cap: null, limit: 20 };
const profile = {
  guest_cap: null,
  vendor: { slug: "dmit", name: "DMIT" },
  plans: [{ id: 1, vendor_slug: "dmit", region: "JP" }],
  events: [{ id: 2, title: "Network maintenance" }],
  reviews: [{ id: 3, rating: 5 }],
};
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

async function setup(respond = () => { throw new Error("Unexpected fetch"); }, now, config) {
  const requests = [];
  const client = createFlyoonClient({
    ...config,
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
      capabilities: { tools: {}, resources: {} }, serverInfo: { name: "flyoon-mcp", version: "0.2.1" },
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

test("guest plans show the preview, and pagination and full profiles require a token before fetch", async () => {
  const { call, requests } = await setup(() => Response.json(page), undefined, { token: "  " });
  toolError(await call("search_plans", { offset: 1 }), /Pagination.*FLYOON_API_TOKEN/);
  toolError(await call("get_vendor_profile", { slug: "dmit", full: true }), /full=true.*FLYOON_API_TOKEN/);
  assert.equal(requests.length, 0);
  const result = JSON.parse(success(await call("search_plans", { offset: 0 })));
  assert.equal(requests[0].url, api + "/plans?limit=10&offset=0");
  assert.equal(new Headers(requests[0].options.headers).has("authorization"), false);
  assert.match(result.note, /capped at 10.*FLYOON_API_TOKEN/);
  assert.deepEqual(result, {
    ...page, authenticated: false, source: web, has_more: true, note: result.note,
    items: [{ ...page.items[0], vendor_url: web + "/vendors/dmit" }],
  });
});

test("authenticated plans serialize every filter, including false, zero and small prices, without caching", async () => {
  const data = { ...authPage, total: 21, limit: 50, offset: 20 };
  const { call, requests } = await setup(() => Response.json(data), undefined, { token: ` ${token} \n` });
  const filters = {
    q: "日本 & VPS", vendor_slug: " DMIT ", region: "JP", datacenter: "Tokyo", line: "cn2-gia",
    china_optimized: true, native_ip: true, streaming_unlock: false, residential_ip: false, in_stock: true,
    exclude_out_of_stock: false, exclude_ownership_changed: true, min_price_usd: 1e-7, max_price_usd: 12.5,
    min_vcpu: 2, min_ram_mb: 512, min_disk_gb: 10, min_bandwidth_mbps: 100, min_traffic_gb: 0,
    min_operating_years: 3, traffic_direction: "bidirectional", min_rating: 4.5, sort: "price_asc", limit: 50, offset: 20,
  };
  const expected = {
    ...data, source: web, authenticated: true, has_more: false,
    items: [{ ...data.items[0], vendor_url: web + "/vendors/dmit" }],
  };
  for (let i = 0; i < 2; i++) {
    const body = success(await call("search_plans", filters));
    assert.deepEqual(JSON.parse(body), expected);
    assert.equal(body, JSON.stringify(JSON.parse(body), null, 2));
  }
  assert.equal(requests.length, 2);
  const url = new URL(requests[0].url);
  assert.equal(url.origin + url.pathname, api + "/plans");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    ...Object.fromEntries(new URLSearchParams(filters)), vendor_slug: "dmit", line: "CN2_GIA", min_price_usd: "0.0000001",
  });
  for (const { options } of requests) {
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer " + token);
    assert.equal(options.redirect, "manual");
  }
  success(await call("search_plans"));
  assert.equal(new URL(requests[2].url).searchParams.get("limit"), "20");
});

test("plan sorts match Flyoon and undefined JS filters leave defaults intact", async () => {
  const { client, requests } = await setup(() => Response.json(page));
  for (const sort of sorts) {
    await client.search_plans({ region: undefined, sort, limit: undefined, offset: undefined });
    assert.equal(requests.at(-1).url, api + "/plans?limit=10&offset=0&sort=" + sort);
  }
  await client.search_plans({ min_price_usd: -0, max_price_usd: 0.1 + 0.2, min_vcpu: 1_000_000_000 });
  assert.match(requests.at(-1).url, /min_price_usd=0&max_price_usd=0\.3&min_vcpu=1000000000$/);
});

test("plan pagination stops on empty pages or before the next offset exceeds 2000", async () => {
  for (const [offset, items, more] of [[1999, page.items, true], [2000, page.items, false], [10, [], false]]) {
    const data = { ...authPage, total: 3000, offset, items };
    const { client } = await setup(() => Response.json(data), undefined, { token });
    assert.equal(JSON.parse(await client.search_plans({ offset })).has_more, more);
  }
});

test("plans require valid vendor slugs and a guest cap consistent with the request", async () => {
  let data;
  const respond = () => Response.json(data);
  const guest = await setup(respond);
  const auth = await setup(respond, undefined, { token });
  for (const item of [null, [], {}, { vendor_slug: 123 }, { vendor_slug: ".." }, { vendor_slug: "bad/slug" }]) {
    data = { ...page, items: [item] };
    toolError(await guest.call("search_plans"), /Invalid Flyoon plans response/);
  }
  for (const guest_cap of [undefined, 0, -1, "10", 1.1, 1e25]) {
    data = { ...page, guest_cap };
    toolError(await guest.call("search_plans"), /Invalid Flyoon plans response/);
  }
  data = page;
  toolError(await auth.call("search_plans"), /Invalid Flyoon plans response/);
  data = authPage;
  success(await guest.call("search_plans"));
});

test("invalid plan filters and non-boolean full never reach Flyoon", async () => {
  const { call, client, rpc, requests } = await setup();
  for (const args of [
    { q: " " }, { vendor_slug: "../bad" }, { region: 42 }, { datacenter: "x".repeat(65) }, { line: null },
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

test("only full vendor requests carry credentials alongside public Markdown and catalog reads", async () => {
  const vendorURL = api + "/vendors/dmit";
  const { client, requests } = await setup(url => {
    if (url === vendorURL) return Response.json(profile);
    if (url === catalogURL) return Response.json(catalog);
    return new Response("# public");
  }, undefined, { token });
  for (let i = 0; i < 2; i++) {
    assert.equal(await client.get_vendor_profile({ slug: "dmit" }), "# public");
    const full = await client.get_vendor_profile({ slug: "dmit", full: true });
    assert.deepEqual(JSON.parse(full), { ...profile, source: web, authenticated: true, url: web + "/vendors/dmit" });
    await client.get_topic_guide({ slug: "jp" });
    await client.compare_vendors({ vendorA: "a", vendorB: "b" });
    await client.search_vps({ query: "jp" });
    await client.readLlmsIndex();
    await client.readCatalogIndex();
  }
  assert.deepEqual(requests.map(r => r.url), [
    web + "/llms/vendors/dmit", vendorURL, web + "/llms/vps/jp", web + "/llms/compare/a-vs-b",
    web + "/.well-known/search?q=jp", web + "/llms.txt", catalogURL, vendorURL,
  ]);
  for (const { url, options } of requests) {
    assert.equal(new Headers(options.headers).get("authorization"), url === vendorURL ? "Bearer " + token : null);
    assert.equal(options.redirect, "manual");
  }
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

test("401, redirects, transport errors and reflected response values never expose the token", async () => {
  const responses = [
    new Response(token, { status: 401 }), Response.redirect(web, 307), Response.json({ ...authPage, token }),
    new Response("invalid JSON " + token),
  ];
  const { call, requests } = await setup(() => {
    if (responses.length) return responses.shift();
    throw new Error(token);
  }, undefined, { token });
  for (const pattern of [/rejected or expired.*flyoon\.io\/me/, /307/, /credentials/, /credentials/, /failed/]) {
    const result = await call("search_plans");
    toolError(result, pattern);
    assert.ok(!JSON.stringify(result).includes(token));
  }
  assert.equal(requests.length, 5);
});

test("full vendor profiles reject missing fields and explain 404 and 401 errors", async () => {
  const responses = [new Response(null, { status: 404 }), new Response(null, { status: 401 })];
  const { call } = await setup(() => responses.shift(), undefined, { token });
  const full = () => call("get_vendor_profile", { slug: "dmit", full: true });
  toolError(await full(), /dmit.*not found.*get_catalog_summary/);
  toolError(await full(), /rejected or expired.*flyoon\.io\/me/);
  for (const invalid of [
    { ...profile, guest_cap: 10 }, { ...profile, guest_cap: undefined },
    { ...profile, vendor: { slug: "other" } },
    {}, authPage, { ...profile, vendor: { slug: ".." } }, { ...profile, plans: null },
    { ...profile, events: {} }, { ...profile, reviews: undefined },
  ]) {
    responses.push(Response.json(invalid));
    toolError(await full(), /Invalid Flyoon vendor response/);
  }
});

test("plan and full vendor JSON enforce 1 and 2 MiB respectively, accepting exact fits", async () => {
  let body;
  const { call } = await setup(() => new Response(body), undefined, { token });
  for (const [name, args, fixture, mib, error] of [
    ["search_plans", {}, authPage, 1, /plans response exceeds 1 MiB/],
    ["get_vendor_profile", { slug: "dmit", full: true }, profile, 2, /2 MiB.*get_vendor_profile without full.*search_plans with vendor_slug/],
  ]) {
    body = JSON.stringify(fixture).padEnd(mib * 1024 * 1024);
    success(await call(name, args));
    body += " ";
    toolError(await call(name, args), error);
    body = "null";
    toolError(await call(name, args), /Invalid/);
  }
});

test("the sliding window charges only upstream requests and releases each slot after 60 seconds", async () => {
  let now = 0;
  const { client, requests } = await setup(url => url === catalogURL ? Response.json(catalog) : new Response("# OK"),
    () => now, { maxRpm: "2" });
  await client.readCatalogIndex();
  await client.get_catalog_summary();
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
      if (fail) return index ? Response.json({}) : new Response(null, { status: 503 });
      return index ? Response.json(catalog) : new Response("# JP");
    }, () => now, { maxRpm: 2 });
    const read = () => client.get_topic_guide({ slug: "jp" });
    const pair = () => index ? [client.get_catalog_summary(), client.readCatalogIndex()] : [read(), read()];
    await Promise.all(pair().map(promise => assert.rejects(promise, index ? /Invalid Flyoon catalog/ : /503/)));
    assert.equal(requests.length, 1);
    fail = false;
    for (const count of [2, 3]) {
      const [a, b] = await Promise.all(pair());
      assert.equal(index ? JSON.parse(a).generated_at : a, index ? catalog.generated_at : "# JP");
      assert.deepEqual(b, index ? catalog : "# JP");
      assert.equal(requests.length, count);
      now += 60_000;
    }
  }
});

test("guest and token budgets trim RPM settings and apply to concurrent requests", async () => {
  for (const [credential, maxRpm, limit] of [["", "   ", 30], [token, undefined, 55], ["", " 55 ", 55]]) {
    const { client, requests } = await setup(() => Response.json(credential ? authPage : page),
      () => 0, { token: credential, maxRpm });
    const calls = Array.from({ length: limit }, () => client.search_plans());
    await assert.rejects(client.search_plans(), new RegExp(limit + " req/min"));
    await Promise.all(calls);
    assert.equal(requests.length, limit);
  }
});

test("429 cools down all upstream calls for Retry-After seconds while cached reads still work", async () => {
  let now = 0;
  const { client, requests } = await setup(url => url.includes("/plans?")
    ? new Response(null, { status: 429, headers: { "Retry-After": "30" } }) : new Response("OK"), () => now);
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

test("public Markdown cache evicts the oldest of 64 URLs and expires at 60 seconds", async () => {
  let now = 0;
  const { client, requests } = await setup(url => new Response(url), () => now, { maxRpm: 120 });
  const read = n => client.search_vps({ query: String(n) });
  for (let i = 0; i < 64; i++) await read(i);
  now = 59_999;
  await read(0);
  assert.equal(requests.length, 64);
  await read(64);
  await read(1);
  assert.equal(requests.length, 65);
  await read(0);
  assert.equal(requests.length, 66);
  now++;
  await read(2);
  assert.equal(requests.length, 67);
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
  const mock = `globalThis.fetch = (url, options) => options.headers.Authorization === "Bearer " + process.env.FLYOON_API_TOKEN
    ? Response.json(${JSON.stringify(authPage)}) : new Response(null, { status: 401 })`;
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
