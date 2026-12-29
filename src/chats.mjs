/**
 * Saved chats — the console's conversation library.
 *
 * Stored per API key in data/chats/<keyId>.json as { version, chats: [...] }.
 * A chat keeps the messages exactly as the console renders them (role,
 * content, attachments, thought steps, links, feedback), trimmed to safe
 * limits, plus a title, a preview, a pin flag and its surface (playground or
 * talk) so both chat pages can share one library.
 */
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { HttpError } from "./util.mjs";

export const MAX_CHATS_PER_KEY = 200;
export const MAX_CHAT_MESSAGES = 500;
export const MAX_MESSAGE_CHARS = 120000;
export const MAX_CHAT_CHARS = 1500000;
export const MAX_TITLE_CHARS = 90;
export const MAX_REASONING_CHARS = 20000;

const ROLES = new Set(["user", "assistant", "tool", "system"]);

function cleanText(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function cleanChatTitle(value) {
  return cleanText(value, MAX_TITLE_CHARS);
}

/** Derive a chat title from the first user message. */
export function autoTitle(messages, max = 64) {
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || message.role !== "user" || typeof message.content !== "string") continue;
    const text = message.content
      .replace(/```[\s\S]*?```/g, " code ")
      .replace(/[#*_`>\[\]()!|~]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
  }
  return "New chat";
}

export function previewOf(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
    if (typeof message.content !== "string" || !message.content.trim()) continue;
    const text = message.content
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " [media] ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[#*`>_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) return text.slice(0, 140);
  }
  return "";
}

function cleanAttachment(item) {
  if (!item || typeof item !== "object") return null;
  const clean = {
    name: cleanText(item.name || item.filename || "file", 120) || "file",
    mime: cleanText(item.mime || item.mime_type || "", 80),
    size: Math.max(0, Number(item.size ?? item.bytes) || 0),
  };
  if (item.id) clean.id = String(item.id).slice(0, 80);
  if (item.kind) clean.kind = String(item.kind).slice(0, 20);
  if (item.url) clean.url = String(item.url).slice(0, 1200);
  if (item.duration_seconds != null) clean.duration_seconds = Math.max(0, Number(item.duration_seconds) || 0);
  return clean;
}

function sanitizeIntellect(value) {
  if (!value || typeof value !== "object") return undefined;
  const out = {};
  if (value.mode) out.mode = String(value.mode).slice(0, 24);
  if (value.requested) out.requested = String(value.requested).slice(0, 24);
  if (value.fallback) out.fallback = true;
  return Object.keys(out).length ? out : undefined;
}

function sanitizeUsage(value) {
  if (!value || typeof value !== "object") return undefined;
  const out = {
    prompt_tokens: Number(value.prompt_tokens) || 0,
    completion_tokens: Number(value.completion_tokens) || 0,
    total_tokens: Number(value.total_tokens) || 0,
  };
  return out;
}

export function sanitizeMessage(raw) {
  if (!raw || typeof raw !== "object" || !ROLES.has(raw.role)) return null;
  const out = { role: raw.role };
  if (raw.content != null) out.content = String(raw.content).slice(0, MAX_MESSAGE_CHARS);
  if (typeof raw.ts === "number" && Number.isFinite(raw.ts)) out.ts = raw.ts;
  if (typeof raw.latency === "number" && Number.isFinite(raw.latency)) out.latency = Math.max(0, Math.round(raw.latency));
  if (raw.feedback === "up" || raw.feedback === "down") out.feedback = raw.feedback;
  for (const [key, max] of [["model", 120], ["web", 120], ["prompt", 4000], ["requestId", 80], ["reasoning", MAX_REASONING_CHARS], ["name", 80], ["tool_call_id", 80]]) {
    if (typeof raw[key] === "string" && raw[key]) out[key] = raw[key].slice(0, max);
  }
  if (Array.isArray(raw.attachments)) out.attachments = raw.attachments.slice(0, 10).map(cleanAttachment).filter(Boolean);
  const intellect = sanitizeIntellect(raw.intellect);
  if (intellect) out.intellect = intellect;
  const usage = sanitizeUsage(raw.usage);
  if (usage) out.usage = usage;
  if (Array.isArray(raw.reasoningSteps)) {
    out.reasoningSteps = raw.reasoningSteps.slice(-30).map((step) => {
      const item = { name: cleanText(step?.name || step?.phase || "step", 48) || "step" };
      if (step?.verdict) item.verdict = cleanText(step.verdict, 60);
      if (step?.ms) item.ms = Math.max(0, Math.round(Number(step.ms) || 0));
      if (step?.skipped) item.skipped = true;
      if (step?.error) item.error = cleanText(step.error, 200);
      return item;
    });
  }
  if (Array.isArray(raw.webLinks)) {
    out.webLinks = raw.webLinks
      .slice(0, 24)
      .map((link) => ({ title: cleanText(link?.title, 160), url: String(link?.url || "").slice(0, 1000) }))
      .filter((link) => /^https?:\/\//i.test(link.url));
  }
  if (Array.isArray(raw.tool_calls)) {
    out.tool_calls = raw.tool_calls.slice(0, 12).map((call) => ({
      id: String(call?.id || "").slice(0, 80),
      type: "function",
      function: {
        name: cleanText(call?.function?.name, 80),
        arguments: String(call?.function?.arguments || "").slice(0, 4000),
      },
    }));
  }
  return out;
}

export function sanitizeMessages(list) {
  const out = [];
  let total = 0;
  const incoming = Array.isArray(list) ? list.slice(-MAX_CHAT_MESSAGES) : [];
  for (const raw of incoming) {
    const message = sanitizeMessage(raw);
    if (!message) continue;
    total += (message.content?.length || 0) + (message.reasoning?.length || 0);
    if (total > MAX_CHAT_CHARS) break;
    out.push(message);
  }
  return out;
}

export function chatSummary(chat) {
  return {
    id: chat.id,
    object: "ocean.chat.summary",
    title: chat.title,
    preview: chat.preview || "",
    message_count: Array.isArray(chat.messages) ? chat.messages.length : 0,
    created_at: chat.created_at,
    updated_at: chat.updated_at,
    pinned: Boolean(chat.pinned),
    model: chat.model || null,
    surface: chat.surface || "playground",
  };
}

export function publicChat(chat) {
  return { ...chatSummary(chat), object: "ocean.chat", messages: chat.messages || [] };
}

function nowIso() {
  return new Date().toISOString();
}

export class ChatStore {
  constructor(dir) {
    this.dir = dir;
    this.cache = new Map();
    this.writes = new Map();
  }

  async init() {
    await fsp.mkdir(this.dir, { recursive: true, mode: 0o700 });
    return this;
  }

  fileFor(ownerId) {
    const safe = String(ownerId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "unknown";
    return path.join(this.dir, safe + ".json");
  }

  async load(ownerId) {
    if (this.cache.has(ownerId)) return this.cache.get(ownerId);
    let chats = [];
    try {
      const parsed = JSON.parse(await fsp.readFile(this.fileFor(ownerId), "utf8"));
      if (Array.isArray(parsed?.chats)) {
        chats = parsed.chats.filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.messages));
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    this.cache.set(ownerId, chats);
    return chats;
  }

  async persist(ownerId) {
    const file = this.fileFor(ownerId);
    const payload = JSON.stringify({ version: 1, chats: this.cache.get(ownerId) || [] });
    const run = async () => {
      await fsp.mkdir(this.dir, { recursive: true, mode: 0o700 });
      const temp = file + "." + process.pid + "." + Date.now() + ".tmp";
      await fsp.writeFile(temp, payload, { mode: 0o600 });
      await fsp.rename(temp, file);
    };
    const previous = this.writes.get(ownerId) || Promise.resolve();
    const next = previous.catch(() => {}).then(run);
    this.writes.set(ownerId, next);
    try {
      await next;
    } catch (error) {
      console.error("chat store write failed", error.message);
      throw new HttpError(500, "The chat could not be saved to disk.", { code: "chat_write_failed" });
    }
  }

  sorted(list) {
    return list.slice().sort((a, b) => {
      const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pin) return pin;
      const updated = String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
      return updated || String(b.id).localeCompare(String(a.id));
    });
  }

  async list(ownerId, { q = "", limit = 50, surface = "" } = {}) {
    let list = await this.load(ownerId);
    if (surface) list = list.filter((chat) => (chat.surface || "playground") === surface);
    const needle = String(q || "").trim().toLowerCase().slice(0, 120);
    if (needle) {
      const words = needle.split(/\s+/).filter(Boolean);
      list = list.filter((chat) => {
        const haystack = [
          chat.title || "",
          chat.preview || "",
          ...chat.messages.slice(-80).map((message) => (typeof message.content === "string" ? message.content : "")),
        ].join("\n").toLowerCase();
        return words.every((word) => haystack.includes(word));
      });
    }
    const capped = Math.max(1, Math.min(200, Number(limit) || 50));
    return this.sorted(list).slice(0, capped).map(chatSummary);
  }

  async get(ownerId, id) {
    const list = await this.load(ownerId);
    return list.find((chat) => chat.id === id) || null;
  }

  async create(ownerId, input = {}) {
    const list = await this.load(ownerId);
    const messages = sanitizeMessages(input.messages);
    const now = nowIso();
    const chat = {
      id: "chat_" + crypto.randomBytes(5).toString("hex"),
      title: cleanChatTitle(input.title) || autoTitle(messages),
      preview: previewOf(messages),
      messages,
      model: cleanChatTitle(input.model) || null,
      surface: cleanChatTitle(input.surface).slice(0, 24) || "playground",
      pinned: Boolean(input.pinned),
      created_at: now,
      updated_at: now,
    };
    list.push(chat);
    const overflow = list.length - MAX_CHATS_PER_KEY;
    if (overflow > 0) {
      const victims = new Set(
        list
          .filter((item) => !item.pinned && item.id !== chat.id)
          .sort((a, b) => String(a.updated_at || "").localeCompare(String(b.updated_at || "")))
          .slice(0, overflow)
          .map((item) => item.id)
      );
      if (victims.size) this.cache.set(ownerId, list.filter((item) => !victims.has(item.id)));
    }
    await this.persist(ownerId);
    return chat;
  }

  async update(ownerId, id, patch = {}) {
    const list = await this.load(ownerId);
    const chat = list.find((item) => item.id === id);
    if (!chat) return null;
    const requestedTitle = patch.title !== undefined ? cleanChatTitle(patch.title) : undefined;
    if (requestedTitle) chat.title = requestedTitle;
    if (typeof patch.pinned === "boolean") chat.pinned = patch.pinned;
    if (patch.model !== undefined) chat.model = cleanChatTitle(patch.model) || null;
    if (Array.isArray(patch.messages)) {
      chat.messages = sanitizeMessages(patch.messages);
      chat.preview = previewOf(chat.messages);
      if (!requestedTitle && (!chat.title || chat.title === "New chat")) chat.title = autoTitle(chat.messages);
    }
    chat.updated_at = nowIso();
    await this.persist(ownerId);
    return chat;
  }

  async remove(ownerId, id) {
    const list = await this.load(ownerId);
    const index = list.findIndex((chat) => chat.id === id);
    if (index === -1) return false;
    list.splice(index, 1);
    await this.persist(ownerId);
    return true;
  }
}
