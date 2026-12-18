import crypto from "node:crypto";

export class ResponseCache {
  constructor({ enabled = true, ttlSeconds = 300, maxEntries = 200 } = {}) {
    this.enabled = enabled;
    this.ttlMs = Math.max(0, ttlSeconds) * 1000;
    this.maxEntries = Math.max(1, maxEntries);
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  key(body, model) {
    const normalized = {
      model,
      messages: body.messages,
      tools: body.tools || null,
      tool_choice: body.tool_choice || null,
      response_format: body.response_format || null,
      temperature: body.temperature ?? null,
      top_p: body.top_p ?? null,
      max_tokens: body.max_tokens ?? body.max_completion_tokens ?? null,
      seed: body.seed ?? null,
      stop: body.stop ?? null,
      reasoning_effort: body.reasoning_effort ?? null,
      intellect: body.intellect ?? body.intelligence ?? body.mode ?? null,
      web: body.web || null,
      music: body.music === true ? true : null,
    };
    return crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
  }

  get(key) {
    if (!this.enabled) return null;
    const entry = this.map.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      this.misses += 1;
      return null;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    return structuredClone(entry.value);
  }

  set(key, value) {
    if (!this.enabled || this.ttlMs <= 0) return;
    if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value: structuredClone(value), expiresAt: Date.now() + this.ttlMs });
  }

  clear() {
    this.map.clear();
  }

  stats() {
    return {
      enabled: this.enabled,
      entries: this.map.size,
      max_entries: this.maxEntries,
      ttl_seconds: Math.round(this.ttlMs / 1000),
      hits: this.hits,
      misses: this.misses,
    };
  }
}
