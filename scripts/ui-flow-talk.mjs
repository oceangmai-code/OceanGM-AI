import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const BASE = "http://127.0.0.1:3000";
const PORT = 9228;
const ADMIN_KEY = fs.readFileSync("data/ADMIN_KEY.txt", "utf8").trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Session {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; }
  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const s = new Session(ws);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && s.pending.has(msg.id)) { const p = s.pending.get(msg.id); s.pending.delete(msg.id); if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result); }
      else if (msg.method) s.events.push(msg);
    };
    return s;
  }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  }
  async waitFor(expression, timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) { try { if (await this.eval(expression)) return true; } catch {} await sleep(200); }
    throw new Error("timeout waiting for " + expression);
  }
}
let failures = 0;
const check = (name, ok, detail = "") => { console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : "")); if (!ok) failures += 1; };

const chrome = spawn("chromium", ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--remote-debugging-port=" + PORT, "--user-data-dir=" + path.join(os.tmpdir(), "ocean-flow2-" + Date.now()), "about:blank"], { stdio: "ignore" });
try {
  for (let i = 0; i < 80; i += 1) { try { if ((await fetch("http://127.0.0.1:" + PORT + "/json/version")).ok) break; } catch {} await sleep(250); }
  const target = await fetch("http://127.0.0.1:" + PORT + "/json/new?about:blank", { method: "PUT" }).then((r) => r.json());
  const s = await Session.open(target.webSocketDebuggerUrl);
  await s.send("Page.enable"); await s.send("Runtime.enable");
  await s.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  const made = await fetch(BASE + "/admin/keys", { method: "POST", headers: { authorization: "Bearer " + ADMIN_KEY, "content-type": "application/json" }, body: JSON.stringify({ name: "flow2", role: "admin", limits: { rpm: 600 } }) }).then((r) => r.json());
  const key = made.key;
  await s.send("Page.navigate", { url: BASE + "/robots.txt" }); await sleep(300);
  await s.eval(`localStorage.setItem("ocean.api.key", ${JSON.stringify(key)}); localStorage.setItem("ocean.platform", "web"); localStorage.setItem("ocean.talk.voice", JSON.stringify({ speak: false, engine: "device" })); localStorage.removeItem("ocean.handoff"); true`);

  // --- Studio theory -> chat handoff
  await s.send("Page.navigate", { url: BASE + "/studio" });
  await s.waitFor(`document.querySelectorAll("#theory-result table tbody tr").length === 7`, 12000);
  const studioButtons = await s.eval(`["theory-chat","music-chat","reader-chat","web-chat","agent-chat"].map(id => Boolean(document.getElementById(id)))`);
  check("studio has all chat handoff buttons", studioButtons.every(Boolean), JSON.stringify(studioButtons));
  await s.eval(`document.getElementById("theory-chat").click(); true`);
  await s.waitFor(`location.pathname === "/" && Boolean(document.getElementById("chat-input"))`, 12000);
  await s.waitFor(`document.getElementById("chat-input").value.includes("Theory Lab")`, 6000);
  const theory = await s.eval(`({ prompt: document.getElementById("chat-input").value.slice(0, 120), pending: document.querySelectorAll("#pending .attachment").length })`);
  check("theory lab hands off to chat", /Theory Lab/.test(theory.prompt), JSON.stringify(theory));

  // --- Talk: save a chat, history sheet, reopen
  await s.send("Page.navigate", { url: BASE + "/talk" });
  await sleep(1200);
  await s.waitFor(`Boolean(document.getElementById("composer"))`);
  await s.eval(`(() => { const t = document.getElementById("text"); t.value = "Reply with exactly: TALK SAVE"; document.getElementById("composer").requestSubmit(); return true; })()`);
  await s.waitFor(`Array.from(document.querySelectorAll("#log .turn.assistant .say")).some(el => /TALK SAVE/.test(el.textContent) && !el.querySelector(".typing"))`, 45000);
  await sleep(1200);
  const talkList = await fetch(BASE + "/v1/chats?surface=talk&limit=10", { headers: { authorization: "Bearer " + key } }).then((r) => r.json());
  check("Talk reply is saved as a voice chat", talkList.data.length === 1 && talkList.data[0].message_count === 2, JSON.stringify(talkList.data.map((c) => [c.title, c.message_count, c.surface])));
  await s.eval(`document.getElementById("history-btn").click(); true`);
  await s.waitFor(`document.querySelectorAll("#talk-chat-list .talk-chat-item").length === 1`, 8000);
  const chatShot = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  await fsp.mkdir("./shots/v114", { recursive: true });
  await fsp.writeFile("./shots/v114/flow-talk-history.jpg", Buffer.from(chatShot.data, "base64"));
  await s.eval(`document.getElementById("talk-new-chat").click(); true`);
  await sleep(400);
  const cleared = await s.eval(`document.querySelectorAll("#log .turn").length`);
  check("new voice chat clears the log", cleared === 1, "turns=" + cleared);
  await s.eval(`document.getElementById("history-btn").click(); true`);
  await s.waitFor(`document.querySelectorAll("#talk-chat-list .talk-chat-item").length === 1`, 8000);
  await s.eval(`document.querySelector("#talk-chat-list .talk-chat-item").click(); true`);
  await sleep(900);
  const restored = await s.eval(`({ turns: document.querySelectorAll("#log .turn").length, text: document.getElementById("log").textContent.slice(0, 160) })`);
  check("saved voice chat reopens with both turns", restored.turns >= 2 && /TALK SAVE/.test(restored.text), JSON.stringify(restored).slice(0, 220));

  // exceptions
  const errors = s.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text || "").slice(0, 120));
  check("no uncaught errors in talk/studio flow", errors.length === 0, errors.join(" | "));
} catch (error) {
  failures += 1;
  console.error("FLOW2 ERROR:", error.message);
} finally { chrome.kill("SIGKILL"); }
console.log(failures ? `\n${failures} flow2 check(s) failed` : "\nAll flow2 checks passed");
process.exit(failures ? 1 : 0);
