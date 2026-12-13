import crypto from "node:crypto";
import { JsonStore } from "./store.mjs";
import { randomToken, sha256 } from "./util.mjs";

const DAY_MS = 86400000;

// Access links. A link carries a random token in the URL; only its hash is
// stored. Each session is tied to an API key, so it inherits that key's role
// and limits, and it dies when the key is revoked.
export class SessionStore {
  constructor(file) {
    this.file = file;
    this.store = new JsonStore(file, { version: 1, sessions: [] });
    this.byHash = new Map();
    this.byId = new Map();
    this._touchTimer = null;
  }

  async init() {
    await this.store.load();
    if (!Array.isArray(this.store.data.sessions)) this.store.data.sessions = [];
    this._rebuild();
    await this.store.flush();
    return this;
  }

  _rebuild() {
    this.byHash.clear();
    this.byId.clear();
    for (const record of this.store.data.sessions) {
      this.byId.set(record.id, record);
      if (!record.revokedAt) this.byHash.set(record.hash, record);
    }
  }

  create({ keyId, name = "Access link", days = 30 } = {}) {
    const plaintext = "ses_" + randomToken(32);
    const now = Date.now();
    const window = Math.max(1, Math.min(365, Number(days) || 30));
    const record = {
      id: "ses_" + crypto.randomBytes(4).toString("hex"),
      keyId: String(keyId || ""),
      name: String(name || "Access link").slice(0, 60),
      prefix: plaintext.slice(0, 12) + "...",
      hash: sha256(plaintext),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + window * DAY_MS).toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    };
    this.store.data.sessions.push(record);
    this._rebuild();
    this.store.save();
    return { plaintext, record: publicSession(record) };
  }

  verify(plaintext) {
    if (!plaintext || typeof plaintext !== "string") return { ok: false, reason: "invalid" };
    const record = this.byHash.get(sha256(plaintext.trim()));
    if (!record) return { ok: false, reason: "invalid" };
    if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) return { ok: false, reason: "expired" };
    return { ok: true, record };
  }

  touch(record) {
    record.lastUsedAt = new Date().toISOString();
    if (this._touchTimer) return;
    this._touchTimer = setTimeout(() => {
      this._touchTimer = null;
      this.store.save();
    }, 15000);
    if (this._touchTimer.unref) this._touchTimer.unref();
  }

  list() {
    return this.store.data.sessions.map(publicSession);
  }

  get(id) {
    return this.byId.get(id) || null;
  }

  revoke(id) {
    const record = this.byId.get(id);
    if (!record) return null;
    record.revokedAt = new Date().toISOString();
    this._rebuild();
    this.store.save();
    return publicSession(record);
  }

  async close() {
    await this.store.close();
  }
}

export function publicSession(record) {
  if (!record) return null;
  return {
    id: record.id,
    keyId: record.keyId,
    name: record.name,
    prefix: record.prefix,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    expiresAt: record.expiresAt,
    revokedAt: record.revokedAt,
    status: record.revokedAt
      ? "revoked"
      : record.expiresAt && Date.parse(record.expiresAt) <= Date.now()
        ? "expired"
        : "active",
  };
}
