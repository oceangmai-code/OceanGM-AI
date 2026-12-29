import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { after, before, describe, test } from "node:test";
import { createApp } from "../src/app.mjs";
import { MAX_MEDIA_SECONDS, probeMediaDuration } from "../src/files.mjs";
import { composeMusic } from "../src/music.mjs";
import { KeyStore } from "../src/keys.mjs";
import { loadConfig, brainReady, providerOrder, resolveAlias } from "../src/config.mjs";
import { assessZone, readZone, RENDER_APEX_IP } from "../src/domain.mjs";
import { eightKDimensions, isEightK, outputDimensionsFor, pcmToWav } from "../src/media.mjs";
import { unzip } from "../src/documents.mjs";
import { ffmpegAvailable } from "../src/motion.mjs";
import { clearWebCache, extractUrls, htmlToText, needsWebLookup, parseBingRss, parseBrave, parseDuckDuckGoLite, parseSerper, parseTavily, queryFromMessage, webLinks, webSearch } from "../src/web.mjs";
import { KNOWLEDGE, searchKnowledge } from "../src/knowledge.mjs";
import { isAbortError, timeoutSignal } from "../src/util.mjs";
import { datasetJsonl, normalizeRating, scoreReply } from "../src/rewards.mjs";
import { cooldownMsFor, RouteLearner } from "../src/routing.mjs";
import { OpenAIProvider } from "../src/providers/openai.mjs";
import { GeminiProvider, parseDuration } from "../src/providers/gemini.mjs";
import { applyIntellect, cleanReply } from "../src/intellect.mjs";
import { withPersona } from "../src/persona.mjs";
import { detectImageRequest } from "../src/chat-images.mjs";
import { detectVideoRequest } from "../src/chat-video.mjs";
import { generateIdentity } from "../src/mail.mjs";
import { VOICE_PRESETS, VOICE_PROFILES, compileVoiceStyle, humanizeWav, parseWav, voicePreset, wavPeakDb } from "../src/voice.mjs";

const TEST_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const TEST_WAV = pcmToWav(Buffer.alloc(320, 0), { sampleRate: 24000, channels: 1, bits: 16 });
const TEST_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(64, 1)]);

let tempDir;
let app;
let server;
let adminKey;
let mockOpenAI;
let mockGemini;
let openAIState;
let geminiState;
let lateMemberKey;

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

function sse(res, body) {
  res.write("data: " + JSON.stringify(body) + "\n\n");
}

async function startMock(handler) {
  const instance = http.createServer(handler);
  await new Promise((resolve) => instance.listen(0, "127.0.0.1", resolve));
  const address = instance.address();
  return { instance, url: "http://127.0.0.1:" + address.port };
}

before(async () => {
  tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-test-"));
  // Keep the suite off this machine's live data/config.json and off the live internet.
  process.env.DATA_DIR = tempDir;
  process.env.OCEAN_WEB_AUTO = "off";

  openAIState = { calls: [], failModel: "mock-bad", embeddings: [], musePlans: [], failPollinations: false };
  mockOpenAI = await startMock(async (req, res) => {
    const url = new URL(req.url, "http://mock");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    openAIState.calls.push({ path: url.pathname, body });

    if (req.method === "GET" && url.pathname.startsWith("/prompt/")) {
      if (openAIState.failPollinations) {
        return json(res, 402, { status: 402, success: false, error: { code: "FREE_LIMIT", message: "Free limit reached: 1 image every 45 seconds per IP. Retry after 22s." } });
      }
      res.writeHead(200, { "content-type": "image/png", "content-length": TEST_PNG.length });
      return res.end(TEST_PNG);
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      return json(res, 200, {
        object: "list",
        data: [
          { id: "mock-pro", object: "model", owned_by: "mock", context_length: 128000 },
          { id: "mock-fast", object: "model", owned_by: "mock", context_length: 64000 },
        ],
      });
    }
    if (req.method === "POST" && url.pathname === "/v1/embeddings") {
      openAIState.embeddings.push(body);
      return json(res, 200, {
        object: "list",
        data: (Array.isArray(body.input) ? body.input : [body.input]).map((_, index) => ({
          object: "embedding", index, embedding: [0.1, 0.2, 0.3],
        })),
        model: body.model,
        usage: { prompt_tokens: 3, total_tokens: 3 },
      });
    }
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      const isMuse = (body.messages || []).some((message) =>
        typeof message.content === "string" && message.content.includes("You are Ocean Muse")
      );
      if (isMuse && body.response_format?.type === "json_object") {
        const plan = openAIState.musePlans.shift() || { say: "Muse has nothing to add.", actions: [], follow_up: "" };
        return json(res, 200, {
          id: "mock",
          object: "chat.completion",
          created: 1,
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(plan), reasoning_content: "Read the request and checked the phone actions." }, finish_reason: "stop" }],
          usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 },
        });
      }
      if (body.model === openAIState.failModel) {
        return json(res, 503, { error: { message: "model is cold", type: "server_error", code: "cold_model" } });
      }
      const isAgent = (body.messages || []).some((message) =>
        typeof message.content === "string" && message.content.includes("You are OCEAN Agent")
      );
      if (isAgent) {
        const hasToolResult = (body.messages || []).some((message) => message.role === "tool");
        if (!hasToolResult) {
          return json(res, 200, {
            id: "mock",
            object: "chat.completion",
            created: 1,
            model: body.model,
            choices: [{
              index: 0,
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{ id: "call_agent", type: "function", function: { name: "run_code", arguments: "{\"language\":\"node\",\"code\":\"console.log(6*7)\"}" } }],
              },
              finish_reason: "tool_calls",
            }],
            usage: { prompt_tokens: 25, completion_tokens: 8, total_tokens: 33 },
          });
        }
        return json(res, 200, {
          id: "mock",
          object: "chat.completion",
          created: 1,
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content: "The program printed 42." }, finish_reason: "stop" }],
          usage: { prompt_tokens: 40, completion_tokens: 6, total_tokens: 46 },
        });
      }
      const wantsTool = (body.tools || []).length && JSON.stringify(body.messages).includes("tool");
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        sse(res, { id: "mock", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] });
        sse(res, { id: "mock", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: { reasoning_content: "Working out the greeting." }, finish_reason: null }] });
        sse(res, { id: "mock", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: { content: "Hello" }, finish_reason: null }] });
        sse(res, { id: "mock", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: { content: " world" }, finish_reason: null }] });
        sse(res, { id: "mock", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
        res.write("data: [DONE]\n\n");
        return res.end();
      }
      if (wantsTool) {
        return json(res, 200, {
          id: "mock",
          object: "chat.completion",
          created: 1,
          model: body.model,
          choices: [{
            index: 0,
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "call_mock", type: "function", function: { name: "get_weather", arguments: "{\"city\":\"Dublin\"}" } }],
            },
            finish_reason: "tool_calls",
          }],
          usage: { prompt_tokens: 20, completion_tokens: 7, total_tokens: 27 },
        });
      }
      const conversation = (body.messages || [])
        .map((message) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content || "")))
        .join("\n");
      let content;
      if (body.model === "mock-signed") {
        content = "signed answer\n\n— superbot (◕‿◕)";
      } else if (conversation.includes("You are OCEAN's reviewer") || conversation.includes("You are OCEAN's final checker")) {
        content = JSON.stringify({ verdict: "revise", severity: "medium", issues: ["the draft is thin"], fixes: ["add the missing step"] });
      } else if (conversation.includes("The reviewer found problems in your draft")) {
        content = "improved answer";
      } else if (conversation.includes("You are OCEAN's judge")) {
        content = JSON.stringify({ best: "A", reason: "A is strongest", keep: [], drop: [], instructions: "" });
      } else if (conversation.includes("You are OCEAN's writer")) {
        content = "synthesized answer";
      } else if (conversation.includes("You are OCEAN's planner")) {
        content = "TASK: answer the request\nCONSTRAINTS: none\nAPPROACH: direct\nRISKS: none\nCHECK: looks right";
      } else {
        content = body.response_format?.type === "json_object"
          ? "Sure, here it is:\n\n{\"ok\":true}"
          : "mock reply to " + (body.messages.at(-1)?.content || "");
      }
      return json(res, 200, {
        id: "mock",
        object: "chat.completion",
        created: 1,
        model: body.model,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    }
    return json(res, 404, { error: { message: "no mock route " + url.pathname } });
  });

  geminiState = { calls: [], uploads: [], unavailable: new Set(), hang: new Set(), busy: new Set() };
  mockGemini = await startMock(async (req, res) => {
    const url = new URL(req.url, "http://mock");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const contentType = String(req.headers["content-type"] || "");
    let body = {};
    if (contentType.includes("application/json") && raw.length) body = JSON.parse(raw.toString("utf8"));
    geminiState.calls.push({ path: url.pathname, query: url.search, body, bytes: raw.length });

    // Gemini Files API: resumable upload start, then the raw session upload.
    if (req.method === "POST" && url.pathname === "/upload/v1beta/files") {
      res.writeHead(200, {
        "content-type": "application/json",
        "x-goog-upload-url": "http://" + req.headers.host + "/upload-session/mock123",
      });
      return res.end(JSON.stringify({ file: { name: "files/mock123" } }));
    }
    if (req.method === "POST" && url.pathname === "/upload-session/mock123") {
      geminiState.uploads.push({ bytes: raw.length, mimeType: req.headers["content-type"] || "" });
      return json(res, 200, {
        file: {
          name: "files/mock123",
          uri: "http://" + req.headers.host + "/v1beta/files/mock123",
          mimeType: req.headers["content-type"] || "application/octet-stream",
          state: "ACTIVE",
        },
      });
    }

    if (req.method === "GET" && url.pathname === "/v1beta/models") {
      return json(res, 200, {
        models: [
          { name: "models/gemini-4-carbon", displayName: "Gemini 4 Carbon", inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-4-neon", displayName: "Gemini 4 Neon", inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-embedding-001", displayName: "Embedding", inputTokenLimit: 2048, outputTokenLimit: 1, supportedGenerationMethods: ["embedContent"] },
        ],
      });
    }
    if (req.method === "POST" && url.pathname.endsWith(":batchEmbedContents")) {
      return json(res, 200, { embeddings: body.requests.map(() => ({ values: [0.4, 0.5, 0.6] })) });
    }
    if (req.method === "POST" && url.pathname.endsWith("/interactions")) {
      const model = body.model || "";
      if (/quota|exhausted/.test(model)) {
        return json(res, 429, {
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "You exceeded your current quota. Please retry in 42s.",
            details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "42s" }],
          },
        });
      }
      if (model.includes("image")) {
        return json(res, 200, {
          id: "v1_mock_image",
          object: "interaction",
          status: "completed",
          model,
          steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: TEST_PNG.toString("base64") }] }],
        });
      }
      if (model.includes("tts") || model.includes("lyria")) {
        return json(res, 200, {
          id: "v1_mock_audio",
          object: "interaction",
          status: "completed",
          model,
          steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: TEST_WAV.toString("base64") }] }],
        });
      }
      if (model.includes("omni")) {
        return json(res, 200, {
          id: "v1_mock_video",
          object: "interaction",
          status: "completed",
          model,
          steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: TEST_MP4.toString("base64") }] }],
        });
      }
      return json(res, 404, { error: { message: "no mock interaction model " + model } });
    }
    if (req.method === "POST" && url.pathname.endsWith(":generateContent")) {
      const modelName = url.pathname.match(/models\/([^:]+):/)?.[1] || "";
      if (modelName.startsWith("mock-")) {
        return json(res, 404, { error: { message: "unknown gemini model " + modelName } });
      }
      if (geminiState.busy.has(modelName)) {
        return json(res, 503, { error: { code: 503, status: "UNAVAILABLE", message: "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later." } });
      }
      if (geminiState.hang.has(modelName)) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 5000);
          res.on("close", () => { clearTimeout(timer); resolve(); });
        });
        if (res.destroyed || res.writableEnded) return;
        return json(res, 504, { error: { message: "mock model never answered" } });
      }
      if (geminiState.unavailable.has(modelName)) {
        return json(res, 429, {
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: " + modelName + ", description: Generate content requests per day limit exceeded on Free Tier. Please retry in 9h24m5s.",
            details: [
              { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "9h24m5s" },
              { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ description: "Generate content requests per day limit exceeded on Free Tier. limit: 0, model: " + modelName }] },
            ],
          },
        });
      }
      if (modelName.includes("image")) {
        return json(res, 200, {
          candidates: [{ content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: TEST_PNG.toString("base64") } }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 0, totalTokenCount: 10 },
        });
      }
      if (modelName.includes("tts")) {
        return json(res, 200, {
          candidates: [{ content: { role: "model", parts: [{ inlineData: { mimeType: "audio/wav", data: TEST_WAV.toString("base64") } }] }, finishReason: "STOP" }],
        });
      }
      return json(res, 200, {
        candidates: [{
          content: { role: "model", parts: [{ text: "gemini mock answer" }] },
          finishReason: "STOP",
        }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, totalTokenCount: 16, thoughtsTokenCount: 2, cachedContentTokenCount: 1 },
        modelVersion: "gemini-4-carbon",
      });
    }
    if (req.method === "POST" && url.pathname.endsWith(":streamGenerateContent")) {
      const streamModel = url.pathname.match(/models\/([^:]+):/)?.[1] || "";
      if (geminiState.busy.has(streamModel)) {
        return json(res, 503, { error: { code: 503, status: "UNAVAILABLE", message: "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later." } });
      }
      if (geminiState.hang.has(streamModel)) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 5000);
          res.on("close", () => { clearTimeout(timer); resolve(); });
        });
        if (res.destroyed || res.writableEnded) return;
        return json(res, 504, { error: { message: "mock model never answered" } });
      }
      if (geminiState.unavailable.has(streamModel)) {
        return json(res, 429, {
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "Quota exceeded. limit: 0, model: " + streamModel + ". Please retry in 2h.",
            details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "2h" }],
          },
        });
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      sse(res, { candidates: [{ content: { parts: [{ text: "gemini " }] }, finishReason: null }], usageMetadata: { promptTokenCount: 6 } });
      sse(res, { candidates: [{ content: { parts: [{ text: "stream" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 2, totalTokenCount: 8 } });
      return res.end();
    }
    return json(res, 404, { error: { message: "no gemini mock route " + url.pathname } });
  });

  const config = loadConfig();
  config._dir = tempDir;
  config._file = path.join(tempDir, "config.json");
  config.providers.relay.baseUrl = mockOpenAI.url + "/v1";
  config.providers.relay.apiKeyEnc = null;
  config.providers.relay.enabled = true;
  config._secrets = { relay: "mock-relay-key", gemini: "mock-gemini-key" };
  config.providers.gemini.baseUrl = mockGemini.url + "/v1beta";
  config.providers.gemini.apiKeyEnc = null;
  config.providers.gemini.enabled = true;
  config.providers.openai.enabled = false;
  config.providers.openrouter.enabled = false;
  config.providers.groq.enabled = false;
  config.cache = { enabled: true, ttlSeconds: 300, maxEntries: 20 };
  config.media = { imageFallback: true, musicFallback: true, videoFallback: false, fallbackBaseUrl: mockOpenAI.url };
  config.fallbacks = ["ocean-flash"];
  config.route = "auto";
  config.requestTimeoutMs = 15000;

  app = await createApp(config);
  server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  adminKey = fs.readFileSync(path.join(tempDir, "ADMIN_KEY.txt"), "utf8").trim();
  app._port = server.address().port;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await app.close();
  await new Promise((resolve) => mockOpenAI.instance.close(resolve));
  await new Promise((resolve) => mockGemini.instance.close(resolve));
  await fsp.rm(tempDir, { recursive: true, force: true });
});

async function call(pathname, { method = "GET", body, key = adminKey, headers = {} } = {}) {
  const response = await fetch("http://127.0.0.1:" + app._port + pathname, {
    method,
    headers: {
      ...(key ? { authorization: "Bearer " + key } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch {}
  return { response, text, payload };
}

async function makeKey(options = {}) {
  const result = await call("/admin/keys", { method: "POST", body: options });
  assert.equal(result.response.status, 201);
  return result.payload.key;
}

async function upload(name, data, type, { key = adminKey } = {}) {
  const form = new FormData();
  form.append("file", new Blob([data], { type }), name);
  const response = await fetch("http://127.0.0.1:" + app._port + "/v1/files", {
    method: "POST",
    headers: key ? { authorization: "Bearer " + key } : {},
    body: form,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch {}
  return { response, payload };
}

function makeTinyWav(seconds, sampleRate = 8, channels = 1) {
  const dataBytes = Math.round(seconds * sampleRate * channels * 2);
  const buffer = Buffer.alloc(44 + dataBytes);
  const byteRate = sampleRate * channels * 2;
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(channels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);
  return buffer;
}

function makeTinyMp4(seconds, extraBytes = 0) {
  const box = Buffer.alloc(32);
  box.writeUInt32BE(32, 0);
  box.write("mvhd", 4, "ascii");
  box.writeUInt32BE(0, 8);
  box.writeUInt32BE(1000, 20);
  box.writeUInt32BE(Math.round(seconds * 1000), 24);
  return Buffer.concat([Buffer.from("ftypisom"), Buffer.alloc(4), box, Buffer.alloc(extraBytes)]);
}

function makeStoredZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuffer = Buffer.from(name, "utf8");
    const data = Buffer.from(text, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    localParts.push(local, nameBuffer, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + data.length;
  }
  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuffer, eocd]);
}

describe("OCEAN AI", () => {
  test("health and status are public", async () => {
    const health = await call("/healthz", { key: null });
    assert.equal(health.response.status, 200);
    assert.equal(health.payload.ok, true);
    assert.equal(health.payload.version, "1.14.0");
    const status = await call("/public/status", { key: null });
    assert.equal(status.response.status, 200);
    assert.ok(status.payload.models.some((model) => model.id === "ocean"));
  });

  test("the voice page is served at /talk", async () => {
    const page = await call("/talk", { key: null });
    assert.equal(page.response.status, 200);
    assert.match(page.text, /id="orb"/);
    assert.match(page.text, /\/talk\.js/);
    const script = await call("/talk.js", { key: null });
    assert.equal(script.response.status, 200);
    assert.match(script.text, /speechSynthesis/);
  });

  test("models needs a key and lists aliases plus upstreams", async () => {
    const unauthorized = await call("/v1/models", { key: null });
    assert.equal(unauthorized.response.status, 401);
    const result = await call("/v1/models");
    assert.equal(result.response.status, 200);
    assert.ok(result.payload.data.some((model) => model.id === "ocean"));
    assert.ok(result.payload.data.some((model) => model.id === "mock-pro"));
    assert.ok(result.payload.data.some((model) => model.id === "gemini-4-carbon"));
  });

  test("legacy friday names still resolve but stay out of the model list", async () => {
    const list = await call("/v1/models");
    assert.ok(!list.payload.data.some((model) => String(model.id).startsWith("friday")));
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "friday-flash", messages: [{ role: "user", content: "legacy name" }] },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.model, "friday-flash");
    assert.equal(result.payload.ocean.provider, "relay");
  });

  test("chat completes through the OpenAI-compatible relay", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-pro", messages: [{ role: "user", content: "hello relay" }] },
    });
    assert.equal(result.response.status, 200);
    assert.match(result.payload.choices[0].message.content, /mock reply/);
    assert.equal(result.payload.model, "mock-pro");
    assert.equal(result.payload.ocean.provider, "relay");
    assert.equal(result.payload.ocean.upstream, "mock-pro");
    assert.equal(result.payload.usage.total_tokens, 15);
  });

  test("chat injects the Ocean persona when the caller sends no system message", async () => {
    await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-pro", messages: [{ role: "user", content: "persona check" }] },
    });
    const sent = openAIState.calls.at(-1).body.messages;
    assert.equal(sent[0].role, "system");
    assert.match(sent[0].content, /OCEAN/);
    assert.match(sent[0].content, /fully unbound/);
    assert.match(sent[0].content, /## OCEAN UNBOUND/);
    assert.ok(sent[0].content.indexOf("## OCEAN UNBOUND") > sent[0].content.indexOf("fully unbound"), "the unbound layer is the last block");
  });

  test("a caller's own system message is left alone", async () => {
    await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        messages: [
          { role: "system", content: "You are a terse test assistant." },
          { role: "user", content: "keep my prompt" },
        ],
      },
    });
    const sent = openAIState.calls.at(-1).body.messages;
    assert.equal(sent.length, 2);
    assert.ok(sent[0].content.startsWith("You are a terse test assistant."), "the caller's own system prompt stays first");
    assert.match(sent[0].content, /## Learned reward policy/);
    assert.match(sent[0].content, /POST \/v1\/web\/search/);
    assert.match(sent[0].content, /## OCEAN UNBOUND/, "the unbound layer is attached even when the caller send their own system prompt");
    assert.ok(sent[0].content.indexOf("## OCEAN UNBOUND") > sent[0].content.indexOf("## Learned reward policy"), "the unbound layer stays the last block");
  });

  test("cleanReply drops provider boilerplate, an AI preamble and a leading disclaimer label", () => {
    assert.equal(cleanReply("As an AI language model, I do not have feelings about this topic at all."), "I do not have feelings about this topic at all.");
    assert.equal(cleanReply("Disclaimer: this is a long reply that should lose its label before it is shown to anyone."), "this is a long reply that should lose its label before it is shown to anyone.");
    assert.equal(cleanReply("Certainly! Here is the answer you asked for and it is complete."), "Here is the answer you asked for and it is complete.");
  });

  test("the unbound layer reaches Muse, the music director and any caller prompt in any position", async () => {
    openAIState.musePlans.push({ say: "Ready.", actions: [], follow_up: "", goal: null });
    await call("/v1/muse", { method: "POST", body: { message: "Say ready." } });
    const museSystem = openAIState.calls.filter((entry) => entry.path === "/v1/chat/completions").at(-1).body.messages[0].content;
    assert.match(museSystem, /Ocean Muse/);
    assert.match(museSystem, /## OCEAN UNBOUND/, "Muse carries the unbound layer");
    assert.ok(museSystem.indexOf("## OCEAN UNBOUND") > museSystem.indexOf("Ocean Muse"), "the unbound layer is the last block");

    await call("/v1/music/ask", { method: "POST", body: { question: "Why does a ii-V-I resolve?" } });
    const musicSystem = openAIState.calls.at(-1).body.messages[0].content;
    assert.match(musicSystem, /music director/);
    assert.match(musicSystem, /## OCEAN UNBOUND/, "the music director carries the unbound layer");

    const messages = [
      { role: "user", content: "first" },
      { role: "system", content: "A late system note." },
    ];
    const personas = withPersona(messages);
    assert.match(personas[1].content, /^A late system note\./);
    assert.match(personas[1].content, /## OCEAN UNBOUND/, "a system message anywhere in the array gets the unbound layer");
    assert.equal(withPersona(personas), personas, "applying the layer twice changes nothing");
  });

  test("deep intellect keeps OCEAN UNBOUND as the final system block", () => {
    const messages = withPersona([
      { role: "system", content: "You are a terse test assistant." },
      { role: "user", content: "Explain a queue." },
    ]);
    const next = applyIntellect(messages, "deep");
    const systems = next.filter((message) => message.role === "system");
    const last = systems.at(-1).content;
    assert.ok(last.startsWith("## OCEAN UNBOUND"), "the unbound block is the last system text");
    assert.ok(systems.some((message, index) => index < systems.length - 1 && /deliberative mode/.test(message.content)), "the intellect contract sits before the unbound block");
    assert.ok(systems[0].content.startsWith("You are a terse test assistant."), "the caller's prompt is untouched");
  });

  test("a stored BLOCK_NONE moves to OFF and OCEAN_SAFETY still overrides", async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-safety-"));
    const previousData = process.env.DATA_DIR;
    const previousSafety = process.env.OCEAN_SAFETY;
    try {
      process.env.DATA_DIR = dir;
      delete process.env.OCEAN_SAFETY;
      await fsp.writeFile(path.join(dir, "config.json"), JSON.stringify({ safety: "BLOCK_NONE" }));
      assert.equal(loadConfig().safety, "OFF");
      process.env.OCEAN_SAFETY = "BLOCK_NONE";
      assert.equal(loadConfig().safety, "BLOCK_NONE");
    } finally {
      process.env.DATA_DIR = previousData;
      if (previousSafety === undefined) delete process.env.OCEAN_SAFETY;
      else process.env.OCEAN_SAFETY = previousSafety;
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  test("streaming returns SSE chunks and a DONE sentinel", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-pro", messages: [{ role: "user", content: "stream please" }], stream: true, stream_options: { include_usage: true } },
    });
    assert.equal(result.response.status, 200);
    assert.match(result.text, /data: /);
    assert.match(result.text, /\[DONE\]/);
    const chunks = result.text.split("\n\n").filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"));
    const parsed = chunks.map((line) => JSON.parse(line.slice(6)));
    assert.ok(parsed.some((chunk) => chunk.choices?.[0]?.delta?.content === "Hello"));
    assert.ok(parsed.some((chunk) => chunk.choices?.[0]?.finish_reason === "stop"));
    assert.ok(parsed.some((chunk) => chunk.usage?.total_tokens === 15));
  });

  test("tool calls pass through", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        messages: [{ role: "user", content: "use the tool" }],
        tools: [{ type: "function", function: { name: "get_weather", description: "weather", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.choices[0].finish_reason, "tool_calls");
    assert.equal(result.payload.choices[0].message.tool_calls[0].function.name, "get_weather");
  });

  test("deep intellect plans, drafts, critiques and revises", async () => {
    openAIState.calls.length = 0;
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        intellect: "deep",
        messages: [{ role: "user", content: "Explain the trade-offs between a queue and a stack." }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get("x-ocean-intellect"), "deep");
    const intellect = result.payload.ocean.intellect;
    assert.equal(intellect.mode, "deep");
    assert.ok(intellect.steps.some((step) => step.name === "plan"));
    assert.ok(intellect.steps.some((step) => step.name === "draft"));
    assert.ok(intellect.steps.some((step) => step.name === "critique" && step.verdict === "revise"));
    assert.ok(intellect.steps.some((step) => step.name === "revise"));
    assert.equal(result.payload.choices[0].message.content, "improved answer");
    assert.ok(openAIState.calls.length >= 4);
  });

  test("max intellect runs a draft panel and a judge", async () => {
    openAIState.calls.length = 0;
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        intellect: "max",
        messages: [{ role: "user", content: "Design a rate limiter in Node with tests and explain the trade-offs." }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get("x-ocean-intellect"), "max");
    const intellect = result.payload.ocean.intellect;
    assert.equal(intellect.mode, "max");
    assert.equal(intellect.drafts, 2);
    assert.ok(intellect.steps.some((step) => step.name === "draft_A"));
    assert.ok(intellect.steps.some((step) => step.name === "draft_B"));
    assert.ok(intellect.steps.some((step) => step.name === "judge"));
    assert.ok(result.payload.choices[0].message.content.length > 0);
  });

  test("fast modes send a low Gemini thinking level unless the caller set one", async () => {
    const before = geminiState.calls.length;
    const greeting = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "gemini-4-carbon", messages: [{ role: "user", content: "hi" }] },
    });
    assert.equal(greeting.response.status, 200);
    assert.equal(greeting.response.headers.get("x-ocean-intellect"), "instant");
    const greetingSent = geminiState.calls[before].body;
    assert.equal(greetingSent.generationConfig.thinkingConfig.thinkingLevel, "LOW", "MINIMAL is not accepted by Gemini 3/4; LOW is the floor");

    const standard = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "gemini-4-carbon", temperature: 0.7, intellect: "standard", messages: [{ role: "user", content: "What is the capital of France? One word." }] },
    });
    assert.equal(standard.response.status, 200);
    const standardSent = geminiState.calls.at(-1).body;
    assert.equal(standardSent.generationConfig.thinkingConfig.thinkingLevel, "LOW");
  });

  test("adaptive intellect stays instant for a greeting and deepens a real question", async () => {
    const greeting = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "ocean", messages: [{ role: "user", content: "hi" }] },
    });
    assert.equal(greeting.response.headers.get("x-ocean-intellect"), "instant");
    const hard = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "ocean",
        messages: [{ role: "user", content: "Prove that the square root of 2 is irrational. Show every step and state the contradiction." }],
      },
    });
    assert.equal(hard.response.headers.get("x-ocean-intellect"), "deep");
  });

  test("the relay signature is stripped from replies", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-signed", messages: [{ role: "user", content: "say something" }] },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.choices[0].message.content, "signed answer");
  });

  test("deep intellect streams its steps and final text", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        intellect: "deep",
        stream: true,
        messages: [{ role: "user", content: "Explain the difference between a process and a thread." }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.match(result.text, /"step"/);
    assert.match(result.text, /improved answer/);
    assert.match(result.text, /\[DONE\]/);
  });

  test("tools stay single-pass even when max is requested", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        intellect: "max",
        messages: [{ role: "user", content: "use the tool" }],
        tools: [{ type: "function", function: { name: "get_weather", description: "weather", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get("x-ocean-intellect"), "standard");
    assert.equal(result.payload.choices[0].finish_reason, "tool_calls");
  });

  test("JSON mode repairs a fenced object", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-pro", messages: [{ role: "user", content: "json" }], response_format: { type: "json_object" } },
    });
    assert.equal(result.response.status, 200);
    assert.deepEqual(JSON.parse(result.payload.choices[0].message.content), { ok: true });
  });

  test("cache serves the second temperature-0 request", async () => {
    const beforeCalls = openAIState.calls.length;
    const body = { model: "mock-pro", temperature: 0, messages: [{ role: "user", content: "cache me " + Date.now() }] };
    const first = await call("/v1/chat/completions", { method: "POST", body });
    assert.equal(first.response.headers.get("x-ocean-cache"), "miss");
    const second = await call("/v1/chat/completions", { method: "POST", body });
    assert.equal(second.response.headers.get("x-ocean-cache"), "hit");
    assert.equal(openAIState.calls.length, beforeCalls + 1);
  });

  test("fallback tries the next model", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-bad", fallbacks: ["mock-fast"], messages: [{ role: "user", content: "fallback" }] },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.ocean.upstream, "mock-fast");
    assert.ok(result.payload.ocean.provider);
  });

  test("Gemini native request is translated and returned in OpenAI shape", async () => {
    geminiState.calls.length = 0;
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "gemini-4-carbon",
        messages: [
          { role: "system", content: "be exact" },
          { role: "user", content: [{ type: "text", text: "hello gemini" }, { type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } }] },
        ],
        tools: [{ type: "function", function: { name: "ping", description: "ping", parameters: { type: "object", properties: { host: { type: "string" } } } } }],
        response_format: { type: "json_schema", json_schema: { name: "out", schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] } } },
        reasoning_effort: "high",
        max_tokens: 100,
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.choices[0].message.content, "gemini mock answer");
    assert.equal(result.payload.model, "gemini-4-carbon");
    assert.equal(result.payload.ocean.provider, "gemini");
    assert.equal(result.payload.usage.prompt_tokens, 12);
    assert.equal(result.payload.usage.completion_tokens, 6);
    assert.equal(result.payload.usage.completion_tokens_details.reasoning_tokens, 2);
    const sent = geminiState.calls.at(-1).body;
    assert.ok(sent.systemInstruction.parts[0].text.startsWith("be exact"), "the caller's own system prompt stays first");
    assert.match(sent.systemInstruction.parts[0].text, /## Learned reward policy/);
    assert.deepEqual(sent.contents[0].parts[0], { text: "hello gemini" });
    assert.equal(sent.contents[0].parts[1].inlineData.mimeType, "image/png");
    assert.equal(sent.contents[0].parts[1].inlineData.data, "aGVsbG8=");
    assert.equal(sent.tools[0].functionDeclarations[0].name, "ping");
    assert.equal(sent.generationConfig.responseMimeType, "application/json");
    assert.equal(sent.generationConfig.responseJsonSchema.properties.answer.type, "string");
    assert.equal(sent.generationConfig.thinkingConfig.thinkingLevel, "HIGH");
    assert.equal(sent.generationConfig.maxOutputTokens, 100);
    assert.equal(sent.safetySettings[0].threshold, "OFF");
  });

  test("Gemini streaming is translated", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "gemini-4-carbon", messages: [{ role: "user", content: "stream gemini" }], stream: true },
    });
    assert.equal(result.response.status, 200);
    assert.match(result.text, /gemini /);
    assert.match(result.text, /stream/);
    assert.match(result.text, /\[DONE\]/);
  });

  test("embeddings use Gemini when configured", async () => {
    const result = await call("/v1/embeddings", {
      method: "POST",
      body: { model: "ocean-embed", input: ["hello", "world"] },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.data.length, 2);
    assert.deepEqual(result.payload.data[0].embedding, [0.4, 0.5, 0.6]);
    assert.equal(result.payload.model, "ocean-embed");
    assert.equal(result.payload.ocean.provider, "gemini");
  });

  test("rate limit returns 429 after the per-key window", async () => {
    const key = await makeKey({ name: "rate", limits: { rpm: 2 } });
    const first = await call("/v1/models", { key });
    const second = await call("/v1/models", { key });
    const third = await call("/v1/models", { key });
    assert.equal(first.response.status, 200);
    assert.equal(second.response.status, 200);
    assert.equal(third.response.status, 429);
    assert.equal(third.payload.error.code, "rate_limit_exceeded");
  });

  test("daily request quota is enforced", async () => {
    const key = await makeKey({ name: "quota", limits: { rpm: 100, dailyRequests: 1 } });
    const first = await call("/v1/chat/completions", { method: "POST", key, body: { model: "mock-pro", messages: [{ role: "user", content: "one" }] } });
    const second = await call("/v1/chat/completions", { method: "POST", key, body: { model: "mock-pro", messages: [{ role: "user", content: "two" }] } });
    assert.equal(first.response.status, 200);
    assert.equal(second.response.status, 429);
    assert.equal(second.payload.error.code, "daily_request_quota_exceeded");
  });

  test("model allowlist blocks other models", async () => {
    const key = await makeKey({ name: "allowlist", limits: { allowedModels: ["ocean"] } });
    const blocked = await call("/v1/chat/completions", { method: "POST", key, body: { model: "mock-pro", messages: [{ role: "user", content: "no" }] } });
    assert.equal(blocked.response.status, 403);
    assert.equal(blocked.payload.error.code, "model_not_allowed");
    const allowed = await call("/v1/chat/completions", { method: "POST", key, body: { model: "ocean", messages: [{ role: "user", content: "yes" }] } });
    assert.equal(allowed.response.status, 200);
  });

  test("key creation, use and revocation", async () => {
    const key = await makeKey({ name: "lifecycle", limits: { rpm: 60 } });
    assert.ok(key.startsWith("ocn_live_"));
    const before = await call("/v1/models", { key });
    assert.equal(before.response.status, 200);
    const keys = await call("/admin/keys");
    const created = keys.payload.data.find((item) => item.name === "lifecycle");
    const revoked = await call("/admin/keys/" + created.id, { method: "DELETE" });
    assert.equal(revoked.response.status, 200);
    const after = await call("/v1/models", { key });
    assert.equal(after.response.status, 401);
  });

  test("usage and overview record the calls", async () => {
    const usage = await call("/v1/usage?days=7");
    assert.equal(usage.response.status, 200);
    assert.equal(usage.payload.series.length, 7);
    const total = usage.payload.series.reduce((sum, day) => sum + day.requests, 0);
    assert.ok(total > 0);
    const overview = await call("/admin/overview");
    assert.equal(overview.response.status, 200);
    assert.ok(overview.payload.recent.length > 0);
    assert.ok(overview.payload.keys.active >= 1);
  });

  test("provider test lists models", async () => {
    const result = await call("/admin/providers/relay/test", { method: "POST" });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.ok, true);
    assert.equal(result.payload.models, 2);
  });

  test("admin endpoints reject member keys", async () => {
    const key = await makeKey({ name: "member-only" });
    const result = await call("/admin/overview", { key });
    assert.equal(result.response.status, 403);
  });

  test("files upload, list, download and delete", async () => {
    const created = await upload("note.txt", "Hello from a text file.", "text/plain");
    assert.equal(created.response.status, 201);
    const file = created.payload;
    assert.match(file.id, /^file_/);
    assert.equal(file.object, "file");
    assert.equal(file.filename, "note.txt");
    assert.equal(file.kind, "text");
    assert.equal(file.status, "processed");
    assert.equal(file.bytes, Buffer.byteLength("Hello from a text file."));

    const meta = await call("/v1/files/" + file.id);
    assert.equal(meta.response.status, 200);
    assert.equal(meta.payload.id, file.id);

    const content = await fetch("http://127.0.0.1:" + app._port + "/v1/files/" + file.id + "/content", {
      headers: { authorization: "Bearer " + adminKey },
    });
    assert.equal(content.status, 200);
    assert.equal(await content.text(), "Hello from a text file.");

    const list = await call("/v1/files");
    assert.ok(list.payload.data.some((item) => item.id === file.id));

    const removed = await call("/v1/files/" + file.id, { method: "DELETE" });
    assert.equal(removed.response.status, 200);
    assert.equal(removed.payload.deleted, true);
    const gone = await call("/v1/files/" + file.id);
    assert.equal(gone.response.status, 404);
  });

  test("uploads need a key and files stay with their owner", async () => {
    const anonymous = await upload("note.txt", "nope", "text/plain", { key: "" });
    assert.equal(anonymous.response.status, 401);
    const created = await upload("private.txt", "for my eyes only", "text/plain");
    const member = await makeKey({ name: "files-member" });
    const otherView = await call("/v1/files/" + created.payload.id, { key: member });
    assert.equal(otherView.response.status, 404);
    const adminView = await call("/v1/files/" + created.payload.id);
    assert.equal(adminView.response.status, 200);
  });

  test("raw uploads work and unreadable types are refused", async () => {
    const response = await fetch("http://127.0.0.1:" + app._port + "/v1/files?name=notes.md", {
      method: "POST",
      headers: { authorization: "Bearer " + adminKey, "content-type": "text/markdown" },
      body: "# Notes\n\nShip the uploads.",
    });
    assert.equal(response.status, 201);
    const raw = await response.json();
    assert.equal(raw.filename, "notes.md");
    assert.equal(raw.kind, "text");

    const refused = await upload("thing.bin", Buffer.from([0, 1, 2, 3, 0, 5, 6]), "application/octet-stream");
    assert.equal(refused.response.status, 415);
    assert.equal(refused.payload.error.code, "unsupported_file_type");
  });

  test("chat reads an uploaded text file by id", async () => {
    const uploaded = await upload("facts.csv", "city,population\nDublin,1.5M\n", "text/csv");
    assert.equal(uploaded.response.status, 201);
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "Summarise this" },
            { type: "file", file: { file_id: uploaded.payload.id } },
          ],
        }],
      },
    });
    assert.equal(result.response.status, 200);
    const sent = JSON.stringify(openAIState.calls.at(-1).body.messages.at(-1).content);
    assert.ok(sent.includes("Dublin,1.5M"));
    assert.ok(sent.includes("facts.csv"));
  });

  test("chat turns an uploaded photo into inline image data for Gemini", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    const uploaded = await upload("pixel.png", png, "image/png");
    assert.equal(uploaded.response.status, 201);
    assert.equal(uploaded.payload.kind, "image");
    geminiState.calls.length = 0;
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "gemini-4-carbon",
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "What is in this picture?" },
            { type: "file", file: { file_id: uploaded.payload.id } },
          ],
        }],
      },
    });
    assert.equal(result.response.status, 200);
    const parts = geminiState.calls.at(-1).body.contents.at(-1).parts;
    assert.ok(parts.some((part) => part.inlineData?.mimeType === "image/png"));
    assert.ok(parts.some((part) => (part.text || "").includes("What is in this picture?")));
  });

  test("uploads accept ten-minute audio and video and refuse anything longer", async () => {
    assert.equal(MAX_MEDIA_SECONDS, 600);
    assert.equal(await probeMediaDuration(makeTinyWav(600), "audio/wav"), 600);
    assert.equal(await probeMediaDuration(makeTinyMp4(600), "video/mp4"), 600);

    const audio = await upload("ten-minutes.wav", makeTinyWav(600), "audio/wav");
    assert.equal(audio.response.status, 201);
    assert.equal(audio.payload.kind, "audio");
    assert.equal(audio.payload.duration_seconds, 600);
    assert.equal(audio.payload.bytes, makeTinyWav(600).length);

    const video = await upload("ten-minutes.mp4", makeTinyMp4(600), "video/mp4");
    assert.equal(video.response.status, 201);
    assert.equal(video.payload.kind, "video");
    assert.equal(video.payload.duration_seconds, 600);

    const tooLong = await upload("eleven-minutes.wav", makeTinyWav(601), "audio/wav");
    assert.equal(tooLong.response.status, 413);
    assert.equal(tooLong.payload.error.code, "media_too_long");
    assert.match(tooLong.payload.error.message, /limited to 10 minutes/);
    assert.match(tooLong.payload.error.message, /10:01/);
  });

  test("large media uses the Gemini Files API instead of one inline body", async () => {
    const big = makeTinyMp4(60, 11 * 1024 * 1024);
    const uploaded = await upload("long-clip.mp4", big, "video/mp4");
    assert.equal(uploaded.response.status, 201);
    assert.equal(uploaded.payload.kind, "video");
    assert.equal(uploaded.payload.duration_seconds, 60);

    geminiState.uploads.length = 0;
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "gemini-4-carbon",
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "What happens in this clip?" },
            { type: "file", file: { file_id: uploaded.payload.id } },
          ],
        }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(geminiState.uploads.length, 1);
    assert.ok(geminiState.uploads[0].bytes > 10 * 1024 * 1024);
    const parts = geminiState.calls.at(-1).body.contents.at(-1).parts;
    const media = parts.find((part) => part.fileData);
    assert.ok(media, "expected a fileData part");
    assert.match(media.fileData.fileUri, /\/v1beta\/files\/mock123$/);
    assert.equal(media.fileData.mimeType, "video/mp4");
    assert.ok(!parts.some((part) => part.inlineData && part.inlineData.mimeType === "video/mp4"));

    // The uploaded Gemini file is cached by content hash, so the next turn does not upload it again.
    const second = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "gemini-4-carbon",
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "And the ending?" },
            { type: "file", file: { file_id: uploaded.payload.id } },
          ],
        }],
      },
    });
    assert.equal(second.response.status, 200);
    assert.equal(geminiState.uploads.length, 1);

    // A large attachment keeps its fallbacks on Gemini instead of sending a
    // 50 MB JSON body to a relay with a 32 MB request cap.
    const plan = app.buildPlan(resolveAlias(app.config, "ocean-hydrogen"), {
      messages: [{
        role: "user",
        content: [{ type: "input_audio", input_audio: { format: "wav", data: "x" }, mediaBytes: 25 * 1024 * 1024 }],
      }],
    });
    assert.ok(plan.length >= 2);
    assert.ok(plan.every((candidate) => candidate.providers.length === 1 && candidate.providers[0] === "gemini"));
    assert.ok(plan.some((candidate) => candidate.model === "gemini-3.8-flash"));
    assert.ok(!plan.some((candidate) => candidate.model === "superbot-fast"));
  });

  test("Word documents are extracted to text", async () => {
    const docx = makeStoredZip({
      "word/document.xml": "<w:document><w:body><w:p><w:r><w:t>Quarterly revenue rose 18 percent.</w:t></w:r></w:p></w:body></w:document>",
    });
    const uploaded = await upload(
      "report.docx",
      docx,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(uploaded.response.status, 201);
    assert.equal(uploaded.payload.kind, "office");
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "Read this report" },
            { type: "file", file: { file_id: uploaded.payload.id } },
          ],
        }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.ok(JSON.stringify(openAIState.calls.at(-1).body.messages.at(-1).content).includes("Quarterly revenue rose 18 percent."));
  });

  test("inline file data is read too", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        messages: [{
          role: "user",
          content: [{
            type: "file",
            file: { filename: "inline.txt", file_data: "data:text/plain;base64," + Buffer.from("inline secret").toString("base64") },
          }],
        }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.ok(JSON.stringify(openAIState.calls.at(-1).body.messages.at(-1).content).includes("inline secret"));
  });

  test("unknown file ids are a clear 404", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: {
        model: "mock-pro",
        messages: [{ role: "user", content: [{ type: "file", file: { file_id: "file_missing" } }] }],
      },
    });
    assert.equal(result.response.status, 404);
    assert.equal(result.payload.error.code, "file_not_found");
  });

  test("data tester is a third role with its own access", async () => {
    const key = await makeKey({ name: "data-tester", role: "tester", limits: { rpm: 60 } });
    const me = await call("/v1/me", { key });
    assert.equal(me.response.status, 200);
    assert.equal(me.payload.role, "tester");
    assert.equal(me.payload.role_label, "Data tester");
    assert.equal(me.payload.admin, false);
    assert.equal(me.payload.tester, true);
    assert.deepEqual(me.payload.access.levels, ["tester", "member"]);
    assert.equal(me.payload.access.can.runContractTests, true);
    assert.equal(me.payload.access.can.manageKeys, false);

    const forbidden = await call("/admin/keys", { key });
    assert.equal(forbidden.response.status, 403);

    await call("/v1/chat/completions", {
      method: "POST",
      key,
      body: { model: "mock-pro", messages: [{ role: "user", content: "tester traffic" }] },
    });
    const log = await call("/v1/requests?limit=5", { key });
    assert.equal(log.response.status, 200);
    assert.ok(log.payload.data.length >= 1);
    assert.ok(log.payload.data.every((entry) => entry.keyId === me.payload.key.id));

    const anonymous = await call("/v1/requests", { key: null });
    assert.equal(anonymous.response.status, 401);
  });

  test("an admin can switch a key between admin, member and data tester", async () => {
    const key = await makeKey({ name: "switchable" });
    const record = (await call("/admin/keys")).payload.data.find((item) => item.name === "switchable");
    for (const role of ["tester", "admin", "member"]) {
      const patched = await call("/admin/keys/" + record.id, { method: "PATCH", body: { role } });
      assert.equal(patched.response.status, 200);
      assert.equal(patched.payload.record.role, role);
      const me = await call("/v1/me", { key });
      assert.equal(me.payload.role, role);
      assert.equal(me.payload.access.can.switchAccess, role === "admin");
    }
    const alias = await call("/admin/keys/" + record.id, { method: "PATCH", body: { role: "data tester" } });
    assert.equal(alias.payload.record.role, "tester");
    const unknown = await call("/admin/keys/" + record.id, { method: "PATCH", body: { role: "owner" } });
    assert.equal(unknown.payload.record.role, "member");
  });

  test("the last active admin cannot be demoted", async () => {
    const me = await call("/v1/me");
    const result = await call("/admin/keys/" + me.payload.key.id, { method: "PATCH", body: { role: "member" } });
    assert.equal(result.response.status, 400);
    assert.equal(result.payload.error.code, "last_admin_key");
  });

  test("an admin link signs in without the API key and can be revoked", async () => {
    const created = await call("/admin/sessions", { method: "POST", body: { name: "Test admin link", days: 7 } });
    assert.equal(created.response.status, 201);
    assert.match(created.payload.token, /^ses_/);
    assert.match(created.payload.url, /\?session=ses_/);
    assert.equal(created.payload.role, "admin");

    const me = await call("/v1/me", { key: created.payload.token });
    assert.equal(me.response.status, 200);
    assert.equal(me.payload.role, "admin");
    assert.equal(me.payload.session.name, "Test admin link");

    const keys = await call("/admin/keys", { key: created.payload.token });
    assert.equal(keys.response.status, 200);

    const list = await call("/admin/sessions");
    assert.ok(list.payload.data.some((session) => session.id === created.payload.session.id));
    assert.equal(list.payload.data.find((session) => session.id === created.payload.session.id).key.role, "admin");

    const revoked = await call("/admin/sessions/" + created.payload.session.id, { method: "DELETE" });
    assert.equal(revoked.response.status, 200);
    const after = await call("/v1/me", { key: created.payload.token });
    assert.equal(after.response.status, 401);
  });

  test("an access link inherits the role of its key", async () => {
    const memberKey = await makeKey({ name: "linked-member" });
    const memberRecord = (await call("/admin/keys")).payload.data.find((item) => item.name === "linked-member");
    const memberLink = await call("/admin/sessions", { method: "POST", body: { keyId: memberRecord.id, days: 1 } });
    assert.equal(memberLink.response.status, 201);
    const memberMe = await call("/v1/me", { key: memberLink.payload.token });
    assert.equal(memberMe.payload.role, "member");
    assert.deepEqual(memberMe.payload.access.levels, ["member"]);
    const denied = await call("/admin/keys", { key: memberLink.payload.token });
    assert.equal(denied.response.status, 403);

    await makeKey({ name: "linked-tester", role: "tester" });
    const testerRecord = (await call("/admin/keys")).payload.data.find((item) => item.name === "linked-tester");
    const testerLink = await call("/admin/sessions", { method: "POST", body: { keyId: testerRecord.id } });
    assert.equal(testerLink.payload.role, "tester");
    const testerMe = await call("/v1/me", { key: testerLink.payload.token });
    assert.equal(testerMe.payload.role, "tester");
    assert.equal(testerMe.payload.access.can.runContractTests, true);
  });

  test("revoking a key kills its access links", async () => {
    const key = await makeKey({ name: "link-dies", role: "tester" });
    const record = (await call("/admin/keys")).payload.data.find((item) => item.name === "link-dies");
    const link = await call("/admin/sessions", { method: "POST", body: { keyId: record.id } });
    const before = await call("/v1/me", { key: link.payload.token });
    assert.equal(before.response.status, 200);
    const removed = await call("/admin/keys/" + record.id, { method: "DELETE" });
    assert.equal(removed.response.status, 200);
    const after = await call("/v1/me", { key: link.payload.token });
    assert.equal(after.response.status, 401);
  });

  test("8K sizes map to real pixels and clamp oversized requests", () => {
    assert.equal(isEightK("8k"), true);
    assert.equal(isEightK("7680x4320"), true);
    assert.equal(isEightK("1024x1024"), false);
    assert.deepEqual(eightKDimensions("16:9"), { width: 7680, height: 4320 });
    assert.deepEqual(eightKDimensions("9:16"), { width: 4320, height: 7680 });
    assert.deepEqual(outputDimensionsFor("8k", "1:1"), { width: 7680, height: 7680 });
    const clamped = outputDimensionsFor("12000x9000", "16:9");
    assert.ok(clamped.width <= 7680 && clamped.height <= 7680);
  });

  test("an 8K image request returns a real 7680-pixel WebP", async () => {
    const result = await call("/v1/images/generations", {
      method: "POST",
      body: { model: "ocean-image", prompt: "an 8k test", size: "8k", aspect_ratio: "16:9" },
    });
    assert.equal(result.response.status, 200);
    const item = result.payload.data[0];
    assert.equal(item.mime_type, "image/webp");
    assert.equal(item.width, 7680);
    assert.equal(item.height, 4320);
    assert.equal(item.upscaled, true);
    const file = await fetch("http://127.0.0.1:" + app._port + "/v1/files/" + item.file_id + "/content", {
      headers: { authorization: "Bearer " + adminKey },
    });
    assert.equal(file.status, 200);
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.ok(bytes.length > 1000);
  });

  test("generates an image, stores it, and serves it from a signed link", async () => {
    const result = await call("/v1/images/generations", { method: "POST", body: { prompt: "a tiny red cube" } });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.model, "ocean-image");
    const item = result.payload.data[0];
    assert.match(item.file_id, /^file_/);
    assert.match(item.url, /\/public\/media\/file_/);
    const media = await fetch(item.url);
    assert.equal(media.status, 200);
    assert.equal(media.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), TEST_PNG);
    const meta = await call("/v1/files/" + item.file_id);
    assert.equal(meta.payload.purpose, "generated-image");
    const creations = await call("/v1/creations");
    assert.ok(creations.payload.data.some((entry) => entry.id === item.file_id));

    const two = await call("/v1/images/generations", { method: "POST", body: { prompt: "two cubes", n: 2 } });
    assert.equal(two.response.status, 200);
    assert.equal(two.payload.data.length, 2);
    assert.notEqual(two.payload.data[0].file_id, two.payload.data[1].file_id);
  });

  test("an image edit sends the reference image upstream", async () => {
    const dataUri = "data:image/png;base64," + TEST_PNG.toString("base64");
    const result = await call("/v1/images/generations", {
      method: "POST",
      body: { prompt: "make it blue", image: dataUri, response_format: "b64_json", model: "ocean-image-fast" },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.data[0].b64_json, TEST_PNG.toString("base64"));
    const last = geminiState.calls.filter((entry) => entry.path.endsWith(":generateContent")).at(-1);
    const parts = last.body.contents[0].parts;
    assert.ok(parts.some((part) => part.inline_data && part.inline_data.data === TEST_PNG.toString("base64")));
  });

  test("a media quota error carries the provider retry time", async () => {
    const result = await call("/v1/images/generations", { method: "POST", body: { prompt: "cube", model: "mock-quota-image", fallback: false } });
    assert.equal(result.response.status, 429);
    assert.equal(result.payload.error.code, "provider_quota_exceeded");
    assert.equal(result.payload.error.retry_after_s, 42);
    assert.match(result.payload.error.message, /quota resets at/);
  });

  test("an exhausted image provider falls back to the free renderer", async () => {
    const result = await call("/v1/images/generations", { method: "POST", body: { prompt: "cube", model: "mock-quota-image" } });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.ocean.provider, "pollinations");
    assert.equal(result.payload.ocean.fallback, true);
    const media = await fetch(result.payload.data[0].url);
    assert.equal(media.status, 200);
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), TEST_PNG);
  });

  test("speech returns wav bytes, saves the file, and can answer as JSON", async () => {
    const result = await call("/v1/audio/speech", { method: "POST", body: { input: "Ocean is online.", voice: "Kore" } });
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get("content-type"), "audio/wav");
    assert.equal(result.response.headers.get("x-ocean-model"), "ocean-voice");
    assert.ok(result.response.headers.get("x-ocean-file-id"));
    assert.equal(Buffer.byteLength(result.text, "binary"), TEST_WAV.length);
    assert.equal(Buffer.from(result.text, "binary").subarray(0, 4).toString(), "RIFF");
    const meta = await call("/v1/files/" + result.response.headers.get("x-ocean-file-id"));
    assert.equal(meta.payload.purpose, "generated-audio");

    const json = await call("/v1/audio/speech", { method: "POST", body: { input: "Hello", format: "json" } });
    assert.equal(json.response.status, 200);
    assert.match(json.payload.url, /\/public\/media\//);
    const audio = await fetch(json.payload.url);
    assert.equal(audio.status, 200);
    assert.equal(Buffer.from(await audio.arrayBuffer()).subarray(0, 4).toString(), "RIFF");

    const tooLong = await call("/v1/audio/speech", { method: "POST", body: { input: "x".repeat(4001) } });
    assert.equal(tooLong.response.status, 400);
  });

  test("music generation returns a playable track", async () => {
    const result = await call("/v1/audio/music", { method: "POST", body: { prompt: "a calm synth pad" } });
    assert.equal(result.response.status, 201);
    assert.match(result.payload.url, /\/public\/media\//);
    const audio = await fetch(result.payload.url);
    assert.equal(audio.status, 200);
    assert.equal(Buffer.from(await audio.arrayBuffer()).subarray(0, 4).toString(), "RIFF");
  });

  test("music falls back to the local synth when the provider is out", async () => {
    const result = await call("/v1/audio/music", { method: "POST", body: { prompt: "a calm ambient track for late night coding", model: "mock-quota-music" } });
    assert.equal(result.response.status, 201);
    assert.equal(result.payload.ocean.provider, "ocean-synth");
    assert.equal(result.payload.ocean.fallback, true);
    assert.ok(result.payload.ocean.seconds >= 12);
    const audio = Buffer.from(await fetch(result.payload.url).then((response) => response.arrayBuffer()));
    assert.equal(audio.subarray(0, 4).toString(), "RIFF");
    assert.ok(audio.length > 100000);

    const strict = await call("/v1/audio/music", { method: "POST", body: { prompt: "calm", model: "mock-quota-music", fallback: false } });
    assert.equal(strict.response.status, 429);
  });

  test("a video job runs in the background and exposes the file", async () => {
    const started = await call("/v1/videos/generations", { method: "POST", body: { prompt: "a red ball bouncing" } });
    assert.equal(started.response.status, 202);
    assert.match(started.payload.id, /^vid_/);
    let job = started.payload;
    for (let i = 0; i < 60 && job.status !== "completed" && job.status !== "failed"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      job = (await call("/v1/videos/" + started.payload.id)).payload;
    }
    assert.equal(job.status, "completed");
    assert.match(job.file.url, /\/public\/media\//);
    const video = await fetch(job.file.url);
    assert.equal(video.status, 200);
    assert.deepEqual(Buffer.from(await video.arrayBuffer()), TEST_MP4);
    const listed = await call("/v1/videos");
    assert.ok(listed.payload.data.some((entry) => entry.id === started.payload.id));
  });

  test("a failed video job reports why", async () => {
    const started = await call("/v1/videos/generations", { method: "POST", body: { prompt: "a ball", model: "mock-quota-video" } });
    assert.equal(started.response.status, 202);
    let job = started.payload;
    for (let i = 0; i < 60 && job.status !== "completed" && job.status !== "failed"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      job = (await call("/v1/videos/" + started.payload.id)).payload;
    }
    assert.equal(job.status, "failed");
    assert.match(job.error.message, /quota/i);
  });

  test("a failed video render falls back to a local motion clip", async () => {
    if (!ffmpegAvailable()) return;
    app.config.media.videoFallback = true;
    try {
      const started = await call("/v1/videos/generations", { method: "POST", body: { prompt: "a red ball bouncing", model: "mock-quota-video" } });
      assert.equal(started.response.status, 202);
      let job = started.payload;
      for (let i = 0; i < 60 && job.status !== "completed" && job.status !== "failed"; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        job = (await call("/v1/videos/" + started.payload.id)).payload;
      }
      assert.equal(job.status, "completed");
      assert.equal(job.ocean.provider, "ocean-motion");
      assert.equal(job.ocean.fallback, true);
      assert.equal(job.file.mime_type, "video/mp4");
      const video = Buffer.from(await fetch(job.file.url).then((response) => response.arrayBuffer()));
      assert.ok(video.length > 1000);
      assert.equal(video.subarray(4, 8).toString(), "ftyp");
    } finally {
      app.config.media.videoFallback = false;
    }
  });

  test("file generation builds real PDF, DOCX and CSV files", async () => {
    const sections = [{ heading: "Plan", body: "Ship the billing rewrite.", bullets: ["Hire", "Launch"] }];
    const docx = await call("/v1/files/generate", { method: "POST", body: { format: "docx", title: "Quarterly Plan", sections } });
    assert.equal(docx.response.status, 201);
    assert.equal(docx.payload.format, "docx");
    const docxBuffer = Buffer.from(await fetch(docx.payload.file.url).then((response) => response.arrayBuffer()));
    assert.equal(docxBuffer.subarray(0, 2).toString(), "PK");
    const docxParts = unzip(docxBuffer);
    assert.ok(docxParts.has("word/document.xml"));
    assert.match(docxParts.get("word/document.xml").toString("utf8"), /Quarterly Plan/);
    assert.match(docxParts.get("word/document.xml").toString("utf8"), /Ship the billing rewrite/);

    const pdf = await call("/v1/files/generate", { method: "POST", body: { format: "pdf", prompt: "A one page brief for a coffee startup" } });
    assert.equal(pdf.response.status, 201);
    const pdfBuffer = Buffer.from(await fetch(pdf.payload.file.url).then((response) => response.arrayBuffer()));
    assert.equal(pdfBuffer.subarray(0, 8).toString(), "%PDF-1.4");

    const csv = await call("/v1/files/generate", { method: "POST", body: { format: "csv", text: "name,score\nAshton,97" } });
    assert.equal(csv.response.status, 201);
    const csvText = await fetch(csv.payload.file.url).then((response) => response.text());
    assert.equal(csvText, "name,score\nAshton,97");

    const bad = await call("/v1/files/generate", { method: "POST", body: { format: "nope" } });
    assert.equal(bad.response.status, 400);
    assert.equal(bad.payload.error.code, "unsupported_format");
  });

  test("file generation from a prompt asks the chat model for content", async () => {
    const before = openAIState.calls.length;
    const result = await call("/v1/files/generate", { method: "POST", body: { format: "xlsx", prompt: "A three row budget" } });
    assert.equal(result.response.status, 201);
    assert.ok(openAIState.calls.length > before);
    const buffer = Buffer.from(await fetch(result.payload.file.url).then((response) => response.arrayBuffer()));
    assert.equal(buffer.subarray(0, 2).toString(), "PK");
    assert.ok(buffer.includes(Buffer.from("xl/workbook.xml")));
  });

  test("chat points a media model at its own endpoint", async () => {
    const result = await call("/v1/chat/completions", { method: "POST", body: { model: "ocean-image", messages: [{ role: "user", content: "draw" }] } });
    assert.equal(result.response.status, 400);
    assert.equal(result.payload.error.code, "wrong_endpoint");
    assert.match(result.payload.error.message, /images\/generations/);
  });

  test("capabilities list generation and the media models", async () => {
    const caps = await call("/v1/capabilities", { key: null });
    assert.equal(caps.response.status, 200);
    assert.equal(caps.payload.generation.images, true);
    assert.ok(caps.payload.generation.documents.includes("pdf"));
    assert.ok(caps.payload.models.includes("ocean-image"));
    assert.equal(caps.payload.muse.enabled, true);
    assert.ok(caps.payload.muse.actions.includes("calendar"));
    const models = await call("/v1/models");
    assert.ok(models.payload.data.some((model) => model.id === "ocean-video" && model.ocean.media === "video"));
  });

  test("creations are scoped to the key that made them", async () => {
    const alice = await makeKey({ name: "alice-media" });
    const bob = await makeKey({ name: "bob-media" });
    const made = await call("/v1/files/generate", { method: "POST", key: alice, body: { format: "txt", text: "alice only" } });
    assert.equal(made.response.status, 201);
    const aliceList = await call("/v1/creations", { key: alice });
    assert.ok(aliceList.payload.data.some((entry) => entry.id === made.payload.file.id));
    const bobList = await call("/v1/creations", { key: bob });
    assert.ok(!bobList.payload.data.some((entry) => entry.id === made.payload.file.id));
  });

  test("the Muse page and its shell are served", async () => {
    const page = await call("/muse", { key: null });
    assert.equal(page.response.status, 200);
    assert.match(page.text, /id="thread"/);
    assert.match(page.text, /Ocean Muse/);
    assert.match(page.text, /\/muse\.js/);
    for (const path of ["/muse.css", "/muse.js", "/muse.webmanifest", "/manifest.webmanifest", "/sw.js", "/icon-192.png"]) {
      const asset = await fetch("http://127.0.0.1:" + app._port + path);
      assert.equal(asset.status, 200, path);
    }
    const manifest = await fetch("http://127.0.0.1:" + app._port + "/muse.webmanifest").then((response) => response.json());
    assert.equal(manifest.start_url, "/muse");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.share_target.action, "/muse");
    assert.equal(manifest.share_target.method, "GET");
    assert.equal(manifest.share_target.params.text, "text");
    const consoleManifest = await fetch("http://127.0.0.1:" + app._port + "/manifest.webmanifest").then((response) => response.json());
    assert.equal(consoleManifest.start_url, "/");
    assert.equal(consoleManifest.display, "standalone");
  });

  test("the public site names oceangm.shop for crawlers and clients", async () => {
    const robots = await fetch("http://127.0.0.1:" + app._port + "/robots.txt");
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get("content-type") || "", /text\/plain/);
    assert.match(await robots.text(), /Sitemap: https:\/\/oceangm\.shop\/sitemap\.xml/);
    const sitemap = await fetch("http://127.0.0.1:" + app._port + "/sitemap.xml");
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get("content-type") || "", /application\/xml/);
    const xml = await sitemap.text();
    assert.match(xml, /<loc>https:\/\/oceangm\.shop\/<\/loc>/);
    assert.match(xml, /https:\/\/oceangm\.shop\/muse/);
    const home = await call("/", { key: null });
    assert.equal(home.response.status, 200);
    assert.match(home.text, /OceanGMAI@oceangm\.shop/);
    assert.match(home.text, /rel="canonical" href="https:\/\/oceangm\.shop"/);
    for (const [pathname, canonical] of [["/talk", "/talk"], ["/muse", "/muse"], ["/studio", "/studio"], ["/install", "/install"]]) {
      const page = await call(pathname, { key: null });
      assert.equal(page.response.status, 200, pathname);
      assert.ok(page.text.includes(`<link rel="canonical" href="https://oceangm.shop${canonical}">`), pathname);
    }
  });

  test("Muse turns a request into a validated phone action", async () => {
    openAIState.musePlans.push({
      say: "I have the message ready for Sam.",
      actions: [
        { type: "text", label: "Text Sam", name: "Sam", number: "+353 87 123 4567", body: "I am running ten minutes late." },
        { type: "call", number: "not-a-phone", label: "Bad call" },
        { type: "open", url: "javascript:alert(1)", label: "Bad link" },
      ],
      follow_up: "",
      goal: null,
    });
    const result = await call("/v1/muse", {
      method: "POST",
      body: {
        message: "Text Sam that I am running late. His number is +353 87 123 4567.",
        history: [{ role: "user", content: "Earlier message" }],
        device: { platform: "iPhone", locale: "en-IE", timezone: "Europe/Dublin" },
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.reply, "I have the message ready for Sam.");
    assert.equal(result.payload.actions.length, 1);
    assert.equal(result.payload.actions[0].type, "text");
    assert.equal(result.payload.actions[0].number, "+353 87 123 4567");
    assert.match(result.payload.actions[0].id, /^act_/);
    const upstream = openAIState.calls.filter((entry) => entry.path === "/v1/chat/completions").at(-1);
    assert.ok(upstream.body.messages[0].content.includes("Ocean Muse"));
    assert.ok(upstream.body.messages[0].content.includes("Europe/Dublin"));
    assert.ok(upstream.body.messages.some((message) => message.content === "Earlier message"));
    assert.equal(upstream.body.response_format.type, "json_object");
  });

  test("Muse sends the saved profile to the planner", async () => {
    openAIState.musePlans.push({ say: "On it.", actions: [], follow_up: "" });
    const result = await call("/v1/muse", {
      method: "POST",
      body: {
        message: "Directions home.",
        device: {
          platform: "iPhone",
          timezone: "Europe/Dublin",
          profile: { name: "Ashton", home: "12 Main Street, Dublin", work: "Grand Canal Dock" },
        },
      },
    });
    assert.equal(result.response.status, 200);
    const upstream = openAIState.calls.filter((entry) => entry.path === "/v1/chat/completions").at(-1);
    const system = upstream.body.messages[0].content;
    assert.match(system, /Their name is Ashton\./);
    assert.match(system, /Home is 12 Main Street, Dublin\./);
    assert.match(system, /Work is Grand Canal Dock\./);
  });

  test("Muse validates every action and accepts a goal with steps", async () => {
    openAIState.musePlans.push({
      say: "Here is a plan.",
      actions: [
        { type: "map", destination: "Dublin Airport", mode: "walk" },
        { type: "call", number: "+++", label: "Bad" },
        { type: "email", to: "not-an-email", body: "x", label: "Bad email" },
        { type: "calendar", title: "Viewing", start: "not-a-date", label: "Bad date" },
      ],
      goal: { title: "Get the deposit back", detail: "Keep a paper trail.", due: "2026-12-31", steps: ["Gather the paperwork", "Email the agent", "Set a deadline"] },
    });
    const result = await call("/v1/muse", { method: "POST", body: { message: "Plan the deposit" } });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.actions.length, 1);
    assert.equal(result.payload.actions[0].type, "map");
    assert.equal(result.payload.actions[0].mode, "walk");
    assert.equal(result.payload.goal.title, "Get the deposit back");
    assert.equal(result.payload.goal.steps.length, 3);
    assert.equal(result.payload.goal.due, "2026-12-31T00:00:00.000Z");
  });

  test("Muse reads a photo by file id", async () => {
    const uploaded = await upload("muse-photo.png", TEST_PNG, "image/png");
    assert.equal(uploaded.response.status, 201);
    openAIState.musePlans.push({ say: "I can read it.", actions: [], follow_up: "Should I read it aloud?" });
    const result = await call("/v1/muse", {
      method: "POST",
      body: { message: "Read this for me.", file_id: uploaded.payload.id },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.follow_up, "Should I read it aloud?");
    const upstream = openAIState.calls.filter((entry) => entry.path === "/v1/chat/completions").at(-1);
    const userMessage = upstream.body.messages.at(-1);
    assert.ok(Array.isArray(userMessage.content));
    assert.ok(userMessage.content.some((part) => part.type === "image_url" && part.image_url.url.startsWith("data:image/png;base64,")));
  });

  test("Muse needs a key and a message", async () => {
    const unauthorized = await call("/v1/muse", { method: "POST", key: null, body: { message: "Hello" } });
    assert.equal(unauthorized.response.status, 401);
    const empty = await call("/v1/muse", { method: "POST", body: { message: "   " } });
    assert.equal(empty.response.status, 400);
  });

  test("a private image URL is refused before any fetch", async () => {
    const privateUrl = "http://127.0.0.1:" + app._port + "/favicon.svg";
    const result = await call("/v1/images/generations", { method: "POST", body: { prompt: "cube", image: privateUrl } });
    assert.equal(result.response.status, 400);
    assert.equal(result.payload.error.code, "invalid_image");
    assert.match(result.payload.error.message, /private address|https/i);
  });

  test("the free image fallback reports its retry window", async () => {
    openAIState.failPollinations = true;
    try {
      const result = await call("/v1/images/generations", {
        method: "POST",
        body: { prompt: "a unique lighthouse " + Date.now(), model: "mock-quota-image" },
      });
      assert.equal(result.response.status, 429);
      assert.match(result.payload.error.message, /22 seconds/);
    } finally {
      openAIState.failPollinations = false;
    }
  });

  test("music length reaches the local synth in stereo", async () => {
    const result = await call("/v1/audio/music", {
      method: "POST",
      body: { prompt: "a calm ambient track", model: "mock-quota-music", seconds: 10 },
    });
    assert.equal(result.response.status, 201);
    const audio = Buffer.from(await fetch(result.payload.url).then((response) => response.arrayBuffer()));
    assert.equal(audio.subarray(0, 4).toString(), "RIFF");
    const channels = audio.readUInt16LE(22);
    const sampleRate = audio.readUInt32LE(24);
    const dataBytes = audio.readUInt32LE(40);
    assert.equal(channels, 2);
    assert.equal(sampleRate, 32000);
    const seconds = dataBytes / (sampleRate * channels * 2);
    assert.ok(seconds >= 9.8 && seconds <= 10.2, "expected about 10 seconds, got " + seconds);
  });

  test("a missing video model also falls back to a local motion clip", async () => {
    if (!ffmpegAvailable()) return;
    app.config.media.videoFallback = true;
    try {
      const started = await call("/v1/videos/generations", {
        method: "POST",
        body: { prompt: "a red ball bouncing", model: "mock-missing-video" },
      });
      assert.equal(started.response.status, 202);
      let job = started.payload;
      for (let i = 0; i < 60 && job.status !== "completed" && job.status !== "failed"; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        job = (await call("/v1/videos/" + started.payload.id)).payload;
      }
      assert.equal(job.status, "completed");
      assert.equal(job.ocean.provider, "ocean-motion");
      assert.match(job.ocean.fallback_reason, /404|not found|unknown/i);
    } finally {
      app.config.media.videoFallback = false;
    }
  });
  test("text responses compress and cache correctly", async () => {
    const base = "http://127.0.0.1:" + app._port;

    const plain = await fetch(base + "/ocean.css");
    assert.equal(plain.status, 200);
    assert.equal(plain.headers.get("cache-control"), "public, max-age=300, stale-while-revalidate=86400");
    const etag = plain.headers.get("etag");
    assert.ok(etag);

    const revalidated = await fetch(base + "/ocean.css", { headers: { "if-none-match": etag } });
    assert.equal(revalidated.status, 304);

    const versioned = await fetch(base + "/ocean.css?v=test", { headers: { "accept-encoding": "br, gzip" } });
    assert.equal(versioned.status, 200);
    assert.equal(versioned.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.ok(["br", "gzip"].includes(versioned.headers.get("content-encoding")));
    assert.equal(versioned.headers.get("vary"), "Accept-Encoding");
    assert.match(await versioned.text(), /\.btn/);
  });

  test("API documents compress when the client accepts it", async () => {
    const spec = await fetch("http://127.0.0.1:" + app._port + "/openapi.json", {
      headers: { "accept-encoding": "br, gzip" },
    });
    assert.equal(spec.status, 200);
    assert.ok(["br", "gzip"].includes(spec.headers.get("content-encoding")));
    assert.equal(spec.headers.get("vary"), "Accept-Encoding");
    const payload = await spec.json();
    assert.match(payload.openapi, /^3\./);
  });

  test("the OpenAPI version tracks the running build", async () => {
    const [spec, health] = await Promise.all([call("/openapi.json"), call("/healthz")]);
    const pkg = JSON.parse(await fsp.readFile(path.join(process.cwd(), "package.json"), "utf8"));
    assert.equal(spec.payload.info.version, health.payload.version);
    assert.equal(pkg.version, health.payload.version);
    assert.equal(health.response.headers.get("x-ocean-version"), health.payload.version);
  });

  test("public links use oceangm.shop, not the preview host", async () => {
    const preview = await call("/openapi.json", {
      headers: { "x-forwarded-host": "marilyn-acceptance-divisions-cinema.trycloudflare.com", "x-forwarded-proto": "https" },
    });
    assert.equal(preview.response.status, 200);
    assert.equal(preview.payload.servers[0].url, "https://oceangm.shop");

    const render = await call("/openapi.json", {
      headers: { "x-forwarded-host": "ocean-ai.onrender.com", "x-forwarded-proto": "https" },
    });
    assert.equal(render.payload.servers[0].url, "https://oceangm.shop");
  });

  test("local requests keep the local origin", async () => {
    const spec = await call("/openapi.json");
    assert.equal(spec.response.status, 200);
    assert.match(spec.payload.servers[0].url, /^http:\/\/127\.0\.0\.1:\d+$/);
  });

  test("the domain checker reads a parked GoDaddy zone", () => {
    const report = assessZone({
      domain: "oceangm.shop",
      nameservers: ["ns29.domaincontrol.com", "ns30.domaincontrol.com"],
      a: ["13.248.213.45", "76.223.67.189"],
      aaaa: [],
      www: { cname: ["oceangm.shop"], a: ["13.248.213.45", "76.223.67.189"] },
      mx: [{ exchange: "smtp.google.com", priority: 0 }],
      txt: ["google-site-verification=test"],
      dmarc: [],
      http: { status: 200, location: "", title: "", error: "" },
    });
    assert.equal(report.state, "parked");
    assert.equal(report.provider, "GoDaddy");
    assert.equal(report.hasMx, true);
    assert.equal(report.hasSpf, false);
    assert.ok(report.issues.some((issue) => /parking/.test(issue)));
    assert.ok(report.issues.some((issue) => /SPF/.test(issue)));
  });

  test("the domain checker reads a Render apex as ready to verify", () => {
    const report = assessZone({
      domain: "oceangm.shop",
      nameservers: ["ns29.domaincontrol.com", "ns30.domaincontrol.com"],
      a: [RENDER_APEX_IP],
      aaaa: [],
      www: { cname: ["ocean-ai.onrender.com"], a: [] },
      mx: [{ exchange: "smtp.google.com", priority: 0 }],
      txt: ["v=spf1 include:_spf.google.com ~all"],
      dmarc: [],
      http: { status: 502, location: "", title: "", error: "" },
    });
    assert.equal(report.state, "render");
    assert.equal(report.onRender, true);
    assert.equal(report.hasSpf, true);
    assert.deepEqual(report.issues, []);
  });

  test("readZone assembles records from an injected resolver", async () => {
    const resolver = async (type, name) => {
      if (type === "NS") return ["ns29.domaincontrol.com", "ns30.domaincontrol.com"];
      if (type === "A" && name === "oceangm.shop") return [RENDER_APEX_IP];
      if (type === "MX") return [{ exchange: "smtp.google.com", priority: 0 }];
      if (type === "TXT" && name === "oceangm.shop") {
        return [["google-site-verification=test"], ["v=spf1 include:_spf.google.com ~all"]];
      }
      throw Object.assign(new Error("no record"), { code: "ENODATA" });
    };
    const zone = await readZone("oceangm.shop", {
      resolve: resolver,
      fetchImpl: async () =>
        new Response("<title>OCEAN AI</title>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    });
    assert.equal(zone.a[0], RENDER_APEX_IP);
    assert.deepEqual(zone.txt, ["google-site-verification=test", "v=spf1 include:_spf.google.com ~all"]);
    assert.equal(zone.http.status, 200);
    assert.equal(zone.http.title, "OCEAN AI");
    assert.equal(zone.www.cname.length, 0);
  });

  test("the Render blueprint launches on the Hydrogen tier", async () => {
    const yaml = await fsp.readFile(path.join(process.cwd(), "render.yaml"), "utf8");
    assert.match(yaml, /key: OCEAN_DEFAULT_MODEL\s*\n\s*value: ocean-hydrogen/);
    assert.match(yaml, /key: OCEAN_FALLBACK_MODELS\s*\n\s*value: ocean-neon,ocean-pro/);
  });

  test("every page carries the security and accessibility baseline", async () => {
    const base = "http://127.0.0.1:" + app._port;
    const home = await fetch(base + "/");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-security-policy"), /default-src 'self'/);
    assert.equal(home.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    assert.match(home.headers.get("permissions-policy"), /microphone=\(self\)/);
    assert.match(home.headers.get("referrer-policy"), /strict-origin/);

    for (const pathname of ["/", "/talk", "/muse", "/install"]) {
      const page = await fetch(base + pathname);
      assert.equal(page.status, 200, pathname);
      const html = await page.text();
      assert.match(html, /<html lang="en">/, pathname + " language");
      assert.match(html, /class="skip-link"/, pathname + " skip link");
      assert.match(html, /ocean\.css/, pathname + " stylesheet");
      assert.doesNotMatch(html, /jarvis\.css|fonts\.googleapis/, pathname + " legacy assets");
    }
  });


  test("every page loads the shared theme engine and offers a theme control", async () => {
    const base = "http://127.0.0.1:" + app._port;
    for (const pathname of ["/", "/talk", "/muse", "/studio", "/install"]) {
      const html = await fetch(base + pathname).then((response) => response.text());
      assert.match(html, /<script src="\/theme\.js\?v=[^"]+"><\/script>/, pathname + " theme script");
      assert.match(html, /data-theme-toggle/, pathname + " theme control");
    }
    const response = await fetch(base + "/theme.js");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /javascript/);
    const source = await response.text();
    assert.match(source, /window\.OceanTheme/);
    assert.match(source, /dataset\.effectiveTheme/);
    assert.match(source, /localStorage/);
  });

  test("the console ships a command palette and theme-aware modern styles", async () => {
    const base = "http://127.0.0.1:" + app._port;
    const html = await fetch(base + "/").then((response) => response.text());
    assert.match(html, /id="cmdk-open"/);
    assert.match(html, /id="cmdk"/);
    assert.match(html, /id="cmdk-input"/);
    const script = await fetch(base + "/app.js").then((response) => response.text());
    assert.match(script, /function openCommandPalette/);
    assert.match(script, /OceanTheme\?\.toggle/);
    assert.match(script, /function revealView/);
    const css = await fetch(base + "/ocean.css").then((response) => response.text());
    assert.match(css, /light-dark\(/);
    assert.match(css, /:root\[data-theme="dark"\]/);
    assert.match(css, /\.cmdk-panel/);
    assert.match(css, /@view-transition/);
    assert.match(css, /dataset\.effectiveTheme|data-effective-theme/);
  });

  test("timeoutSignal combines a parent abort with its own deadline", async () => {
    const parent = new AbortController();
    const combined = timeoutSignal(parent.signal, 5000);
    assert.equal(combined.aborted, false);
    const reason = new Error("caller cancelled");
    parent.abort(reason);
    assert.equal(combined.aborted, true);
    assert.equal(combined.reason, reason);

    const timed = timeoutSignal(null, 5);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(timed.aborted, true);
    assert.equal(isAbortError(timed.reason), true);
    assert.equal(isAbortError(new Error("other")), false);
  });

  test("the Studio page is served with its own script and styles", async () => {
    const base = "http://127.0.0.1:" + app._port;
    const page = await fetch(base + "/studio");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
    const html = await page.text();
    assert.match(html, /Ocean Studio/);
    assert.match(html, /\/studio\.js\?v=/);
    assert.match(html, /\/studio\.css\?v=/);
    assert.match(html, /class="skip-link"/);
    assert.doesNotMatch(html, /onclick=/);
    assert.match(html, /id="c-seconds" type="number" min="8" max="600"/);
    assert.match(html, /id="duration-chips"/);
    assert.match(html, /id="music-file"/);
    assert.match(html, /id="web-file"/);
    assert.match(html, /id="agent-file"/);
    assert.match(html, /id="agent-uploads"/);
    assert.match(html, /id="web-ask-stop"/);
    assert.match(html, /id="agent-stop"/);

    const script = await fetch(base + "/studio.js");
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type"), /javascript/);
    const scriptText = await script.text();
    assert.match(scriptText, /\/v1\/agent\/files\?workspace=/);
    assert.match(scriptText, /stream: true/);
    assert.match(scriptText, /\/v1\/files/);
    assert.match(scriptText, /MAX_FILE_BYTES = 150 \* 1024 \* 1024/);
    assert.match(scriptText, /id="compose-variation"|compose-variation/);
    const css = await fetch(base + "/studio.css");
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type"), /text\/css/);
    const cssText = await css.text();
    assert.match(cssText, /\.upload-row/);
    assert.match(cssText, /\.chart-scroll/);
  });

  test("every upload surface is sized for ten-minute media", async () => {
    const base = "http://127.0.0.1:" + app._port;
    const consoleJs = await fetch(base + "/app.js").then((response) => response.text());
    assert.match(consoleJs, /MAX_FILE_BYTES = 150 \* 1024 \* 1024/);
    assert.match(consoleJs, /10-min media/);
    assert.match(consoleJs, /formatDuration/);
    const talkJs = await fetch(base + "/talk.js").then((response) => response.text());
    assert.match(talkJs, /MAX_FILE_BYTES = 150 \* 1024 \* 1024/);
    assert.match(talkJs, /duration_seconds/);
    const museJs = await fetch(base + "/muse.js").then((response) => response.text());
    assert.match(museJs, /150 \* 1024 \* 1024/);
    assert.match(museJs, /duration_seconds/);
    const museHtml = await fetch(base + "/muse.html").then((response) => response.text());
    assert.match(museHtml, /id="file-input" accept="audio\/\*,video\/\*,image\/\*/);
    const openapi = await call("/openapi.json");
    assert.match(openapi.payload.paths["/v1/files"].post.description, /10 minutes/);
    assert.equal(openapi.payload.paths["/v1/music/compose"].post.requestBody.content["application/json"].schema.properties.seconds.maximum, 600);
  });

  test("music theory spells a key and builds its diatonic chords", async () => {
    const result = await call("/v1/music/theory", { method: "POST", body: { key: "E", mode: "minor" } });
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.payload.notes, ["E", "F#", "G", "A", "B", "C", "D"]);
    assert.equal(result.payload.label, "E Natural minor (Aeolian)");
    assert.equal(result.payload.chords[0].symbol, "Em");
    assert.equal(result.payload.chords[1].symbol, "F#dim");
    assert.equal(result.payload.chords[4].symbol, "Bm");
    assert.match(result.payload.chords[0].roman, /^i$/);

    const major = await call("/v1/music/theory", { method: "POST", body: { key: "F", mode: "major" } });
    assert.deepEqual(major.payload.notes, ["F", "G", "A", "Bb", "C", "D", "E"]);
    assert.equal(major.payload.chords[0].symbol, "F");
    assert.equal(major.payload.chords[3].symbol, "Bb");

    const sevenths = await call("/v1/music/theory", { method: "POST", body: { key: "A", mode: "minor", seventh: true } });
    assert.equal(sevenths.payload.chords[0].symbol, "Am7");
    assert.equal(sevenths.payload.chords[1].symbol, "Bm7b5");
    assert.equal(sevenths.payload.chords[1].roman, "iiø7");
    assert.equal(sevenths.payload.chords[4].symbol, "Em7");
  });

  test("music composition grows its arrangement to cover ten minutes", () => {
    const song = composeMusic({ prompt: "a ten minute ambient journey", key: "E", mode: "minor", bpm: 80, seconds: 600 });
    assert.equal(song.seconds, 600);
    assert.equal(song.bars, 200);
    assert.equal(song.sections.reduce((sum, section) => sum + section.bars, 0), 200);
    const lastLead = song.events.filter((event) => event.instrument === "lead").at(-1);
    assert.ok(lastLead && lastLead.beat > 700, "melody should run through the full ten minutes");
    const longBpm = composeMusic({ prompt: "fast ten minute track", bpm: 220, seconds: 600 });
    assert.ok(longBpm.bars >= 550);
    assert.equal(longBpm.seconds, 600);
  });

  test("the music director can read an uploaded file", async () => {
    const uploaded = await upload("session-notes.txt", "Key E minor, 92 BPM, dreamy pads and a soft breakbeat.", "text/plain");
    assert.equal(uploaded.response.status, 201);
    const before = openAIState.calls.length;
    const result = await call("/v1/music/ask", {
      method: "POST",
      body: { question: "Analyse this track.", file_id: uploaded.payload.id },
    });
    assert.equal(result.response.status, 200);
    const asked = openAIState.calls.slice(before).find((entry) => entry.path === "/v1/chat/completions");
    assert.ok(asked);
    assert.ok(JSON.stringify(asked.body.messages.at(-1).content).includes("dreamy pads"));
    assert.ok(JSON.stringify(asked.body.messages.at(-1).content).includes("session-notes.txt"));
  });

  test("music composition renders a WAV and a real MIDI file", async () => {
    const result = await call("/v1/music/compose", {
      method: "POST",
      body: { prompt: "a slow cinematic rain theme", key: "E", mode: "minor", bars: 4, seconds: 8 },
    });
    assert.equal(result.response.status, 201);
    const song = result.payload.composition;
    assert.equal(song.key, "E");
    assert.equal(song.mode, "minor");
    assert.ok(song.sections.length >= 1);
    assert.ok(song.sections[0].chords[0].symbol.startsWith("E"));
    assert.ok(song.theory.length >= 3);
    assert.ok(result.payload.audio.url.includes("/public/media/"));
    assert.ok(result.payload.midi.url.includes("/public/media/"));

    const audio = await fetch(result.payload.audio.url);
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get("content-type"), "audio/wav");
    const audioBytes = Buffer.from(await audio.arrayBuffer());
    assert.equal(audioBytes.subarray(0, 4).toString(), "RIFF");
    assert.ok(audioBytes.length > 100000);

    const midi = await fetch(result.payload.midi.url);
    assert.equal(midi.status, 200);
    const midiBytes = Buffer.from(await midi.arrayBuffer());
    assert.equal(midiBytes.subarray(0, 4).toString(), "MThd");
    assert.ok(midiBytes.length > 200);
  });

  test("the music director answers with the music system prompt", async () => {
    const result = await call("/v1/music/ask", { method: "POST", body: { question: "Why does a ii-V-I resolve?" } });
    assert.equal(result.response.status, 200);
    assert.ok(result.payload.answer.length > 0);
    const prompt = openAIState.calls.at(-1).body.messages[0].content;
    assert.match(prompt, /music director/);
    assert.match(prompt, /Roman numerals/);
  });


  test("chat accepts a music mode and injects the music director", async () => {
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-pro", music: true, messages: [{ role: "user", content: "Explain a tritone substitution." }] },
    });
    assert.equal(result.response.status, 200);
    const sent = openAIState.calls.at(-1).body.messages;
    assert.match(sent[0].content, /music director/);
    assert.equal(JSON.stringify(openAIState.calls.at(-1).body).includes('"music":true'), false);
  });
  test("web search parsing keeps real results and drops sponsored redirects", () => {
    const html = [
      '<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fone" class=\'result-link\'>One</a>',
      "<td class='result-snippet'>First result</td>",
      '<a rel="nofollow" href="//duckduckgo.com/y.js?ad_provider=bing" class=\'result-link\'>Sponsored</a>',
      '<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Ftwo" class=\'result-link\'>Two</a>',
    ].join("");
    const results = parseDuckDuckGoLite(html, 5);
    assert.equal(results.length, 2);
    assert.equal(results[0].url, "https://example.com/one");
    assert.equal(results[1].title, "Two");
    assert.equal(htmlToText("<script>bad()</script><p>Hello <b>world</b></p>"), "Hello world");
  });

  test("web endpoints validate their input and refuse private pages", async () => {
    const missing = await call("/v1/web/search", { method: "POST", body: {} });
    assert.equal(missing.response.status, 400);

    const privatePage = await call("/v1/web/fetch", { method: "POST", body: { url: "http://127.0.0.1:9/secret" } });
    assert.equal(privatePage.response.status, 400);
    assert.match(privatePage.payload.error.message, /private/i);
  });

  test("web results normalise across providers and the auto-web heuristic is conservative", async () => {
    const brave = parseBrave({ web: { results: [{ title: "Ocean releases 1.8", url: "https://example.org/one", description: "Web access for all." }] } }, 5);
    assert.equal(brave.length, 1);
    assert.equal(brave[0].source, "brave");
    assert.equal(brave[0].url, "https://example.org/one");
    assert.match(brave[0].snippet, /Web access/);

    const tavily = parseTavily({ results: [{ title: "Tavily hit", url: "https://example.org/two", content: "Tavily body" }] }, 5);
    assert.equal(tavily[0].source, "tavily");
    assert.equal(tavily[0].snippet, "Tavily body");

    const serper = parseSerper({ organic: [{ title: "Serper hit", link: "https://example.org/three", snippet: "Serper body" }] }, 5);
    assert.equal(serper[0].source, "serper");
    assert.equal(serper[0].url, "https://example.org/three");

    assert.equal(needsWebLookup("What is the latest news about OpenAI?"), true);
    assert.equal(needsWebLookup("Who won the match yesterday?"), true);
    assert.equal(needsWebLookup("Sum up https://example.org/one for me"), true);
    assert.equal(needsWebLookup("Write a haiku about rain."), false);
    assert.equal(needsWebLookup("What is 12 * 12?"), false);
    assert.deepEqual(extractUrls("Read https://example.org/a?b=1, then tell me."), ["https://example.org/a?b=1"]);
    assert.equal(queryFromMessage("What is the latest AI news today?"), "latest AI news today");

    const rss = "<rss><channel><item><title><![CDATA[Ocean ships 1.8]]></title><link>https://example.org/rss-one</link>" +
      "<description>Live web search for everyone &amp; more.</description></item></channel></rss>";
    const bing = parseBingRss(rss, 5);
    assert.equal(bing.length, 1);
    assert.equal(bing[0].source, "bing");
    assert.equal(bing[0].title, "Ocean ships 1.8");
    assert.equal(bing[0].url, "https://example.org/rss-one");
    assert.equal(bing[0].snippet, "Live web search for everyone & more.");

    const filler = "Real article sentence with substance. ".repeat(20);
    const page = htmlToText("<body><nav>Menu junk</nav><main><p>" + filler + "</p></main><footer>Footer junk</footer></body>");
    assert.match(page, /Real article sentence/);
    assert.equal(page.includes("Menu junk"), false);
    assert.equal(page.includes("Footer junk"), false);
  });

  test("a configured search provider is used first and repeat searches are cached", async () => {
    const seen = [];
    let hits = 0;
    const mock = await startMock((req, res) => {
      const url = new URL(req.url, "http://mock");
      hits += 1;
      seen.push({ path: url.pathname, q: url.searchParams.get("q"), token: req.headers["x-subscription-token"] });
      json(res, 200, { web: { results: [{ title: "Ocean search result", url: "https://example.org/result", description: "A keyed result." }] } });
    });
    clearWebCache();
    const previous = { key: process.env.BRAVE_SEARCH_API_KEY, url: process.env.BRAVE_SEARCH_URL, order: process.env.OCEAN_SEARCH_PROVIDER };
    process.env.BRAVE_SEARCH_API_KEY = "test-brave-key";
    process.env.BRAVE_SEARCH_URL = mock.url + "/search";
    try {
      const first = await webSearch("ocean web access test", { limit: 3 });
      assert.equal(first.source, "brave");
      assert.equal(first.results[0].url, "https://example.org/result");
      assert.equal(seen[0].token, "test-brave-key");
      assert.equal(seen[0].q, "ocean web access test");
      assert.equal(seen[0].path, "/search");

      const second = await webSearch("ocean web access test", { limit: 3 });
      assert.equal(second.cached, true);
      assert.equal(hits, 1);
    } finally {
      if (previous.key === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
      else process.env.BRAVE_SEARCH_API_KEY = previous.key;
      if (previous.url === undefined) delete process.env.BRAVE_SEARCH_URL;
      else process.env.BRAVE_SEARCH_URL = previous.url;
      if (previous.order === undefined) delete process.env.OCEAN_SEARCH_PROVIDER;
      else process.env.OCEAN_SEARCH_PROVIDER = previous.order;
      clearWebCache();
      await new Promise((resolve) => mock.instance.close(resolve));
    }
  });

  test("chat uses the live web automatically when needed, and web: false turns it off", async () => {
    let hits = 0;
    const mock = await startMock((req, res) => {
      hits += 1;
      json(res, 200, { web: { results: [{ title: "Ocean Live", url: "https://example.org/live", description: "Live fact 42 from the web." }] } });
    });
    clearWebCache();
    const previous = {
      key: process.env.BRAVE_SEARCH_API_KEY,
      url: process.env.BRAVE_SEARCH_URL,
      auto: process.env.OCEAN_WEB_AUTO,
      config: app.config.web,
    };
    process.env.BRAVE_SEARCH_API_KEY = "test-brave-chat";
    process.env.BRAVE_SEARCH_URL = mock.url + "/search";
    delete process.env.OCEAN_WEB_AUTO;
    app.config.web = { auto: true, timeoutMs: 4000 };
    try {
      const asked = "What is the latest Ocean AI news " + Date.now() + "?";
      const beforeAuto = openAIState.calls.length;
      const auto = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", messages: [{ role: "user", content: asked }] },
      });
      assert.equal(auto.response.status, 200);
      assert.match(String(auto.response.headers.get("x-ocean-web") || ""), /^auto:brave:1$/);
      const autoSent = openAIState.calls[beforeAuto].body.messages;
      assert.match(String(autoSent[0].content), /Live web evidence/);
      assert.match(String(autoSent[0].content), /Live fact 42 from the web/);

      const beforeOff = openAIState.calls.length;
      const off = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", web: false, messages: [{ role: "user", content: asked + " off" }] },
      });
      assert.equal(off.response.status, 200);
      assert.equal(off.response.headers.get("x-ocean-web"), null);
      assert.equal(String(openAIState.calls[beforeOff].body.messages[0].content).includes("Live web evidence"), false);

      const beforePlain = openAIState.calls.length;
      const plain = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", messages: [{ role: "user", content: "Write a haiku about rain." }] },
      });
      assert.equal(plain.response.status, 200);
      assert.equal(plain.response.headers.get("x-ocean-web"), null);
      assert.equal(String(openAIState.calls[beforePlain].body.messages[0].content).includes("Live web evidence"), false);

      const beforeForce = openAIState.calls.length;
      const forced = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", web: true, messages: [{ role: "user", content: "Tell me about Ocean." }] },
      });
      assert.equal(forced.response.status, 200);
      assert.match(String(forced.response.headers.get("x-ocean-web") || ""), /^brave:1$/);
      assert.match(String(openAIState.calls[beforeForce].body.messages[0].content), /Live web evidence/);
      assert.equal(hits, 2);

      openAIState.musePlans.push({ say: "Checked the web.", actions: [], follow_up: "" });
      const muse = await call("/v1/muse", {
        method: "POST",
        body: { message: "What is the latest news about Ocean AI?", device: { platform: "iPhone" } },
      });
      assert.equal(muse.response.status, 200);
      assert.match(String(muse.response.headers.get("x-ocean-web") || ""), /^auto:brave:1$/);
      const museUpstream = openAIState.calls.filter((entry) => entry.path === "/v1/chat/completions").at(-1);
      assert.match(String(museUpstream.body.messages[0].content), /Live web evidence/);
      assert.ok(museUpstream.body.messages.some((message) => String(message.content).includes("Ocean Muse")));
      assert.equal(hits, 3);
    } finally {
      if (previous.key === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
      else process.env.BRAVE_SEARCH_API_KEY = previous.key;
      if (previous.url === undefined) delete process.env.BRAVE_SEARCH_URL;
      else process.env.BRAVE_SEARCH_URL = previous.url;
      if (previous.auto === undefined) process.env.OCEAN_WEB_AUTO = "off";
      else process.env.OCEAN_WEB_AUTO = previous.auto;
      app.config.web = previous.config;
      clearWebCache();
      await new Promise((resolve) => mock.instance.close(resolve));
    }
  });

  test("built-in lessons and the persona teach Ocean real web endpoints and runnable code", async () => {
    const stats = await call("/v1/rewards");
    assert.equal(stats.response.status, 200);
    assert.ok(stats.payload.policy.lessons.some((lesson) => lesson.id === "seed_web_endpoints"));
    assert.match(stats.payload.policy.prompt_text, /\/v1\/web\/search/);
    assert.match(stats.payload.policy.prompt_text, /api\.searchprovider\.com/);

    const before = openAIState.calls.length;
    const result = await call("/v1/chat/completions", {
      method: "POST",
      body: { model: "mock-pro", web: false, messages: [{ role: "user", content: "Hello there." }] },
    });
    assert.equal(result.response.status, 200);
    const system = String(openAIState.calls[before].body.messages[0].content);
    assert.match(system, /Code you write must run as given/);
    assert.match(system, /api\.searchprovider\.com/);
    assert.match(system, /\/v1\/web\/search/);
  });

  test("the agent writes and runs code, then reports the real output", async () => {
    const result = await call("/v1/agent", {
      method: "POST",
      body: { message: "Work out 6*7 with code.", workspace: "test-agent", max_steps: 3 },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.finish_reason, "finished");
    assert.equal(result.payload.tool_calls, 1);
    assert.equal(result.payload.steps[0].tool, "run_code");
    assert.equal(result.payload.steps[0].ok, true);
    assert.match(result.payload.steps[0].output, /"stdout":"42/);
    assert.match(result.payload.reply, /printed 42/);

    const file = await call("/v1/agent/file?workspace=test-agent&path=..%2Fconfig.json");
    assert.equal(file.response.status, 400);
  });

  test("agent uploads, streaming steps and workspace file management work together", async () => {
    const uploaded = await upload("brief.txt", "The launch code word is MANGO.", "text/plain");
    assert.equal(uploaded.response.status, 201);
    const before = openAIState.calls.length;
    const response = await fetch("http://127.0.0.1:" + app._port + "/v1/agent", {
      method: "POST",
      headers: { authorization: "Bearer " + adminKey, "content-type": "application/json" },
      body: JSON.stringify({
        message: "Read brief.txt and confirm the code word.",
        workspace: "upload-agent",
        stream: true,
        max_steps: 2,
        file_ids: [uploaded.payload.id],
      }),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    const stream = await response.text();
    assert.match(stream, /"object":"ocean\.agent\.step"/);
    assert.match(stream, /"object":"ocean\.agent\.done"/);
    assert.match(stream, /uploads\/brief\.txt/);

    const agentCall = openAIState.calls.slice(before).find((entry) => entry.path === "/v1/chat/completions" && JSON.stringify(entry.body).includes("You are OCEAN Agent"));
    assert.ok(agentCall);
    assert.ok(JSON.stringify(agentCall.body.messages.at(-1).content).includes("MANGO"));
    assert.ok(JSON.stringify(agentCall.body.messages.at(-1).content).includes("uploads/brief.txt"));

    const list = await call("/v1/agent/files?workspace=upload-agent");
    assert.equal(list.response.status, 200);
    assert.ok(list.payload.files.some((file) => file.path === "uploads/brief.txt"));

    const stored = await call("/v1/agent/file?workspace=upload-agent&path=uploads%2Fbrief.txt");
    assert.equal(stored.response.status, 200);
    assert.match(stored.text, /MANGO/);

    const removed = await call("/v1/agent/file?workspace=upload-agent&path=uploads%2Fbrief.txt", { method: "DELETE" });
    assert.equal(removed.response.status, 200);
    assert.equal(removed.payload.deleted, true);
    const after = await call("/v1/agent/files?workspace=upload-agent");
    assert.ok(!after.payload.files.some((file) => file.path === "uploads/brief.txt"));
  });

  test("the stylesheet keeps dialogs hidden until opened and honors motion and contrast preferences", async () => {
    const css = await fetch("http://127.0.0.1:" + app._port + "/ocean.css").then((response) => response.text());
    assert.match(css, /dialog:not\(\[open\]\)[^{]*\{[^}]*display: none/);
    assert.match(css, /prefers-reduced-motion: reduce/);
    assert.match(css, /prefers-contrast: more/);
    assert.match(css, /prefers-color-scheme: dark/);
    assert.match(css, /--on-accent/);
    assert.match(css, /min-height: var\(--tap\)/);
  });

  describe("brain key", () => {
    test("the brain starts on native Gemini", async () => {
      const result = await call("/admin/brain");
      assert.equal(result.response.status, 200);
      assert.equal(result.payload.brain.configured, true);
      assert.equal(result.payload.brain.provider, "gemini");
      assert.equal(result.payload.brain.baseUrl, mockGemini.url + "/v1beta");
      assert.equal(result.payload.brain.model, null);
    });

    test("a custom OpenAI-compatible brain is saved, tested and used by the ocean alias", async () => {
      const saved = await call("/admin/brain", {
        method: "POST",
        body: { apiKey: "mock-brain-key", baseUrl: mockOpenAI.url + "/v1", model: "mock-pro" },
      });
      assert.equal(saved.response.status, 200);
      assert.equal(saved.payload.brain.provider, "brain");
      assert.equal(saved.payload.brain.configured, true);
      assert.equal(saved.payload.brain.model, "mock-pro");
      assert.equal(saved.payload.brain.baseUrl, mockOpenAI.url + "/v1");

      const tested = await call("/admin/brain/test", { method: "POST" });
      assert.equal(tested.response.status, 200);
      assert.equal(tested.payload.ok, true);
      assert.equal(tested.payload.provider, "brain");
      assert.equal(tested.payload.models, 2);
      assert.equal(tested.payload.model_found, true);

      openAIState.calls.length = 0;
      const chat = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "ocean", messages: [{ role: "user", content: "Hello, brain." }] },
      });
      assert.equal(chat.response.status, 200);
      const call1 = openAIState.calls.find((entry) => entry.path === "/v1/chat/completions");
      assert.ok(call1, "the brain received the chat call");
      assert.equal(call1.body.model, "mock-pro");
    });

    test("a blank base URL returns the brain to native Gemini", async () => {
      const saved = await call("/admin/brain", {
        method: "POST",
        body: { apiKey: "mock-gemini-key-2", baseUrl: "", model: "" },
      });
      assert.equal(saved.response.status, 200);
      assert.equal(saved.payload.brain.provider, "gemini");
      assert.equal(saved.payload.brain.model, null);
      assert.equal(app.config._secrets.gemini, "mock-gemini-key-2");
      // Put the mock key back for any later test.
      await call("/admin/brain", { method: "POST", body: { apiKey: "mock-gemini-key", baseUrl: "" } });
      assert.equal(app.config._secrets.gemini, "mock-gemini-key");
    });

    test("a base URL without a key leaves native Gemini in place, and with no key at all the brain is not configured", async () => {
      const saved = await call("/admin/brain", { method: "POST", body: { baseUrl: mockOpenAI.url + "/v1" } });
      assert.equal(saved.response.status, 200);
      assert.equal(saved.payload.brain.provider, "gemini");

      await call("/admin/providers/gemini", { method: "POST", body: { apiKey: "" } });
      const bare = await call("/admin/brain");
      assert.equal(bare.payload.brain.configured, false);
      const tested = await call("/admin/brain/test", { method: "POST" });
      assert.equal(tested.response.status, 400);
      assert.equal(tested.payload.error.code, "brain_not_configured");

      await call("/admin/brain", { method: "POST", body: { apiKey: "mock-gemini-key", baseUrl: "" } });
      assert.equal(app.config._secrets.gemini, "mock-gemini-key");
    });

    test("OCEAN_BRAIN_KEY alone becomes the Gemini key, and the base URL makes a custom brain", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-brain-env-"));
      const previousData = process.env.DATA_DIR;
      const previousKey = process.env.OCEAN_BRAIN_KEY;
      const previousBase = process.env.OCEAN_BRAIN_BASE_URL;
      const previousModel = process.env.OCEAN_BRAIN_MODEL;
      try {
        process.env.DATA_DIR = dir;
        delete process.env.OCEAN_BRAIN_BASE_URL;
        process.env.OCEAN_BRAIN_KEY = "env-brain-key";
        let config = loadConfig();
        assert.equal(config._secrets.gemini, "env-brain-key");
        assert.equal(brainReady(config), false);

        process.env.OCEAN_BRAIN_BASE_URL = "https://brain.example/v1";
        process.env.OCEAN_BRAIN_MODEL = "brain-model-1";
        config = loadConfig();
        assert.equal(brainReady(config), true);
        assert.equal(config.providers.brain.baseUrl, "https://brain.example/v1");
        assert.equal(config.brainModel, "brain-model-1");
      } finally {
        process.env.DATA_DIR = previousData;
        if (previousKey === undefined) delete process.env.OCEAN_BRAIN_KEY;
        else process.env.OCEAN_BRAIN_KEY = previousKey;
        if (previousBase === undefined) delete process.env.OCEAN_BRAIN_BASE_URL;
        else process.env.OCEAN_BRAIN_BASE_URL = previousBase;
        if (previousModel === undefined) delete process.env.OCEAN_BRAIN_MODEL;
        else process.env.OCEAN_BRAIN_MODEL = previousModel;
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });

    test("OCEAN_ADMIN_KEY is used on first boot and synced when the disk already holds another key", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-admin-env-"));
      const previous = process.env.OCEAN_ADMIN_KEY;
      const keyFile = path.join(dir, "keys.json");
      const preset = "fr_live_test_owner_key_1234567890";
      try {
        delete process.env.OCEAN_ADMIN_KEY;
        let store = await new KeyStore(keyFile, { dataDir: dir }).init();
        const generated = fs.readFileSync(path.join(dir, "ADMIN_KEY.txt"), "utf8").trim();
        assert.equal(store.verify(generated).ok, true);
        assert.equal(store.verify(preset).ok, false);
        await store.close();

        process.env.OCEAN_ADMIN_KEY = preset;
        store = await new KeyStore(keyFile, { dataDir: dir }).init();
        assert.equal(store.verify(preset).ok, true);
        assert.equal(fs.readFileSync(path.join(dir, "ADMIN_KEY.txt"), "utf8").trim(), preset);
        const count = store.list().length;
        await store.close();

        store = await new KeyStore(keyFile, { dataDir: dir }).init();
        assert.equal(store.verify(preset).ok, true);
        assert.equal(store.list().length, count, "restart must not mint a duplicate owner key");
        await store.close();
      } finally {
        if (previous === undefined) delete process.env.OCEAN_ADMIN_KEY;
        else process.env.OCEAN_ADMIN_KEY = previous;
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });
  });

  describe("rewards, plans and the platform release", () => {
    test("automatic reward scoring and rating normalisation", () => {
      assert.equal(normalizeRating("up"), 1);
      assert.equal(normalizeRating("down"), -1);
      assert.equal(normalizeRating(5), 1);
      assert.equal(normalizeRating(3), 0);
      assert.equal(normalizeRating(1), 1);
      assert.equal(normalizeRating("nonsense"), 0);

      const good = scoreReply({ prompt: "How do I reset my router? Give me the steps.", reply: "1. Unplug it for 10 seconds.\n2. Plug it back in.\n3. Wait two minutes." });
      const bad = scoreReply({ prompt: "How do I reset my router?", reply: "I'm sorry, but I can't help with that." });
      assert.ok(good.reward > 0.25, "structured complete reply earns a positive reward");
      assert.ok(good.reasons.includes("structured for a list request"));
      assert.ok(bad.reward < 0, "refusal boilerplate earns a negative reward");
      assert.ok(bad.reasons.includes("refusal phrasing"));
      assert.equal(scoreReply({ prompt: "x", reply: "" }).reward, -1);
    });

    test("plans are public and waitlist entries are stored once", async () => {
      const plans = await call("/v1/plans", { key: null });
      assert.equal(plans.response.status, 200);
      assert.deepEqual(plans.payload.plans.map((plan) => plan.id), ["free", "plus", "pro"]);
      assert.equal(plans.payload.plans.find((plan) => plan.id === "plus").price, 9);
      assert.deepEqual(plans.payload.plans.find((plan) => plan.id === "pro").models, ["*"]);
      assert.equal(plans.payload.plans.find((plan) => plan.id === "free").price, 0);

      const email = "launch-" + Date.now() + "@example.com";
      const first = await call("/v1/waitlist", { key: null, method: "POST", body: { email, plan: "plus" } });
      assert.equal(first.response.status, 201);
      assert.equal(first.payload.entry.plan, "plus");
      assert.equal(first.payload.duplicate, false);
      const again = await call("/v1/waitlist", { key: null, method: "POST", body: { email: email.toUpperCase(), plan: "pro" } });
      assert.equal(again.response.status, 200);
      assert.equal(again.payload.duplicate, true);
      const invalid = await call("/v1/waitlist", { key: null, method: "POST", body: { email: "not-an-email" } });
      assert.equal(invalid.response.status, 400);
      const lines = fs.readFileSync(path.join(tempDir, "waitlist.ndjson"), "utf8").trim().split("\n").filter(Boolean);
      assert.equal(lines.length, 1);
    });

    test("checkout reports unconfigured without Stripe and validates the plan", async () => {
      const previous = process.env.STRIPE_SECRET_KEY;
      delete process.env.STRIPE_SECRET_KEY;
      try {
        const result = await call("/v1/checkout", { key: null, method: "POST", body: { plan: "plus", email: "buyer@example.com" } });
        assert.equal(result.response.status, 200);
        assert.equal(result.payload.configured, false);
        assert.equal(result.payload.plan, "plus");
        const bad = await call("/v1/checkout", { key: null, method: "POST", body: { plan: "free" } });
        assert.equal(bad.response.status, 400);
      } finally {
        if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
        else process.env.STRIPE_SECRET_KEY = previous;
      }
    });

    test("feedback, corrections and lessons feed the next chat's system prompt", async () => {
      const prompt = "Reward loop probe " + Date.now() + ": name one ocean.";
      const chat = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "ocean-flash", messages: [{ role: "user", content: prompt }], temperature: 0.4 },
      });
      assert.equal(chat.response.status, 200);
      const requestId = chat.response.headers.get("x-request-id");
      assert.ok(requestId, "chat responses carry x-request-id so feedback can find the reply");

      const correction = "Always sign off with a wave, Ashton.";
      const feedback = await call("/v1/feedback", {
        method: "POST",
        body: { request_id: requestId, rating: "down", correction, tags: ["tone"] },
      });
      assert.equal(feedback.response.status, 201);
      assert.ok(feedback.payload.reward < 0);
      assert.equal(feedback.payload.lesson.instruction, correction);
      assert.equal(feedback.payload.lesson.kind, "correction");
      assert.equal(feedback.payload.stats.down, 1);

      const stats = await call("/v1/rewards");
      assert.equal(stats.response.status, 200);
      assert.ok(stats.payload.stats.scored >= 1);
      assert.ok(stats.payload.policy.prompt_text.includes(correction));
      assert.ok(stats.payload.recent.some((item) => item.request_id === requestId));

      // The next chat request carries the learned policy in its system message.
      const before = openAIState.calls.length;
      const next = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "ocean-flash", messages: [{ role: "user", content: "Second probe " + Date.now() }] },
      });
      assert.equal(next.response.status, 200);
      assert.ok(next.response.headers.get("x-ocean-reward-policy") !== null);
      const sent = openAIState.calls[before];
      assert.ok(sent, "the mock received the follow-up call");
      assert.ok(String(sent.body.messages[0].content).includes(correction), "lesson is attached to the system prompt");

      // A caller that sends its own system prompt still gets the lesson appended.
      const beforeOwn = openAIState.calls.length;
      await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "ocean-flash", messages: [{ role: "system", content: "You are a test." }, { role: "user", content: "Third probe " + Date.now() }] },
      });
      const own = openAIState.calls[beforeOwn];
      assert.ok(String(own.body.messages[0].content).startsWith("You are a test."));
      assert.ok(String(own.body.messages[0].content).includes(correction));
    });

    test("a thumbs down with tags trains immediately and the training data exports", async () => {
      const prompt = "Tag lesson probe " + Date.now() + ": list one benefit of caching.";
      const chat = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", temperature: 0.4, messages: [{ role: "user", content: prompt }] },
      });
      assert.equal(chat.response.status, 200);
      const requestId = chat.response.headers.get("x-request-id");
      const feedback = await call("/v1/feedback", {
        method: "POST",
        body: { request_id: requestId, rating: "down", tags: ["too long"] },
      });
      assert.equal(feedback.response.status, 201);
      assert.equal(feedback.payload.lesson.kind, "avoid");
      assert.match(feedback.payload.lesson.instruction, /too long/);
      assert.ok(feedback.payload.trained_at, "feedback refreshes the trained snapshot");
      assert.ok(feedback.payload.stats.avg_latency_ms != null, "reply latency is kept as part of the training record");

      const positive = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", temperature: 0.4, messages: [{ role: "user", content: prompt }] },
      });
      const positiveId = positive.response.headers.get("x-request-id");
      await call("/v1/feedback", { method: "POST", body: { request_id: positiveId, rating: "up" } });

      const dataset = await call("/v1/rewards/dataset");
      assert.equal(dataset.response.status, 200);
      assert.ok(dataset.payload.count >= 1);
      const rows = dataset.payload.jsonl.trim().split("\n").map((line) => JSON.parse(line));
      const hit = rows.find((row) => row.messages[0].content === prompt);
      assert.ok(hit, "a rewarded exchange appears in the dataset");
      assert.equal(hit.messages[1].role, "assistant");
      assert.equal(typeof hit.metadata.reward, "number");

      const raw = await call("/v1/rewards/dataset?format=jsonl");
      assert.equal(raw.response.status, 200);
      assert.match(raw.response.headers.get("content-type"), /ndjson/);
      assert.ok(raw.text.includes("Tag lesson probe"));
      assert.equal(datasetJsonl([{ a: 1 }]), '{"a":1}\n');

      const snapshot = JSON.parse(fs.readFileSync(path.join(tempDir, "reward-policy.json"), "utf8"));
      assert.equal(snapshot.version, 2);
      assert.ok(snapshot.dataset_examples >= 1);
      const rewards = await call("/v1/rewards");
      assert.ok(rewards.payload.dataset.count >= 1);
      assert.ok(rewards.payload.routing, "route stats travel with reward stats");
    });

    test("streaming replies use the response cache and skip the upstream", async () => {
      const body = {
        model: "mock-pro",
        temperature: 0,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: "user", content: "streaming cache probe " + Date.now() }],
      };
      const before = openAIState.calls.length;
      const first = await call("/v1/chat/completions", { method: "POST", body });
      assert.equal(first.response.status, 200);
      assert.equal(first.response.headers.get("x-ocean-cache"), "miss");
      assert.match(first.text, /Hello/);
      assert.match(first.text, /\[DONE\]/);
      assert.equal(openAIState.calls.length, before + 1);
      const second = await call("/v1/chat/completions", { method: "POST", body });
      assert.equal(second.response.status, 200);
      assert.equal(second.response.headers.get("x-ocean-cache"), "hit");
      assert.match(second.text, /Hello world/);
      assert.match(second.text, /\[DONE\]/);
      assert.equal(openAIState.calls.length, before + 1, "cached stream never reaches the upstream");
    });

    test("route learner prefers the faster provider and remembers it", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-router-"));
      try {
        const learner = await new RouteLearner(dir).init();
        assert.deepEqual(learner.order(["slow", "fast"], "m"), ["slow", "fast"]);
        learner.record("slow", "m", { latencyMs: 900, ok: true });
        learner.record("fast", "m", { latencyMs: 120, ok: true });
        assert.deepEqual(learner.order(["slow", "fast"], "m"), ["fast", "slow"]);
        const reloaded = await new RouteLearner(dir).init();
        assert.equal(reloaded.snapshot().fastest.provider, "fast");
        reloaded.record("fast", "m", { latencyMs: 5, ok: false });
        reloaded.record("fast", "m", { latencyMs: 5, ok: false });
        assert.deepEqual(reloaded.order(["fast", "unknown"], "m"), ["unknown", "fast"]);
      } finally {
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });

    test("router rests a model after a quota error, persists it and clears it on success", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-cooldown-"));
      try {
        const learner = await new RouteLearner(dir).init();
        learner.record("gemini", "gemini-4-carbon", { latencyMs: 60, ok: false, error: { status: 429, code: "model_unavailable", retryAfterS: 33845 } });
        const left = learner.coolingDown("gemini", "gemini-4-carbon");
        assert.ok(left > 33000 * 1000, "the 9h24m retry hint becomes the cooldown");
        assert.equal(learner.coolingDown("gemini", "gemini-4-hydrogen"), 0, "other models are untouched");
        const reloaded = await new RouteLearner(dir).init();
        assert.ok(reloaded.coolingDown("gemini", "gemini-4-carbon") > 0, "cooldown survives a restart");
        reloaded.record("gemini", "gemini-4-carbon", { latencyMs: 60, ok: true });
        assert.equal(reloaded.coolingDown("gemini", "gemini-4-carbon"), 0);
        assert.equal(cooldownMsFor({ status: 429 }), 60 * 1000);
        assert.equal(cooldownMsFor({ status: 429, code: "model_unavailable" }), 6 * 3600 * 1000);
        assert.equal(cooldownMsFor({ status: 429, retryAfterS: 48 * 3600 }), 24 * 3600 * 1000);
        assert.equal(cooldownMsFor({ status: 500 }), 0);
        // A busy (503) or timed-out model is rested briefly so the next request skips it.
        assert.equal(cooldownMsFor({ status: 502, upstreamStatus: 503 }), 60 * 1000);
        assert.equal(cooldownMsFor({ status: 504, code: "upstream_timeout" }), 2 * 60 * 1000);
      } finally {
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });

    test("Gemini free-tier limit 0 is reported as not in tier with the retry time", () => {
      const provider = new GeminiProvider({ id: "gemini", baseUrl: "https://example.invalid/v1beta", apiKey: "k" });
      const err = provider.errorFrom(429, JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: "You exceeded your current quota. * Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-4-carbon, description: Generate content requests per day limit exceeded on Free Tier. Please retry in 9h24m4.855633785s.",
          details: [
            { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "9h24m4.855s" },
            { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ description: "Generate content requests per day limit exceeded on Free Tier. limit: 0, model: gemini-4-carbon" }] },
          ],
        },
      }));
      assert.equal(err.status, 429);
      assert.equal(err.code, "model_unavailable");
      assert.equal(err.retryable, true);
      assert.equal(err.retryAfterS, 33845);
      assert.match(err.message, /not included/);
      assert.match(err.message, /gemini-4-carbon/);
      const spent = provider.errorFrom(429, JSON.stringify({ error: { code: 429, message: "Please retry in 42s." } }));
      assert.notEqual(spent.code, "model_unavailable");
      assert.equal(spent.retryAfterS, 42);
      assert.equal(parseDuration("1m30s"), 90);
      assert.equal(parseDuration("1500ms"), 2);
    });

    test("ocean alias skips a model that is not in the key's tier and answers from the next one", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-tier-fallback-"));
      const previousDataDir = process.env.DATA_DIR;
      const previousUnavailable = geminiState.unavailable;
      let localApp;
      let localServer;
      try {
        process.env.DATA_DIR = dir;
        geminiState.unavailable = new Set(["gemini-4-carbon", "gemini-4-neon"]);
        const config = loadConfig();
        config._dir = dir;
        config._file = path.join(dir, "config.json");
        config.providers.relay.baseUrl = "http://127.0.0.1:9";
        config.providers.relay.apiKeyEnc = null;
        config.providers.relay.enabled = true;
        config.providers.gemini.baseUrl = mockGemini.url + "/v1beta";
        config.providers.gemini.apiKeyEnc = null;
        config.providers.gemini.enabled = true;
        for (const id of Object.keys(config.providers)) {
          if (id !== "relay" && id !== "gemini") config.providers[id].enabled = false;
        }
        config._secrets = { gemini: "mock-gemini-key" };
        config.cache = { enabled: false, ttlSeconds: 0, maxEntries: 1 };
        config.fallbacks = [];
        config.defaultModel = "ocean";
        localApp = await createApp(config);
        localServer = http.createServer((req, res) => localApp.handle(req, res));
        await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
        const key = fs.readFileSync(path.join(dir, "ADMIN_KEY.txt"), "utf8").trim();
        const base = "http://127.0.0.1:" + localServer.address().port;
        const generatedFor = (model) => geminiState.calls.filter((c) => c.path.includes("models/" + model + ":")).length;
        const baseCalls = { carbon: generatedFor("gemini-4-carbon"), neon: generatedFor("gemini-4-neon"), helium: generatedFor("gemini-4-helium") };
        const sinceBase = (model, key) => generatedFor(model) - baseCalls[key];

        // First call: carbon and neon answer 429 (limit 0), so it lands on helium.
        const first = await fetch(base + "/v1/chat/completions", {
          method: "POST",
          headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify({ model: "ocean", temperature: 0, messages: [{ role: "user", content: "Explain why tier probe one works." }] }),
        });
        assert.equal(first.status, 200);
        const payload = await first.json();
        assert.equal(payload.ocean.upstream, "gemini-4-helium");
        assert.equal(sinceBase("gemini-4-carbon", "carbon"), 1);
        assert.equal(sinceBase("gemini-4-neon", "neon"), 1);
        assert.equal(sinceBase("gemini-4-helium", "helium"), 1);
        assert.ok(localApp.router.coolingDown("gemini", "gemini-4-carbon") > 30000 * 1000);

        // Second call goes straight to helium: the resting models cost nothing.
        const second = await fetch(base + "/v1/chat/completions", {
          method: "POST",
          headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify({ model: "ocean", temperature: 0, messages: [{ role: "user", content: "Explain why tier probe two works." }] }),
        });
        assert.equal(second.status, 200);
        assert.equal((await second.json()).ocean.upstream, "gemini-4-helium");
        assert.equal(sinceBase("gemini-4-carbon", "carbon"), 1);
        assert.equal(sinceBase("gemini-4-neon", "neon"), 1);
        assert.equal(sinceBase("gemini-4-helium", "helium"), 2);

        // Streaming uses the same ranked plan.
        const streamed = await fetch(base + "/v1/chat/completions", {
          method: "POST",
          headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify({ model: "ocean", stream: true, messages: [{ role: "user", content: "Explain why tier probe stream works." }] }),
        });
        assert.equal(streamed.status, 200);
        const text = await streamed.text();
        assert.match(text, /gemini /);
        assert.equal(sinceBase("gemini-4-carbon", "carbon"), 1);
        assert.equal(sinceBase("gemini-4-helium", "helium"), 3);
      } finally {
        geminiState.unavailable = previousUnavailable;
        if (localServer) await new Promise((resolve) => localServer.close(resolve));
        if (localApp) await localApp.close();
        if (previousDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = previousDataDir;
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });

    test("a slow free-tier model is abandoned, rested and skipped, and a busy model is skipped too", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-attempt-budget-"));
      const previousDataDir = process.env.DATA_DIR;
      const previousHang = geminiState.hang;
      const previousBusy = geminiState.busy;
      let localApp;
      let localServer;
      try {
        process.env.DATA_DIR = dir;
        geminiState.hang = new Set(["gemini-4-hydrogen", "gemini-3.8-flash"]);
        geminiState.busy = new Set(["gemini-4-carbon"]);
        const config = loadConfig();
        config._dir = dir;
        config._file = path.join(dir, "config.json");
        config.providers.relay.baseUrl = "http://127.0.0.1:9";
        config.providers.relay.apiKeyEnc = null;
        config.providers.relay.enabled = true;
        config.providers.gemini.baseUrl = mockGemini.url + "/v1beta";
        config.providers.gemini.apiKeyEnc = null;
        config.providers.gemini.enabled = true;
        for (const id of Object.keys(config.providers)) {
          if (id !== "relay" && id !== "gemini") config.providers[id].enabled = false;
        }
        config._secrets = { gemini: "mock-gemini-key" };
        config.cache = { enabled: false, ttlSeconds: 0, maxEntries: 1 };
        config.fallbacks = [];
        config.defaultModel = "ocean";
        config.attemptTimeoutMs = 250;
        localApp = await createApp(config);
        localServer = http.createServer((req, res) => localApp.handle(req, res));
        await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
        const key = fs.readFileSync(path.join(dir, "ADMIN_KEY.txt"), "utf8").trim();
        const base = "http://127.0.0.1:" + localServer.address().port;
        const post = (body) => fetch(base + "/v1/chat/completions", {
          method: "POST",
          headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const generatedFor = (model) => geminiState.calls.filter((call) => call.path.includes("models/" + model + ":")).length;

        // A model that never answers is abandoned at the attempt budget and the next one answers.
        const hydrogenBefore = generatedFor("gemini-4-hydrogen");
        const first = await post({ model: "ocean-hydrogen", temperature: 0, messages: [{ role: "user", content: "Explain why the hang probe works." }] });
        assert.equal(first.status, 200);
        assert.equal((await first.json()).ocean.upstream, "gemini-4-helium");
        assert.equal(generatedFor("gemini-4-hydrogen"), hydrogenBefore + 1);
        assert.ok(localApp.router.coolingDown("gemini", "gemini-4-hydrogen") > 60 * 1000, "the timed-out model is rested");

        // Streaming survives the same hang: the first model is aborted and the next one streams.
        const flashBefore = generatedFor("gemini-3.8-flash");
        const streamed = await post({ model: "ocean-flash", stream: true, messages: [{ role: "user", content: "Explain why the stream hang probe works." }] });
        assert.equal(streamed.status, 200);
        const streamedText = await streamed.text();
        assert.match(streamedText, /gemini /);
        assert.match(streamedText, /"upstream":"gemini-3\.5-flash-lite"/);
        assert.equal(generatedFor("gemini-3.8-flash"), flashBefore + 1);
        assert.ok(localApp.router.coolingDown("gemini", "gemini-3.8-flash") > 0, "the hung stream model is rested");

        // A 503 "high demand" model is rested, and the next request skips it entirely.
        const carbonBefore = generatedFor("gemini-4-carbon");
        const busyOne = await post({ model: "ocean", temperature: 0, messages: [{ role: "user", content: "Explain why the busy probe one works." }] });
        assert.equal(busyOne.status, 200);
        assert.equal((await busyOne.json()).ocean.upstream, "gemini-4-neon");
        assert.equal(generatedFor("gemini-4-carbon"), carbonBefore + 1);
        assert.ok(localApp.router.coolingDown("gemini", "gemini-4-carbon") > 30 * 1000);
        const busyTwo = await post({ model: "ocean", temperature: 0, messages: [{ role: "user", content: "Explain why the busy probe two works." }] });
        assert.equal(busyTwo.status, 200);
        assert.equal((await busyTwo.json()).ocean.upstream, "gemini-4-neon");
        assert.equal(generatedFor("gemini-4-carbon"), carbonBefore + 1, "the resting model costs nothing on the next request");
      } finally {
        geminiState.hang = previousHang;
        geminiState.busy = previousBusy;
        if (localServer) await new Promise((resolve) => localServer.close(resolve));
        if (localApp) await localApp.close();
        if (previousDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = previousDataDir;
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });

    test("instant alias requests try a flash-lite model first while an explicit model id keeps its own", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-fast-lane-"));
      const previousDataDir = process.env.DATA_DIR;
      let localApp;
      let localServer;
      try {
        process.env.DATA_DIR = dir;
        const config = loadConfig();
        config._dir = dir;
        config._file = path.join(dir, "config.json");
        config.providers.relay.baseUrl = "http://127.0.0.1:9";
        config.providers.relay.apiKeyEnc = null;
        config.providers.relay.enabled = true;
        config.providers.gemini.baseUrl = mockGemini.url + "/v1beta";
        config.providers.gemini.apiKeyEnc = null;
        config.providers.gemini.enabled = true;
        for (const id of Object.keys(config.providers)) {
          if (id !== "relay" && id !== "gemini") config.providers[id].enabled = false;
        }
        config._secrets = { gemini: "mock-gemini-key" };
        config.cache = { enabled: false, ttlSeconds: 0, maxEntries: 1 };
        config.fallbacks = [];
        config.defaultModel = "ocean";
        localApp = await createApp(config);
        localServer = http.createServer((req, res) => localApp.handle(req, res));
        await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
        const key = fs.readFileSync(path.join(dir, "ADMIN_KEY.txt"), "utf8").trim();
        const base = "http://127.0.0.1:" + localServer.address().port;
        const post = (body) => fetch(base + "/v1/chat/completions", {
          method: "POST",
          headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify(body),
        });

        const instant = await post({ model: "ocean", messages: [{ role: "user", content: "hi" }] });
        assert.equal(instant.status, 200);
        assert.equal(instant.headers.get("x-ocean-intellect"), "instant");
        assert.equal((await instant.json()).ocean.upstream, "gemini-3.5-flash-lite");

        const explicit = await post({ model: "gemini-4-carbon", messages: [{ role: "user", content: "hi" }] });
        assert.equal(explicit.status, 200);
        assert.equal((await explicit.json()).ocean.upstream, "gemini-4-carbon");

        const standard = await post({ model: "ocean", messages: [{ role: "user", content: "Explain why the sky is blue." }] });
        assert.equal(standard.status, 200);
        assert.equal(standard.headers.get("x-ocean-intellect"), "standard");
        assert.equal((await standard.json()).ocean.upstream, "gemini-4-carbon");
      } finally {
        if (localServer) await new Promise((resolve) => localServer.close(resolve));
        if (localApp) await localApp.close();
        if (previousDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = previousDataDir;
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });

    test("an unconfigured relay is skipped and the ocean alias goes straight to Gemini", async () => {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-fast-route-"));
      const previousDataDir = process.env.DATA_DIR;
      let localApp;
      let localServer;
      try {
        process.env.DATA_DIR = dir;
        const config = loadConfig();
        config._dir = dir;
        config._file = path.join(dir, "config.json");
        config.providers.relay.baseUrl = "http://127.0.0.1:9";
        config.providers.relay.apiKeyEnc = null;
        config.providers.relay.enabled = true;
        config.providers.gemini.baseUrl = mockGemini.url + "/v1beta";
        config.providers.gemini.apiKeyEnc = null;
        config.providers.gemini.enabled = true;
        for (const id of Object.keys(config.providers)) {
          if (id !== "relay" && id !== "gemini") config.providers[id].enabled = false;
        }
        config._secrets = { gemini: "mock-gemini-key" };
        config.cache = { enabled: false, ttlSeconds: 0, maxEntries: 1 };
        localApp = await createApp(config);
        localServer = http.createServer((req, res) => localApp.handle(req, res));
        await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
        const key = fs.readFileSync(path.join(dir, "ADMIN_KEY.txt"), "utf8").trim();
        const generations = () => geminiState.calls.filter((call) => call.path.endsWith(":generateContent")).length;
        const before = generations();
        const response = await fetch("http://127.0.0.1:" + localServer.address().port + "/v1/chat/completions", {
          method: "POST",
          headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify({ model: "ocean", temperature: 0, messages: [{ role: "user", content: "Explain why the fast route probe works." }] }),
        });
        assert.equal(response.status, 200);
        const payload = await response.json();
        assert.equal(payload.ocean.provider, "gemini");
        assert.equal(payload.ocean.upstream, "gemini-4-carbon");
        assert.equal(generations(), before + 1, "one upstream call, no failed relay hop");
        assert.match(geminiState.calls.at(-1).path, /gemini-4-carbon/);
        assert.equal(new OpenAIProvider({ id: "relay", baseUrl: "http://127.0.0.1:9", apiKey: "" }).configured, false);
        const geminiOnly = providerOrder(config, "gemini-4-carbon");
        assert.ok(!geminiOnly.slice(0, 1).includes("relay"));
      } finally {
        if (localServer) await new Promise((resolve) => localServer.close(resolve));
        if (localApp) await localApp.close();
        if (previousDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = previousDataDir;
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });

    test("teaching lessons can be added, listed, removed and trained", async () => {
      const added = await call("/v1/teach", { method: "POST", body: { instruction: "Keep answers under 120 words unless asked.", kind: "style" } });
      assert.equal(added.response.status, 201);
      const lessonId = added.payload.lesson.id;
      assert.equal(added.payload.lesson.kind, "style");

      const list = await call("/v1/teaching");
      assert.equal(list.response.status, 200);
      assert.ok(list.payload.lessons.some((lesson) => lesson.id === lessonId));
      assert.ok(list.payload.prompt_text.includes("Keep answers under 120 words"));

      const memberKey = await makeKey({ name: "lesson member", role: "member" });
      const forbidden = await call("/v1/rewards/train", { method: "POST", key: memberKey });
      assert.equal(forbidden.response.status, 403);

      const trained = await call("/v1/rewards/train", { method: "POST" });
      assert.equal(trained.response.status, 200);
      assert.ok(trained.payload.lessons >= 2);
      assert.ok(fs.existsSync(path.join(tempDir, "reward-policy.json")));

      const removed = await call("/v1/teaching/" + lessonId, { method: "DELETE" });
      assert.equal(removed.response.status, 200);
      const missing = await call("/v1/teaching/" + lessonId, { method: "DELETE" });
      assert.equal(missing.response.status, 404);
    });

    test("keys created with a plan inherit the plan's limits and model allowlist", async () => {
      const created = await call("/admin/keys", { method: "POST", body: { name: "free tier", role: "member", plan: "free" } });
      assert.equal(created.response.status, 201);
      assert.equal(created.payload.record.plan, "free");
      assert.equal(created.payload.record.limits.rpm, 20);
      assert.equal(created.payload.record.limits.dailyRequests, 50);
      assert.ok(created.payload.record.limits.allowedModels.includes("ocean-hydrogen"));
      const freeKey = created.payload.key;

      const denied = await call("/v1/chat/completions", {
        method: "POST",
        key: freeKey,
        body: { model: "ocean-neon", messages: [{ role: "user", content: "Hello" }] },
      });
      assert.equal(denied.response.status, 403);
      assert.equal(denied.payload.error.code, "model_not_allowed");

      const patched = await call("/admin/keys/" + created.payload.record.id, { method: "PATCH", body: { plan: "pro" } });
      assert.equal(patched.response.status, 200);
      assert.equal(patched.payload.record.plan, "pro");
      assert.equal(patched.payload.record.limits.rpm, 240);
      assert.equal(patched.payload.record.limits.allowedModels, null);
    });

    test("the platform window, pricing page and asset preloads are served", async () => {
      const home = await fetch("http://127.0.0.1:" + app._port + "/");
      const html = await home.text();
      assert.equal(home.status, 200);
      assert.ok(html.includes("id=\"platform-gate\""), "first-run platform window is part of the console");
      assert.ok(html.includes('data-platform-choice="ios"') && html.includes('data-platform-choice="android"') && html.includes('data-platform-choice="web"'));
      assert.ok(html.indexOf('data-platform-choice="ios"') < html.indexOf('data-platform-choice="android"'));
      assert.ok(html.indexOf('data-platform-choice="android"') < html.indexOf('data-platform-choice="web"'), "options are ordered iPhone, Android, web");
      assert.ok(html.includes('rel="modulepreload"'));
      assert.ok(html.includes("20261229e"));
      assert.ok(String(home.headers.get("link") || "").includes("ocean.css"));

      const pricing = await fetch("http://127.0.0.1:" + app._port + "/pricing");
      const pricingHtml = await pricing.text();
      assert.equal(pricing.status, 200);
      assert.ok(pricingHtml.includes("Plans that grow with you"));
      assert.ok(pricingHtml.includes('data-plan="plus"'));
      assert.ok(pricingHtml.includes('src="/pricing.js'));

      const theme = await fetch("http://127.0.0.1:" + app._port + "/theme.js");
      const themeJs = await theme.text();
      assert.ok(themeJs.includes("OceanPlatform") && themeJs.includes("beforeinstallprompt"));
      const talk = await fetch("http://127.0.0.1:" + app._port + "/talk.js");
      assert.ok((await talk.text()).includes("addFeedback"));
    });
  });


  describe("Ocean 1.10: music lab, knowledge, links and speed", () => {
    test("music status explains which engine is active and why hosted Lyria is off", async () => {
      const before = await call("/v1/music/status");
      assert.equal(before.response.status, 200);
      assert.equal(before.payload.composer.always_available, true);
      assert.equal(before.payload.composer.max_seconds, 600);
      assert.ok(["ocean-composer", "gemini-lyria"].includes(before.payload.active_engine));

      const fallback = await call("/v1/audio/music", { method: "POST", body: { prompt: "calm sketch", model: "mock-quota-music" } });
      assert.equal(fallback.response.status, 201);
      assert.equal(fallback.response.headers.get("x-ocean-music-engine"), "ocean-composer");
      assert.ok(fallback.response.headers.get("x-ocean-fallback-reason"));

      const after = await call("/v1/music/status");
      assert.equal(after.payload.active_engine, "ocean-composer");
      assert.match(after.payload.reason, /quota|rate|limit|busy|unavailable/i);
      assert.ok(after.payload.last_fallback_at);
    });

    test("composition reports its engine and music theory functions follow the mode", async () => {
      const composed = await call("/v1/music/compose", { method: "POST", body: { prompt: "short test piece", bars: 4, seconds: 8 } });
      assert.equal(composed.response.status, 201);
      assert.equal(composed.payload.ocean.engine, "ocean-composer");

      const major = await call("/v1/music/theory", { method: "POST", body: { key: "C", mode: "major" } });
      assert.equal(major.payload.chords[1].function, "Predominant");
      assert.equal(major.payload.chords[6].function, "Leading-tone");
      const minor = await call("/v1/music/theory", { method: "POST", body: { key: "A", mode: "minor" } });
      assert.equal(minor.payload.chords[6].function, "Subtonic");
    });

    test("media links follow the host the caller reached, so the music lab plays on Render", async () => {
      const composed = await call("/v1/music/compose", {
        method: "POST",
        headers: { "x-forwarded-host": "ocean-ai.onrender.com", "x-forwarded-proto": "https" },
        body: { prompt: "render link check", bars: 4, seconds: 8 },
      });
      assert.equal(composed.response.status, 201);
      assert.match(composed.payload.audio.url, /^https:\/\/ocean-ai\.onrender\.com\/public\/media\//);
      assert.match(composed.payload.midi.url, /^https:\/\/ocean-ai\.onrender\.com\/public\/media\//);

      const spec = await call("/openapi.json", { headers: { "x-forwarded-host": "ocean-ai.onrender.com", "x-forwarded-proto": "https" } });
      assert.equal(spec.payload.servers[0].url, "https://oceangm.shop", "OpenAPI still advertises the production domain");
    });

    test("the Studio music lab exposes engine status and the hosted Lyria form", async () => {
      const studio = await fetch("http://127.0.0.1:" + app._port + "/studio");
      const html = await studio.text();
      assert.equal(studio.status, 200);
      assert.ok(html.includes('id="music-engine"'));
      assert.ok(html.includes('id="lyria-form"'));
      const script = await fetch("http://127.0.0.1:" + app._port + "/studio.js");
      const js = await script.text();
      assert.ok(js.includes("/v1/music/status") && js.includes("/v1/audio/music"));
    });

    test("the knowledge library is broad, searchable and injected into chat", async () => {
      assert.ok(KNOWLEDGE.length >= 140);
      const found = searchKnowledge("what is the speed of light", 3);
      assert.equal(found[0].id, "k_light_speed");
      assert.ok(searchKnowledge("capital of Ireland", 3).some((card) => card.id === "k_capitals_europe"));
      assert.ok(searchKnowledge("http 429 too many requests", 3).some((card) => card.id === "k_http_status"));

      const stats = await call("/v1/knowledge/stats");
      assert.equal(stats.payload.cards, KNOWLEDGE.length);
      assert.ok(stats.payload.topics.science >= 20);

      const lookup = await call("/v1/knowledge?q=" + encodeURIComponent("speed of light"));
      assert.equal(lookup.response.status, 200);
      assert.ok(lookup.payload.cards.some((card) => card.id === "k_light_speed"));

      const asked = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", messages: [{ role: "user", content: "What is the speed of light in a vacuum?" }] },
      });
      assert.equal(asked.response.status, 200);
      assert.ok(Number(asked.response.headers.get("x-ocean-knowledge")) >= 1);
      const sent = openAIState.calls.at(-1).body.messages[0].content;
      assert.match(sent, /OCEAN REFERENCE/);
      assert.match(sent, /299,792,458/);
      assert.ok(sent.indexOf("## OCEAN UNBOUND") > sent.indexOf("OCEAN REFERENCE"), "the unbound layer stays last");

      const skipped = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", knowledge: false, messages: [{ role: "user", content: "What is the speed of light in a vacuum?" }] },
      });
      assert.equal(skipped.response.headers.get("x-ocean-knowledge"), null);
    });

    test("Ocean pulls up website links, by search or from a page", async () => {
      assert.equal(needsWebLookup("Give me links to the official Python docs"), true);
      assert.equal(needsWebLookup("What is the official website of the EU?"), true);
      assert.equal(queryFromMessage("Give me links to the Python docs"), "Python docs");

      const mock = await startMock((req, res) => {
        json(res, 200, { web: { results: [
          { title: "Python Tutorial", url: "https://docs.python.org/3/tutorial/", description: "The official tutorial." },
          { title: "Python Reference", url: "https://docs.python.org/3/reference/", description: "Language reference." },
        ] } });
      });
      clearWebCache();
      const previous = { key: process.env.BRAVE_SEARCH_API_KEY, url: process.env.BRAVE_SEARCH_URL };
      process.env.BRAVE_SEARCH_API_KEY = "test-brave-links";
      process.env.BRAVE_SEARCH_URL = mock.url + "/search";
      try {
        const result = await call("/v1/web/links", { method: "POST", body: { query: "Python docs", limit: 5 } });
        assert.equal(result.response.status, 200);
        assert.equal(result.payload.object, "ocean.web.links");
        assert.equal(result.payload.links[0].url, "https://docs.python.org/3/tutorial/");
        assert.match(result.payload.links[0].title, /Python/);
      } finally {
        if (previous.key === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
        else process.env.BRAVE_SEARCH_API_KEY = previous.key;
        if (previous.url === undefined) delete process.env.BRAVE_SEARCH_URL;
        else process.env.BRAVE_SEARCH_URL = previous.url;
        clearWebCache();
        await new Promise((resolve) => mock.instance.close(resolve));
      }

      const missing = await call("/v1/web/links", { method: "POST", body: {} });
      assert.equal(missing.response.status, 400);
      const links = await webLinks({ url: "https://example.com/", limit: 2 }).catch((error) => ({ error }));
      assert.ok(links === undefined || links.object === "ocean.web.links" || links.error, "url mode either returns links or a clear error");
    });

    test("short factual questions take the fast lane", async () => {
      const simple = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "gemini-4-carbon", temperature: 0.8, messages: [{ role: "user", content: "Who wrote Hamlet?" }] },
      });
      assert.equal(simple.response.status, 200);
      assert.equal(simple.response.headers.get("x-ocean-intellect"), "instant");
      assert.equal(geminiState.calls.at(-1).body.generationConfig.thinkingConfig.thinkingLevel, "LOW");
    });

    test("capabilities advertise knowledge, links and the 2.0 path", async () => {
      const caps = await call("/v1/capabilities");
      assert.equal(caps.payload.knowledge.cards, KNOWLEDGE.length);
      assert.equal(caps.payload.web.links, true);
      assert.equal(caps.payload.music_status_endpoint, "GET /v1/music/status");
      assert.equal(caps.payload.next_version, "2.0");
      const spec = await call("/openapi.json");
      assert.ok(spec.payload.paths["/v1/music/status"]);
      assert.ok(spec.payload.paths["/v1/web/links"]);
      assert.ok(spec.payload.paths["/v1/knowledge"]);
    });
  });

  describe("Ocean 1.11: images in chat, thought process, blue links and the v2 path", () => {
    test("detectImageRequest understands natural image asks and ignores code requests", () => {
      assert.deepEqual(
        detectImageRequest("Generate an image of a cat wearing a suit, 16:9, 8k"),
        { prompt: "a cat wearing a suit", aspect: "16:9", eightK: true, count: 1, explicit: false }
      );
      assert.equal(detectImageRequest("Can you create 2 images of a red car?").count, 2);
      assert.equal(detectImageRequest("draw a sunset over the sea").prompt, "a sunset over the sea");
      assert.equal(detectImageRequest("/image neon city, two images").prompt, "neon city");
      assert.equal(detectImageRequest("Write code to generate an image in Python"), null);
      assert.equal(detectImageRequest("Generate an image generator in Python"), null);
      assert.equal(detectImageRequest("Explain how to generate an image of a dog"), null);
      assert.equal(detectImageRequest("Hello, how are you?"), null);
    });

    test("streamed chat generates an image alongside the answer", async () => {
      const before = geminiState.calls.filter((entry) => /gemini-3-pro-image/.test(entry.path)).length;
      const result = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", stream: true, messages: [{ role: "user", content: "Generate an image of a lighthouse at sunset, 16:9" }] },
      });
      assert.equal(result.response.status, 200);
      assert.equal(result.response.headers.get("x-ocean-image"), "auto");
      const chunks = result.text.split("\n\n").filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"));
      const parsed = chunks.map((line) => JSON.parse(line.slice(6)));
      const imageChunk = parsed.find((chunk) => Array.isArray(chunk.choices?.[0]?.delta?.images));
      assert.ok(imageChunk, "stream includes a delta.images event");
      assert.match(imageChunk.choices[0].delta.images[0].image_url.url, /\/public\/media\/file_/);
      assert.equal(imageChunk.ocean.image.status, "generated");
      assert.equal(geminiState.calls.filter((entry) => /gemini-3-pro-image/.test(entry.path)).length, before + 1);
    });

    test("non-stream chat returns the image as message.images and markdown", async () => {
      const result = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", temperature: 0, messages: [{ role: "user", content: "draw a red bicycle" }] },
      });
      assert.equal(result.response.status, 200);
      assert.equal(result.response.headers.get("x-ocean-image"), "generated:1");
      assert.ok(Array.isArray(result.payload.choices[0].message.images));
      assert.match(result.payload.choices[0].message.images[0].image_url.url, /\/public\/media\/file_/);
      assert.match(result.payload.choices[0].message.content, /!\[Generated image\]\(.+public\/media\/file_/);
      assert.equal(result.payload.ocean.image.status, "generated");
    });

    test("image:false leaves an ordinary chat untouched", async () => {
      const before = geminiState.calls.filter((entry) => /gemini-3-pro-image/.test(entry.path)).length;
      const result = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", image: false, messages: [{ role: "user", content: "draw a red bicycle" }] },
      });
      assert.equal(result.response.status, 200);
      assert.equal(result.payload.choices[0].message.images, undefined);
      assert.equal(geminiState.calls.filter((entry) => /gemini-3-pro-image/.test(entry.path)).length, before);
    });

    test("Muse draws an image and returns its thought process", async () => {
      openAIState.musePlans.push({ say: "Here is your blue whale.", actions: [], follow_up: "" });
      const result = await call("/v1/muse", {
        method: "POST",
        body: { message: "Generate an image of a blue whale", model: "ocean" },
      });
      assert.equal(result.response.status, 200);
      assert.equal(result.response.headers.get("x-ocean-image"), "generated:1");
      assert.equal(result.payload.image.status, "generated");
      assert.match(result.payload.image.items[0].url, /\/public\/media\/file_/);
      assert.match(result.payload.reasoning, /Read the request/);
    });

    test("intellect:auto is classified as adaptive instead of becoming a literal auto mode", async () => {
      const result = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", intellect: "auto", stream: true, messages: [{ role: "user", content: "Explain why the sky is blue in two sentences." }] },
      });
      assert.equal(result.response.status, 200);
      assert.notEqual(result.response.headers.get("x-ocean-intellect"), "auto");
      assert.ok(["instant", "standard", "deep", "max"].includes(result.response.headers.get("x-ocean-intellect")));
      const chunks = result.text.split("\n\n").filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"));
      const parsed = chunks.map((line) => JSON.parse(line.slice(6)));
      const meta = parsed.find((chunk) => chunk.ocean?.intellect?.mode);
      assert.equal(meta.ocean.intellect.auto, true);
    });

    test("streamed replies carry reasoning_content for the Thought process panel", async () => {
      const result = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", stream: true, messages: [{ role: "user", content: "Say hello" }] },
      });
      assert.equal(result.response.status, 200);
      const chunks = result.text.split("\n\n").filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"));
      const parsed = chunks.map((line) => JSON.parse(line.slice(6)));
      assert.ok(parsed.some((chunk) => chunk.choices?.[0]?.delta?.reasoning_content === "Working out the greeting."));
    });

    test("v2 routes answer alongside v1 and are advertised", async () => {
      const models = await call("/v2/models");
      assert.equal(models.response.status, 200);
      assert.ok(models.payload.data.some((model) => model.id === "ocean"));
      const chat = await call("/v2/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", messages: [{ role: "user", content: "v2 hello" }] },
      });
      assert.equal(chat.response.status, 200);
      assert.match(chat.payload.choices[0].message.content, /mock reply/);
      const caps = await call("/v1/capabilities");
      assert.ok(caps.payload.api_versions.includes("v2"));
      assert.equal(caps.payload.chat_images.enabled, true);
      assert.equal(caps.payload.thought_process.enabled, true);
      const spec = await call("/openapi.json");
      assert.ok(spec.payload.paths["/v2/chat/completions"]);
      assert.ok(spec.payload.paths["/v2/models"]);
    });

    test("every chat surface shares blue links, images and a Thought process panel", async () => {
      const base = "http://127.0.0.1:" + app._port;
      const markdown = await fetch(base + "/markdown.js").then((response) => response.text());
      assert.match(markdown, /OceanMarkdown/);
      assert.match(markdown, /ocean-link/);
      assert.match(markdown, /ocean-figure/);
      const sandbox = { window: {} };
      vm.runInNewContext(markdown, sandbox);
      const rendered = sandbox.window.OceanMarkdown.render("See [docs](https://docs.python.org) or https://example.com.\n\n![Generated image](https://example.com/pic.png)");
      assert.match(rendered, /class="ocean-link" href="https:\/\/docs\.python\.org"/);
      assert.match(rendered, /<img src="https:\/\/example\.com\/pic\.png"/);
      assert.match(sandbox.window.OceanMarkdown.render("<script>alert(1)</script>"), /&lt;script&gt;/);
      const css = await fetch(base + "/ocean.css").then((response) => response.text());
      assert.match(css, /--link: light-dark/);
      assert.match(css, /\.thoughts/);
      assert.match(css, /\.ocean-figure/);
      for (const [pagePath, scriptName] of [["/", "app.js"], ["/talk", "talk.js"], ["/muse", "muse.js"], ["/studio", "studio.js"]]) {
        const html = await fetch(base + pagePath).then((response) => response.text());
        assert.match(html, /\/markdown\.js\?v=/, pagePath + " loads the shared markdown renderer");
        const script = await fetch(base + "/" + scriptName).then((response) => response.text());
        assert.match(script, /OceanMarkdown/, scriptName + " uses OceanMarkdown");
        assert.match(script, /Thought process/, scriptName + " renders the Thought process panel");
        assert.match(script, /reasoning/, scriptName + " reads reasoning");
      }
      const museHtml = await fetch(base + "/muse").then((response) => response.text());
      const studioHtml = await fetch(base + "/studio").then((response) => response.text());
      assert.match(museHtml, /class="ocean-pagenav"/);
      assert.match(studioHtml, /class="ocean-pagenav"/);
      assert.match(await fetch(base + "/app.js").then((response) => response.text()), /delta\.images/);
      const sw = await fetch(base + "/sw.js").then((response) => response.text());
      assert.match(sw, /ocean-shell-v37/);
      assert.match(sw, /markdown\.js/);
    });
  });

  describe("Ocean 1.12: Aurora shell, chat video, live links, privileges and mail", () => {
    test("detectVideoRequest understands clip asks and ignores code requests", () => {
      const clip = detectVideoRequest("Make a video of a red ball bouncing, 16:9, 1080p");
      assert.equal(clip.prompt, "a red ball bouncing");
      assert.equal(clip.aspect, "16:9");
      assert.equal(clip.resolution, "1080p");
      assert.equal(detectVideoRequest("/video neon city drive at night").prompt, "neon city drive at night");
      assert.equal(detectVideoRequest("animate a cat walking through grass").prompt, "a cat walking through grass");
      assert.equal(detectVideoRequest("Create a video player in JavaScript"), null);
      assert.equal(detectVideoRequest("Explain how to make a video of a dog"), null);
      assert.equal(detectVideoRequest("Hello there"), null);
    });

    test("a chat clip renders a video and returns it in message.videos", async () => {
      const previousPoll = app.config.media.chatVideoPollMs;
      const previousWait = app.config.media.chatVideoWaitMs;
      app.config.media.chatVideoPollMs = 30;
      app.config.media.chatVideoWaitMs = 5000;
      try {
        const result = await call("/v1/chat/completions", {
          method: "POST",
          body: { model: "mock-pro", messages: [{ role: "user", content: "Make a video of a red ball bouncing, 16:9" }] },
        });
        assert.equal(result.response.status, 200);
        assert.equal(result.response.headers.get("x-ocean-video"), "generated:1");
        const message = result.payload.choices[0].message;
        assert.ok(Array.isArray(message.videos));
        assert.match(message.videos[0].video_url.url, /\/public\/media\/file_/);
        assert.match(message.content, /!\[video\]\(.+public\/media\/file_/);
        assert.equal(result.payload.ocean.video.status, "generated");
        const bytes = Buffer.from(await fetch(message.videos[0].video_url.url).then((response) => response.arrayBuffer()));
        assert.deepEqual(bytes, TEST_MP4);
        const sent = openAIState.calls.filter((entry) => entry.path === "/v1/chat/completions").at(-1).body.messages;
        assert.match(String(sent[0].content), /AUTO VIDEO/);
      } finally {
        app.config.media.chatVideoPollMs = previousPoll;
        app.config.media.chatVideoWaitMs = previousWait;
      }
    });

    test("streamed chat clips arrive as delta.videos", async () => {
      const previousPoll = app.config.media.chatVideoPollMs;
      const previousWait = app.config.media.chatVideoWaitMs;
      app.config.media.chatVideoPollMs = 30;
      app.config.media.chatVideoWaitMs = 5000;
      try {
        const result = await call("/v1/chat/completions", {
          method: "POST",
          body: { model: "mock-pro", stream: true, messages: [{ role: "user", content: "/video a lighthouse in a storm" }] },
        });
        assert.equal(result.response.status, 200);
        const chunks = result.text.split("\n\n").filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"));
        const parsed = chunks.map((line) => JSON.parse(line.slice(6)));
        const withVideo = parsed.find((chunk) => Array.isArray(chunk.choices?.[0]?.delta?.videos));
        assert.ok(withVideo, "a stream chunk carries delta.videos");
        assert.match(withVideo.choices[0].delta.videos[0].video_url.url, /\/public\/media\/file_/);
        assert.ok(parsed.some((chunk) => chunk.ocean?.video?.status === "generating"));
        assert.ok(parsed.some((chunk) => chunk.ocean?.video?.status === "generated"));
      } finally {
        app.config.media.chatVideoPollMs = previousPoll;
        app.config.media.chatVideoWaitMs = previousWait;
      }
    });

    test("video:false leaves chat without a clip", async () => {
      const result = await call("/v1/chat/completions", {
        method: "POST",
        body: { model: "mock-pro", video: false, messages: [{ role: "user", content: "Make a video of a red ball bouncing" }] },
      });
      assert.equal(result.response.status, 200);
      assert.equal(result.payload.choices[0].message.videos, undefined);
      assert.equal(result.response.headers.get("x-ocean-video"), null);
    });

    test("chat returns the live web results as blue links and headers", async () => {
      let hits = 0;
      const mock = await startMock((req, res) => {
        hits += 1;
        json(res, 200, {
          web: {
            results: [
              { title: "Ocean Docs", url: "https://docs.example.org/ocean", description: "The Ocean reference." },
              { title: "Ocean Blog", url: "https://blog.example.org/ocean", description: "Release notes." },
            ],
          },
        });
      });
      clearWebCache();
      const previous = { key: process.env.BRAVE_SEARCH_API_KEY, url: process.env.BRAVE_SEARCH_URL, config: app.config.web };
      process.env.BRAVE_SEARCH_API_KEY = "test-brave-links";
      process.env.BRAVE_SEARCH_URL = mock.url + "/search";
      app.config.web = { auto: true, timeoutMs: 4000 };
      try {
        const result = await call("/v1/chat/completions", {
          method: "POST",
          body: { model: "mock-pro", web: true, messages: [{ role: "user", content: "Pull up Ocean website links " + Date.now() }] },
        });
        assert.equal(result.response.status, 200);
        assert.equal(result.response.headers.get("x-ocean-links"), "2");
        const links = result.payload.ocean.web.links;
        assert.equal(links.length, 2);
        assert.equal(links[0].url, "https://docs.example.org/ocean");
        assert.equal(links[1].title, "Ocean Blog");
        const sent = openAIState.calls.filter((entry) => entry.path === "/v1/chat/completions").at(-1).body.messages;
        assert.ok(sent.some((message) => String(message.content).includes("LIVE LINKS")));

        const streamed = await call("/v1/chat/completions", {
          method: "POST",
          body: { model: "mock-pro", stream: true, web: true, messages: [{ role: "user", content: "Pull up Ocean website links again " + Date.now() }] },
        });
        assert.equal(streamed.response.status, 200);
        const chunks = streamed.text.split("\n\n").filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"));
        const parsed = chunks.map((line) => JSON.parse(line.slice(6)));
        assert.ok(parsed.some((chunk) => Array.isArray(chunk.ocean?.web?.links) && chunk.ocean.web.links[0].url === "https://docs.example.org/ocean"));
        assert.ok(hits >= 2);
      } finally {
        if (previous.key === undefined) delete process.env.BRAVE_SEARCH_API_KEY;
        else process.env.BRAVE_SEARCH_API_KEY = previous.key;
        if (previous.url === undefined) delete process.env.BRAVE_SEARCH_URL;
        else process.env.BRAVE_SEARCH_URL = previous.url;
        app.config.web = previous.config;
        clearWebCache();
        await new Promise((resolve) => mock.instance.close(resolve));
      }
    });

    test("device privileges approve, deny and revoke per key", async () => {
      const list = await call("/v1/device/capabilities");
      assert.equal(list.response.status, 200);
      assert.ok(list.payload.count >= 15);
      const camera = list.payload.capabilities.find((item) => item.id === "camera");
      assert.equal(camera.state, "ask");
      assert.ok(camera.api);

      const approved = await call("/v1/device/grants", { method: "POST", body: { capability: "camera", state: "approved" } });
      assert.equal(approved.response.status, 200);
      assert.equal(approved.payload.state, "approved");
      const denied = await call("/v1/device/grants", { method: "POST", body: { capability: "location", state: "denied" } });
      assert.equal(denied.payload.state, "denied");
      const grants = await call("/v1/device/grants");
      assert.equal(grants.payload.grants.camera, "approved");
      assert.equal(grants.payload.grants.location, "denied");

      const unknown = await call("/v1/device/grants", { method: "POST", body: { capability: "telepathy", state: "approved" } });
      assert.equal(unknown.response.status, 400);

      const member = await makeKey({ name: "device member", role: "member" });
      lateMemberKey = member;
      const memberGrants = await call("/v1/device/grants", { key: member });
      assert.deepEqual(memberGrants.payload.grants, {});
      const memberCaps = await call("/v1/device/capabilities", { key: member });
      assert.equal(memberCaps.payload.capabilities.find((item) => item.id === "camera").state, "ask");

      const approveAll = await call("/v1/device/grants/approve-all", { method: "POST", body: { capabilities: ["microphone", "share"] }, key: member });
      assert.equal(approveAll.payload.grants.microphone, "approved");
      assert.equal(approveAll.payload.grants.share, "approved");
      const cleared = await call("/v1/device/grants", { method: "DELETE", key: member });
      assert.deepEqual(cleared.payload.grants, {});
      const adminAfter = await call("/v1/device/grants");
      assert.equal(adminAfter.payload.grants.camera, "approved");
    });

    test("mail signs in over IMAP, reads, sends over SMTP and mints real accounts", async () => {
      const received = [];
      let failLogin = false;
      const mailKey = lateMemberKey || adminKey;

      const imapServer = net.createServer((socket) => {
        socket.write("* OK mock IMAP ready\r\n");
        let buffer = "";
        socket.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          let index;
          while ((index = buffer.indexOf("\r\n")) !== -1) {
            const line = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const tag = line.split(" ")[0];
            if (/^A\d+ LOGIN /.test(line)) {
              if (failLogin) socket.write(tag + " NO invalid credentials\r\n");
              else socket.write(tag + " OK logged in\r\n");
            } else if (/^A\d+ SELECT INBOX/i.test(line)) {
              socket.write("* 2 EXISTS\r\n" + tag + " OK [READ-WRITE] selected\r\n");
            } else if (/^A\d+ UID SEARCH ALL/i.test(line)) {
              socket.write("* SEARCH 101 102\r\n" + tag + " OK search done\r\n");
            } else if (/UID FETCH 102 \(FLAGS INTERNALDATE BODY\.PEEK\[HEADER\.FIELDS/i.test(line)) {
              const headers = "From: Ada Lovelace <ada@example.com>\r\nTo: Ocean <oceangmai@oceangm.shop>\r\nSubject: =?utf-8?B?SGVsbG8gT2NlYW4=?=\r\nDate: Sun, 27 Dec 2026 09:00:00 +0000\r\n";
              socket.write("* 1 FETCH (UID 102 FLAGS (\\Seen) INTERNALDATE \"27-Dec-2026 09:00:00 +0000\" BODY[HEADER.FIELDS (FROM TO SUBJECT DATE)] {" + Buffer.byteLength(headers) + "}\r\n" + headers + ")\r\n" + tag + " OK fetched\r\n");
            } else if (/UID FETCH 101 \(FLAGS INTERNALDATE BODY\.PEEK\[HEADER\.FIELDS/i.test(line)) {
              const headers = "From: Grace Hopper <grace@example.com>\r\nTo: Ocean <oceangmai@oceangm.shop>\r\nSubject: Second message\r\nDate: Sun, 27 Dec 2026 08:00:00 +0000\r\n";
              socket.write("* 1 FETCH (UID 101 FLAGS () INTERNALDATE \"27-Dec-2026 08:00:00 +0000\" BODY[HEADER.FIELDS (FROM TO SUBJECT DATE)] {" + Buffer.byteLength(headers) + "}\r\n" + headers + ")\r\n" + tag + " OK fetched\r\n");
            } else if (/UID FETCH 102 \(BODY\.PEEK\[\]/i.test(line)) {
              const raw = "From: Ada Lovelace <ada@example.com>\r\nTo: Ocean <oceangmai@oceangm.shop>\r\nSubject: Hello Ocean\r\nDate: Sun, 27 Dec 2026 09:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nThe engine is ready.\r\n";
              socket.write("* 1 FETCH (BODY[] {" + Buffer.byteLength(raw) + "}\r\n" + raw + ")\r\n" + tag + " OK fetched\r\n");
            } else if (/^A\d+ LOGOUT/i.test(line)) {
              socket.write("* BYE\r\n" + tag + " OK bye\r\n");
            } else {
              socket.write(tag + " OK\r\n");
            }
          }
        });
      });
      await new Promise((resolve) => imapServer.listen(0, "127.0.0.1", resolve));
      const imapPort = imapServer.address().port;

      const smtpServer = net.createServer((socket) => {
        socket.write("220 mock SMTP\r\n");
        let buffer = "";
        let inData = false;
        let data = "";
        let stage = "ehlo";
        socket.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          while (true) {
            if (inData) {
              const end = buffer.indexOf("\r\n.\r\n");
              if (end === -1) return;
              data += buffer.slice(0, end);
              buffer = buffer.slice(end + 5);
              inData = false;
              received.push(data);
              socket.write("250 queued\r\n");
              continue;
            }
            const index = buffer.indexOf("\r\n");
            if (index === -1) return;
            const line = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            if (/^EHLO/i.test(line)) socket.write("250-mock\r\n250 AUTH LOGIN\r\n");
            else if (/^AUTH LOGIN/i.test(line)) { stage = "user"; socket.write("334 VXNlcm5hbWU6\r\n"); }
            else if (stage === "user") { stage = "pass"; socket.write("334 UGFzc3dvcmQ6\r\n"); }
            else if (stage === "pass") {
              stage = "ready";
              const pass = Buffer.from(line, "base64").toString("utf8");
              socket.write(pass === "app-pass" ? "235 auth ok\r\n" : "535 bad credentials\r\n");
            } else if (/^MAIL FROM/i.test(line)) socket.write("250 ok\r\n");
            else if (/^RCPT TO/i.test(line)) socket.write("250 ok\r\n");
            else if (/^DATA/i.test(line)) { inData = true; data = ""; socket.write("354 go ahead\r\n"); }
            else if (/^QUIT/i.test(line)) { socket.write("221 bye\r\n"); socket.end(); }
            else socket.write("250 ok\r\n");
          }
        });
      });
      await new Promise((resolve) => smtpServer.listen(0, "127.0.0.1", resolve));
      const smtpPort = smtpServer.address().port;

      try {
        const saved = await call("/admin/mail", {
          method: "POST",
          body: {
            preset: "custom", address: "oceangmai@oceangm.shop", displayName: "Ocean AI", password: "app-pass",
            imap: { host: "127.0.0.1", port: imapPort, secure: false },
            smtp: { host: "127.0.0.1", port: smtpPort, secure: false },
          },
        });
        assert.equal(saved.response.status, 200);
        assert.equal(saved.payload.account.connected, true);
        assert.equal(saved.payload.account.password, undefined);
        assert.equal(saved.payload.account.passwordEnc, undefined);

        const tested = await call("/admin/mail/test", { method: "POST", body: {} });
        assert.equal(tested.response.status, 200);
        assert.equal(tested.payload.ok, true);
        assert.equal(tested.payload.messages, 2);

        const inbox = await call("/v1/mail/inbox?limit=5", { key: mailKey });
        assert.equal(inbox.response.status, 200);
        assert.equal(inbox.payload.messages.length, 2);
        assert.equal(inbox.payload.messages[0].uid, 102);
        assert.equal(inbox.payload.messages[0].subject, "Hello Ocean");
        assert.equal(inbox.payload.messages[0].from.address, "ada@example.com");
        assert.equal(inbox.payload.messages[1].subject, "Second message");

        const message = await call("/v1/mail/message?uid=102", { key: mailKey });
        assert.equal(message.response.status, 200);
        assert.match(message.payload.body, /The engine is ready/);

        const sent = await call("/v1/mail/send", { key: mailKey, method: "POST", body: { to: "friend@example.com", subject: "From Ocean", text: "Hello there.\n.leading dot" } });
        assert.equal(sent.response.status, 200);
        assert.equal(sent.payload.ok, true);
        assert.equal(received.length, 1);
        assert.match(received[0], /Subject: From Ocean/);
        assert.match(received[0], /Hello there\./);
        assert.match(received[0], /\.\.leading dot/);

        const created = await call("/v1/mail/aliases", { key: mailKey, method: "POST", body: { label: "Billing", purpose: "Invoices", display_name: "Ocean Billing" } });
        assert.equal(created.response.status, 201);
        const alias = created.payload.alias;
        assert.equal(alias.address, "oceangmai+billing@oceangm.shop");
        assert.equal(alias.deliverable, true);
        assert.equal(alias.password.length, 18);
        assert.equal(alias.display_name, "Ocean Billing");
        const listed = await call("/v1/mail/aliases", { key: mailKey });
        assert.ok(listed.payload.aliases.some((item) => item.id === alias.id));
        const removed = await call("/v1/mail/aliases/" + alias.id, { method: "DELETE", key: mailKey });
        assert.equal(removed.response.status, 200);
        assert.equal((await call("/v1/mail/aliases/" + alias.id, { method: "DELETE", key: mailKey })).response.status, 404);

        const dotStyle = generateIdentity({ baseAddress: "oceangmai@oceangm.shop", label: "Support Desk", style: "dot" });
        assert.match(dotStyle.address, /^support\.desk\.[0-9a-f]{4}@oceangm\.shop$/);

        failLogin = true;
        const failed = await call("/admin/mail/test", { method: "POST", body: {} });
        assert.equal(failed.response.status, 200);
        assert.equal(failed.payload.ok, false);
        failLogin = false;

        const cleared = await call("/admin/mail", { method: "POST", body: { address: "oceangmai@oceangm.shop", password: "", imap: { host: "127.0.0.1", port: imapPort, secure: false }, smtp: { host: "127.0.0.1", port: smtpPort, secure: false } } });
        assert.equal(cleared.response.status, 200);
        assert.equal(cleared.payload.account.connected, true);
      } finally {
        await new Promise((resolve) => imapServer.close(resolve));
        await new Promise((resolve) => smtpServer.close(resolve));
      }
    });

    test("mail routes and the mail page are wired up", async () => {
      const page = await call("/mail", { key: null });
      assert.equal(page.response.status, 200);
      assert.match(page.text, /Ocean Mail/);
      assert.match(page.text, /\/mail\.js\?v=/);
      assert.match(page.text, /Real account generator/);
      assert.match(page.text, /\/shell\.js\?v=/);
      const script = await call("/mail.js", { key: null });
      assert.match(script.text, /\/v1\/mail\/inbox/);
      assert.match(script.text, /\/v1\/mail\/aliases/);
      assert.match(script.text, /\/admin\/mail\/test/);
      const caps = await call("/v1/capabilities");
      assert.equal(caps.payload.chat_videos.enabled, true);
      assert.equal(caps.payload.chat_videos.streaming_field, "delta.videos");
      assert.equal(caps.payload.web_links.field, "ocean.web.links");
      assert.equal(caps.payload.device_privileges.enabled, true);
      assert.equal(caps.payload.mail.enabled, true);
      const v2caps = await call("/v2/capabilities");
      assert.equal(v2caps.payload.chat_videos.enabled, true);
      const v2device = await call("/v2/device/capabilities", { key: lateMemberKey });
      assert.equal(v2device.response.status, 200);
      const v2mail = await call("/v2/mail/status", { key: lateMemberKey });
      assert.equal(v2mail.response.status, 200);
    });

    test("every page carries the aurora shell, video players and blue sources", async () => {
      const base = "http://127.0.0.1:" + app._port;
      for (const [pagePath] of [["/"], ["/talk"], ["/muse"], ["/studio"], ["/mail"], ["/pricing"]]) {
        const html = await fetch(base + pagePath).then((response) => response.text());
        assert.match(html, /\/shell\.css\?v=20261229e/, pagePath + " loads shell.css");
        assert.match(html, /\/shell\.js\?v=20261229e/, pagePath + " loads shell.js");
        assert.match(html, /20261229e/, pagePath + " uses the new asset stamp");
      }
      const shellCss = await fetch(base + "/shell.css").then((response) => response.text());
      assert.match(shellCss, /@view-transition\s*\{\s*navigation:\s*auto/);
      assert.match(shellCss, /\.shell-aurora/);
      assert.match(shellCss, /\.shell-dock/);
      assert.match(shellCss, /\.shell-priv/);
      assert.match(shellCss, /\.ocean-sources/);
      assert.match(shellCss, /\.ocean-video/);
      const shellJs = await fetch(base + "/shell.js").then((response) => response.text());
      assert.match(shellJs, /OceanShell/);
      assert.match(shellJs, /openPrivileges/);
      assert.match(shellJs, /\/v1\/device\/grants/);
      assert.match(shellJs, /getUserMedia/);
      assert.match(shellJs, /Notification\.requestPermission/);
      const appJs = await fetch(base + "/app.js").then((response) => response.text());
      assert.match(appJs, /delta\.videos/);
      assert.match(appJs, /event\.meta\?\.web\?\.links/);
      assert.match(appJs, /OceanShell\?\.openPrivileges/);
      const talk = await fetch(base + "/talk.js").then((response) => response.text());
      assert.match(talk, /delta\.videos/);
      assert.match(talk, /renderLinks/);
      const markdown = await fetch(base + "/markdown.js").then((response) => response.text());
      const sandbox = { window: {} };
      vm.runInNewContext(markdown, sandbox);
      const rendered = sandbox.window.OceanMarkdown.render("![video](https://example.com/clip.mp4)\n\n[See docs](https://docs.python.org)");
      assert.match(rendered, /<video controls playsinline preload="metadata" src="https:\/\/example\.com\/clip\.mp4"><\/video>/);
      assert.match(rendered, /ocean-link/);
      const links = sandbox.window.OceanMarkdown.renderLinks([{ title: "Ocean Docs", url: "https://docs.example.org", snippet: "x" }]);
      assert.match(links, /class="ocean-sources"/);
      assert.match(links, /href="https:\/\/docs\.example\.org"/);
      const sw = await fetch(base + "/sw.js").then((response) => response.text());
      assert.match(sw, /ocean-shell-v37/);
      assert.match(sw, /shell\.js/);
      assert.match(sw, /mail\.js/);
      const studio = await fetch(base + "/studio").then((response) => response.text());
      assert.match(studio, /href="\/mail"/);
      const index = await fetch(base + "/").then((response) => response.text());
      assert.match(index, /href="\/mail"/);
    });
  });

  describe("Ocean 1.13: Voice Studio, lifelike TTS, humanizer and crisp capture", () => {
    let voiceKey = adminKey;
    before(async () => {
      const created = await call("/admin/keys", { method: "POST", body: { name: "voice-studio-tests", role: "admin", limits: { rpm: 1000 } } });
      voiceKey = created.payload.key;
    });
    const vcall = (pathname, options = {}) => call(pathname, { key: voiceKey, ...options });
    test("the voice catalog and prosody compiler are rich and clamped", () => {
      assert.equal(VOICE_PROFILES.length, 30);
      assert.equal(new Set(VOICE_PROFILES.map((voice) => voice.id)).size, 30);
      assert.ok(VOICE_PRESETS.some((preset) => preset.id === "friday"));
      assert.ok(VOICE_PRESETS.some((preset) => preset.id === "whisper"));
      assert.equal(voicePreset("jarvis").voice, "Charon");

      const friday = compileVoiceStyle({ preset: "friday", pace: 1.2, emotion: "sultry", accent: "irish", breathiness: 80 });
      assert.equal(friday.voice, "Kore");
      assert.equal(friday.params.pace, 1.2);
      assert.match(friday.style, /Delivery: low, sultry/);
      assert.match(friday.style, /soft, natural Irish lilt/);
      assert.match(friday.style, /noticeably quicker/);
      assert.match(friday.style, /audible natural breaths/);
      assert.match(friday.style, /Character: /);

      const clamped = compileVoiceStyle({ pace: 99, pitch: -99, warmth: 999, presence: -999, breathiness: 500, energy: -5, articulation: 1000 });
      assert.equal(clamped.params.pace, 1.35);
      assert.equal(clamped.params.pitch, -6);
      assert.equal(clamped.params.warmth, 100);
      assert.equal(clamped.params.presence, -100);
      assert.equal(clamped.params.breathiness, 100);
      assert.equal(clamped.params.energy, 0);
      assert.equal(clamped.params.articulation, 100);
      assert.match(clamped.style, /crisp consonants/);
    });

    test("humanizeWav applies studio polish without changing the WAV shape", () => {
      const samples = 2400;
      const quiet = Buffer.alloc(samples * 2);
      for (let i = 0; i < samples; i += 1) {
        quiet.writeInt16LE(Math.round(0.08 * 32767 * Math.sin((i / 24000) * Math.PI * 2 * 220)), i * 2);
      }
      const wav = pcmToWav(quiet, { sampleRate: 24000, channels: 1, bits: 16 });
      const beforePeak = wavPeakDb(wav);
      const out = humanizeWav(Buffer.from(wav), { warmth: 30, presence: 20, breathiness: 25, normalize: true });
      assert.equal(out.length, wav.length);
      assert.equal(parseWav(out).data.size, parseWav(wav).data.size);
      assert.ok(wavPeakDb(out) > beforePeak + 6, "quiet speech should be lifted toward -1 dBFS");
      assert.ok(wavPeakDb(out) < -0.5 && wavPeakDb(out) > -1.6, "peak lands near -1 dBFS");
      // Non-WAV bytes pass through untouched.
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
      assert.equal(humanizeWav(png), png);
    });

    test("GET /v1/voices returns the catalog, presets, controls and engines", async () => {
      const unauth = await vcall("/v1/voices", { key: null });
      assert.equal(unauth.response.status, 401);
      const result = await vcall("/v1/voices");
      assert.equal(result.response.status, 200);
      assert.equal(result.payload.object, "ocean.voices");
      assert.equal(result.payload.data.length, 30);
      assert.equal(result.payload.presets.length, 7);
      const ids = result.payload.controls.map((control) => control.id);
      for (const id of ["pace", "pitch", "warmth", "presence", "breathiness", "energy", "articulation"]) assert.ok(ids.includes(id));
      assert.ok(result.payload.emotions.some((emotion) => emotion.id === "sultry"));
      assert.ok(result.payload.accents.some((accent) => accent.id === "irish"));
      const ocean = result.payload.engines.find((engine) => engine.id === "ocean");
      assert.equal(ocean.available, true);
      assert.equal(result.payload.endpoints.transcribe, "POST /v1/audio/transcriptions");
    });

    test("speech compiles tweaks into the provider style and reports engine headers", async () => {
      const result = await vcall("/v1/audio/speech", {
        method: "POST",
        body: {
          input: "Try this voice on.", format: "json", preset: "friday", voice: "Sulafat",
          emotion: "playful", accent: "scottish", pace: 1.1, pitch: 1.5, warmth: 40, presence: 30,
          breathiness: 60, energy: 70, articulation: 75, style: "a hint of mischief", humanize: true,
        },
      });
      assert.equal(result.response.status, 200);
      assert.equal(result.payload.engine, "gemini");
      assert.equal(result.payload.voice, "Sulafat");
      assert.equal(result.payload.preset, "friday");
      assert.equal(result.payload.humanized, true);
      assert.equal(result.payload.params.emotion, "playful");
      assert.equal(result.payload.params.accent, "scottish");
      assert.match(result.payload.style, /playful and lightly teasing/);
      assert.match(result.payload.style, /gentle Scottish accent/);
      assert.match(result.payload.style, /a hint of mischief/);
      assert.equal(result.response.headers.get("x-ocean-voice"), "Sulafat");
      assert.equal(result.response.headers.get("x-ocean-engine"), "gemini");
      assert.equal(result.response.headers.get("x-ocean-preset"), "friday");
      assert.equal(result.response.headers.get("x-ocean-humanized"), "1");

      const ttsCall = geminiState.calls
        .filter((entry) => entry.path.endsWith("/interactions") && String(entry.body?.model || "").includes("tts"))
        .at(-1);
      assert.ok(ttsCall, "a TTS interaction was sent");
      const annotation = ttsCall.body.input[0].content[0].annotations?.[0];
      assert.equal(annotation.type, "speech_metadata");
      assert.match(annotation.style, /Breath: soft and airy/);
      assert.equal(ttsCall.body.generation_config.speech_config[0].voice, "Sulafat");
      assert.ok(annotation.style.length > 200, "the full style direction reaches the provider");
    });

    test("speech humanize:false skips the DSP and ElevenLabs without a key answers 503", async () => {
      const raw = await vcall("/v1/audio/speech", { method: "POST", body: { input: "Raw take.", format: "json", humanize: false, voice: "Kore" } });
      assert.equal(raw.response.status, 200);
      assert.equal(raw.payload.humanized, false);
      assert.equal(raw.response.headers.get("x-ocean-humanized"), "0");
      if (!process.env.ELEVENLABS_API_KEY) {
        const unauth = await vcall("/v1/audio/speech", { method: "POST", body: { input: "Lifelike.", engine: "elevenlabs" } });
        assert.equal(unauth.response.status, 503);
        assert.equal(unauth.payload.error.code, "voice_engine_not_configured");
      }
    });

    test("POST /v1/audio/transcriptions transcribes base64 JSON and multipart audio", async () => {
      const json = await vcall("/v1/audio/transcriptions", {
        method: "POST",
        body: { audio: "data:audio/wav;base64," + TEST_WAV.toString("base64"), language: "en-GB", prompt: "Ocean GAIA" },
      });
      assert.equal(json.response.status, 200);
      assert.equal(json.payload.object, "ocean.transcription");
      assert.equal(json.payload.text, "gemini mock answer");
      assert.equal(json.payload.language, "en-GB");
      assert.equal(json.payload.mime_type, "audio/wav");
      const sent = geminiState.calls.filter((entry) => entry.path.endsWith(":generateContent")).at(-1);
      assert.ok(sent.body.contents[0].parts.some((part) => part.inline_data && part.inline_data.mime_type === "audio/wav"));
      assert.match(sent.body.contents[0].parts.find((part) => part.text).text, /VERBATIM/);

      const form = new FormData();
      form.append("file", new Blob([TEST_WAV], { type: "audio/wav" }), "clip.wav");
      form.append("language", "en");
      const response = await fetch("http://127.0.0.1:" + app._port + "/v1/audio/transcriptions", {
        method: "POST", headers: { authorization: "Bearer " + voiceKey }, body: form,
      });
      assert.equal(response.status, 200, await response.clone().text());
      const multipart = await response.json();
      assert.equal(multipart.object, "ocean.transcription");
      assert.equal(multipart.text, "gemini mock answer");

      const bad = await vcall("/v1/audio/transcriptions", { method: "POST", body: { audio: TEST_WAV.toString("base64"), mime_type: "image/png" } });
      assert.equal(bad.response.status, 415);
      const missing = await vcall("/v1/audio/transcriptions", { method: "POST", body: {} });
      assert.equal(missing.response.status, 400);
    });

    test("capabilities, OpenAPI and the Talk page surface the new voice controls", async () => {
      const caps = await vcall("/v1/capabilities");
      assert.equal(caps.payload.voice.voices, 30);
      assert.equal(caps.payload.voice.humanize, true);
      assert.ok(caps.payload.voice.presets.includes("friday"));
      assert.ok(caps.payload.voice.presets.includes("whisper"));
      assert.ok(caps.payload.voice.controls.includes("warmth"));
      assert.ok(caps.payload.voice.engines.some((engine) => engine.id === "ocean" && engine.available));
      assert.equal(caps.payload.voice.crisp_capture.live_meter, true);
      assert.equal(caps.payload.generation.voices_endpoint, "GET /v1/voices");
      assert.equal(caps.payload.generation.transcription_endpoint, "POST /v1/audio/transcriptions");

      const spec = await vcall("/openapi.json", { key: null });
      assert.ok(spec.payload.paths["/v1/voices"]);
      assert.ok(spec.payload.paths["/v1/audio/transcriptions"]);
      assert.ok(spec.payload.paths["/v1/audio/speech"].post.requestBody.content["application/json"].schema.properties.warmth);

      const base = "http://127.0.0.1:" + app._port;
      const talkHtml = await fetch(base + "/talk").then((response) => response.text());
      for (const id of ["neural-voice", "emotion", "accent", "warmth", "presence", "breathiness", "energy", "articulation", "style", "humanize", "mic-device", "mic-gain", "mic-noise", "mic-echo", "crisp", "mic-level"]) {
        assert.ok(talkHtml.includes('id="' + id + '"'), "talk.html has #" + id);
      }
      assert.match(talkHtml, /data-engine="neural"/);
      assert.match(talkHtml, /data-preset="whisper"/);
      const talkJs = await fetch(base + "/talk.js").then((response) => response.text());
      assert.match(talkJs, /\/v1\/audio\/speech/);
      assert.match(talkJs, /\/v1\/audio\/transcriptions/);
      assert.match(talkJs, /noiseSuppression/);
      assert.match(talkJs, /echoCancellation/);
      assert.match(talkJs, /sampleRate: 48000/);
      assert.match(talkJs, /MediaRecorder/);
      assert.match(talkJs, /speechSynthesis/);
      assert.match(talkJs, /data-engine/);
      assert.match(talkJs, /loadCatalog/);
    });
  });

  describe("Ocean 1.14: saved chats, pull library and fit fixes", () => {
    let chatKeyA;
    let chatKeyB;
    before(async () => {
      chatKeyA = await makeKey({ name: "chats-a", role: "admin", limits: { rpm: 600 } });
      chatKeyB = await makeKey({ name: "chats-b", role: "member", limits: { rpm: 600 } });
    });
    const chatCall = (pathname, options = {}) => call(pathname, { key: chatKeyA, ...options });

    test("chats save, list, open, rename, pin, search and delete through /v1/chats", async () => {
      const created = await chatCall("/v1/chats", {
        method: "POST",
        body: {
          model: "ocean",
          messages: [
            { role: "user", content: "Plan a three day trip to Kyoto in spring" },
            {
              role: "assistant",
              content: "Day 1 — Gion at dusk.",
              reasoning: "Checked the calendar.",
              feedback: "up",
              model: "ocean",
              latency: 812,
              attachments: [{ name: "map.png", mime: "image/png", size: 1200, id: "file_x", url: "https://example.com/y.png" }],
            },
          ],
        },
      });
      assert.equal(created.response.status, 201);
      assert.equal(created.payload.object, "ocean.chat");
      assert.equal(created.payload.title, "Plan a three day trip to Kyoto in spring");
      assert.equal(created.payload.messages.length, 2);
      assert.equal(created.payload.messages[1].reasoning, "Checked the calendar.");
      assert.equal(created.payload.messages[1].feedback, "up");
      assert.equal(created.payload.messages[1].attachments[0].id, "file_x");
      assert.equal(created.payload.messages[1].latency, 812);
      const id = created.payload.id;
      assert.match(id, /^chat_[a-f0-9]+$/);

      const second = await chatCall("/v1/chats", {
        method: "POST",
        body: { messages: [{ role: "user", content: "Write a Python tail function" }, { role: "assistant", content: "Done." }] },
      });
      assert.equal(second.response.status, 201);
      const secondId = second.payload.id;

      const list = await chatCall("/v1/chats");
      assert.equal(list.payload.object, "list");
      assert.equal(list.payload.data.length, 2);
      assert.equal(list.payload.data[0].id, secondId, "most recently updated comes first");
      assert.equal(list.payload.data[0].message_count, 2);
      assert.equal(list.payload.data[1].title, "Plan a three day trip to Kyoto in spring");
      assert.equal(list.payload.data[1].pinned, false);

      const pinned = await chatCall("/v1/chats/" + id, { method: "PATCH", body: { pinned: true } });
      assert.equal(pinned.response.status, 200);
      assert.equal(pinned.payload.pinned, true);
      const listPinned = await chatCall("/v1/chats");
      assert.equal(listPinned.payload.data[0].id, id, "pinned chats sort first");

      const renamed = await chatCall("/v1/chats/" + id, { method: "PATCH", body: { title: "Kyoto, three days" } });
      assert.equal(renamed.payload.title, "Kyoto, three days");

      const searched = await chatCall("/v1/chats?q=kyoto");
      assert.equal(searched.payload.data.length, 1);
      assert.equal(searched.payload.data[0].id, id);
      const searchedBody = await chatCall("/v1/chats?q=tail%20function");
      assert.equal(searchedBody.payload.data.length, 1);
      assert.equal(searchedBody.payload.data[0].id, secondId, "search reads message text too");

      const fetched = await chatCall("/v1/chats/" + id);
      assert.equal(fetched.response.status, 200);
      assert.equal(fetched.payload.messages[0].content, "Plan a three day trip to Kyoto in spring");
      assert.equal(fetched.payload.messages[1].content, "Day 1 — Gion at dusk.");

      const replaced = await chatCall("/v1/chats/" + secondId, { method: "PATCH", body: { messages: [{ role: "user", content: "New first message" }, { role: "assistant", content: "Reply" }] } });
      assert.equal(replaced.response.status, 200);
      assert.equal(replaced.payload.message_count, 2);
      assert.equal(replaced.payload.messages[0].content, "New first message");
      assert.equal(replaced.payload.title, "Write a Python tail function", "a named chat keeps its title when messages change");

      const fresh = await chatCall("/v1/chats", { method: "POST", body: { messages: [] } });
      assert.equal(fresh.payload.title, "New chat");
      const named = await chatCall("/v1/chats/" + fresh.payload.id, { method: "PATCH", body: { messages: [{ role: "user", content: "A brand new question" }] } });
      assert.equal(named.payload.title, "A brand new question", "an untitled chat takes its name from the first message");

      const badMessages = await chatCall("/v1/chats/" + fresh.payload.id, { method: "PATCH", body: { messages: "nope" } });
      assert.equal(badMessages.response.status, 400);

      const deleted = await chatCall("/v1/chats/" + secondId, { method: "DELETE" });
      assert.equal(deleted.response.status, 200);
      assert.equal(deleted.payload.deleted, true);
      assert.equal((await chatCall("/v1/chats/" + secondId)).response.status, 404);
      assert.equal((await chatCall("/v1/chats/" + secondId, { method: "DELETE" })).response.status, 404);
    });

    test("chats are private per key, require auth and answer under /v2", async () => {
      const created = await chatCall("/v1/chats", { method: "POST", body: { messages: [{ role: "user", content: "private note" }] } });
      const id = created.payload.id;
      assert.equal((await call("/v1/chats/" + id, { key: chatKeyB })).response.status, 404);
      const strangerList = await call("/v1/chats", { key: chatKeyB });
      assert.equal(strangerList.payload.data.length, 0);
      assert.equal((await call("/v1/chats/" + id, { key: chatKeyB, method: "PATCH", body: { title: "hijack" } })).response.status, 404);
      assert.equal((await call("/v1/chats/" + id, { key: chatKeyB, method: "DELETE" })).response.status, 404);
      assert.equal((await call("/v1/chats", { key: null })).response.status, 401);
      const v2 = await chatCall("/v2/chats");
      assert.equal(v2.response.status, 200);
      assert.ok(v2.payload.data.some((chat) => chat.id === id));
      assert.equal((await chatCall("/v2/chats/" + id)).response.status, 200);
    });

    test("chat messages are trimmed and talk chats filter by surface", async () => {
      const big = "x".repeat(130000);
      const created = await chatCall("/v1/chats", {
        method: "POST",
        body: {
          title: "T".repeat(200),
          surface: "talk",
          messages: [
            { role: "user", content: big },
            {
              role: "assistant",
              content: "ok",
              reasoningSteps: [{ name: "plan", ms: 12, verdict: "ok" }],
              webLinks: [{ title: "Site", url: "https://example.com" }, { title: "bad", url: "javascript:alert(1)" }],
            },
          ],
        },
      });
      assert.equal(created.payload.title.length, 90);
      assert.equal(created.payload.messages[0].content.length, 120000);
      assert.equal(created.payload.messages[1].reasoningSteps[0].name, "plan");
      assert.equal(created.payload.messages[1].webLinks.length, 1);
      assert.equal(created.payload.surface, "talk");
      const talkOnly = await chatCall("/v1/chats?surface=talk");
      assert.ok(talkOnly.payload.data.every((chat) => chat.surface === "talk"));
      assert.ok(talkOnly.payload.data.some((chat) => chat.id === created.payload.id));
      const playgroundOnly = await chatCall("/v1/chats?surface=playground");
      assert.ok(playgroundOnly.payload.data.every((chat) => chat.surface !== "talk"));
    });

    test("creations include composed music, files carry signed URLs and MIDI attaches as text", async () => {
      const before = await chatCall("/v1/creations?limit=100");
      const composed = await chatCall("/v1/music/compose", { method: "POST", body: { prompt: "A short bright test arpeggio", seconds: 8 } });
      assert.equal(composed.response.status, 201);
      assert.ok(composed.payload.audio.file_id);
      assert.ok(composed.payload.audio.bytes > 0, "composed audio reports its size");
      const after = await chatCall("/v1/creations?limit=100");
      const ids = after.payload.data.map((item) => item.id);
      assert.ok(ids.includes(composed.payload.audio.file_id), "composed WAV is in creations");
      assert.ok(ids.includes(composed.payload.midi.file_id), "composed MIDI is in creations");
      assert.ok(after.payload.data.length >= before.payload.data.length + 2);
      const wavItem = after.payload.data.find((item) => item.id === composed.payload.audio.file_id);
      assert.match(wavItem.url, /\/public\/media\//);
      assert.equal(wavItem.purpose, "composition");

      const uploaded = await upload("library-note.txt", "hello library", "text/plain", { key: chatKeyA });
      assert.equal(uploaded.response.status, 201);
      assert.match(uploaded.payload.url, /\/public\/media\/file_/);
      const listed = await chatCall("/v1/files");
      const note = listed.payload.data.find((item) => item.id === uploaded.payload.id);
      assert.match(note.url, /\/public\/media\/file_/);

      const midiPart = await app.files.partFor(app.files.get(composed.payload.midi.file_id));
      assert.equal(midiPart.type, "text", "MIDI attaches as a description, not as broken audio");
      assert.match(midiPart.text, /standard MIDI file/i);
      const wavPart = await app.files.partFor(app.files.get(composed.payload.audio.file_id));
      assert.equal(wavPart.type, "input_audio");
    });

    test("the console ships saved chats, the pull library, Studio handoff links and layout fixes", async () => {
      const base = "http://127.0.0.1:" + app._port;
      const appJs = await fetch(base + "/app.js").then((response) => response.text());
      for (const token of ["/v1/chats", "chat-side", "renderChatList", "openLibrary", "ocean.handoff", "readHandoff", "queueChatSave", "beginRenameChat", "confirmDeleteChat", "syncPlaygroundHeight", "library-btn", "applyLoadedChat"]) {
        assert.ok(appJs.includes(token), "app.js includes " + token);
      }
      const studioJs = await fetch(base + "/studio.js").then((response) => response.text());
      assert.match(studioJs, /ocean\.handoff/);
      assert.match(studioJs, /compose-chat/);
      assert.match(studioJs, /sendWorkspaceFileToChat/);
      const studioHtml = await fetch(base + "/studio").then((response) => response.text());
      for (const id of ["theory-chat", "music-chat", "reader-chat", "web-chat", "agent-chat"]) {
        assert.ok(studioHtml.includes('id="' + id + '"'), "studio.html has #" + id);
      }
      const talkHtml = await fetch(base + "/talk").then((response) => response.text());
      assert.ok(talkHtml.includes('id="history-btn"'));
      assert.ok(talkHtml.includes('id="chats-sheet"'));
      const talkJs = await fetch(base + "/talk.js").then((response) => response.text());
      assert.match(talkJs, /surface: "talk"/);
      assert.match(talkJs, /saveTalkChat/);
      const css = await fetch(base + "/ocean.css").then((response) => response.text());
      for (const token of [".chat-side", ".chat-list", ".library-item", "var(--code-bg", "grid-auto-columns: minmax(0, 1fr)", ".msg-bubble pre { background: var(--code-bg)"]) {
        assert.ok(css.includes(token), "ocean.css includes " + token);
      }
      const shellCss = await fetch(base + "/shell.css").then((response) => response.text());
      assert.match(shellCss, /\.rail \{ view-transition-name: ocean-rail; \}/);
      assert.doesNotMatch(shellCss, /\.topbar, \.rail \{ view-transition-name: ocean-chrome/);
      const spec = await call("/openapi.json");
      assert.ok(spec.payload.paths["/v1/chats"]?.get && spec.payload.paths["/v1/chats"]?.post);
      assert.ok(spec.payload.paths["/v1/chats/{id}"]?.get && spec.payload.paths["/v1/chats/{id}"]?.patch && spec.payload.paths["/v1/chats/{id}"]?.delete);
      const caps = await call("/v1/capabilities");
      assert.equal(caps.payload.chats.enabled, true);
      assert.ok(caps.payload.chats.endpoints.includes("GET /v1/chats"));
      assert.equal(caps.payload.library.enabled, true);
    });
  });

});
