import { fetchPublicUrl } from "./safe-fetch.mjs";

/**
 * OCEAN's window on the web.
 *
 * Search is keyless: Bing's HTML result page first, DuckDuckGo Lite second and
 * the Wikipedia API as a last resort. Every page fetch goes through
 * fetchPublicUrl, so loopback, private networks and redirects into them are
 * refused before a byte is read.
 */

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MAX_SEARCH_BYTES = 3 * 1024 * 1024;

export const WEB_SYSTEM = [
  "You have live web results in this conversation, retrieved just now. Use them as evidence.",
  "Cite the exact URL for any fact you take from a result, in the form [title](url), and never invent a URL or a fact a result does not state.",
  "If the results disagree, say so and prefer the primary source. If they do not answer the question, say that and answer from your own knowledge, clearly marked as such.",
  "Today's date is in the evidence block. Treat anything older than your training data as potentially out of date and rely on the fetched page.",
].join("\n");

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

export function htmlToText(html) {
  let text = String(html || "");
  text = text.replace(/<script[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");
  text = text.replace(/<svg[\s\S]*?<\/svg>/gi, " ");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<\/(p|div|section|article|header|footer|li|tr|h[1-6]|blockquote|pre|table)>/gi, "\n");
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

async function fetchText(url, { timeoutMs = 12000, maxBytes = MAX_SEARCH_BYTES, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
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
  } finally {
    clearTimeout(timer);
  }
}

async function googleNewsSearch(query, limit) {
  const url = "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "&hl=en-GB&gl=GB&ceid=GB:en";
  const { text } = await fetchText(url, { timeoutMs: 10000 });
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
  const { text } = await fetchText(url, { timeoutMs: 8000 });
  const payload = JSON.parse(text);
  const hits = payload?.query?.search || [];
  return hits.map((hit) => ({
    title: hit.title,
    url: "https://en.wikipedia.org/wiki/" + encodeURIComponent(String(hit.title).replace(/ /g, "_")),
    snippet: stripTags(hit.snippet || "").slice(0, 320),
    source: "wikipedia",
  }));
}

export async function webSearch(query, { limit = 8 } = {}) {
  const cleaned = String(query || "").trim().slice(0, 500);
  if (!cleaned) throw new Error("A search query is required.");
  const count = Math.max(1, Math.min(20, Number(limit) || 8));
  const attempts = [];
  try {
    const { text } = await fetchText("https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(cleaned));
    const results = parseDuckDuckGoLite(text, count);
    if (results.length) return { query: cleaned, source: "duckduckgo", fetched_at: new Date().toISOString(), results };
    attempts.push("duckduckgo: no parsed results");
  } catch (error) {
    attempts.push("duckduckgo: " + (error?.message || "failed"));
  }
  try {
    const { text } = await fetchText("https://www.bing.com/search?q=" + encodeURIComponent(cleaned) + "&setlang=en-GB&cc=GB");
    const results = parseBing(text, count);
    if (results.length) return { query: cleaned, source: "bing", fetched_at: new Date().toISOString(), results };
    attempts.push("bing: no parsed results");
  } catch (error) {
    attempts.push("bing: " + (error?.message || "failed"));
  }
  try {
    const results = await googleNewsSearch(cleaned, count);
    if (results.length) return { query: cleaned, source: "google-news", fetched_at: new Date().toISOString(), results };
    attempts.push("google-news: no results");
  } catch (error) {
    attempts.push("google-news: " + (error?.message || "failed"));
  }
  try {
    const results = await wikipediaSearch(cleaned, count);
    if (results.length) return { query: cleaned, source: "wikipedia", fetched_at: new Date().toISOString(), results };
    attempts.push("wikipedia: no results");
  } catch (error) {
    attempts.push("wikipedia: " + (error?.message || "failed"));
  }
  return { query: cleaned, source: "none", fetched_at: new Date().toISOString(), results: [], attempts };
}

export async function fetchWebPage(value, { maxChars = 14000 } = {}) {
  const result = await fetchPublicUrl(value, {
    maxBytes: 5 * 1024 * 1024,
    timeoutMs: 15000,
    headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5", "accept-language": "en-GB,en;q=0.9" },
    protocols: ["https:", "http:"],
  });
  const mime = String(result.mime || "").toLowerCase();
  const finalUrl = result.url;
  if (mime.includes("json")) {
    let pretty = result.buffer.toString("utf8");
    try { pretty = JSON.stringify(JSON.parse(pretty), null, 2); } catch {}
    return {
      url: finalUrl,
      title: new URL(finalUrl).pathname,
      description: "",
      text: pretty.slice(0, maxChars),
      links: [],
      truncated: pretty.length > maxChars,
      content_type: mime,
      fetched_at: new Date().toISOString(),
    };
  }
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
  return {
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

export async function webResearch(query, { limit = 6, read = 2, maxChars = 5000 } = {}) {
  const search = await webSearch(query, { limit });
  const pages = [];
  for (const result of search.results.slice(0, Math.max(0, read))) {
    try {
      pages.push(await fetchWebPage(result.url, { maxChars }));
    } catch {
      // A page that will not load should not lose the search results.
    }
  }
  return { search, pages };
}
