class FlyoonError extends Error {}

const web = "https://flyoon.io";
const api = "https://api.flyoon.io";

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

const topicSlug = key => key.toLowerCase().replace(/[-_\s]+/g, "-");

const shortText = { type: "string", minLength: 1, maxLength: 64 };
const flag = { type: "boolean" };
const minimum = { type: "integer", minimum: 0, maximum: 1_000_000_000 };
const price = { type: "number", minimum: 0, maximum: 1_000_000_000 };

export const planProperties = {
  q: shortText,
  vendor_slug: { ...shortText, pattern: slugPattern.source },
  region: shortText,
  datacenter: shortText,
  line: { ...shortText, description: "Network line, e.g. cn2-gia or CN2_GIA." },
  china_optimized: flag,
  native_ip: flag,
  streaming_unlock: flag,
  residential_ip: flag,
  in_stock: flag,
  exclude_out_of_stock: flag,
  exclude_ownership_changed: flag,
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
  } else if (rule === price) {
    return (value || 0).toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 15 });
  }
  return value;
}

async function readBody(body, jsonKiB) {
  if (!body) return "";
  const decoder = new TextDecoder();
  let remaining = (jsonKiB || 128) * 1024;
  let result = "";
  // Exiting the loop cancels the stream. Leave a partial UTF-8 character buffered on truncation.
  for await (const chunk of body) {
    result += decoder.decode(chunk.subarray(0, remaining), { stream: true });
    remaining -= chunk.byteLength;
    if (remaining < 0) {
      if (jsonKiB === 512) throw new FlyoonError("Flyoon catalog exceeds 512 KiB.");
      if (jsonKiB === 1024) throw new FlyoonError("Flyoon plans response exceeds 1 MiB.");
      if (jsonKiB === 2048) {
        throw new FlyoonError("Full vendor JSON exceeds 2 MiB. Call get_vendor_profile without full for the summary, and use search_plans with vendor_slug for paginated plans.");
      }
      return result + "\n\n[Truncated at 128 KiB.]";
    }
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
  const markdown = new Map();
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
      const hint = authToken ? "" : " Set a read-only FLYOON_API_TOKEN from https://flyoon.io/me for higher limits.";
      throw new FlyoonError(`Rate limited by Flyoon. ${wait}${hint}`);
    }
    if (localWait) {
      const seconds = Math.ceil(localWait / 1000);
      throw new FlyoonError(`Local rate limit reached (${rpmLimit} req/min). Wait ${seconds}s before retrying.`);
    }
  }

  async function request(url, options = {}) {
    if (options.auth || options.jsonKiB) return fetchBody(url, options);
    const hit = markdown.get(url);
    if (hit && now() < hit.expiresAt) return hit.body;
    if (inFlight.has(url)) return inFlight.get(url);

    const pending = fetchBody(url, options);
    inFlight.set(url, pending);
    try {
      const body = await pending;
      markdown.delete(url);
      markdown.set(url, { body, expiresAt: now() + 60_000 });
      if (markdown.size > 64) markdown.delete(markdown.keys().next().value);
      return body;
    } finally {
      inFlight.delete(url);
    }
  }

  async function fetchBody(url, { notFound, jsonKiB = 0, auth = false }) {
    const options = { redirect: "manual" };
    if (auth) {
      const { origin, pathname } = new URL(url);
      if (!authToken || origin !== api || !/^\/api\/v1\/(?:plans|vendors\/[a-z0-9-]{1,64})$/.test(pathname)) {
        throw new FlyoonError("Invalid authenticated Flyoon request.");
      }
      options.headers = { Authorization: `Bearer ${authToken}` };
    }
    const time = now();
    checkRateLimit(time);
    requestTimestamps.push(time);
    options.signal = AbortSignal.timeout(15_000);
    try {
      const response = await fetchImpl(url, options);
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        if (response.status === 429) {
          const seconds = retrySeconds(response.headers.get("retry-after"));
          const time = now();
          cooldownUntil = Math.max(cooldownUntil, time + seconds * 1000);
          checkRateLimit(time, true);
        }
        if (response.status === 401 && auth) {
          throw new FlyoonError("Flyoon API token was rejected or expired. Generate a new read-only token at https://flyoon.io/me.");
        }
        if (response.status === 404 && notFound) throw new FlyoonError(notFound);
        throw new FlyoonError(`Flyoon returned HTTP ${response.status}.`);
      }
      const body = await readBody(response.body, jsonKiB);
      if (auth && body.includes(authToken)) throw new FlyoonError("Flyoon returned credentials in the response.");
      return jsonKiB ? JSON.parse(body) : body;
    } catch (error) {
      if (error instanceof FlyoonError) throw error;
      const message = error instanceof SyntaxError ? "Invalid Flyoon JSON." : "Flyoon request failed or timed out.";
      throw new FlyoonError(message);
    }
  }

  let cached;
  let expiresAt = 0;
  let catalogInFlight = null;

  async function readCatalogIndex() {
    if (cached && now() < expiresAt) return cached;
    return catalogInFlight ??= loadCatalogIndex().finally(() => { catalogInFlight = null; });
  }

  async function loadCatalogIndex() {
    const index = await request(`${api}/api/v1/catalog-index`, { jsonKiB: 512 });
    if (!Array.isArray(index?.vendors) || !Array.isArray(index.lines) || !Array.isArray(index.regions)
        || typeof index.generated_at !== "string" || !index.generated_at.length
        || !Number.isSafeInteger(index.total_vendors) || index.total_vendors < 0
        || !Number.isSafeInteger(index.total_plans) || index.total_plans < 0
        || !index.vendors.every(v => typeof v?.slug === "string" && slugPattern.test(v.slug))
        || ![...index.lines, ...index.regions].every(f => typeof f?.key === "string" && slugPattern.test(topicSlug(f.key)))) {
      throw new FlyoonError("Invalid Flyoon catalog index.");
    }
    cached = index;
    expiresAt = now() + 60_000;
    return index;
  }

  function entry(row, path) {
    const cents = row.min_monthly_usd_cents;
    return {
      ...row,
      min_monthly_usd: Number.isSafeInteger(cents) ? `$${(cents / 100).toFixed(2)}` : null,
      url: path ? web + path : null,
      llms_url: path ? web + "/llms" + path : null,
    };
  }

  function topic(row, placeholder) {
    const slug = topicSlug(row.key);
    return entry({ ...row, slug }, placeholder ? null : "/vps/" + slug);
  }

  return {
    async search_vps(args = {}) {
      assertNoCredential(args);
      const url = `${web}/.well-known/search?q=${encodeURIComponent(text(args.query, "query", 200))}`;
      const body = await request(url);
      if (!body.trim() || /^\s*(?:# Search results\s+)?no results\b/i.test(body)) {
        return (body.trim() || "No results found.") + "\n\nSource: " + url;
      }
      return body;
    },

    async get_catalog_summary(args = {}) {
      assertNoCredential(args);
      const { line, region, ownershipUnchangedOnly = false, vendorQuery, limit = 20 } = args;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new FlyoonError("limit must be an integer from 1 to 100.");
      }
      if (typeof ownershipUnchangedOnly !== "boolean") {
        throw new FlyoonError("ownershipUnchangedOnly must be a boolean.");
      }
      const route = line === undefined ? null : topicSlug(text(line, "line", 64));
      const area = region === undefined ? null : topicSlug(text(region, "region", 64));
      const query = vendorQuery === undefined ? null : text(vendorQuery, "vendorQuery", 100).toLowerCase();
      const index = await readCatalogIndex();
      const vendors = index.vendors.filter(v => {
        if (ownershipUnchangedOnly && v.ownership_changed !== false) return false;
        return !query || [v.slug, v.name, v.parent_vendor_name].some(
          field => typeof field === "string" && field.toLowerCase().includes(query)
        );
      });
      return JSON.stringify({
        source: web,
        generated_at: index.generated_at,
        totals: {
          vendors: index.total_vendors,
          active_plans: index.total_plans,
          lines: index.lines.length,
          regions: index.regions.length,
        },
        lines: index.lines.filter(f => !route || topicSlug(f.key) === route).map(row => topic(row)),
        regions: index.regions.filter(f => !area || topicSlug(f.key) === area)
          .map(row => topic(row, row.key === "OTHER" || row.key === "MULTI")),
        vendors: vendors.slice(0, limit).map(v => entry(v, "/vendors/" + v.slug)),
      }, null, 2);
    },

    async search_plans(args = {}) {
      assertNoCredential(args);
      const query = new URLSearchParams({ limit: authToken ? 20 : 10, offset: 0 });
      for (const [name, value] of Object.entries(args)) {
        if (value === undefined) continue;
        if (!Object.hasOwn(planProperties, name)) throw new FlyoonError("Unknown search_plans filter.");
        query.set(name, planValue(name, value));
      }
      if (args.min_price_usd > args.max_price_usd) {
        throw new FlyoonError("min_price_usd must not exceed max_price_usd.");
      }
      if (!authToken && args.offset > 0) {
        throw new FlyoonError("Pagination (offset > 0) requires a read-only FLYOON_API_TOKEN from https://flyoon.io/me. Set FLYOON_API_TOKEN to bypass the 10-item guest preview cap.");
      }
      const authenticated = Boolean(authToken);
      const data = await request(`${api}/api/v1/plans?${query}`, { auth: authenticated, jsonKiB: 1024 });
      if (!Array.isArray(data?.items) || !Number.isSafeInteger(data.total) || data.total < 0
          || !Number.isSafeInteger(data.offset) || data.offset < 0 || !Number.isSafeInteger(data.limit) || data.limit < 1
          || (data.guest_cap !== null && (authenticated || !Number.isSafeInteger(data.guest_cap) || data.guest_cap <= 0))
          || !data.items.every(item => item && typeof item === "object" && !Array.isArray(item)
            && typeof item.vendor_slug === "string" && slugPattern.test(item.vendor_slug))) {
        throw new FlyoonError("Invalid Flyoon plans response.");
      }
      const nextOffset = data.offset + data.items.length;
      const result = {
        source: web, authenticated, total: data.total, limit: data.limit, offset: data.offset,
        guest_cap: data.guest_cap,
        has_more: data.items.length > 0 && nextOffset < data.total && nextOffset <= planProperties.offset.maximum,
        items: data.items.map(item => ({ ...item, vendor_url: `${web}/vendors/${item.vendor_slug}` })),
      };
      if (!authenticated && (data.guest_cap || data.total > data.items.length)) {
        result.note = "Guest preview mode is capped at 10 results (offset 0). Set FLYOON_API_TOKEN (read-only token from https://flyoon.io/me) for full pagination up to 100 plans per request.";
      }
      return JSON.stringify(result, null, 2);
    },

    async get_vendor_profile(args = {}) {
      assertNoCredential(args);
      const vendor = slugOf(args.slug);
      const { full = false } = args;
      if (typeof full !== "boolean") throw new FlyoonError("full must be a boolean.");
      const notFound = `Vendor slug "${vendor}" not found. Call get_catalog_summary to list valid vendor slugs.`;
      if (!full) return request(`${web}/llms/vendors/${vendor}`, { notFound });
      if (!authToken) {
        throw new FlyoonError("full=true requires a read-only FLYOON_API_TOKEN from https://flyoon.io/me to bypass the 10-plan/10-review preview cap. Omit full for the public Markdown dossier.");
      }
      const data = await request(`${api}/api/v1/vendors/${vendor}`, { auth: true, jsonKiB: 2048, notFound });
      if (data?.guest_cap !== null || data.vendor?.slug !== vendor
          || !Array.isArray(data.plans) || !Array.isArray(data.events) || !Array.isArray(data.reviews)) {
        throw new FlyoonError("Invalid Flyoon vendor response.");
      }
      return JSON.stringify({ ...data, source: web, authenticated: true, url: `${web}/vendors/${vendor}` }, null, 2);
    },

    async get_topic_guide(args = {}) {
      assertNoCredential(args);
      const topic = slugOf(args.slug);
      return request(`${web}/llms/vps/${topic}`, {
        notFound: `Topic slug "${topic}" not found. Check flyoon://llms.txt or get_catalog_summary.`,
      });
    },

    async compare_vendors(args = {}) {
      assertNoCredential(args);
      const a = slugOf(args.vendorA);
      const b = slugOf(args.vendorB);
      if (a === b) throw new FlyoonError("Provide two distinct vendor slugs.");
      const pair = [a, b].sort().join("-vs-");
      return request(`${web}/llms/compare/${pair}`, {
        notFound: `Comparison "${pair}" not found. Check both vendor slugs with get_catalog_summary.`,
      });
    },

    readLlmsIndex: () => request(web + "/llms.txt"),
    readCatalogIndex,
  };
}
