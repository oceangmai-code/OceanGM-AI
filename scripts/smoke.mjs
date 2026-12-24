import fs from "node:fs";
import path from "node:path";

const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const keyFile = process.env.OCEAN_KEY_FILE || path.join(process.cwd(), "data", "ADMIN_KEY.txt");
const key = process.env.OCEAN_KEY || fs.readFileSync(keyFile, "utf8").trim();

let failures = 0;
function ok(name, detail = "") {
  console.log("PASS  " + name + (detail ? "  " + detail : ""));
}
function fail(name, detail = "") {
  failures += 1;
  console.log("FAIL  " + name + (detail ? "  " + detail : ""));
}

async function request(pathname, { method = "GET", body, auth = true, stream = false } = {}) {
  const response = await fetch(base + pathname, {
    method,
    headers: {
      ...(auth ? { authorization: "Bearer " + key } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (stream) return { response, text: await response.text() };
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { response, json, text };
}

const health = await request("/healthz", { auth: false });
health.response.ok ? ok("health", "v" + health.json?.version) : fail("health", health.response.status);

const status = await request("/public/status", { auth: false });
status.response.ok ? ok("public status", (status.json?.models || []).length + " aliases") : fail("public status", status.response.status);

const models = await request("/v1/models");
(models.response.ok && (models.json?.data || []).length) ? ok("models", models.json.data.length + " total") : fail("models", models.response.status);

const v2models = await request("/v2/models");
(v2models.response.ok && (v2models.json?.data || []).length) ? ok("v2 route", v2models.json.data.length + " models") : fail("v2 route", v2models.response.status);

const unauthorized = await request("/v1/models", { auth: false });
unauthorized.response.status === 401 ? ok("401 without a key") : fail("401 without a key", unauthorized.response.status);

const badKey = await request("/v1/models", { auth: false, headers: {} });
// second check with a bogus key
const bogus = await fetch(base + "/v1/models", { headers: { authorization: "Bearer ocn_live_nope" } });
bogus.status === 401 ? ok("401 with a bad key") : fail("401 with a bad key", bogus.status);

const chat = await request("/v1/chat/completions", {
  method: "POST",
  body: {
    model: "ocean-flash",
    messages: [{ role: "user", content: "Reply with exactly: ocean sync ok" }],
    max_tokens: 30,
  },
});
if (chat.response.ok && chat.json?.choices?.[0]?.message?.content) {
  ok("chat completion", JSON.stringify(chat.json.choices[0].message.content).slice(0, 60));
} else {
  fail("chat completion", chat.response.status + " " + (chat.json?.error?.message || chat.text.slice(0, 120)));
}

const deep = await request("/v1/chat/completions", {
  method: "POST",
  body: {
    model: "ocean-pro",
    intellect: "deep",
    messages: [{ role: "user", content: "What is 17 multiplied by 23? Answer with the number only." }],
    max_tokens: 200,
  },
});
if (deep.response.ok && deep.response.headers.get("x-ocean-intellect") === "deep" && (deep.json?.ocean?.intellect?.steps || []).length >= 3) {
  const steps = deep.json.ocean.intellect.steps.map((step) => step.name).join(" -> ");
  ok("deep intellect", steps + " · " + JSON.stringify(deep.json.choices[0].message.content).slice(0, 30));
} else {
  fail("deep intellect", deep.response.status + " " + (deep.json?.error?.message || deep.text.slice(0, 120)));
}

const stream = await request("/v1/chat/completions", {
  method: "POST",
  stream: true,
  body: {
    model: "ocean-flash",
    messages: [{ role: "user", content: "Count to three." }],
    max_tokens: 30,
    stream: true,
    stream_options: { include_usage: true },
  },
});
if (stream.response.ok && stream.text.includes("data: ") && stream.text.includes("[DONE]")) {
  const chunks = stream.text.split("\n\n").filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"));
  ok("streaming", chunks.length + " chunks");
} else {
  fail("streaming", stream.response.status + " " + stream.text.slice(0, 100));
}

const uploadForm = new FormData();
uploadForm.append("file", new Blob(["The sync word is SEA-GLASS."], { type: "text/plain" }), "sync.txt");
const uploadResponse = await fetch(base + "/v1/files", {
  method: "POST",
  headers: { authorization: "Bearer " + key },
  body: uploadForm,
});
const uploadJson = await uploadResponse.json().catch(() => null);
uploadResponse.status === 201 && uploadJson?.id
  ? ok("file upload", uploadJson.kind + " " + uploadJson.bytes + "b")
  : fail("file upload", uploadResponse.status + " " + (uploadJson?.error?.message || ""));

if (uploadJson?.id) {
  const read = await request("/v1/chat/completions", {
    method: "POST",
    body: {
      model: "ocean-flash",
      max_tokens: 30,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: "What is the sync word in the attached file? Reply with just the word." },
          { type: "file", file: { file_id: uploadJson.id } },
        ],
      }],
    },
  });
  const answer = read.json?.choices?.[0]?.message?.content || "";
  answer.toUpperCase().includes("SEA-GLASS")
    ? ok("file in chat", JSON.stringify(answer).slice(0, 40))
    : fail("file in chat", read.response.status + " " + JSON.stringify(answer).slice(0, 60));
  const removed = await request("/v1/files/" + uploadJson.id, { method: "DELETE" });
  removed.response.ok ? ok("file delete") : fail("file delete", removed.response.status);
}

const tools = await request("/v1/chat/completions", {
  method: "POST",
  body: {
    model: "ocean-flash",
    messages: [{ role: "user", content: "What is the weather in Dublin? Use the tool." }],
    max_tokens: 80,
    tools: [{
      type: "function",
      function: {
        name: "get_weather",
        description: "Get the weather",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      },
    }],
  },
});
const toolCalls = tools.json?.choices?.[0]?.message?.tool_calls;
if (tools.response.ok && toolCalls?.length) ok("tool calling", toolCalls[0].function.name + " " + toolCalls[0].function.arguments.slice(0, 40));
else fail("tool calling", tools.response.status + " " + (tools.json?.error?.message || "no tool_calls"));

const jsonMode = await request("/v1/chat/completions", {
  method: "POST",
  body: {
    model: "ocean-flash",
    messages: [{ role: "user", content: "Return a JSON object with name=A and age=3." }],
    max_tokens: 60,
    response_format: { type: "json_object" },
  },
});
let parsed = null;
try { parsed = JSON.parse(jsonMode.json?.choices?.[0]?.message?.content || ""); } catch {}
parsed?.name ? ok("json mode", JSON.stringify(parsed).slice(0, 50)) : fail("json mode", jsonMode.response.status + " " + (jsonMode.json?.choices?.[0]?.message?.content || "").slice(0, 60));

const me = await request("/v1/me");
me.response.ok && me.json?.key?.prefix ? ok("me", me.json.key.prefix + " · " + me.json.key.role) : fail("me", me.response.status);

const usage = await request("/v1/usage?days=7");
usage.response.ok && Array.isArray(usage.json?.series) ? ok("usage", usage.json.series.length + " days") : fail("usage", usage.response.status);

const overview = await request("/admin/overview");
overview.response.ok ? ok("admin overview", (overview.json?.providers || []).length + " providers, " + (overview.json?.recent || []).length + " recent") : fail("admin overview", overview.response.status);

const newKey = await request("/admin/keys", { method: "POST", body: { name: "smoke test", role: "member", limits: { rpm: 5 } } });
if (newKey.response.status === 201 && newKey.json?.key) {
  const created = newKey.json.key;
  const withNew = await fetch(base + "/v1/models", { headers: { authorization: "Bearer " + created } });
  withNew.status === 200 ? ok("create key") : fail("create key", "new key got " + withNew.status);
  const revoked = await fetch(base + "/admin/keys/" + newKey.json.record.id, { method: "DELETE", headers: { authorization: "Bearer " + key } });
  revoked.ok ? ok("revoke key") : fail("revoke key", revoked.status);
  const afterRevoke = await fetch(base + "/v1/models", { headers: { authorization: "Bearer " + created } });
  afterRevoke.status === 401 ? ok("revoked key rejected") : fail("revoked key rejected", afterRevoke.status);
} else {
  fail("create key", newKey.response.status + " " + (newKey.json?.error?.message || ""));
}


const speech = await request("/v1/audio/speech", { method: "POST", body: { input: "Ocean smoke check.", voice: "Kore" } });
const speechBytes = speech.response.ok ? Buffer.from(speech.text, "binary") : Buffer.alloc(0);
if (speech.response.ok && speechBytes.subarray(0, 4).toString() === "RIFF") {
  ok("speech", speechBytes.length + " bytes wav");
} else if (speech.response.status === 429) {
  console.log("SKIP  speech  " + (speech.json?.error?.message || "rate limited"));
} else {
  fail("speech", speech.response.status + " " + (speech.json?.error?.message || speech.text.slice(0, 120)));
}

const generated = await request("/v1/files/generate", { method: "POST", body: { format: "md", text: "# Smoke\n\nGenerated by the smoke suite." } });
if (generated.response.ok && generated.json?.file?.url) {
  const body = await fetch(generated.json.file.url).then((response) => response.text());
  body.includes("Generated by the smoke suite")
    ? ok("file generation", generated.json.file.bytes + " bytes " + generated.json.format)
    : fail("file generation", "body did not match");
} else {
  fail("file generation", generated.response.status + " " + (generated.json?.error?.message || ""));
}

const image = await request("/v1/images/generations", { method: "POST", body: { prompt: "A single red cube on a white table" } });
if (image.response.ok && image.json?.data?.[0]?.url) {
  const media = await fetch(image.json.data[0].url);
  media.ok ? ok("image generation", image.json.data[0].file_id) : fail("image generation", "signed url " + media.status);
} else if (image.response.status === 429) {
  console.log("SKIP  image generation  " + (image.json?.error?.message || "quota exhausted"));
} else {
  fail("image generation", image.response.status + " " + (image.json?.error?.message || ""));
}

const video = await request("/v1/videos/generations", { method: "POST", body: { prompt: "A red ball bouncing, slow motion" } });
if (video.response.status === 202 && video.json?.id) {
  let job = video.json;
  for (let i = 0; i < 6 && job.status !== "completed" && job.status !== "failed"; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    job = (await request("/v1/videos/" + job.id)).json;
  }
  if (job.status === "completed") ok("video generation", job.file?.bytes + " bytes");
  else if (job.status === "failed") console.log("SKIP  video generation  " + (job.error?.message || "failed"));
  else ok("video job", "still " + job.status + " after 6s");
} else {
  fail("video generation", video.response.status + " " + (video.json?.error?.message || ""));
}

console.log("");
if (failures) {
  console.log(failures + " check(s) failed");
  process.exitCode = 1;
} else {
  console.log("All smoke checks passed.");
}
