import zlib from "node:zlib";
import crypto from "node:crypto";

/**
 * Response compression with a small LRU buffer cache.
 *
 * The console bundle is ~130 KB of JavaScript and the OpenAPI document is
 * similar, so compressing text responses is the single biggest transfer win
 * for a phone on a slow connection. Buffers are cached by content hash and
 * encoding so a hot asset is only compressed once.
 */

const CACHE_MAX_BYTES = 24 * 1024 * 1024;
const cache = new Map();
let cacheBytes = 0;

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|manifest\+json|xml|svg)|image\/svg)/i;

export function isCompressible(contentType) {
  return COMPRESSIBLE.test(String(contentType || ""));
}

export function acceptedEncoding(req) {
  const header = String(req?.headers?.["accept-encoding"] || "");
  if (!header) return null;
  const lower = header.toLowerCase();
  if (/\bbr\b/.test(lower)) return "br";
  if (/\bgzip\b/.test(lower)) return "gzip";
  return null;
}

function compressBuffer(input, encoding, level) {
  if (encoding === "br") {
    return zlib.brotliCompressSync(input, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: level ?? 5,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: input.length,
      },
    });
  }
  return zlib.gzipSync(input, { level: level ?? 6 });
}

export function compressed(input, encoding, level) {
  if (!encoding) return null;
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length < 512) return null;
  const key = crypto.createHash("sha1").update(buffer).digest("base64") + ":" + encoding + ":" + (level ?? "");
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const output = compressBuffer(buffer, encoding, level);
  if (output.length >= buffer.length) return null;
  if (output.length <= CACHE_MAX_BYTES) {
    cache.set(key, output);
    cacheBytes += output.length;
    while (cacheBytes > CACHE_MAX_BYTES && cache.size > 1) {
      const oldest = cache.keys().next().value;
      const dropped = cache.get(oldest);
      cache.delete(oldest);
      cacheBytes -= dropped.length;
    }
  }
  return output;
}

export function cacheStats() {
  return { entries: cache.size, bytes: cacheBytes, max_bytes: CACHE_MAX_BYTES };
}
