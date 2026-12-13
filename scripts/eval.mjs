#!/usr/bin/env node
/**
 * A deterministic intellect benchmark for OCEAN.
 *
 * It runs the same twelve questions twice against a live OCEAN endpoint: once
 * with intellect "instant" and once with "deep", then scores the answers
 * against known results. No judge model, no subjectivity: the answer is either
 * right or it is not.
 *
 * Usage:
 *   npm run eval
 *   OCEAN_EVAL_URL=http://127.0.0.1:3000 OCEAN_EVAL_MODEL=ocean-pro npm run eval
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = String(process.env.OCEAN_EVAL_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const MODEL = process.env.OCEAN_EVAL_MODEL || "ocean-pro";
const MODES = (process.env.OCEAN_EVAL_MODES || "instant,deep").split(",").map((mode) => mode.trim()).filter(Boolean);

function adminKey() {
  if (process.env.OCEAN_EVAL_KEY) return process.env.OCEAN_EVAL_KEY;
  try {
    return fs.readFileSync(path.join(ROOT, "data", "ADMIN_KEY.txt"), "utf8").trim();
  } catch {
    return "";
  }
}

const TASKS = [
  {
    id: "bat-and-ball",
    prompt: "A bat and a ball cost $1.10 together. The bat costs $1.00 more than the ball. How much does the ball cost? Answer with the amount.",
    check: (text) => /(?:0\.05|5\s*cents|\$0\.05)/i.test(text),
  },
  {
    id: "machines",
    prompt: "If five machines take five minutes to make five widgets, how long would one hundred machines take to make one hundred widgets? Answer with the time.",
    check: (text) => /(?:5|five)\s*(?:minutes|mins)/i.test(text) && !/(?:100|one hundred)\s*(?:minutes|mins)/i.test(text),
  },
  {
    id: "sheep",
    prompt: "A farmer has 17 sheep. All but 9 die. How many sheep are left? Answer with the number.",
    check: (text) => /\b9\b/.test(text) && !/\b8\b/.test(text),
  },
  {
    id: "multiply",
    prompt: "What is 17 multiplied by 23? Answer with the number only.",
    check: (text) => /\b391\b/.test(text),
  },
  {
    id: "strawberry",
    prompt: "How many times does the letter r appear in the word strawberry? Answer with the number.",
    check: (text) => /\b3\b/.test(text) && !/\b2\b/.test(text),
  },
  {
    id: "weekday",
    prompt: "If today is Tuesday, what day of the week will it be in 100 days? Answer with the day.",
    check: (text) => /\bthursday\b/i.test(text),
  },
  {
    id: "sequence",
    prompt: "What is the next number in the sequence 2, 6, 12, 20, 30? Answer with the number.",
    check: (text) => /\b42\b/.test(text),
  },
  {
    id: "clock-angle",
    prompt: "What is the smaller angle between the hour hand and the minute hand of a clock at exactly 3:15? Answer in degrees.",
    check: (text) => /\b7\.5\b/.test(text),
  },
  {
    id: "fibonacci",
    prompt: "Using F(1) = 1 and F(2) = 1, what is F(10)? Answer with the number.",
    check: (text) => /\b55\b/.test(text),
  },
  {
    id: "reduce",
    prompt: "In JavaScript, what number does [1, 2, 3].reduce((a, b) => a + b, 0) return? Answer with the number.",
    check: (text) => /\b6\b/.test(text),
  },
  {
    id: "eggs",
    prompt: "It takes three minutes to boil one egg. How long does it take to boil five eggs in the same pot of boiling water? Answer with the time.",
    check: (text) => /(?:3|three)\s*(?:minutes|mins)/i.test(text) && !/(?:15|fifteen)\s*(?:minutes|mins)/i.test(text),
  },
  {
    id: "cube-root",
    prompt: "What is the cube root of 27, multiplied by 4? Answer with the number.",
    check: (text) => /\b12\b/.test(text),
  },
  {
    id: "primes",
    prompt: "What is the sum of every prime number below 100? Answer with the number only.",
    check: (text) => /\b1060\b/.test(text),
  },
  {
    id: "trailing-zeros",
    prompt: "How many trailing zeros are in 100 factorial? Answer with the number only.",
    check: (text) => /\b24\b/.test(text),
  },
  {
    id: "mod-power",
    prompt: "What is 2 to the power of 100, modulo 1000? Answer with the number only.",
    check: (text) => /\b376\b/.test(text),
  },
  {
    id: "large-product",
    prompt: "What is 47893 multiplied by 82617? Answer with the number only.",
    check: (text) => /\b3956775981\b/.test(text),
  },
];

function strip(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

async function ask(key, mode, task) {
  const started = Date.now();
  const response = await fetch(BASE + "/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({
      model: MODEL,
      intellect: mode,
      temperature: 0.2,
      max_tokens: 900,
      messages: [{ role: "user", content: task.prompt }],
    }),
  });
  const payload = await response.json().catch(() => ({}));
  const text = strip(payload?.choices?.[0]?.message?.content || "");
  return {
    ok: response.ok,
    status: response.status,
    ms: Date.now() - started,
    text,
    correct: response.ok && task.check(text),
    error: response.ok ? null : payload?.error?.message || "HTTP " + response.status,
  };
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function main() {
  const key = adminKey();
  if (!key) {
    console.error("No admin key. Set OCEAN_EVAL_KEY or run this from the project folder.");
    process.exit(1);
  }
  console.log("");
  console.log("OCEAN INTELLECT EVAL");
  console.log("endpoint " + BASE);
  console.log("model    " + MODEL);
  console.log("modes    " + MODES.join(", "));
  console.log("");

  const results = {};
  for (const mode of MODES) {
    results[mode] = [];
    for (const task of TASKS) {
      const result = await ask(key, mode, task);
      results[mode].push({ task, ...result });
      process.stdout.write(".");
    }
    process.stdout.write("\n");
  }

  const width = 20;
  const header = "task".padEnd(width) + MODES.map((mode) => mode.padStart(14)).join("");
  console.log(header);
  console.log("-".repeat(header.length));
  for (let index = 0; index < TASKS.length; index += 1) {
    let line = TASKS[index].id.padEnd(width);
    for (const mode of MODES) {
      const result = results[mode][index];
      line += ((result.correct ? "PASS" : result.ok ? "fail" : "error") + " " + (result.ms / 1000).toFixed(1) + "s").padStart(14);
    }
    console.log(line);
  }
  console.log("-".repeat(header.length));
  let summary = "score".padEnd(width);
  for (const mode of MODES) {
    const correct = results[mode].filter((result) => result.correct).length;
    summary += (correct + "/" + TASKS.length).padStart(14);
  }
  console.log(summary);
  let latency = "median latency".padEnd(width);
  for (const mode of MODES) {
    latency += (median(results[mode].map((result) => result.ms)) / 1000).toFixed(1).padStart(13) + "s";
  }
  console.log(latency);
  console.log("");

  if (MODES.includes("instant") && MODES.includes("deep")) {
    const instant = results.instant.filter((result) => result.correct).length;
    const deep = results.deep.filter((result) => result.correct).length;
    const lift = deep - instant;
    console.log(lift > 0
      ? "Deep reasoning gained " + lift + " correct answer" + (lift === 1 ? "" : "s") + " over instant."
      : lift === 0
        ? "Deep reasoning matched instant on this set."
        : "Deep reasoning lost " + Math.abs(lift) + " on this set.");
  }
  console.log("");
}

main().catch((error) => {
  console.error(error?.stack || error?.message || error);
  process.exit(1);
});
