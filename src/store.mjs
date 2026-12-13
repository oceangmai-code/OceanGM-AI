import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export class JsonStore {
  constructor(file, initial = {}, { pretty = true, debounceMs = 120 } = {}) {
    this.file = file;
    this.initial = initial;
    this.pretty = pretty;
    this.debounceMs = debounceMs;
    this.data = structuredClone(initial);
    this._timer = null;
    this._writing = Promise.resolve();
    this._closed = false;
  }

  async load() {
    try {
      const raw = await fsp.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") this.data = parsed;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this.data;
  }

  save() {
    if (this._closed) return;
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this._writing = this._writing.then(() => this.flush()).catch((error) => {
        console.error("store write failed", this.file, error.message);
      });
    }, this.debounceMs);
    if (this._timer.unref) this._timer.unref();
  }

  async flush() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    const payload = this.pretty ? JSON.stringify(this.data, null, 2) : JSON.stringify(this.data);
    await fsp.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = this.file + "." + process.pid + "." + Date.now() + ".tmp";
    await fsp.writeFile(temp, payload + "\n", { mode: 0o600 });
    await fsp.rename(temp, this.file);
  }

  async close() {
    this._closed = true;
    await this.flush();
    await this._writing;
  }
}

const appendQueues = new Map();

export function appendJsonLine(file, value) {
  const line = JSON.stringify(value) + "\n";
  const previous = appendQueues.get(file) || Promise.resolve();
  const next = previous.then(async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fsp.appendFile(file, line, { mode: 0o600 });
  }).catch((error) => {
    console.error("append failed", file, error.message);
  });
  appendQueues.set(file, next);
  return next;
}

export async function readTail(file, maxBytes = 4 * 1024 * 1024) {
  let handle;
  try {
    handle = await fsp.open(file, "r");
    const stat = await handle.stat();
    const length = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, stat.size - length);
    let text = buffer.toString("utf8");
    if (stat.size > length) {
      const firstNewline = text.indexOf("\n");
      if (firstNewline !== -1) text = text.slice(firstNewline + 1);
    }
    return text;
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

export function rotateIfLarge(file, maxBytes = 8 * 1024 * 1024) {
  try {
    const stat = fs.statSync(file);
    if (stat.size < maxBytes) return false;
    const stamp = new Date().toISOString().slice(0, 10);
    fs.renameSync(file, file.replace(/\.ndjson$/, "") + "-" + stamp + ".ndjson");
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
