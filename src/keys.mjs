import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { JsonStore } from "./store.mjs";
import { defaultRpm, normalizeRole, roleLabel } from "./roles.mjs";
import { log, randomToken, sha256 } from "./util.mjs";
import { normalizePlan, planLimits } from "./plans.mjs";

const DEFAULT_LIMITS = {
  rpm: 60,
  dailyRequests: null,
  dailyTokens: null,
  allowedModels: null,
};

export class KeyStore {
  constructor(file, { dataDir } = {}) {
    this.file = file;
    this.dataDir = dataDir || path.dirname(file);
    this.store = new JsonStore(file, { version: 1, keys: [] });
    this.byHash = new Map();
    this.byId = new Map();
    this._touchTimer = null;
  }

  async init() {
    await this.store.load();
    if (!Array.isArray(this.store.data.keys)) this.store.data.keys = [];
    this._rebuild();
    const active = this.store.data.keys.filter((k) => !k.revokedAt);
    const preset = String(process.env.OCEAN_ADMIN_KEY || "").trim();
    const presetUsable = preset.length >= 16;
    if (!active.length) {
      const { plaintext, record } = this.create({
        name: "Owner",
        role: "admin",
        limits: { ...DEFAULT_LIMITS, rpm: 240 },
        plaintext: presetUsable ? preset : undefined,
      });
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(this.dataDir, "ADMIN_KEY.txt"), plaintext + "\n", { mode: 0o600 });
      log("info", "first admin key created", { file: path.join(this.dataDir, "ADMIN_KEY.txt"), prefix: record.prefix });
    } else if (presetUsable && !active.some((k) => k.hash === sha256(preset))) {
      // The disk already holds a key (for example the one generated on first boot),
      // but OCEAN_ADMIN_KEY names a different owner key. Mint it so a redeploy with
      // the env var set always lets that key in, instead of silently ignoring it.
      const { record } = this.create({
        name: "Owner",
        role: "admin",
        limits: { ...DEFAULT_LIMITS, rpm: 240 },
        plaintext: preset,
      });
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(this.dataDir, "ADMIN_KEY.txt"), preset + "\n", { mode: 0o600 });
      log("info", "owner key synced from OCEAN_ADMIN_KEY", { prefix: record.prefix });
    }
    await this.store.flush();
    return this;
  }

  _rebuild() {
    this.byHash.clear();
    this.byId.clear();
    for (const record of this.store.data.keys) {
      this.byId.set(record.id, record);
      if (!record.revokedAt) this.byHash.set(record.hash, record);
    }
  }

  create({ name = "Untitled key", role = "member", limits = {}, plan = null, plaintext: requestedPlaintext = null } = {}) {
    const plaintext = requestedPlaintext || "ocn_live_" + randomToken(24);
    const cleanPlan = normalizePlan(plan);
    const effectiveLimits = cleanPlan ? { ...(planLimits(cleanPlan) || {}), ...(limits || {}) } : (limits || {});
    const record = {
      id: "key_" + crypto.randomBytes(4).toString("hex"),
      name: String(name || "Untitled key").slice(0, 60),
      prefix: plaintext.slice(0, 15) + "...",
      hash: sha256(plaintext),
      role: normalizeRole(role),
      plan: cleanPlan,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      limits: {
        rpm: clampInt(effectiveLimits.rpm, 1, 6000, defaultRpm(role)),
        dailyRequests: clampIntOrNull(effectiveLimits.dailyRequests, 0, 1000000),
        dailyTokens: clampIntOrNull(effectiveLimits.dailyTokens, 0, 1000000000),
        allowedModels: normalizeModels(effectiveLimits.allowedModels),
      },
    };
    this.store.data.keys.push(record);
    this._rebuild();
    this.store.save();
    return { plaintext, record: publicKey(record) };
  }

  verify(plaintext) {
    if (!plaintext || typeof plaintext !== "string") return { ok: false, reason: "invalid" };
    const record = this.byHash.get(sha256(plaintext.trim()));
    if (!record) {
      const any = this.store.data.keys.find((k) => k.revokedAt && k.hash === sha256(plaintext.trim()));
      return { ok: false, reason: any ? "revoked" : "invalid" };
    }
    if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) {
      return { ok: false, reason: "expired" };
    }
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
    return this.store.data.keys.map(publicKey);
  }

  get(id) {
    return this.byId.get(id) || null;
  }

  update(id, patch = {}) {
    const record = this.byId.get(id);
    if (!record) return null;
    if (patch.name != null) record.name = String(patch.name).slice(0, 60);
    if (patch.role != null) record.role = normalizeRole(patch.role);
    if (patch.expiresAt !== undefined) record.expiresAt = patch.expiresAt || null;
    if (patch.plan !== undefined) {
      record.plan = normalizePlan(patch.plan);
      const preset = planLimits(record.plan);
      if (preset && !(patch.limits && typeof patch.limits === "object")) record.limits = { ...record.limits, ...preset };
    }
    if (patch.limits && typeof patch.limits === "object") {
      if (patch.limits.rpm != null) record.limits.rpm = clampInt(patch.limits.rpm, 1, 6000, record.limits.rpm);
      if (patch.limits.dailyRequests !== undefined) record.limits.dailyRequests = clampIntOrNull(patch.limits.dailyRequests, 0, 1000000);
      if (patch.limits.dailyTokens !== undefined) record.limits.dailyTokens = clampIntOrNull(patch.limits.dailyTokens, 0, 1000000000);
      if (patch.limits.allowedModels !== undefined) record.limits.allowedModels = normalizeModels(patch.limits.allowedModels);
    }
    this.store.save();
    return publicKey(record);
  }

  revoke(id) {
    const record = this.byId.get(id);
    if (!record) return null;
    record.revokedAt = new Date().toISOString();
    this._rebuild();
    this.store.save();
    return publicKey(record);
  }

  async close() {
    await this.store.close();
  }
}

export function publicKey(record) {
  if (!record) return null;
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    role: record.role,
    roleLabel: roleLabel(record.role),
    plan: record.plan || null,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    expiresAt: record.expiresAt,
    revokedAt: record.revokedAt,
    status: record.revokedAt ? "revoked" : record.expiresAt && Date.parse(record.expiresAt) <= Date.now() ? "expired" : "active",
    limits: record.limits,
  };
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function clampIntOrNull(value, min, max) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function normalizeModels(models) {
  if (!Array.isArray(models)) return null;
  const clean = models.map((m) => String(m || "").trim()).filter(Boolean);
  return clean.length ? clean.slice(0, 100) : null;
}
