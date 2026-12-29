import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const BASE = "http://127.0.0.1:3000";
const PORT = 9223;
const ADMIN_KEY = fs.readFileSync("data/ADMIN_KEY.txt", "utf8").trim();
let RUN_KEY = ADMIN_KEY;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Session {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; }
  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const s = new Session(ws);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && s.pending.has(msg.id)) {
        const { resolve, reject } = s.pending.get(msg.id);
        s.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) s.events.push(msg);
    };
    return s;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  }
  async waitFor(expression, timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try { if (await this.eval(expression)) return true; } catch {}
      await sleep(200);
    }
    throw new Error("timeout waiting for " + expression);
  }
}

const chrome = spawn("chromium", [
  "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
  "--remote-debugging-port=" + PORT, "--user-data-dir=" + path.join(os.tmpdir(), "ocean-flow-" + process.pid),
  "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });

let failures = 0;
function check(name, ok, detail = "") {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
  if (!ok) failures += 1;
}

try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch("http://127.0.0.1:" + PORT + "/json/version")).ok) break; } catch {}
    await sleep(250);
  }
  const target = await fetch("http://127.0.0.1:" + PORT + "/json/new?about:blank", { method: "PUT" }).then((r) => r.json());
  const s = await Session.open(target.webSocketDebuggerUrl);
  await s.send("Page.enable"); await s.send("Runtime.enable");
  await s.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const made = await fetch(BASE + "/admin/keys", { method: "POST", headers: { authorization: "Bearer " + ADMIN_KEY, "content-type": "application/json" }, body: JSON.stringify({ name: "flow-check", role: "admin", limits: { rpm: 600 } }) }).then((r) => r.json());
  RUN_KEY = made.key;
  const seed = async (payload) => fetch(BASE + "/v1/chats", { method: "POST", headers: { authorization: "Bearer " + RUN_KEY, "content-type": "application/json" }, body: JSON.stringify(payload) }).then((r) => r.json());
  const seedA = await seed({ model: "ocean", messages: [{ role: "user", content: "Plan a three day trip to Kyoto in spring" }, { role: "assistant", content: "**Day 1** — Gion at dusk." }] });
  const seedB = await seed({ model: "ocean", messages: [{ role: "user", content: "Write a Python function that tails a log file" }, { role: "assistant", content: "```python\ndef tail(p):\n    return p\n```" }] });
  await seed({ model: "ocean", messages: [{ role: "user", content: "Lofi beat for studying in the rain" }, { role: "assistant", content: "Warm Rhodes chords and tape hiss." }] });
  await fetch(BASE + "/v1/chats/" + seedB.id, { method: "PATCH", headers: { authorization: "Bearer " + RUN_KEY, "content-type": "application/json" }, body: JSON.stringify({ pinned: true }) });
  await s.send("Page.navigate", { url: BASE + "/robots.txt" });
  await sleep(300);
  await s.eval(`localStorage.setItem("ocean.api.key", ${JSON.stringify(RUN_KEY)}); localStorage.setItem("ocean.platform", "web"); localStorage.removeItem("ocean.handoff"); true`);
  await s.send("Page.navigate", { url: BASE + "/#/playground" });
  await s.waitFor(`document.querySelectorAll("#chat-list .chat-item").length >= 3`);
  const initial = await s.eval(`({ count: document.querySelectorAll("#chat-list .chat-item").length, first: document.querySelector("#chat-list .chat-title")?.textContent, title: document.getElementById("chat-title")?.textContent })`);
  check("saved chats list renders", initial.count >= 3, JSON.stringify(initial));
  check("pinned chat sorts first", /Python/.test(initial.first || ""), initial.first || "");

  // open a chat
  await s.eval(`document.querySelectorAll("[data-chat-open]")[2].click(); true`);
  await s.waitFor(`document.querySelectorAll("#messages .msg").length === 2`);
  const opened = await s.eval(`({ title: document.getElementById("chat-title").textContent, msgs: document.querySelectorAll("#messages .msg").length, text: document.getElementById("messages").textContent.slice(0, 80), saved: document.getElementById("chat-save-state").textContent, stored: Object.keys(localStorage).some(k => k.startsWith("ocean.play.chatId")) })`);
  check("opening a saved chat loads its messages", opened.msgs === 2 && opened.saved === "Saved", JSON.stringify(opened));
  check("opened chat id remembered in localStorage", opened.stored);

  // rename the opened chat inline
  const openId = await s.eval(`document.querySelector("#chat-list .chat-item.active")?.dataset.chatId || ""`);
  await s.eval(`(() => { document.querySelector('[data-chat-rename="' + ${JSON.stringify(openId)} + '"]').click(); const renameInput = document.querySelector(".chat-rename"); renameInput.value = "Kyoto trip plan"; renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return true; })()`);
  await s.waitFor(`document.getElementById("chat-title").textContent === "Kyoto trip plan"`);
  const renamedApi = await fetch(BASE + "/v1/chats/" + openId, { headers: { authorization: "Bearer " + RUN_KEY } }).then((r) => r.json());
  check("rename persists to the server and header", renamedApi.title === "Kyoto trip plan", renamedApi.title);

  // pin toggle: unpin the pinned Python chat, pin Kyoto
  const pinButton = await s.eval(`(() => { const item = Array.from(document.querySelectorAll("#chat-list .chat-item")).find(el => el.dataset.chatId === ${JSON.stringify(openId)}); item.querySelector("[data-chat-pin]").click(); return true; })()`);
  await sleep(700);
  const afterPin = await s.eval(`({ first: document.querySelector("#chat-list .chat-title")?.textContent, count: document.querySelectorAll("#chat-list .chat-item").length })`);
  check("pinning moves a chat to the top", /Kyoto/.test(afterPin.first || ""), JSON.stringify(afterPin));

  // search
  await s.eval(`(() => { const searchInput = document.getElementById("chat-search"); searchInput.value = "Kyoto"; searchInput.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await sleep(900);
  const searched = await s.eval(`({ count: document.querySelectorAll("#chat-list .chat-item").length, title: document.querySelector("#chat-list .chat-title")?.textContent })`);
  check("chat search filters the list", searched.count === 1 && /Kyoto/.test(searched.title || ""), JSON.stringify(searched));
  await s.eval(`(() => { const searchInput2 = document.getElementById("chat-search"); searchInput2.value = ""; searchInput2.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await sleep(700);

  // library modal
  await s.eval(`document.getElementById("library-btn").click(); true`);
  await s.waitFor(`document.querySelectorAll("#library .library-item").length > 0`);
  const lib = await s.eval(`({ items: document.querySelectorAll("#library .library-item").length, tabs: Array.from(document.querySelectorAll("#library .library-tab")).map(b => b.textContent.trim()) })`);
  check("pull library lists files and kinds", lib.items > 0 && lib.tabs.length >= 2, JSON.stringify(lib).slice(0, 200));
  await s.eval(`(() => { const tab = document.querySelector("#library .library-tab[data-library-filter='music']"); if (tab) tab.click(); return true; })()`);
  await sleep(200);
  await s.eval(`document.querySelector("#library .library-item").click(); true`);
  await sleep(200);
  const pendingCount = await s.eval(`document.querySelectorAll("#pending .attachment").length`);
  check("attaching from the library fills the composer", pendingCount === 1, "pending=" + pendingCount);
  const libShot = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  await fsp.mkdir("./shots/v114", { recursive: true });
  await fsp.writeFile("./shots/v114/flow-library.jpg", Buffer.from(libShot.data, "base64"));
  await s.eval(`document.querySelector("#library [data-library-done]").click(); true`);
  await sleep(250);
  await s.eval(`document.querySelector("#pending [data-remove]")?.click(); true`);
  await sleep(150);

  // send a message and confirm auto-save creates a new chat
  await s.eval(`document.getElementById("new-chat").click(); true`);
  await sleep(500);
  const newTitle = await s.eval(`document.getElementById("chat-title").textContent`);
  check("New button resets the chat", newTitle === "New chat", newTitle);
  await s.eval(`(() => { const chatInput = document.getElementById("chat-input"); chatInput.value = "Reply with exactly: SAVE CHECK"; chatInput.dispatchEvent(new Event("input", { bubbles: true })); document.getElementById("composer").requestSubmit(); return true; })()`);
  await s.waitFor(`Array.from(document.querySelectorAll("#messages .msg-assistant")).some(el => /SAVE CHECK/.test(el.textContent) && !el.querySelector(".thinking-dot"))`, 45000);
  await sleep(900);
  const saved = await s.eval(`({ title: document.getElementById("chat-title").textContent, state: document.getElementById("chat-save-state").textContent, items: document.querySelectorAll("#chat-list .chat-item").length, active: Boolean(document.querySelector("#chat-list .chat-item.active")) })`);
  check("sending a message auto-saves a new chat", saved.state === "Saved" && saved.active && /SAVE CHECK/i.test(saved.title + " "), JSON.stringify(saved));
  const listApi = await fetch(BASE + "/v1/chats?limit=80", { headers: { authorization: "Bearer " + RUN_KEY } }).then((r) => r.json());
  const newest = listApi.data.find((c) => /SAVE CHECK/i.test(c.title));
  check("auto-saved chat reaches /v1/chats", Boolean(newest), newest ? newest.title + " (" + newest.message_count + ")" : "missing");
  const flowShot = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  await fsp.writeFile("./shots/v114/flow-chat.jpg", Buffer.from(flowShot.data, "base64"));

  // Studio -> chat handoff via compose
  await s.send("Page.navigate", { url: BASE + "/studio" });
  await sleep(1500);
  await s.waitFor(`Boolean(document.getElementById("compose-form"))`);
  await s.eval(`document.getElementById("c-prompt").value = "A bright test arpeggio, C major, 120 BPM"; document.getElementById("c-seconds").value = "8"; document.getElementById("compose-form").requestSubmit(); true`);
  await s.waitFor(`Boolean(document.getElementById("compose-chat"))`, 40000);
  const studioShot = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  await fsp.writeFile("./shots/v114/flow-studio-composed.jpg", Buffer.from(studioShot.data, "base64"));
  await s.eval(`document.getElementById("compose-chat").click(); true`);
  await s.waitFor(`location.pathname === "/" && Boolean(document.getElementById("compose-form") || true)`, 15000);
  await s.waitFor(`Boolean(document.getElementById("chat-input"))`, 15000);
  await s.waitFor(`document.getElementById("chat-input").value.length > 20`, 8000);
  await sleep(400);
  const handoff = await s.eval(`({ url: location.href, prompt: document.getElementById("chat-input").value.slice(0, 90), attachments: document.querySelectorAll("#pending .attachment").length, title: document.getElementById("chat-title").textContent })`);
  check("Studio composition hands off to the main chat with the WAV attached", handoff.attachments === 1 && /composed this track in Studio/.test(handoff.prompt), JSON.stringify(handoff));
  const handoffShot = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  await fsp.writeFile("./shots/v114/flow-handoff.jpg", Buffer.from(handoffShot.data, "base64"));

  const errors = s.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => { const d = e.params.exceptionDetails || {}; const f = d.stackTrace?.callFrames?.[0]; return (d.exception?.description || d.text) + " @ " + (d.url || "") + ":" + (d.lineNumber ?? "") + (f ? " fn=" + f.functionName + " " + f.url + ":" + f.lineNumber : ""); }).slice(0, 5);
  check("no uncaught page errors", errors.length === 0, errors.join(" | "));

  // mobile drawer load
  await s.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await s.send("Page.navigate", { url: BASE + "/#/playground" });
  await sleep(1800);
  await s.eval(`document.getElementById("chats-toggle").click(); true`);
  await sleep(400);
  const drawerOpen = await s.eval(`document.getElementById("chat-side").classList.contains("open")`);
  check("mobile chats drawer opens", drawerOpen === true);
  const ids = await s.eval(`Array.from(document.querySelectorAll("[data-chat-open]")).map(b => b.dataset.chatOpen)`);
  await s.eval(`document.querySelectorAll("[data-chat-open]")[${Math.min(1, ids.length - 1)}].click(); true`);
  await sleep(900);
  const mobileLoaded = await s.eval(`({ open: document.getElementById("chat-side").classList.contains("open"), msgs: document.querySelectorAll("#messages .msg").length, title: document.getElementById("chat-title").textContent })`);
  check("mobile drawer closes and chat loads", mobileLoaded.open === false && mobileLoaded.msgs >= 2, JSON.stringify(mobileLoaded));
  const mobileShot = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  await fsp.writeFile("./shots/v114/flow-mobile-chat.jpg", Buffer.from(mobileShot.data, "base64"));
} catch (error) {
  failures += 1;
  console.error("FLOW ERROR:", error.message);
} finally {
  chrome.kill("SIGKILL");
}
console.log(failures ? `\n${failures} flow check(s) failed` : "\nAll flow checks passed");
process.exit(failures ? 1 : 0);
