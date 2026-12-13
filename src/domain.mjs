import dns from "node:dns/promises";

// Render's apex A record. Subdomains use a CNAME to the service instead.
export const RENDER_APEX_IP = "216.24.57.1";

// GoDaddy's parking addresses. A zone sitting on these is registered but not
// pointed at a server.
export const PARKED_IPS = Object.freeze(["13.248.213.45", "76.223.67.189"]);

const PROVIDERS = [
  { pattern: /\.domaincontrol\.com$/i, name: "GoDaddy" },
  { pattern: /\.registrar-servers\.com$/i, name: "Namecheap" },
  { pattern: /\.cloudflare\.com$/i, name: "Cloudflare" },
  { pattern: /\.awsdns-/i, name: "AWS Route 53" },
  { pattern: /\.google\.com$/i, name: "Google Cloud DNS" },
];

function providerFor(nameservers) {
  for (const server of nameservers) {
    const hit = PROVIDERS.find((provider) => provider.pattern.test(server));
    if (hit) return hit.name;
  }
  return "unknown";
}

async function lookup(resolve, type, name) {
  try {
    return await resolve(type, name);
  } catch (error) {
    const code = error && error.code;
    if (code === "ENODATA" || code === "ENOTFOUND" || code === "ESERVFAIL" || code === "EREFUSED" || code === "ETIMEOUT") return [];
    throw error;
  }
}

function flattenTxt(records) {
  return (records || []).map((chunks) => (Array.isArray(chunks) ? chunks.join("") : String(chunks)));
}

async function probe(fetchImpl, url) {
  try {
    const response = await fetchImpl(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: { "user-agent": "OceanDomainCheck/1.0" },
    });
    const contentType = String(response.headers.get("content-type") || "");
    const body = contentType.includes("text/html") ? (await response.text()).slice(0, 65536) : "";
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body);
    return {
      status: response.status,
      location: response.headers.get("location") || "",
      title: title ? title[1].trim() : "",
      error: "",
    };
  } catch (error) {
    return { status: 0, location: "", title: "", error: error && error.message ? error.message : String(error) };
  }
}

export async function readZone(domain, options = {}) {
  const resolve = options.resolve || ((type, name) => dns.resolve(name, type));
  const fetchImpl = options.fetchImpl || fetch;
  const host = String(domain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (!host) throw new Error("A domain is required, for example: npm run domain -- oceangm.shop");

  const [nameservers, a, aaaa, wwwCname, wwwA, mx, txt, dmarc] = await Promise.all([
    lookup(resolve, "NS", host),
    lookup(resolve, "A", host),
    lookup(resolve, "AAAA", host),
    lookup(resolve, "CNAME", "www." + host),
    lookup(resolve, "A", "www." + host),
    lookup(resolve, "MX", host),
    lookup(resolve, "TXT", host),
    lookup(resolve, "TXT", "_dmarc." + host),
  ]);

  return {
    domain: host,
    nameservers: nameservers.map(String),
    a: a.map(String),
    aaaa: aaaa.map(String),
    www: { cname: wwwCname.map(String), a: wwwA.map(String) },
    mx: mx
      .map((record) => ({ exchange: String(record.exchange || ""), priority: Number(record.priority) || 0 }))
      .sort((left, right) => left.priority - right.priority),
    txt: flattenTxt(txt),
    dmarc: flattenTxt(dmarc),
    http: await probe(fetchImpl, "https://" + host + "/"),
  };
}

export function assessZone(zone) {
  const nameservers = zone.nameservers || [];
  const a = zone.a || [];
  const parked = a.length > 0 && a.every((ip) => PARKED_IPS.includes(ip));
  const onRender = a.includes(RENDER_APEX_IP);
  const hasMx = (zone.mx || []).length > 0;
  const hasSpf = (zone.txt || []).some((record) => /^v=spf1\b/i.test(record));
  const issues = [];
  if (!hasMx) issues.push("No MX record. Mail at this domain has nowhere to go.");
  if (!hasSpf) issues.push("No SPF record. Add v=spf1 include:_spf.google.com ~all if Google Workspace sends this domain's mail.");
  if (parked) issues.push("The A records point at GoDaddy parking, not a server.");

  let state = "unknown";
  if (!a.length) state = "unresolved";
  else if (parked) state = "parked";
  else if (onRender) state = "render";
  else if (zone.http && zone.http.status >= 200 && zone.http.status < 400) state = "serving";

  return {
    state,
    provider: providerFor(nameservers),
    parked,
    onRender,
    hasMx,
    hasSpf,
    issues,
  };
}
