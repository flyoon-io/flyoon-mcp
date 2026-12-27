class FlyoonError extends Error {}

const endpoint = "https://flyoon.io/mcp";

function text(value, name, max) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || [...trimmed].length > max || !trimmed.isWellFormed()) {
    throw new FlyoonError(`${name} must be a string of 1–${max} characters.`);
  }
  return trimmed;
}

const slugPattern = /^[a-z0-9-]{1,64}$/;

function slugOf(value) {
  const slug = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!slugPattern.test(slug)) {
    throw new FlyoonError("Invalid slug. Use only letters a-z, digits and hyphens.");
  }
  return slug;
}

function regionList(value) {
  const parts = text(value, "region", planProperties.region.maxLength).split(",").map(part => part.trim());
  if (parts.length > 64 || parts.some(part => !part || Buffer.byteLength(part) > 32)) {
    throw new FlyoonError("region must contain 1–64 comma-separated region codes of up to 32 bytes each.");
  }
  return parts.join(",");
}

const shortText = { type: "string", minLength: 1, maxLength: 64 };
const flag = { type: "boolean" };
const minimum = { type: "integer", minimum: 0, maximum: 1_000_000_000 };
const price = { type: "number", minimum: 0, maximum: 1_000_000_000 };

export const planProperties = {
  q: shortText,
  vendor_slug: { ...shortText, pattern: slugPattern.source },
  region: { type: "string", minLength: 1, maxLength: 2111, description: "Region code or comma-separated list, e.g. JP or JP,HK,US-West." },
  datacenter: shortText,
  line: { ...shortText, description: "Network line, e.g. cn2-gia or CN2_GIA." },
  china_optimized: flag,
  native_ip: flag,
  streaming_unlock: flag,
  residential_ip: flag,
  ddos_protected: flag,
  in_stock: flag,
  exclude_out_of_stock: flag,
  exclude_ownership_changed: flag,
  price_mode: {
    type: "string", enum: ["discounted", "original"], default: "discounted",
    description: "Use verified post-promo discounted prices (default) or original list prices for sorting and price bounds.",
  },
  min_price_usd: price,
  max_price_usd: price,
  min_vcpu: minimum,
  min_ram_mb: minimum,
  min_disk_gb: minimum,
  min_bandwidth_mbps: minimum,
  min_traffic_gb: minimum,
  min_operating_years: minimum,
  traffic_direction: { type: "string", enum: ["unidirectional", "bidirectional", "unlimited"] },
  min_rating: { type: "number", minimum: 1, maximum: 5 },
  sort: { type: "string", enum: ["recommended", "price_asc", "price_desc", "rating_desc", "operating_years_desc", "updated_desc"] },
  limit: { type: "integer", minimum: 1, maximum: 100, description: "Defaults to 10 for guests or 20 with FLYOON_API_TOKEN." },
  offset: { ...minimum, maximum: 2000, default: 0, description: "Positive offsets require FLYOON_API_TOKEN." },
};

function planValue(name, value) {
  const rule = planProperties[name];
  if (name === "vendor_slug") return slugOf(value);
  if (name === "region") return regionList(value);
  if (rule.enum) {
    if (!rule.enum.includes(value)) throw new FlyoonError(name + " must be one of " + rule.enum.join(", ") + ".");
  } else if (rule.type === "string") {
    const term = text(value, name, rule.maxLength);
    return name === "line" ? term.toUpperCase().replace(/[-_\s]+/g, "_") : term;
  } else if (rule.type === "boolean") {
    if (typeof value !== "boolean") throw new FlyoonError(name + " must be a boolean.");
  } else if (rule.type === "integer") {
    if (!Number.isSafeInteger(value) || value < rule.minimum || value > rule.maximum) {
      throw new FlyoonError(`${name} must be an integer from ${rule.minimum} to ${rule.maximum}.`);
    }
  } else if (!Number.isFinite(value) || value < rule.minimum || value > rule.maximum) {
    throw new FlyoonError(`${name} must be a number from ${rule.minimum} to ${rule.maximum}.`);
  }
  return value;
}

async function readBody(body, maxBytes) {
  if (!body) return "";
  const decoder = new TextDecoder();
  let remaining = maxBytes;
  let result = "";
  for await (const chunk of body) {
    remaining -= chunk.byteLength;
    if (remaining < 0) {
      const limit = maxBytes === 512 * 1024 ? "512 KiB" : `${maxBytes / 1024 / 1024} MiB`;
      throw new FlyoonError(`Flyoon MCP response exceeds ${limit}.`);
    }
    result += decoder.decode(chunk, { stream: true });
  }
  return result + decoder.decode();
}

function retrySeconds(raw) {
  if (/^\d+$/.test(raw)) return Math.min(3600, Number(raw));
  const asctime = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ( \d|\d{2}) \d{2}:\d{2}:\d{2} \d{4}$/;
  const imf = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
  const rfc850 = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2} \d{2}:\d{2}:\d{2} GMT$/;
  if (asctime.test(raw)) raw += " GMT";
  else if (!imf.test(raw) && !rfc850.test(raw)) return 10;
  const seconds = Math.ceil((Date.parse(raw) - Date.now()) / 1000);
  return seconds > 0 ? Math.min(3600, seconds) : 10;
}

export function createFlyoonClient({
  fetch: fetchImpl = globalThis.fetch, now = () => performance.now(),
  token = process.env.FLYOON_API_TOKEN, maxRpm = process.env.FLYOON_MAX_RPM,
} = {}) {
  const authToken = typeof token === "string" ? token.trim() || null : token ?? null;
  if (authToken !== null && (typeof authToken !== "string" || !/^fly_pat_[A-Za-z0-9_-]{43}$/.test(authToken))) {
    throw new Error("Invalid FLYOON_API_TOKEN format.");
  }
  let rpmLimit = authToken ? 55 : 30;
  const rawRpm = typeof maxRpm === "string" ? maxRpm.trim() : maxRpm;
  if (rawRpm !== undefined && rawRpm !== "") {
    rpmLimit = typeof rawRpm === "string" && /^\d+$/.test(rawRpm) ? Number(rawRpm) : rawRpm;
    if (!Number.isInteger(rpmLimit) || rpmLimit < 1 || rpmLimit > 120) {
      throw new Error("FLYOON_MAX_RPM must be an integer from 1 to 120.");
    }
  }

  const requestTimestamps = [];
  let cooldownUntil = 0;
  let nextId = 1;
  const textCache = new Map();
  const catalogCache = new Map();
  const inFlight = new Map();

  function assertNoCredential(args) {
    if (authToken && Object.values(args).some(value => typeof value === "string" && value.includes(authToken))) {
      throw new FlyoonError("Do not include credentials in tool arguments.");
    }
  }

  function checkRateLimit(time, upstream429 = false) {
    while (requestTimestamps[0] <= time - 60_000) requestTimestamps.shift();
    const localWait = requestTimestamps.length >= rpmLimit ? requestTimestamps[0] + 60_000 - time : 0;
    if (upstream429 || time < cooldownUntil) {
      const seconds = Math.ceil(Math.max(cooldownUntil - time, localWait) / 1000);
      const wait = seconds ? `Wait ${seconds}s before retrying.` : "Retry shortly.";
      const hint = authToken ? "" : " Set a read-only FLYOON_API_TOKEN from https://flyoon.io/me#api-tokens for higher limits.";
      throw new FlyoonError(`Rate limited by Flyoon. ${wait}${hint}`);
    }
    if (localWait) {
      const seconds = Math.ceil(localWait / 1000);
      throw new FlyoonError(`Local rate limit reached (${rpmLimit} req/min). Wait ${seconds}s before retrying.`);
    }
  }

  async function request(params) {
    const plans = params.name === "search_plans";
    const full = params.name === "get_vendor_profile" && params.arguments.full === true;
    if (plans || full) return post(params, (plans ? 1.5 : 2.5) * 1024 * 1024, authToken);

    const cache = params.uri === "flyoon://catalog-index" ? catalogCache : textCache;
    const key = JSON.stringify(params);
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      if (now() < hit.expiresAt) {
        cache.set(key, hit);
        return hit.value;
      }
    }
    if (inFlight.has(key)) return inFlight.get(key);

    const pending = post(params, 512 * 1024);
    inFlight.set(key, pending);
    try {
      const value = await pending;
      cache.set(key, { value, expiresAt: now() + 60_000 });
      if (cache.size > 64) cache.delete(cache.keys().next().value);
      return value;
    } finally {
      inFlight.delete(key);
    }
  }

  function rejectCredential(body) {
    if (authToken && body.includes(authToken)) throw new FlyoonError("Flyoon returned credentials in the response.");
  }

  function parseReply(body, id, uri) {
    rejectCredential(body);
    const reply = JSON.parse(body);
    if (reply?.jsonrpc !== "2.0" || reply.id !== id) throw new FlyoonError("Invalid Flyoon JSON-RPC response.");
    if (reply.error) {
      const message = reply.error.message;
      if (typeof message !== "string" || !message) throw new FlyoonError("Invalid Flyoon JSON-RPC error.");
      rejectCredential(message);
      throw new FlyoonError(message);
    }

    const { result } = reply;
    const items = uri ? result?.contents : result?.content;
    if (!Array.isArray(items) || typeof items[0]?.text !== "string") throw new FlyoonError("Invalid Flyoon MCP response.");
    const output = items[0].text;
    rejectCredential(output);
    if (result.isError) throw new FlyoonError(output || "Flyoon tool failed.");
    if (uri !== "flyoon://catalog-index") return output;

    const index = JSON.parse(output);
    if (!Array.isArray(index?.vendors) || !Array.isArray(index.lines) || !Array.isArray(index.regions)) {
      throw new FlyoonError("Invalid Flyoon catalog index.");
    }
    if (authToken) rejectCredential(JSON.stringify(index));
    return index;
  }

  async function post(params, maxBytes, bearer) {
    const time = now();
    checkRateLimit(time);
    requestTimestamps.push(time);
    const id = nextId++;
    const method = params.uri ? "resources/read" : "tools/call";
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "MCP-Protocol-Version": "2025-03-26",
    };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST", headers, redirect: "manual", signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        if (response.status === 429) {
          const seconds = retrySeconds(response.headers.get("retry-after"));
          const time = now();
          cooldownUntil = Math.max(cooldownUntil, time + seconds * 1000);
          checkRateLimit(time, true);
        }
        if (response.status === 401 && bearer) {
          throw new FlyoonError("Flyoon API token was rejected or expired. Generate a new read-only token at https://flyoon.io/me#api-tokens.");
        }
        throw new FlyoonError(`Flyoon returned HTTP ${response.status}.`);
      }
      return parseReply(await readBody(response.body, maxBytes), id, params.uri);
    } catch (error) {
      if (error instanceof FlyoonError) throw error;
      const message = error instanceof SyntaxError ? "Invalid Flyoon JSON." : "Flyoon request failed or timed out.";
      throw new FlyoonError(message);
    }
  }

  return {
    async search_vps(args = {}) {
      assertNoCredential(args);
      return request({ name: "search_vps", arguments: { query: text(args.query, "query", 200) } });
    },

    async get_catalog_summary(args = {}) {
      assertNoCredential(args);
      const { line, region, ownershipUnchangedOnly, vendorQuery, limit } = args;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
        throw new FlyoonError("limit must be an integer from 1 to 100.");
      }
      if (ownershipUnchangedOnly !== undefined && typeof ownershipUnchangedOnly !== "boolean") {
        throw new FlyoonError("ownershipUnchangedOnly must be a boolean.");
      }
      const filters = { ownershipUnchangedOnly, limit };
      if (line !== undefined) filters.line = text(line, "line", 64);
      if (region !== undefined) filters.region = regionList(region);
      if (vendorQuery !== undefined) filters.vendorQuery = text(vendorQuery, "vendorQuery", 100);
      return request({ name: "get_catalog_summary", arguments: filters });
    },

    async search_plans(args = {}) {
      assertNoCredential(args);
      const query = {};
      for (const [name, value] of Object.entries(args)) {
        if (value === undefined) continue;
        if (!Object.hasOwn(planProperties, name)) throw new FlyoonError("Unknown search_plans filter.");
        query[name] = planValue(name, value);
      }
      if (args.min_price_usd > args.max_price_usd) {
        throw new FlyoonError("min_price_usd must not exceed max_price_usd.");
      }
      if (!authToken && args.offset > 0) {
        throw new FlyoonError("Pagination (offset > 0) requires a read-only FLYOON_API_TOKEN from https://flyoon.io/me#api-tokens. Set FLYOON_API_TOKEN to bypass the 10-item guest preview cap.");
      }
      return request({ name: "search_plans", arguments: query });
    },

    async get_vendor_profile(args = {}) {
      assertNoCredential(args);
      const slug = slugOf(args.slug);
      const { full = false } = args;
      if (typeof full !== "boolean") throw new FlyoonError("full must be a boolean.");
      if (full && !authToken) {
        throw new FlyoonError("full=true requires a read-only FLYOON_API_TOKEN from https://flyoon.io/me#api-tokens. Omit full for the public Markdown dossier.");
      }
      return request({ name: "get_vendor_profile", arguments: full ? { slug, full } : { slug } });
    },

    async get_topic_guide(args = {}) {
      assertNoCredential(args);
      return request({ name: "get_topic_guide", arguments: { slug: slugOf(args.slug) } });
    },

    async compare_vendors(args = {}) {
      assertNoCredential(args);
      const [vendorA, vendorB] = [slugOf(args.vendorA), slugOf(args.vendorB)].sort();
      if (vendorA === vendorB) throw new FlyoonError("Provide two distinct vendor slugs.");
      return request({ name: "compare_vendors", arguments: { vendorA, vendorB } });
    },

    readLlmsIndex: () => request({ uri: "flyoon://llms.txt" }),
    readCatalogIndex: () => request({ uri: "flyoon://catalog-index" }),
  };
}
