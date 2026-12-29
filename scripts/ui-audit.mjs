// Small dependency-free CDP driver used for visual checks.
// Usage: node scripts/ui-audit.mjs [--port 9222] [--base http://127.0.0.1:3000]
// Starts headless Chromium once, runs a batch of page probes and writes screenshots to shots/.
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...rest] = a.replace(/^--/, "").split("=");
  return [k, rest.join("=") || "1"];
}));
const BASE = args.base || "http://127.0.0.1:3000";
const CDP_PORT = Number(args.port || 9222);
const SHOT_DIR = path.resolve(args.shots || "shots/ui-audit");
const KEY_FILE = path.resolve(args.keyfile || "data/ADMIN_KEY.txt");
const ADMIN_KEY = fs.readFileSync(KEY_FILE, "utf8").trim();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForCdp() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const r = await fetch("http://127.0.0.1:" + CDP_PORT + "/json/version");
      if (r.ok) return await r.json();
    } catch {}
    await sleep(250);
  }
  throw new Error("Chromium CDP did not come up");
}

class Session {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; }
  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const session = new Session(ws);
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && session.pending.has(msg.id)) {
        const { resolve, reject } = session.pending.get(msg.id);
        session.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        session.events.push(msg);
      }
    };
    return session;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  }
}

async function newPage(url) {
  const r = await fetch("http://127.0.0.1:" + CDP_PORT + "/json/new?" + encodeURIComponent("about:blank"), { method: "PUT" });
  const target = await r.json();
  const session = await Session.open(target.webSocketDebuggerUrl);
  await session.send("Page.enable");
  await session.send("Runtime.enable");
  await session.send("Network.enable");
  session.targetId = target.id;
  return { session, url };
}

async function setViewport(session, width, height, mobile) {
  await session.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: Boolean(mobile) });
}

const OVERFLOW_JS = `(() => {
  const vw = window.innerWidth;
  const doc = document.documentElement;
  const bad = [];
  const seen = new Set();
  const scrollsX = (el) => {
    let p = el.parentElement;
    while (p && p !== document.body && p !== doc) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
      p = p.parentElement;
    }
    return false;
  };
  for (const el of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    if (el.classList.contains("shell-aurora")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const right = r.right, left = r.left;
    const over = Math.max(0, Math.round(right - vw), Math.round(-left));
    if (over > 3 && !scrollsX(el)) {
      // ignore children of an element already reported as overflowing
      let p = el.parentElement, skip = false;
      while (p && p !== document.body) { if (seen.has(p)) { skip = true; break; } p = p.parentElement; }
      if (skip) continue;
      seen.add(el);
      bad.push({ tag: el.tagName.toLowerCase(), id: el.id || "", cls: (el.className && String(el.className).slice(0, 60)) || "", over, rect: [Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.bottom)], text: (el.textContent || "").trim().slice(0, 50) });
      if (bad.length >= 25) break;
    }
  }
  return { vw, scrollWidth: doc.scrollWidth, bodyScrollWidth: document.body.scrollWidth, scrollHeight: doc.scrollHeight, bad };
})()`;

async function probe(name, { urlPath, width, height, mobile, after, wait = 900, shot = true, fullPage = false }) {
  const { session } = await newPage();
  await setViewport(session, width, height, mobile);
  // Seed auth + platform before navigation so the console boots logged in.
  await session.send("Page.navigate", { url: BASE + "/robots.txt" });
  await sleep(300);
  await session.evaluate(`localStorage.setItem("ocean.api.key", ${JSON.stringify(ADMIN_KEY)}); localStorage.setItem("ocean.platform", "web"); true`);
  const errors = [];
  await session.send("Page.navigate", { url: BASE + urlPath });
  await sleep(wait);
  if (after) {
    try { await session.evaluate(after); } catch (e) { errors.push("after: " + e.message); }
    await sleep(500);
  }
  // collect console errors from events
  const consoleErrors = session.events
    .filter((e) => e.method === "Runtime.exceptionThrown" || (e.method === "Runtime.consoleAPICalled" && e.params.type === "error"))
    .map((e) => e.method === "Runtime.exceptionThrown" ? (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text) : e.params.args.map((a) => a.value || a.description || "").join(" "));
  const overflow = await session.evaluate(OVERFLOW_JS);
  await fsp.mkdir(SHOT_DIR, { recursive: true });
  if (shot) {
    const metrics = await session.send("Page.getLayoutMetrics");
    const content = metrics.cssContentSize;
    const params = { format: "jpeg", quality: 72, captureBeyondViewport: false };
    if (fullPage) params.clip = { x: 0, y: 0, width: Math.min(width, content.width), height: Math.min(content.height, 6000), scale: 1 };
    const { data } = await session.send("Page.captureScreenshot", params);
    await fsp.writeFile(path.join(SHOT_DIR, name + ".jpg"), Buffer.from(data, "base64"));
  }
  await fetch("http://127.0.0.1:" + CDP_PORT + "/json/close/" + session.targetId);
  return { name, width, height, overflow, consoleErrors, errors };
}

async function main() {
  const chrome = spawn(process.env.CHROME || "chromium", [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
    "--remote-debugging-port=" + CDP_PORT, "--user-data-dir=" + path.join(os.tmpdir(), "ocean-ui-audit-" + process.pid),
    "--hide-scrollbars", "--force-device-scale-factor=1", "about:blank",
  ], { stdio: "ignore" });
  try {
    await waitForCdp();
    const planFile = args.plan ? JSON.parse(fs.readFileSync(args.plan, "utf8")) : [];
    const results = [];
    for (const item of planFile) {
      const res = await probe(item.name, item);
      results.push(res);
      console.log("\n== " + item.name + " (" + item.width + "x" + item.height + ")");
      console.log("scrollWidth", res.overflow.scrollWidth, "vw", res.overflow.vw, "bad", res.overflow.bad.length);
      for (const b of res.overflow.bad) console.log("  overflow:", JSON.stringify(b));
      if (res.consoleErrors.length) console.log("  console errors:", res.consoleErrors.slice(0, 9));
      if (res.errors.length) console.log("  probe errors:", res.errors.slice(0, 5));
    }
    if (args.json) await fsp.writeFile(args.json, JSON.stringify(results, null, 2));
  } finally {
    chrome.kill("SIGKILL");
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
