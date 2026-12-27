#!/usr/bin/env node
/**
 * Ocean trials: the full gate before a release.
 *
 *   1. Unit and integration suite (node --test)
 *   2. Live smoke suite against a freshly booted local server
 *   3. Intellect benchmark (instant vs deep) against the same server
 *
 * Usage: npm run trials
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.TRIALS_PORT || 3117);
const BASE = "http://127.0.0.1:" + PORT;

function run(command, args, env = {}) {
  return new Promise((resolve) => {
    console.log("\n▶ " + command + " " + args.join(" "));
    const child = spawn(command, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function waitForServer(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(BASE + "/healthz");
      if (response.ok) return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const results = [];
const testCode = await run(process.execPath, ["--test", "--test-reporter=dot", "test/server.test.mjs"]);
results.push(["tests", testCode === 0]);

let server = null;
let smokeCode = 1;
let evalCode = 1;
if (testCode === 0 || process.env.TRIALS_FORCE) {
  // Boot the server on a side port with the real data directory, exactly as Render does.
  const keyFile = path.join(ROOT, "data", "ADMIN_KEY.txt");
  const env = { ...process.env, PORT: String(PORT) };
  if (fs.existsSync(keyFile) && !env.OCEAN_ADMIN_KEY) env.OCEAN_ADMIN_KEY = fs.readFileSync(keyFile, "utf8").trim();
  server = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env });
  server.stdout.on("data", (chunk) => process.stdout.write("[server] " + chunk));
  server.stderr.on("data", (chunk) => process.stderr.write("[server] " + chunk));
  const up = await waitForServer();
  if (up) {
    smokeCode = await run(process.execPath, ["scripts/smoke.mjs"], { BASE_URL: BASE });
    evalCode = await run(process.execPath, ["scripts/eval.mjs"], { OCEAN_EVAL_URL: BASE, OCEAN_EVAL_MODES: process.env.OCEAN_EVAL_MODES || "instant,deep" });
  } else {
    console.error("Server did not come up on " + BASE);
  }
  if (server) server.kill("SIGTERM");
  results.push(["smoke", smokeCode === 0]);
  results.push(["eval", evalCode === 0]);
} else {
  results.push(["smoke", false]);
  results.push(["eval", false]);
}

console.log("\n──────── Ocean trials ────────");
for (const [name, ok] of results) console.log((ok ? "PASS" : "FAIL") + "  " + name);
const failed = results.filter(([, ok]) => !ok).length;
console.log(failed ? "\n" + failed + " trial(s) failed" : "\nAll trials passed");
process.exit(failed ? 1 : 0);
