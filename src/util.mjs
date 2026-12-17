import crypto from "node:crypto";
import path from "node:path";
import { acceptedEncoding, compressed, isCompressible } from "./compress.mjs";

export class HttpError extends Error {
  constructor(status, message, { type = "invalid_request_error", code = null, param = null, expose = true } = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.type = type;
    this.code = code;
    this.param = param;
    this.expose = expose;
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function todayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Combine an optional caller signal with a timeout without manual timers.
 * Node 22 ships AbortSignal.timeout and AbortSignal.any natively.
 */
export function timeoutSignal(parent, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

export function isAbortError(error) {
  return error?.name === "AbortError" || error?.name === "TimeoutError";
}

export function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function uuid() {
  return crypto.randomUUID();
}

export function safeJson(raw, fallback = null) {
  if (typeof raw !== "string") return raw ?? fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function parseBool(value, fallback = false) {
  if (value == null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  const s = String(value).toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return fallback;
}

export function deepMerge(base, patch) {
  if (Array.isArray(patch)) return patch.slice();
  if (!patch || typeof patch !== "object") return patch;
  const out = { ...(base && typeof base === "object" ? base : {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function redactSecret(value) {
  if (!value) return "";
  const s = String(value);
  if (s.length <= 10) return "***";
  return s.slice(0, 6) + "..." + s.slice(-4);
}

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(String(text).length / 4));
}

export function log(level, message, fields = {}) {
  const time = new Date().toISOString();
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    parts.push(k + "=" + (typeof v === "object" ? JSON.stringify(v) : String(v)));
  }
  const line = `[${time}] ${level} ${message}${parts.length ? " " + parts.join(" ") : ""}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function sendJson(res, status, body, headers = {}) {
  if (res.headersSent) return;
  const payload = Buffer.from(JSON.stringify(body));
  const contentType = headers["content-type"] || "application/json; charset=utf-8";
  const outgoing = {
    "content-type": contentType,
    "cache-control": "no-store",
    ...headers,
  };
  const encoding = status !== 204 && isCompressible(contentType) ? acceptedEncoding(res.req) : null;
  const packed = encoding ? compressed(payload, encoding) : null;
  if (packed) {
    outgoing["content-encoding"] = encoding;
    outgoing["content-length"] = packed.length;
    outgoing.vary = "Accept-Encoding";
    res.writeHead(status, outgoing);
    res.end(packed);
    return;
  }
  outgoing["content-length"] = payload.length;
  res.writeHead(status, outgoing);
  res.end(payload);
}

export function sendError(res, error, requestId) {
  const status = error instanceof HttpError ? error.status : 500;
  const type = error instanceof HttpError ? error.type : "server_error";
  const code = error instanceof HttpError ? error.code : "internal_error";
  const message = error instanceof HttpError && error.expose ? error.message : "Internal server error";
  const payload = {
    message,
    type,
    code,
    param: error instanceof HttpError ? error.param : null,
    request_id: requestId,
  };
  if (error && Array.isArray(error.attempts) && error.attempts.length) payload.attempts = error.attempts;
  if (error?.retryAfterS) {
    payload.retry_after_s = Math.round(error.retryAfterS);
    payload.retry_after = new Date(Date.now() + error.retryAfterS * 1000).toISOString();
  }
  sendJson(res, status, { error: payload }, requestId ? { "x-request-id": requestId } : {});
}

export function sseWrite(res, data) {
  if (res.writableEnded) return;
  res.write("data: " + (typeof data === "string" ? data : JSON.stringify(data)) + "\n\n");
}

export function sseComment(res, text) {
  if (res.writableEnded) return;
  res.write(": " + text + "\n\n");
}

export async function* parseSse(readable) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of readable) {
    buffer += decoder.decode(chunk, { stream: true });
    buffer = buffer.replace(/\r\n/g, "\n");
    let index;
    while ((index = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const event = parseSseEvent(raw);
      if (event) yield event;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    const event = parseSseEvent(buffer);
    if (event) yield event;
  }
}

function parseSseEvent(raw) {
  const lines = raw.split("\n");
  let event = "message";
  const data = [];
  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  if (!data.length) return null;
  return { event, data: data.join("\n") };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mid": "audio/midi",
  ".midi": "audio/midi",
  ".woff2": "font/woff2",
};

export function mimeFor(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

export function joinUrl(base, pathname) {
  return base.replace(/\/+$/, "") + pathname;
}

export function normalizeIp(value) {
  return String(value || "").replace(/^::ffff:/, "");
}
