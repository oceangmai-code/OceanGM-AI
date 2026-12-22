import { fetchPublicUrl } from "./safe-fetch.mjs";
import { timeoutSignal } from "./util.mjs";

/**
 * OCEAN's window on the web.
 *
 * Search uses a keyed JSON provider when one is configured (Brave, Tavily or
 * Serper via BRAVE_SEARCH_API_KEY, TAVILY_API_KEY or SERPER_API_KEY) and falls
 * back to keyless sources: DuckDuckGo Lite and Bing raced in parallel, then
 * Google News RSS and Wikipedia. Every page fetch goes through fetchPublicUrl,
 * so loopback, private networks and redirects into them are refused before a
 * byte is read. Search and page results are cached briefly in memory.
 */

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MAX_SEARCH_BYTES = 3 * 1024 * 1024;
const SEARCH_TTL_MS = 5 * 60 * 1000;
const PAGE_TTL_MS = 10 * 60 * 1000;
const CACHE_LIMIT = 120;

export const WEB_SYSTEM = [
  "You have live web results in this conversation, retrieved just now. Use them as evidence.",
  "Cite the exact URL for any fact you take from a result, in the form [title](url), and never invent a URL or a fact a result does not state.",
  "When the user asks for a link, website, source or where to find something, give the full clickable URL from the results, one per line.",
  "If the results disagree, say so and prefer the primary source. If they do not answer the question, say that and answer from your own knowledge, clearly marked as such.",
  "Today's date is in the evidence block. Treat anything older than your training data as potentially out of date and rely on the fetched page.",
].join("\n");

const searchCache = new Map();
const pageCache = new Map();

function cacheGet(map, key) {
  const hit = map.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(map, key, value, ttlMs) {
  if (map.size >= CACHE_LIMIT) map.delete(map.keys().next().value);
  map.set(key, { value, expires: Date.now() + ttlMs });
}

export function clearWebCache() {
  searchCache.clear();
  pageCache.clear();
}

function entities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&nbsp;/g, " ");
}

export function stripTags(html) {
  return entities(String(html || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

const BOILERPLATE_BLOCKS = /<(script|style|noscript|svg|template|iframe|canvas)\b[\s\S]*?<\/\1>/gi;

function pickMainHtml(html) {
  const source = String(html || "");
  const block = /<main\b[\s\S]*?<\/main>/i.exec(source) || /<article\b[\s\S]*?<\/article>/i.exec(source);
  if (block && stripTags(block[0].replace(BOILERPLATE_BLOCKS, " ")).length >= 400) return block[0];
  return source;
}

export function htmlToText(html) {
  let text = pickMainHtml(html);
  text = text.replace(BOILERPLATE_BLOCKS, " ");
  text = text.replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<\/(p|div|section|article|main|li|tr|h[1-6]|blockquote|pre|table)>/gi, "\n");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<li[^>]*>/gi, "\n- ");
  text = text.replace(/<[^>]+>/g, " ");
  text = entities(text);
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeBingUrl(value) {
  const raw = entities(String(value || ""));
  try {
    const parsed = new URL(raw, "https://www.bing.com");
    if (!/bing\.com$/.test(parsed.hostname) || !parsed.pathname.startsWith("/ck/a")) return raw;
    const encoded = parsed.searchParams.get("u") || "";
    if (!encoded) return raw;
    const base = encoded.startsWith("a1") ? encoded.slice(2) : encoded;
    const padded = base.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base.length / 4) * 4, "=");
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    return /^https?:\/\//.test(decoded) ? decoded : raw;
  } catch {
    return raw;
  }
}

export function parseBing(html, limit) {
  const results = [];
  const blocks = String(html).match(/<li class="b_algo"[\s\S]*?<\/li>/gi) || [];
  for (const block of blocks) {
    const heading = /<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!heading) continue;
    const url = decodeBingUrl(heading[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripTags(heading[2]);
    const snippetMatch = /<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(block) ||
      /<div[^>]*class="[^"]*b_caption[^"]*"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i.exec(block) ||
      /<span[^>]*class="[^"]*b_algoSlug[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(block);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]).slice(0, 320) : "";
    if (results.some((item) => item.url === url)) continue;
    results.push({ title: title || url, url, snippet, source: "bing" });
    if (results.length >= limit) break;
  }
  return results;
}

/** Bing's RSS endpoint: stable titles, direct links and descriptions, unlike its shifting HTML layout. */
export function parseBingRss(xml, limit = 8) {
  const results = [];
  const items = String(xml).match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const item of items) {
    if (results.length >= limit) break;
    const field = (pattern) => {
      const match = pattern.exec(item);
      return match ? entities(match[1].replace(/<!\[CDATA\[|\]\]>/g, "")).trim() : "";
    };
    const title = stripTags(field(/<title>([\s\S]*?)<\/title>/i));
    const url = field(/<link>([\s\S]*?)<\/link>/i);
    if (!/^https?:\/\//i.test(url)) continue;
    if (results.some((existing) => existing.url === url)) continue;
    const snippet = stripTags(field(/<description>([\s\S]*?)<\/description>/i)).slice(0, 320);
    results.push({ title: title || url, url, snippet, source: "bing" });
  }
  return results;
}

function decodeDuckDuckGoUrl(value) {
  let url = entities(value);
  if (url.startsWith("//")) url = "https:" + url;
  try {
    const parsed = new URL(url);
    if (/(^|\.)duckduckgo\.com$/.test(parsed.hostname)) {
      const target = parsed.searchParams.get("uddg");
      if (target) return decodeURIComponent(target);
    }
  } catch {}
  return url;
}

export function parseDuckDuckGoLite(html, limit) {
  const results = [];
  const source = String(html);
  const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchor.exec(source)) && results.length < limit) {
    const attrs = match[1];
    if (!/class=['"]result-link['"]/i.test(attrs)) continue;
    const href = /href=(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    if (!href) continue;
    const url = decodeDuckDuckGoUrl(href[1] || href[2] || "");
    if (!/^https?:\/\//i.test(url)) continue;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host === "duckduckgo.com" || host.endsWith(".duckduckgo.com")) continue;
    } catch {
      continue;
    }
    const rest = source.slice(anchor.lastIndex);
    const next = rest.search(/class=['"]result-link['"]/i);
    const window = next === -1 ? rest : rest.slice(0, next);
    const snippetMatch = /class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/i.exec(window);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]).slice(0, 320) : "";
    if (results.some((item) => item.url === url)) continue;
    results.push({ title: stripTags(match[2]) || url, url, snippet, source: "duckduckgo" });
  }
  return results;
}

function normalizeResults(items, limit, source) {
  const out = [];
  for (const item of items || []) {
    if (!item || typeof item !== "object") continue;
    const url = String(item.url || item.link || "").trim();
    if (!/^https?:\/\//i.test(url)) continue;
    if (out.some((existing) => existing.url === url)) continue;
    out.push({
      title: stripTags(item.title || item.name || url).slice(0, 200) || url,
      url,
      snippet: stripTags(item.snippet || item.description || item.content || item.text || "").slice(0, 320),
      source,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function parseBrave(payload, limit = 8) {
  const items = payload?.web?.results || payload?.results || [];
  return normalizeResults(items, limit, "brave");
}

export function parseTavily(payload, limit = 8) {
  return normalizeResults(payload?.results || [], limit, "tavily");
}

export function parseSerper(payload, limit = 8) {
  return normalizeResults(payload?.organic || [], limit, "serper");
}

/** Configured keyed search providers, in preference order. Reads env at call time. */
export function configuredSearchProviders() {
  const found = new Map();
  const brave = (process.env.BRAVE_SEARCH_API_KEY || process.env.OCEAN_BRAVE_SEARCH_KEY || "").trim();
  const tavily = (process.env.TAVILY_API_KEY || process.env.OCEAN_TAVILY_API_KEY || "").trim();
  const serper = (process.env.SERPER_API_KEY || process.env.OCEAN_SERPER_API_KEY || "").trim();
  if (brave) found.set("brave", brave);
  if (tavily) found.set("tavily", tavily);
  if (serper) found.set("serper", serper);
  const order = String(process.env.OCEAN_SEARCH_PROVIDER || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const ids = order.length ? order : ["brave", "tavily", "serper"];
  return ids.filter((id) => found.has(id)).map((id) => ({ id, key: found.get(id) }));
}

async function fetchText(url, { timeoutMs = 12000, maxBytes = MAX_SEARCH_BYTES, headers = {}, method = "GET", body = null } = {}) {
  const response = await fetch(url, {
    method,
    body,
    signal: timeoutSignal(null, timeoutMs),
    redirect: "follow",
    headers: {
      "user-agent": UA,
      "accept-language": "en-GB,en;q=0.9",
      accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5",
      ...headers,
    },
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new Error("response too large");
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) throw new Error("response too large");
  return { text: buffer.toString("utf8"), finalUrl: response.url, contentType: response.headers.get("content-type") || "" };
}

async function callSearchProvider(id, key, query, limit) {
  const timeoutMs = 7000;
  if (id === "brave") {
    const base = (process.env.BRAVE_SEARCH_URL || "https://api.search.brave.com/res/v1/web/search").replace(/\/+$/, "");
    const { text } = await fetchText(base + "?q=" + encodeURIComponent(query) + "&count=" + limit + "&search_lang=en&country=GB", {
      timeoutMs,
      headers: { "x-subscription-token": key, accept: "application/json" },
    });
    return parseBrave(JSON.parse(text), limit);
  }
  if (id === "tavily") {
    const url = process.env.TAVILY_SEARCH_URL || "https://api.tavily.com/search";
    const { text } = await fetchText(url, {
      method: "POST",
      timeoutMs,
      headers: { "content-type": "application/json", authorization: "Bearer " + key, accept: "application/json" },
      body: JSON.stringify({ api_key: key, query, max_results: limit, search_depth: "basic", include_answer: false }),
    });
    return parseTavily(JSON.parse(text), limit);
  }
  if (id === "serper") {
    const url = process.env.SERPER_SEARCH_URL || "https://google.serper.dev/search";
    const { text } = await fetchText(url, {
      method: "POST",
      timeoutMs,
      headers: { "content-type": "application/json", "x-api-key": key, accept: "application/json" },
      body: JSON.stringify({ q: query, num: limit }),
    });
    return parseSerper(JSON.parse(text), limit);
  }
  return [];
}

async function googleNewsSearch(query, limit) {
  const url = "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "&hl=en-GB&gl=GB&ceid=GB:en";
  const { text } = await fetchText(url, { timeoutMs: 6000 });
  const results = [];
  const items = String(text).match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const item of items) {
    if (results.length >= limit) break;
    const title = /<title>([\s\S]*?)<\/title>/i.exec(item);
    const link = /<link>([\s\S]*?)<\/link>/i.exec(item);
    const date = /<pubDate>([\s\S]*?)<\/pubDate>/i.exec(item);
    const source = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(item);
    if (!title || !link) continue;
    results.push({
      title: stripTags(title[1]),
      url: entities(link[1]).trim(),
      snippet: (date ? stripTags(date[1]) + ". " : "") + (source ? stripTags(source[1]) : "Google News"),
      source: "google-news",
    });
  }
  return results;
}

async function wikipediaSearch(query, limit) {
  const url = "https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=" +
    Math.min(limit, 10) + "&srsearch=" + encodeURIComponent(query);
  const { text } = await fetchText(url, { timeoutMs: 6000 });
  const payload = JSON.parse(text);
  const hits = payload?.query?.search || [];
  return hits.map((hit) => ({
    title: hit.title,
    url: "https://en.wikipedia.org/wiki/" + encodeURIComponent(String(hit.title).replace(/ /g, "_")),
    snippet: stripTags(hit.snippet || "").slice(0, 320),
    source: "wikipedia",
  }));
}

/** Resolve with the first task that produces results; resolve null when all fail or come back empty. */
function firstWithResults(tasks) {
  return new Promise((resolve) => {
    let pending = tasks.length;
    if (!pending) return resolve(null);
    for (const task of tasks) {
      Promise.resolve()
        .then(task)
        .then((out) => {
          if (out && out.results && out.results.length) resolve(out);
        })
        .catch(() => {})
        .finally(() => {
          pending -= 1;
          if (pending === 0) resolve(null);
        });
    }
  });
}

async function keylessSearch(cleaned, count, attempts, wanted = "") {
  const tasks = [];
  if (!wanted || wanted === "duckduckgo") {
    tasks.push(async () => {
      try {
        const { text } = await fetchText("https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(cleaned), { timeoutMs: 7000 });
        const results = parseDuckDuckGoLite(text, count);
        if (!results.length) attempts.push("duckduckgo: no parsed results");
        return { source: "duckduckgo", results };
      } catch (error) {
        attempts.push("duckduckgo: " + (error?.message || "failed"));
        throw error;
      }
    });
  }
  if (!wanted || wanted === "bing") {
    tasks.push(async () => {
      try {
        // No setlang/cc: Bing's regional market edges have been returning unrelated results.
        const rss = "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(cleaned) +
          "&count=" + Math.min(count + 2, 20);
        const { text } = await fetchText(rss, { timeoutMs: 7000 });
        const results = parseBingRss(text, count);
        if (!results.length) attempts.push("bing: no parsed results");
        return { source: "bing", results };
      } catch (error) {
        attempts.push("bing: " + (error?.message || "failed"));
        throw error;
      }
    });
  }
  const raced = await firstWithResults(tasks);
  if (raced) return raced;
  if (!wanted || wanted === "google-news") {
    try {
      const results = await googleNewsSearch(cleaned, count);
      if (results.length) return { source: "google-news", results };
      attempts.push("google-news: no results");
    } catch (error) {
      attempts.push("google-news: " + (error?.message || "failed"));
    }
  }
  if (!wanted || wanted === "wikipedia") {
    try {
      const results = await wikipediaSearch(cleaned, count);
      if (results.length) return { source: "wikipedia", results };
      attempts.push("wikipedia: no results");
    } catch (error) {
      attempts.push("wikipedia: " + (error?.message || "failed"));
    }
  }
  return null;
}

export async function webSearch(query, { limit = 8, provider = null, ttlMs = SEARCH_TTL_MS } = {}) {
  const cleaned = String(query || "").trim().slice(0, 500);
  if (!cleaned) throw new Error("A search query is required.");
  const count = Math.max(1, Math.min(20, Number(limit) || 8));
  const wanted = provider ? String(provider).toLowerCase() : "";
  const cacheKey = cleaned.toLowerCase() + "|" + count + "|" + wanted;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return { ...cached, cached: true };

  const attempts = [];
  const configured = configuredSearchProviders().filter((item) => !wanted || item.id === wanted);
  for (const item of configured) {
    try {
      const results = await callSearchProvider(item.id, item.key, cleaned, count);
      if (results.length) {
        const answer = { query: cleaned, source: item.id, fetched_at: new Date().toISOString(), results };
        cacheSet(searchCache, cacheKey, answer, ttlMs);
        return answer;
      }
      attempts.push(item.id + ": no results");
    } catch (error) {
      attempts.push(item.id + ": " + (error?.message || "failed"));
    }
  }

  const keyless = await keylessSearch(cleaned, count, attempts, wanted);
  if (keyless) {
    const answer = { query: cleaned, source: keyless.source, fetched_at: new Date().toISOString(), results: keyless.results };
    cacheSet(searchCache, cacheKey, answer, ttlMs);
    return answer;
  }
  return { query: cleaned, source: "none", fetched_at: new Date().toISOString(), results: [], attempts };
}

export async function fetchWebPage(value, { maxChars = 14000, timeoutMs = 15000 } = {}) {
  const cacheKey = String(value) + "|" + maxChars;
  const cached = cacheGet(pageCache, cacheKey);
  if (cached) return { ...cached, cached: true };
  const result = await fetchPublicUrl(value, {
    maxBytes: 5 * 1024 * 1024,
    timeoutMs,
    headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5", "accept-language": "en-GB,en;q=0.9" },
    protocols: ["https:", "http:"],
  });
  const mime = String(result.mime || "").toLowerCase();
  const finalUrl = result.url;
  let page;
  if (mime.includes("json")) {
    let pretty = result.buffer.toString("utf8");
    try { pretty = JSON.stringify(JSON.parse(pretty), null, 2); } catch {}
    page = {
      url: finalUrl,
      title: new URL(finalUrl).pathname,
      description: "",
      text: pretty.slice(0, maxChars),
      links: [],
      truncated: pretty.length > maxChars,
      content_type: mime,
      fetched_at: new Date().toISOString(),
    };
  } else {
    if (!mime.includes("html") && !mime.includes("xml") && !mime.includes("text")) {
      throw new Error("That URL is " + (mime || "not a web page") + ", not readable text.");
    }
    const html = result.buffer.toString("utf8");
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const descriptionMatch = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i.exec(html) ||
      /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i.exec(html);
    const text = htmlToText(html);
    const links = [];
    const linkRegex = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let linkMatch;
    while ((linkMatch = linkRegex.exec(html)) && links.length < 40) {
      let href = entities(linkMatch[1]);
      if (!href || href.startsWith("mailto:") || href.startsWith("javascript:")) continue;
      try { href = new URL(href, finalUrl).toString(); } catch { continue; }
      const label = stripTags(linkMatch[2]);
      if (!label || label.length < 2) continue;
      links.push({ title: label.slice(0, 120), url: href });
    }
    page = {
      url: finalUrl,
      title: titleMatch ? stripTags(titleMatch[1]) : new URL(finalUrl).hostname,
      description: descriptionMatch ? entities(descriptionMatch[1]) : "",
      text: text.slice(0, maxChars),
      links,
      truncated: text.length > maxChars,
      content_type: mime,
      fetched_at: new Date().toISOString(),
    };
  }
  cacheSet(pageCache, cacheKey, page, PAGE_TTL_MS);
  return page;
}

/** Format search results and page extracts as evidence for the model. */
export function webEvidence({ search, pages = [], maxChars = 6000 }) {
  const lines = [];
  lines.push("Live web evidence, retrieved " + new Date().toISOString() + ".");
  if (search?.query) lines.push('Search query: "' + search.query + '" via ' + search.source + ".");
  for (const [index, result] of (search?.results || []).entries()) {
    lines.push("\n[" + (index + 1) + "] " + result.title + "\nURL: " + result.url + "\n" + (result.snippet || ""));
  }
  for (const page of pages) {
    lines.push("\n--- Page: " + page.title + " (" + page.url + ") ---\n" + String(page.text || "").slice(0, maxChars));
  }
  lines.push("\nCite the URL of any result you use. If the evidence does not answer the question, say so.");
  return lines.join("\n");
}

export async function webResearch(query, { limit = 6, read = 2, maxChars = 5000, deadlineMs = 0 } = {}) {
  const started = Date.now();
  const search = await webSearch(query, { limit });
  const pages = [];
  if (read > 0 && search.results.length) {
    const left = deadlineMs ? deadlineMs - (Date.now() - started) : 6000;
    if (!deadlineMs || left > 400) {
      const pageTimeout = Math.max(1500, Math.min(8000, deadlineMs ? left : 8000));
      // Try one spare candidate in parallel so a blocked or oversized top hit
      // does not leave the answer without a page.
      const candidates = search.results.slice(0, Math.max(2, read));
      const tasks = candidates.map((result) =>
        fetchWebPage(result.url, { maxChars, timeoutMs: pageTimeout }).catch(() => null)
      );
      for (const page of await Promise.all(tasks)) {
        if (page && pages.length < read) pages.push(page);
      }
    }
  }
  return { search, pages };
}

/** Extract absolute http(s) URLs from a message. */
export function extractUrls(text) {
  const found = String(text || "").match(/https?:\/\/[^\s<>"'`)\]]+/gi) || [];
  return [...new Set(found.map((url) => url.replace(/[.,;:!?]+$/, "")))].slice(0, 3);
}

/** True when a message is likely to need current, live information. Conservative on purpose. */
export function needsWebLookup(text) {
  const t = String(text || "").trim().toLowerCase();
  if (t.length < 8) return false;
  if (/https?:\/\/\S+/.test(t)) return true;
  if (/\b(search|google|look ?up|check online|on the web|browse|find online|links?|urls?|websites?|official site|homepage)\b/.test(t)) return true;
  if (/\b(latest|newest|today|tonight|yesterday|tomorrow|right now|currently|current|recent|recently|this (week|month|year)|news|headlines?|weather|forecast|price|prices|stock price|exchange rate|score|scores|who won|released?|launched?|updated?|version|as of)\b/.test(t)) return true;
  if (/\b20(2[5-9]|3\d)\b/.test(t)) return true;
  return false;
}

/** Turn a chat question into a tighter search query: drop leading question filler and trailing punctuation. */
export function queryFromMessage(text) {
  return String(text || "")
    .replace(/^\s*(?:hey|ok(?:ay)?|please)?\s*(?:can you |could you |would you )?(?:search(?: the web)?(?: for)?|look ?up|google|check online|find online|tell me(?: about)?|show me|give me|find(?: me)?|get(?: me)?|pull up|what(?:'s| is)|who(?:'s| is)|when (?:is|was|did)|where (?:is|are)|how (?:much|many) (?:is|are|does))\s+/i, "")
    .replace(/^(?:the\s+)?(?:official\s+)?(?:website|site|homepage|links?|urls?)(?:\s+(?:for|to|of|about))?\s+/i, "")
    .replace(/^the\s+/i, "")
    .replace(/\s+/g, " ")
    .replace(/[?!.]+$/g, "")
    .trim()
    .slice(0, 300);
}

/**
 * Pull up links. Given a URL, return the links found on that page; given a
 * query, return the search results as ready-to-click links. Optionally read
 * the top results too, so callers get deeper links as well.
 */
export async function webLinks({ query = "", url = "", limit = 8, deep = false } = {}) {
  const count = Math.max(1, Math.min(20, Number(limit) || 8));
  const targetUrl = String(url || "").trim();
  if (targetUrl) {
    const page = await fetchWebPage(targetUrl, { maxChars: 2000 });
    const links = (page.links || []).slice(0, count).map((link) => ({ title: link.title, url: link.url, source: "page" }));
    return { object: "ocean.web.links", query: page.title, url: page.url, source: "page", fetched_at: new Date().toISOString(), links };
  }
  const q = String(query || "").trim();
  if (!q) throw new Error("A query or url is required.");
  const search = await webSearch(q, { limit: count });
  const links = search.results.slice(0, count).map((result) => ({
    title: result.title, url: result.url, snippet: result.snippet || "", source: result.source || search.source,
  }));
  if (deep && links.length) {
    const extra = await Promise.all(
      links.slice(0, 2).map((link) => fetchWebPage(link.url, { maxChars: 1200 }).then((page) => page.links || []).catch(() => []))
    );
    const seen = new Set(links.map((link) => link.url));
    for (const group of extra) {
      for (const link of group) {
        if (links.length >= count + 8 || seen.has(link.url)) continue;
        seen.add(link.url);
        links.push({ title: link.title, url: link.url, snippet: "", source: "page" });
      }
    }
  }
  return { object: "ocean.web.links", query: search.query || q, source: search.source, fetched_at: search.fetched_at || new Date().toISOString(), links };
}

/**
 * One call for chat's automatic web mode: read a URL the user pasted, or search
 * and read the top page, all inside a deadline. Returns null when nothing
 * usable came back or the deadline passed.
 */
export async function autoWebLookup(message, { deadlineMs = 7000, limit = 5, maxChars = 3000 } = {}) {
  const raw = String(message || "").trim().slice(0, 500);
  if (!raw) return null;
  const query = queryFromMessage(raw) || raw;
  const work = (async () => {
    const urls = extractUrls(raw);
    if (urls.length) {
      const pages = [];
      for (const url of urls.slice(0, 1)) {
        try {
          pages.push(await fetchWebPage(url, { maxChars, timeoutMs: Math.min(5000, deadlineMs) }));
        } catch {}
      }
      if (pages.length) {
        return {
          query,
          search: {
            query,
            source: "url",
            fetched_at: new Date().toISOString(),
            results: pages.map((page) => ({ title: page.title, url: page.url, snippet: page.description || "" })),
          },
          pages,
        };
      }
    }
    return webResearch(query, { limit, read: 1, maxChars, deadlineMs });
  })().catch(() => null);
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs + 500); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
