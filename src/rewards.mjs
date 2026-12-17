import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { log } from "./util.mjs";

/**
 * Ocean's reward loop.
 *
 * Every reply can be scored twice: an automatic reward from the shape and
 * quality of the answer, and a human reward from a thumbs up or down, a star
 * rating or a correction. Scores are combined and stored in an append-only
 * NDJSON log. The highest-reward exchanges and every explicit correction are
 * compiled into a short policy block that is attached to the system prompt on
 * later chats, so Ocean learns from what earned reward and from what was
 * taught. Nothing here calls a model, so it works offline and in tests.
 */

const MAX_RECORDS = 5000;
const MAX_LESSONS = 200;
const MAX_PROMPT_CHARS = 1800;
export const LESSON_KINDS = ["preference", "correction", "style", "fact", "avoid"];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, places = 3) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function trim(value, length) {
  const text = String(value ?? "").trim();
  return text.length > length ? text.slice(0, length - 1) + "…" : text;
}

/** +1 for up, -1 for down, half steps for a 2-5 star score, 0 when absent. */
export function normalizeRating(value) {
  if (value === true) return 1;
  if (value === false) return -1;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["up", "good", "great", "yes", "thumbs_up", "thumbsup", "positive"].includes(text)) return 1;
    if (["down", "bad", "poor", "no", "thumbs_down", "thumbsdown", "negative"].includes(text)) return -1;
    if (text === "") return 0;
    value = Number(text);
  }
  const n = typeof value === "number" ? value : NaN;
  if (!Number.isFinite(n)) return 0;
  if (n === 1 || n === -1) return n;
  if (n >= 2 && n <= 5) return round((n - 3) / 2, 2);
  return round(clamp(n, -1, 1), 2);
}

/**
 * A deterministic automatic reward in [-1, 1] for a reply. It rewards replies
 * that answer in a complete, structured way and penalise refusal boilerplate,
 * truncation and empty echoes.
 */
export function scoreReply({ prompt = "", reply = "" } = {}) {
  const text = String(reply || "").trim();
  const asked = String(prompt || "").trim();
  if (!text) return { reward: -1, reasons: ["empty reply"] };
  const low = text.toLowerCase();
  const reasons = [];
  let reward = 0.15;

  if (/\b(as an ai|as a language model|i'm sorry, but i can(?:'|no)t|i am sorry, but i can(?:'|no)t|i cannot assist|i can't help with|i am unable to)\b/.test(low)) {
    reward -= 0.45;
    reasons.push("refusal phrasing");
  }
  if (text.length >= 40) reward += 0.1;
  else if (text.length < 12 && asked.length > 40) {
    reward -= 0.15;
    reasons.push("very short reply");
  }
  if (text.length > 12000) {
    reward -= 0.05;
    reasons.push("long reply");
  }
  const fences = (text.match(/```/g) || []).length;
  if (fences % 2 !== 0) {
    reward -= 0.15;
    reasons.push("unclosed code fence");
  }
  if (/[.!?…:)"'`\]}]\s*$/.test(text) || text.includes("\n")) reward += 0.05;
  else {
    reward -= 0.05;
    reasons.push("ends mid-sentence");
  }
  if (/\b(steps|list|checklist|tips|ways|plan|how (do|to|can)|what can)\b/i.test(asked) && /(^|\n)\s*(?:\d+[.)]|[-*])\s+/m.test(text)) {
    reward += 0.1;
    reasons.push("structured for a list request");
  }
  if (/\b(how many|how much|what is|what's|calculate|percent)\b/i.test(asked) && /\d/.test(text)) reward += 0.05;
  const words = asked.split(/\s+/).filter(Boolean);
  if (words.length > 3) {
    const tail = words.slice(-3).join(" ").toLowerCase().replace(/[^a-z0-9 ]/g, "");
    const head = low.replace(/[^a-z0-9 ]/g, " ").slice(0, Math.max(40, tail.length + 20));
    if (tail.length > 6 && head.includes(tail)) {
      reward -= 0.1;
      reasons.push("echoes the prompt");
    }
  }
  return { reward: round(clamp(reward, -1, 1)), reasons };
}

export class RewardStore {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, "rewards.ndjson");
    this.lessonsFile = path.join(dir, "teaching.json");
    this.snapshotFile = path.join(dir, "reward-policy.json");
    this.records = [];
    this.lessons = [];
    this._promptCache = null;
  }

  async init() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try {
      const raw = fs.readFileSync(this.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const record = JSON.parse(line);
          if (record && typeof record === "object") this.records.push(record);
        } catch {}
      }
      if (this.records.length > MAX_RECORDS) this.records = this.records.slice(-MAX_RECORDS);
    } catch (error) {
      if (error.code !== "ENOENT") log("warn", "rewards log is unreadable; starting fresh", { error: error.message });
    }
    try {
      const saved = JSON.parse(fs.readFileSync(this.lessonsFile, "utf8"));
      if (Array.isArray(saved?.lessons)) this.lessons = saved.lessons.filter((lesson) => lesson && typeof lesson.instruction === "string");
    } catch (error) {
      if (error.code !== "ENOENT") log("warn", "teaching file is unreadable; starting fresh", { error: error.message });
    }
    return this;
  }

  _writeAtomic(file, content) {
    const temp = file + ".tmp";
    fs.writeFileSync(temp, content, { mode: 0o600 });
    fs.renameSync(temp, file);
  }

  _persist() {
    try {
      this._writeAtomic(this.file, this.records.map((record) => JSON.stringify(record)).join("\n") + (this.records.length ? "\n" : ""));
      this._writeAtomic(this.lessonsFile, JSON.stringify({ version: 1, lessons: this.lessons }, null, 2) + "\n");
    } catch (error) {
      log("warn", "could not save reward data", { error: error.message });
    }
  }

  _addRecord({ requestId = null, keyId = null, model = null, prompt = "", reply = "", auto = null, user = null }) {
    const combined = user && auto
      ? round(clamp(0.35 * auto.reward + 0.65 * user.reward, -1, 1))
      : user
        ? round(user.reward)
        : auto
          ? round(auto.reward)
          : 0;
    const record = {
      id: "rw_" + crypto.randomBytes(4).toString("hex"),
      ts: new Date().toISOString(),
      requestId: requestId || null,
      keyId: keyId || null,
      model: model || null,
      prompt: trim(prompt, 1200),
      reply: trim(reply, 4000),
      auto,
      user,
      combined,
    };
    this.records.push(record);
    if (this.records.length > MAX_RECORDS) this.records = this.records.slice(-MAX_RECORDS);
    this._promptCache = null;
    return record;
  }

  /** Record the automatic score for a completed reply, so later feedback can find it. */
  recordAuto({ requestId, keyId, model, prompt, reply } = {}) {
    if (!requestId || !String(reply || "").trim()) return null;
    const existing = this.records.find((record) => record.requestId === requestId);
    if (existing) return existing;
    const auto = scoreReply({ prompt, reply });
    const record = this._addRecord({ requestId, keyId, model, prompt, reply, auto });
    this._persist();
    return record;
  }

  /**
   * Attach human reward to a reply. `rating` is up/down, +1/-1 or 2-5 stars.
   * A correction or note on a negative rating also becomes a lesson.
   */
  feedback({ requestId = null, keyId = null, model = null, prompt = "", reply = "", rating, tags = [], note = "", correction = "" } = {}) {
    const userReward = normalizeRating(rating);
    const cleanNote = trim(note, 400);
    const cleanCorrection = trim(correction, 400);
    if (userReward === 0 && !cleanCorrection && !cleanNote) {
      throw new Error("Provide rating: up, down, +1, -1, or 2 to 5 stars.");
    }
    const cleanTags = Array.isArray(tags)
      ? tags.map((tag) => trim(tag, 32)).filter(Boolean).slice(0, 6)
      : [];
    const user = {
      reward: userReward,
      tags: cleanTags,
      note: cleanNote,
      correction: cleanCorrection,
      at: new Date().toISOString(),
    };
    let record = requestId ? [...this.records].reverse().find((candidate) => candidate.requestId === requestId) : null;
    if (record) {
      record.user = user;
      record.combined = record.auto
        ? round(clamp(0.35 * record.auto.reward + 0.65 * user.reward, -1, 1))
        : round(user.reward);
      if (!record.reply && reply) record.reply = trim(reply, 4000);
      if (!record.prompt && prompt) record.prompt = trim(prompt, 1200);
      this._promptCache = null;
    } else {
      record = this._addRecord({ requestId, keyId, model, prompt, reply, user });
    }
    let lesson = null;
    if (userReward < 0 && (cleanCorrection || cleanNote)) {
      lesson = this.teach({ instruction: cleanCorrection || cleanNote, kind: "correction", source: "feedback" });
    }
    this._persist();
    return { record, lesson };
  }

  teach({ instruction, kind = "preference", source = "manual" } = {}) {
    const text = trim(instruction, 400);
    if (text.length < 2) throw new Error("A lesson needs at least 2 characters.");
    const cleanKind = LESSON_KINDS.includes(String(kind || "").toLowerCase()) ? String(kind).toLowerCase() : "preference";
    const existing = this.lessons.find((lesson) => lesson.instruction.toLowerCase() === text.toLowerCase());
    if (existing) return existing;
    const lesson = {
      id: "teach_" + crypto.randomBytes(4).toString("hex"),
      instruction: text,
      kind: cleanKind,
      source,
      createdAt: new Date().toISOString(),
    };
    this.lessons.unshift(lesson);
    if (this.lessons.length > MAX_LESSONS) this.lessons = this.lessons.slice(0, MAX_LESSONS);
    this._promptCache = null;
    this._persist();
    return lesson;
  }

  removeLesson(id) {
    const before = this.lessons.length;
    this.lessons = this.lessons.filter((lesson) => lesson.id !== id);
    if (this.lessons.length === before) return false;
    this._promptCache = null;
    this._persist();
    return true;
  }

  listLessons() {
    return this.lessons.map((lesson) => ({ ...lesson }));
  }

  stats() {
    const total = this.records.length;
    let up = 0;
    let down = 0;
    let sum = 0;
    let scored = 0;
    const tags = new Map();
    const weekAgo = Date.now() - 7 * 86400000;
    let recentSum = 0;
    let recentCount = 0;
    const byModel = new Map();
    for (const record of this.records) {
      if (record.auto && Number.isFinite(record.auto.reward)) {
        scored += 1;
        sum += Number(record.combined ?? record.auto.reward);
        if (Date.parse(record.ts) >= weekAgo) {
          recentSum += Number(record.combined ?? record.auto.reward);
          recentCount += 1;
        }
        if (record.model) {
          const bucket = byModel.get(record.model) || { model: record.model, count: 0, sum: 0 };
          bucket.count += 1;
          bucket.sum += Number(record.combined ?? record.auto.reward);
          byModel.set(record.model, bucket);
        }
      }
      if (record.user) {
        if (record.user.reward > 0) up += 1;
        else if (record.user.reward < 0) down += 1;
        for (const tag of record.user.tags || []) tags.set(tag, (tags.get(tag) || 0) + 1);
      }
    }
    const rated = up + down;
    return {
      total,
      scored,
      rated,
      up,
      down,
      positive_rate: rated ? round(up / rated, 3) : null,
      avg_reward: scored ? round(sum / scored, 3) : null,
      last7_avg: recentCount ? round(recentSum / recentCount, 3) : null,
      lessons: this.lessons.length,
      tags: [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag, count]) => ({ tag, count })),
      models: [...byModel.values()].map((bucket) => ({ model: bucket.model, count: bucket.count, avg: round(bucket.sum / bucket.count, 3) })).sort((a, b) => b.count - a.count).slice(0, 8),
      updated_at: new Date().toISOString(),
    };
  }

  _exemplars(limit = 5) {
    const good = this.records
      .filter((record) => record.reply && record.prompt && (record.user?.reward > 0 || (record.combined || 0) >= 0.45))
      .slice()
      .sort((a, b) => {
        const ai = (b.user?.reward > 0 ? 1 : 0) * 1.2 + (b.combined || 0);
        const bi = (a.user?.reward > 0 ? 1 : 0) * 1.2 + (a.combined || 0);
        return ai - bi;
      });
    const out = [];
    const seen = new Set();
    for (const record of good) {
      const key = record.prompt.toLowerCase().slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ prompt: trim(record.prompt, 140), reply: trim(record.reply, 260), reward: record.combined });
      if (out.length >= limit) break;
    }
    return out;
  }

  policy() {
    const exemplars = this._exemplars();
    const lessons = this.listLessons().slice(0, 20);
    const lines = [];
    if (lessons.length) {
      lines.push("Lessons from explicit feedback (follow every one):");
      for (const lesson of lessons) lines.push("- [" + lesson.kind + "] " + lesson.instruction);
    }
    if (exemplars.length) {
      lines.push("Answers that recently earned the highest reward. Match their directness, structure and tone:");
      for (const example of exemplars) lines.push('- Q: "' + example.prompt + '" A: "' + example.reply + '"');
    }
    let prompt_text = lines.length ? "## Learned reward policy\n" + lines.join("\n") : "";
    if (prompt_text.length > MAX_PROMPT_CHARS) prompt_text = prompt_text.slice(0, MAX_PROMPT_CHARS - 1) + "…";
    return { prompt_text, lessons, exemplars, stats: this.stats() };
  }

  promptText() {
    if (this._promptCache === null) this._promptCache = this.policy().prompt_text;
    return this._promptCache;
  }

  recent(limit = 20) {
    return this.records.slice(-Math.max(1, Math.min(100, limit))).reverse().map((record) => ({
      id: record.id,
      ts: record.ts,
      request_id: record.requestId,
      model: record.model,
      prompt: trim(record.prompt, 160),
      reply: trim(record.reply, 240),
      reward: record.combined,
      auto: record.auto || null,
      user: record.user || null,
    }));
  }

  train() {
    const policy = this.policy();
    const summary = {
      trained_at: new Date().toISOString(),
      records: this.records.length,
      exemplars: policy.exemplars.length,
      lessons: policy.lessons.length,
      prompt_chars: policy.prompt_text.length,
      stats: policy.stats,
    };
    try {
      this._writeAtomic(this.snapshotFile, JSON.stringify({ ...summary, policy }, null, 2) + "\n");
    } catch (error) {
      log("warn", "could not write reward policy snapshot", { error: error.message });
    }
    return summary;
  }
}
