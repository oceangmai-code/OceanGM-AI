import dns from "node:dns/promises";
import net from "node:net";

/**
 * A public-URL fetch for anything a caller supplies. It only speaks http(s),
 * refuses loopback and private network addresses (including names that resolve
 * to them), enforces a timeout and never buffers more than maxBytes.
 */

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15000;

function bareHost(hostname) {
  return String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

export function isPrivateAddress(address) {
  const value = String(address || "").trim();
  if (!value) return true;
  if (net.isIPv4(value)) {
    const parts = value.split(".").map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(value)) {
    const lower = value.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(lower)) return true;
    if (lower.startsWith("::ffff:")) return isPrivateAddress(lower.slice(7));
    return false;
  }
  return true;
}

function isPrivateName(hostname) {
  const host = bareHost(hostname);
  return host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host === "metadata.google.internal";
}

export async function assertPublicUrl(value, { protocols = ["https:"] } = {}) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    throw new Error("That is not a valid URL.");
  }
  if (!protocols.includes(parsed.protocol)) {
    throw new Error("Only " + protocols.map((item) => item.replace(":", "")).join(" or ") + " URLs are allowed.");
  }
  if (parsed.username || parsed.password) throw new Error("URLs with a username or password are not allowed.");
  const host = bareHost(parsed.hostname);
  if (!host) throw new Error("That URL has no host.");
  if (isPrivateName(host)) throw new Error("That URL points at a private address.");
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("That URL points at a private address.");
    return parsed;
  }
  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("That host could not be resolved.");
  }
  if (!addresses.length || addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error("That URL points at a private address.");
  }
  return parsed;
}

export async function fetchPublicUrl(value, { maxBytes = DEFAULT_MAX_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, protocols } = {}) {
  const parsed = await assertPublicUrl(value, { protocols });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  try {
    const response = await fetch(parsed, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        accept: "image/*,application/pdf,text/plain,*/*;q=0.6",
        "user-agent": "OceanAI/1.0 (+https://ocean.ai)",
        ...headers,
      },
    });
    if (!response.ok) {
      throw new Error("The server answered HTTP " + response.status + ".");
    }
    if (response.url) {
      try {
        await assertPublicUrl(response.url);
      } catch {
        throw new Error("That URL redirected to a private address.");
      }
    }
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > maxBytes) throw new Error("That file is larger than " + Math.round(maxBytes / 1024 / 1024) + " MB.");
    const chunks = [];
    let total = 0;
    if (response.body) {
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > maxBytes) {
          controller.abort();
          throw new Error("That file is larger than " + Math.round(maxBytes / 1024 / 1024) + " MB.");
        }
        chunks.push(Buffer.from(chunk));
      }
    } else {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > maxBytes) throw new Error("That file is larger than " + Math.round(maxBytes / 1024 / 1024) + " MB.");
      chunks.push(buffer);
    }
    return {
      buffer: Buffer.concat(chunks),
      mime: response.headers.get("content-type") || null,
      url: response.url || parsed.toString(),
    };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("That URL took too long to answer.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
