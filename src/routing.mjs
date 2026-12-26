import fs from "node:fs";
import path from "node:path";
import { log } from "./util.mjs";

/**
 * Ocean's learned router.
 *
 * Every provider attempt leaves a small latency and success sample. A healthy
 * route needs no model call to be preferred: once two providers can serve the
 * same model, the faster reliable one is tried first. Unknown routes keep the
 * caller's configured order until there is evidence.
 */

const ALPHA = 0.35;
const MAX_ROUTES = 200;
// A spent per-minute quota clears quickly; a model that is simply not in the
// key's tier ("limit: 0") stays out until the daily reset. Either way the
// router stops paying a round trip for a route that is known to be down.
const COOLDOWN_DEFAULT_MS = 60 * 1000;
const COOLDOWN_TIER_MS = 6 * 3600 * 1000;
const COOLDOWN_MAX_MS = 24 * 3600 * 1000;
// A 503 "high demand" usually clears within a minute; a timeout is the same
// kind of spike, rested a little longer so the next request is not wasted.
const COOLDOWN_BUSY_MS = 60 * 1000;
const COOLDOWN_TIMEOUT_MS = 2 * 60 * 1000;

export function cooldownMsFor(error) {
  if (!error) return 0;
  const status = Number(error.status || 0);
  const upstream = Number(error.upstreamStatus || 0);
  const code = String(error.code || "");
  const hinted = Number(error.retryAfterS) > 0 ? Number(error.retryAfterS) * 1000 : 0;
  const quota = status === 429 || upstream === 429 || code === "model_unavailable" || code === "provider_quota_exceeded";
  if (quota) {
    const floor = code === "model_unavailable" ? COOLDOWN_TIER_MS : COOLDOWN_DEFAULT_MS;
    return Math.min(COOLDOWN_MAX_MS, Math.max(COOLDOWN_DEFAULT_MS, hinted, floor));
  }
  if (upstream === 503 || status === 503 || code === "upstream_timeout") {
    const floor = code === "upstream_timeout" ? COOLDOWN_TIMEOUT_MS : COOLDOWN_BUSY_MS;
    return Math.min(COOLDOWN_MAX_MS, Math.max(floor, hinted));
  }
  return 0;
}

function round(value, places = 1) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

export class RouteLearner {
  constructor(dir, { alpha = ALPHA } = {}) {
    this.dir = dir;
    this.file = path.join(dir, "routes.json");
    this.alpha = alpha;
    this.routes = new Map();
  }

  static key(provider, model) {
    return provider + "|" + model;
  }

  async init() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const rows = Array.isArray(parsed?.routes) ? parsed.routes : [];
      for (const row of rows) {
        if (!row || !row.provider || !row.model) continue;
        this.routes.set(RouteLearner.key(row.provider, row.model), {
          provider: String(row.provider),
          model: String(row.model),
          latency_ms: Math.max(0, Number(row.latency_ms) || 0),
          success_rate: Math.max(0, Math.min(1, Number(row.success_rate) || 0)),
          calls: Math.max(0, Number(row.calls) || 0),
          failures: Math.max(0, Number(row.failures) || 0),
          cooldown_until: Math.max(0, Number(row.cooldown_until) || 0),
          cooldown_reason: row.cooldown_reason || null,
          updated_at: row.updated_at || null,
        });
      }
    } catch (error) {
      if (error.code !== "ENOENT") log("warn", "routes file is unreadable; starting fresh", { error: error.message });
    }
    return this;
  }

  _persist() {
    try {
      const temp = this.file + ".tmp";
      const rows = [...this.routes.values()].map((entry) => ({ ...entry, score: this._score(entry) }));
      fs.writeFileSync(temp, JSON.stringify({ version: 1, updated_at: new Date().toISOString(), routes: rows }, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch (error) {
      log("warn", "could not save route stats", { error: error.message });
    }
  }

  _score(entry) {
    if (!entry) return null;
    // A success is worth far more than milliseconds. Among healthy routes the
    // faster one wins; a failing route sinks below an unknown one immediately.
    return entry.success_rate * 100 - Math.min(entry.latency_ms, 60000) / 1000;
  }

  score(provider, model) {
    return this._score(this.routes.get(RouteLearner.key(provider, model)));
  }

  record(provider, model, { latencyMs = 0, ok = true, error = null } = {}) {
    if (!provider || !model) return null;
    const key = RouteLearner.key(provider, model);
    const latency = Math.max(0, Number(latencyMs) || 0);
    const fresh = !this.routes.has(key);
    const entry = this.routes.get(key) || {
      provider, model, latency_ms: latency, success_rate: ok ? 1 : 0, calls: 0, failures: 0,
      cooldown_until: 0, cooldown_reason: null,
    };
    const observed = ok ? 1 : 0;
    if (!fresh) {
      entry.success_rate = entry.success_rate * (1 - this.alpha) + observed * this.alpha;
      if (ok) entry.latency_ms = entry.latency_ms * (1 - this.alpha) + latency * this.alpha;
    }
    entry.calls += 1;
    if (!ok) {
      entry.failures += 1;
      entry.latency_ms = latency;
      const cooldown = cooldownMsFor(error);
      if (cooldown > 0) {
        entry.cooldown_until = Math.max(Number(entry.cooldown_until) || 0, Date.now() + cooldown);
        entry.cooldown_reason = error.code || "rate_limited";
      }
    } else {
      entry.cooldown_until = 0;
      entry.cooldown_reason = null;
    }
    entry.updated_at = new Date().toISOString();
    this.routes.set(key, entry);
    if (this.routes.size > MAX_ROUTES) {
      const oldest = [...this.routes.entries()].sort((a, b) => (a[1].updated_at || "").localeCompare(b[1].updated_at || ""))[0];
      if (oldest) this.routes.delete(oldest[0]);
    }
    this._persist();
    return entry;
  }

  coolingDown(provider, model, now = Date.now()) {
    const entry = this.routes.get(RouteLearner.key(provider, model));
    if (!entry || !entry.cooldown_until) return 0;
    const left = Number(entry.cooldown_until) - now;
    return left > 0 ? left : 0;
  }

  /**
   * Sort provider ids for one model. With no evidence the original order is
   * preserved exactly. A provider that is resting after a quota error goes
   * last; otherwise a known-good provider leads and a known-bad one falls
   * behind providers we have not tried yet.
   */
  order(providerIds, model) {
    const now = Date.now();
    return providerIds.slice().sort((a, b) => {
      const ca = this.coolingDown(a, model, now);
      const cb = this.coolingDown(b, model, now);
      if (ca > 0 || cb > 0) {
        if (ca === 0) return -1;
        if (cb === 0) return 1;
        return ca - cb;
      }
      const sa = this.score(a, model);
      const sb = this.score(b, model);
      if (sa == null && sb == null) return 0;
      if (sa == null) return sb >= 50 ? 1 : -1;
      if (sb == null) return sa >= 50 ? -1 : 1;
      return sb - sa;
    });
  }

  snapshot() {
    const routes = [...this.routes.values()]
      .map((entry) => ({ ...entry, score: round(this._score(entry) || 0) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
    return {
      learned: routes.length > 0,
      fastest: routes.find((entry) => entry.success_rate >= 0.5) || null,
      routes,
    };
  }
}
