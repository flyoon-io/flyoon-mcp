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

async function readBody(body, catalog) {
  if (!body) return "";
  const decoder = new TextDecoder();
  let remaining = (catalog ? 512 : 128) * 1024;
  let result = "";
  // Exiting the loop cancels the stream. Leave a partial UTF-8 character buffered on truncation.
  for await (const chunk of body) {
    result += decoder.decode(chunk.subarray(0, remaining), { stream: true });
    remaining -= chunk.byteLength;
    if (remaining < 0) {
      if (catalog) throw new FlyoonError("Flyoon catalog exceeds 512 KiB.");
      return result + "\n\n[Truncated at 128 KiB.]";
    }
  }
  return result + decoder.decode();
}

export function createFlyoonClient({ fetch: fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  async function request(url, { notFound, catalog = false } = {}) {
    try {
      const response = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404 && notFound) throw new FlyoonError(notFound);
        throw new FlyoonError(`Flyoon returned HTTP ${response.status}.`);
      }
      const body = await readBody(response.body, catalog);
      return catalog ? JSON.parse(body) : body;
    } catch (error) {
      if (error instanceof FlyoonError) throw error;
      const message = error instanceof SyntaxError ? "Invalid Flyoon catalog JSON." : "Flyoon request failed or timed out.";
      throw new FlyoonError(message, { cause: error });
    }
  }

  let cached;
  let expiresAt = 0;

  async function readCatalogIndex() {
    if (cached && now() < expiresAt) return cached;
    const index = await request(`${api}/api/v1/catalog-index`, { catalog: true });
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
    async search_vps({ query } = {}) {
      const url = `${web}/.well-known/search?q=${encodeURIComponent(text(query, "query", 200))}`;
      const body = await request(url);
      if (!body.trim() || /^\s*(?:# Search results\s+)?no results\b/i.test(body)) {
        return (body.trim() || "No results found.") + "\n\nSource: " + url;
      }
      return body;
    },

    async get_catalog_summary({ line, region, ownershipUnchangedOnly = false, vendorQuery, limit = 20 } = {}) {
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

    async get_vendor_profile({ slug } = {}) {
      const vendor = slugOf(slug);
      return request(`${web}/llms/vendors/${vendor}`, {
        notFound: `Vendor slug "${vendor}" not found. Call get_catalog_summary to list valid vendor slugs.`,
      });
    },

    async get_topic_guide({ slug } = {}) {
      const topic = slugOf(slug);
      return request(`${web}/llms/vps/${topic}`, {
        notFound: `Topic slug "${topic}" not found. Check flyoon://llms.txt or get_catalog_summary.`,
      });
    },

    async compare_vendors({ vendorA, vendorB } = {}) {
      const a = slugOf(vendorA);
      const b = slugOf(vendorB);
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
