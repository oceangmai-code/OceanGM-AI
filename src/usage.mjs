import fs from "node:fs";
import path from "node:path";
import { appendJsonLine, readTail, rotateIfLarge } from "./store.mjs";
import { todayKey } from "./util.mjs";

const ZERO_DAY = () => ({
  requests: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  costUsd: 0,
  models: {},
  keys: {},
});

export class UsageStore {
  constructor(file) {
    this.file = file;
    this.recentLimit = 500;
    this.recent = [];
    this.days = new Map();
    this.byKey = new Map();
    this.byModel = new Map();
  }

  async init() {
    const text = await readTail(this.file, 6 * 1024 * 1024);
    let count = 0;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (entry && entry.ts) {
          this._apply(entry, { fromDisk: true });
          count += 1;
        }
      } catch {}
    }
    if (count) {
      const dates = new Set([...this.days.keys()]);
      // keep the aggregate map bounded
      const cutoff = new Date(Date.now() - 35 * 86400000).toISOString().slice(0, 10);
      for (const date of dates) if (date < cutoff) this.days.delete(date);
      this.recent = this.recent.slice(-this.recentLimit);
    }
    return this;
  }

  record(entry) {
    const enriched = {
      ts: entry.ts || new Date().toISOString(),
      ...entry,
    };
    this._apply(enriched, { fromDisk: false });
    rotateIfLarge(this.file, 8 * 1024 * 1024);
    appendJsonLine(this.file, enriched);
    return enriched;
  }

  _apply(entry, { fromDisk }) {
    const day = String(entry.ts).slice(0, 10);
    let bucket = this.days.get(day);
    if (!bucket) {
      bucket = ZERO_DAY();
      this.days.set(day, bucket);
    }
    const promptTokens = number(entry.promptTokens);
    const completionTokens = number(entry.completionTokens);
    const totalTokens = number(entry.totalTokens) || promptTokens + completionTokens;
    const cost = number(entry.costUsd);

    bucket.requests += 1;
    bucket.promptTokens += promptTokens;
    bucket.completionTokens += completionTokens;
    bucket.totalTokens += totalTokens;
    bucket.costUsd += cost;

    if (entry.model) {
      const model = bucket.models[entry.model] || { requests: 0, tokens: 0, costUsd: 0 };
      model.requests += 1;
      model.tokens += totalTokens;
      model.costUsd += cost;
      bucket.models[entry.model] = model;
    }
    if (entry.keyId) {
      const key = bucket.keys[entry.keyId] || { requests: 0, tokens: 0, costUsd: 0 };
      key.requests += 1;
      key.tokens += totalTokens;
      key.costUsd += cost;
      bucket.keys[entry.keyId] = key;
    }

    const keyTotals = this.byKey.get(entry.keyId) || { requests: 0, tokens: 0, costUsd: 0 };
    keyTotals.requests += 1;
    keyTotals.tokens += totalTokens;
    keyTotals.costUsd += cost;
    this.byKey.set(entry.keyId, keyTotals);

    const modelTotals = this.byModel.get(entry.model) || { requests: 0, tokens: 0, costUsd: 0 };
    modelTotals.requests += 1;
    modelTotals.tokens += totalTokens;
    modelTotals.costUsd += cost;
    this.byModel.set(entry.model, modelTotals);

    if (!fromDisk) {
      this.recent.push(entry);
      if (this.recent.length > this.recentLimit) this.recent.shift();
    } else {
      this.recent.push(entry);
    }
  }

  todayFor(keyId) {
    const bucket = this.days.get(todayKey());
    if (!bucket) return { requests: 0, tokens: 0, costUsd: 0 };
    if (!keyId) return { requests: bucket.requests, tokens: bucket.totalTokens, costUsd: bucket.costUsd };
    const key = bucket.keys[keyId] || { requests: 0, tokens: 0, costUsd: 0 };
    return { requests: key.requests, tokens: key.tokens, costUsd: key.costUsd };
  }

  summary(days = 14, keyId = null) {
    const out = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i -= 1) {
      const date = new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10);
      const bucket = this.days.get(date) || ZERO_DAY();
      if (keyId) {
        const key = bucket.keys[keyId] || { requests: 0, tokens: 0, costUsd: 0 };
        out.push({ date, requests: key.requests, tokens: key.tokens, costUsd: round6(key.costUsd) });
      } else {
        out.push({
          date,
          requests: bucket.requests,
          promptTokens: bucket.promptTokens,
          completionTokens: bucket.completionTokens,
          tokens: bucket.totalTokens,
          costUsd: round6(bucket.costUsd),
        });
      }
    }
    return out;
  }

  modelMix(days = 14) {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const totals = new Map();
    for (const [date, bucket] of this.days) {
      if (date < cutoff) continue;
      for (const [model, stat] of Object.entries(bucket.models)) {
        const current = totals.get(model) || { model, requests: 0, tokens: 0, costUsd: 0 };
        current.requests += stat.requests;
        current.tokens += stat.tokens;
        current.costUsd += stat.costUsd;
        totals.set(model, current);
      }
    }
    return [...totals.values()].sort((a, b) => b.requests - a.requests).slice(0, 12);
  }

  totals(days = 14) {
    const series = this.summary(days);
    const totals = series.reduce((acc, day) => {
      acc.requests += day.requests;
      acc.tokens += day.tokens;
      acc.costUsd += day.costUsd;
      return acc;
    }, { requests: 0, tokens: 0, costUsd: 0 });
    totals.costUsd = round6(totals.costUsd);
    return totals;
  }

  recentEntries(limit = 50) {
    return this.recent.slice(-limit).reverse();
  }

  exportRaw(limit = 5000) {
    return this.recent.slice(-limit);
  }
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}
