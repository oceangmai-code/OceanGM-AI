import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UpstreamError, friendlyStatus } from "./providers/errors.mjs";

/**
 * Media generation for OCEAN AI.
 *
 * Images, video, speech and music run on Gemini's Interactions API, with the
 * older generateContent shape as a fallback for providers that still speak it.
 * OpenAI's image and speech endpoints are supported as alternates when an
 * OpenAI key is configured.
 */

export const MEDIA_ALIASES = {
  "ocean-image": {
    id: "ocean-image",
    kind: "image",
    display: "Ocean Image",
    description: "Text to image, and image edits. Gemini 3 Pro Image.",
    upstream: "gemini-3-pro-image",
    fallbackUpstream: "gemini-3.1-flash-image",
    tier: "pro",
  },
  "ocean-image-fast": {
    id: "ocean-image-fast",
    kind: "image",
    display: "Ocean Image Fast",
    description: "Quick drafts and edits. Gemini 3.1 Flash Image.",
    upstream: "gemini-3.1-flash-image",
    fallbackUpstream: "gemini-3.1-flash-lite-image",
    tier: "fast",
  },
  "ocean-video": {
    id: "ocean-video",
    kind: "video",
    display: "Ocean Video",
    description: "Text or image to a short video with native audio. Gemini Omni 1.2 Flash.",
    upstream: "gemini-omni-1.2-flash",
    tier: "pro",
  },
  "ocean-voice": {
    id: "ocean-voice",
    kind: "audio",
    display: "Ocean Voice",
    description: "Text to speech in 30 prebuilt voices. Gemini 3.8 Flash TTS.",
    upstream: "gemini-3.8-flash-tts",
    fallbackUpstream: "gemini-3.8-flash-lite-tts",
    tier: "fast",
  },
  "ocean-music": {
    id: "ocean-music",
    kind: "music",
    display: "Ocean Music",
    description: "Text to music, instrumental or vocal. Lyria 3.5.",
    upstream: "lyria-3.5",
    tier: "pro",
  },
};

export const VOICES = [
  "Kore", "Puck", "Charon", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr",
  "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba",
  "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
  "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
  "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];

const IMAGE_MODELS = new Set(["gemini-3-pro-image", "gemini-3-pro-image-preview", "gemini-3.1-flash-image", "gemini-3.1-flash-image-preview", "gemini-3.1-flash-lite-image", "gemini-2.5-flash-image", "nano-banana-pro-preview", "gemini-nano-banana-2.1", "gpt-image-1", "gpt-image-1-mini"]);
const VIDEO_MODELS = new Set(["gemini-omni-1.2-flash", "gemini-omni-1.1-flash", "gemini-omni-flash-preview"]);
const SPEECH_MODELS = new Set(["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts", "gpt-4o-mini-tts", "tts-1", "tts-1-hd"]);
const MUSIC_MODELS = new Set(["lyria-3.5", "lyria-3-clip-preview", "lyria-3-pro-preview"]);

export function mediaAlias(id) {
  return MEDIA_ALIASES[id] || null;
}

export function mediaKindForModel(id) {
  const alias = MEDIA_ALIASES[id];
  if (alias) return alias.kind;
  if (IMAGE_MODELS.has(id)) return "image";
  if (VIDEO_MODELS.has(id)) return "video";
  if (SPEECH_MODELS.has(id)) return "audio";
  if (MUSIC_MODELS.has(id)) return "music";
  return null;
}

export function mediaModelList() {
  return Object.values(MEDIA_ALIASES).map((alias) => ({
    id: alias.id,
    object: "model",
    created: 1700000000,
    owned_by: "ocean",
    name: alias.display,
    description: alias.description,
    capabilities: [alias.kind === "audio" ? "speech" : alias.kind, "media"],
    tier: alias.tier,
    ocean: { alias: true, media: alias.kind, targets: [alias.upstream] },
  }));
}

/** Map a size string like "1536x1024" or "16:9" to a supported aspect ratio. */
export function aspectFromSize(size, fallback = "1:1") {
  const raw = String(size || "").trim().toLowerCase().replace("×", "x");
  if (!raw) return fallback;
  if (/^\d+:\d+$/.test(raw)) return raw;
  const match = /^(\d+)x(\d+)$/.exec(raw);
  if (!match) return fallback;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!width || !height) return fallback;
  const ratio = width / height;
  const table = [
    [1, "1:1"], [4 / 3, "4:3"], [3 / 4, "3:4"], [16 / 9, "16:9"], [9 / 16, "9:16"],
    [3 / 2, "3:2"], [2 / 3, "2:3"], [5 / 4, "5:4"], [4 / 5, "4:5"], [21 / 9, "21:9"],
  ];
  let best = fallback;
  let distance = Infinity;
  for (const [value, label] of table) {
    const d = Math.abs(Math.log(ratio / value));
    if (d < distance) {
      distance = d;
      best = label;
    }
  }
  return best;
}

function upstreamMessage(text, status) {
  try {
    const parsed = JSON.parse(text);
    return String(parsed?.error?.message || parsed?.message || text || "The model refused.").slice(0, 800);
  } catch {
    return String(text || "HTTP " + status).slice(0, 800);
  }
}

function retrySeconds(text) {
  const delay = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(text) || /retry in (\d+)h(\d+)m(\d+(?:\.\d+)?)s/.exec(text) || /retry in (\d+(?:\.\d+)?)s/.exec(text);
  if (!delay) return null;
  if (delay.length >= 4) return Number(delay[1]) * 3600 + Number(delay[2]) * 60 + Number(delay[3]);
  return Number(delay[1]);
}

function retryLabel(seconds) {
  if (!seconds || !Number.isFinite(seconds)) return null;
  const at = new Date(Date.now() + seconds * 1000);
  return at.toISOString().replace("T", " ").replace(/:\d\d\.\d{3}Z$/, " UTC");
}

function mediaError(provider, status, text) {
  const message = upstreamMessage(text, status);
  const seconds = retrySeconds(text);
  const quota = status === 429 || /quota|rate limit|RESOURCE_EXHAUSTED/i.test(message);
  const when = retryLabel(seconds);
  const perMinute = /per minute|per-minute|requests per minute/i.test(message);
  const friendly = quota && perMinute && !when
    ? provider + " is rate-limiting that model right now. Wait a minute and try again. (" + message.slice(0, 160) + ")"
    : quota && when
      ? provider + " is out of capacity for that model right now. Its quota resets at " + when + ". Add a paid key, or try again then."
      : quota
        ? provider + " does not include that model on this key's plan right now. Enable billing on the key, or add a paid key, then try again."
        : provider + ": " + message;
  const error = new UpstreamError(friendly, {
    status: friendlyStatus(status),
    code: quota ? "provider_quota_exceeded" : "media_generation_failed",
    type: quota ? "rate_limit_error" : "upstream_error",
    retryable: status >= 500 || status === 429,
    provider,
    upstreamStatus: status,
    detail: message,
  });
  error.retryAfterS = seconds;
  return error;
}

async function postJson(url, { headers, body, signal, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

/* ---------------- Gemini ---------------- */

async function geminiInteraction(provider, body, { signal, timeoutMs = 300000 } = {}) {
  let response;
  try {
    response = await postJson(provider.baseUrl + "/interactions", {
      headers: { "x-goog-api-key": provider.apiKey, "Api-Revision": "2026-05-20" },
      body,
      signal,
      timeoutMs,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw new UpstreamError("Gemini took too long to finish that generation.", { status: 504, code: "upstream_timeout", provider: "gemini", retryable: true });
    throw new UpstreamError("Could not reach Gemini: " + (error.message || "network error"), { status: 502, code: "upstream_unreachable", provider: "gemini", retryable: true });
  }
  const text = await response.text();
  if (!response.ok) throw mediaError("Gemini", response.status, text);
  try {
    return JSON.parse(text);
  } catch {
    throw new UpstreamError("Gemini returned a body that is not JSON.", { status: 502, code: "upstream_bad_response", provider: "gemini", retryable: true });
  }
}

async function geminiGenerate(provider, model, body, { signal, timeoutMs = 300000 } = {}) {
  let response;
  try {
    response = await postJson(provider.baseUrl + "/models/" + encodeURIComponent(model) + ":generateContent", {
      headers: { "x-goog-api-key": provider.apiKey },
      body,
      signal,
      timeoutMs,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw new UpstreamError("Gemini took too long to finish that generation.", { status: 504, code: "upstream_timeout", provider: "gemini", retryable: true });
    throw new UpstreamError("Could not reach Gemini: " + (error.message || "network error"), { status: 502, code: "upstream_unreachable", provider: "gemini", retryable: true });
  }
  const text = await response.text();
  if (!response.ok) throw mediaError("Gemini", response.status, text);
  try {
    return JSON.parse(text);
  } catch {
    throw new UpstreamError("Gemini returned a body that is not JSON.", { status: 502, code: "upstream_bad_response", provider: "gemini", retryable: true });
  }
}

function blockFromInteraction(interaction, type) {
  const blocks = [];
  for (const step of interaction?.steps || []) {
    for (const content of step?.content || []) {
      if (content?.type === type && (content.data || content.uri)) blocks.push(content);
    }
  }
  const convenience = type === "image" ? interaction?.output_image : type === "video" ? interaction?.output_video : type === "audio" ? interaction?.output_audio : null;
  if (convenience?.data) blocks.push(convenience);
  const block = blocks.at(-1);
  if (!block) return null;
  if (block.uri && !block.data) return { uri: block.uri, mime: block.mime_type || block.mimeType || null };
  return { data: Buffer.from(String(block.data), "base64"), mime: block.mime_type || block.mimeType || null };
}

function blockFromGenerate(payload, type) {
  const blocks = [];
  for (const candidate of payload?.candidates || []) {
    for (const part of candidate?.content?.parts || []) {
      const inline = part.inlineData || part.inline_data;
      if (!inline?.data) continue;
      const mime = inline.mimeType || inline.mime_type || "";
      if (mime.startsWith(type + "/") || (type === "audio" && mime.startsWith("audio/"))) blocks.push({ data: Buffer.from(inline.data, "base64"), mime });
    }
  }
  return blocks.at(-1) || null;
}

async function download(uri, { signal, timeoutMs = 120000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetch(uri, { signal: controller.signal });
    if (!response.ok) throw new UpstreamError("Gemini returned a file link that would not download.", { status: 502, code: "media_download_failed", provider: "gemini", retryable: true });
    return { data: Buffer.from(await response.arrayBuffer()), mime: response.headers.get("content-type") || null };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

/* ---------------- images ---------------- */

export async function generateImage({ provider, model, prompt, images = [], aspectRatio = "1:1", signal, timeoutMs = 240000 }) {
  const parts = [{ type: "text", text: String(prompt) }];
  for (const image of images) {
    parts.push({ type: "image", data: image.buffer.toString("base64"), mime_type: image.mime || "image/png" });
  }

  // Preferred: generateContent with image modalities. It accepts image inputs
  // directly and has the widest model support on the v1beta surface.
  const generateBody = {
    contents: [{ role: "user", parts: parts.map((part) => (part.type === "text"
      ? { text: part.text }
      : { inline_data: { mime_type: part.mime_type, data: part.data } })) }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      imageConfig: { aspectRatio },
    },
  };
  try {
    const payload = await geminiGenerate(provider, model, generateBody, { signal, timeoutMs });
    const block = blockFromGenerate(payload, "image");
    if (!block) throw new UpstreamError("Gemini returned no image. Try a more specific prompt.", { status: 502, code: "empty_generation", provider: "gemini" });
    return { ...block, usage: payload.usageMetadata || null };
  } catch (error) {
    const retryableShape = error?.upstreamStatus === 400 || error?.upstreamStatus === 404;
    if (!retryableShape) throw error;
  }

  // Fallback: the Interactions API, without response_format (image is the
  // model's default output), which accepts the same content parts.
  const interaction = await geminiInteraction(provider, { model, input: parts }, { signal, timeoutMs });
  const block = blockFromInteraction(interaction, "image");
  if (!block) throw new UpstreamError("Gemini returned no image. Try a more specific prompt.", { status: 502, code: "empty_generation", provider: "gemini" });
  return { ...block, usage: interaction.usage || null };
}

/* ---------------- speech ---------------- */

export async function generateSpeech({ provider, model, input, voice = "Kore", style = null, signal, timeoutMs = 240000 }) {
  const annotations = style ? [{ type: "speech_metadata", style: String(style).slice(0, 200) }] : [];
  const body = {
    model,
    input: [{ type: "user_input", content: [{ type: "text", text: String(input), ...(annotations.length ? { annotations } : {}) }] }],
    response_format: { type: "audio" },
    generation_config: { speech_config: [{ voice }] },
  };
  try {
    const interaction = await geminiInteraction(provider, body, { signal, timeoutMs });
    const block = blockFromInteraction(interaction, "audio");
    if (!block) throw new UpstreamError("Gemini returned no audio.", { status: 502, code: "empty_generation", provider: "gemini" });
    return { ...block, usage: interaction.usage || null };
  } catch (error) {
    if (!(error?.upstreamStatus === 400 || error?.upstreamStatus === 404)) throw error;
  }
  const payload = await geminiGenerate(provider, model, {
    contents: [{ role: "user", parts: [{ text: String(input) }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
  }, { signal, timeoutMs });
  const block = blockFromGenerate(payload, "audio");
  if (!block) throw new UpstreamError("Gemini returned no audio.", { status: 502, code: "empty_generation", provider: "gemini" });
  return { ...block, usage: payload.usageMetadata || null };
}

/* ---------------- music ---------------- */

export async function generateMusic({ provider, model, prompt, seconds = null, signal, timeoutMs = 300000 }) {
  const lengthHint = Number(seconds) > 0 ? " Length: about " + Math.min(120, Math.round(Number(seconds))) + " seconds." : "";
  try {
    const interaction = await geminiInteraction(provider, {
      model,
      input: String(prompt) + lengthHint,
      response_format: { type: "audio" },
    }, { signal, timeoutMs });
    const block = blockFromInteraction(interaction, "audio");
    if (!block) throw new UpstreamError("Lyria returned no audio.", { status: 502, code: "empty_generation", provider: "gemini" });
    return { ...block, usage: interaction.usage || null };
  } catch (error) {
    if (!(error?.upstreamStatus === 400 || error?.upstreamStatus === 404)) throw error;
  }
  const payload = await geminiGenerate(provider, model, {
    contents: [{ role: "user", parts: [{ text: String(prompt) }] }],
  }, { signal, timeoutMs });
  const block = blockFromGenerate(payload, "audio");
  if (!block) throw new UpstreamError("Lyria returned no audio.", { status: 502, code: "empty_generation", provider: "gemini" });
  return { ...block, usage: payload.usageMetadata || null };
}

/* ---------------- video ---------------- */

export async function generateVideo({ provider, model, prompt, image = null, aspectRatio = "16:9", resolution = "720p", signal, timeoutMs = 600000 }) {
  const input = image
    ? [{ type: "text", text: String(prompt) }, { type: "image", data: image.buffer.toString("base64"), mime_type: image.mime || "image/png" }]
    : String(prompt);
  let interaction;
  try {
    interaction = await geminiInteraction(provider, {
      model,
      input,
      response_format: { type: "video", aspect_ratio: aspectRatio, resolution },
    }, { signal, timeoutMs });
  } catch (error) {
    if (!(error?.upstreamStatus === 400 || error?.upstreamStatus === 404)) throw error;
    const payload = await geminiGenerate(provider, model, {
      contents: [{ role: "user", parts: Array.isArray(input) ? input.map((part) => (part.type === "text" ? { text: part.text } : { inline_data: { mime_type: part.mime_type, data: part.data } })) : [{ text: input }] }],
      generationConfig: { responseModalities: ["VIDEO"] },
    }, { signal, timeoutMs });
    const block = blockFromGenerate(payload, "video");
    if (!block) throw new UpstreamError("Gemini returned no video.", { status: 502, code: "empty_generation", provider: "gemini" });
    return { ...block, usage: payload.usageMetadata || null };
  }
  let block = blockFromInteraction(interaction, "video");
  if (block?.uri && !block.data) block = { ...block, ...(await download(block.uri, { signal })) };
  if (!block) throw new UpstreamError("Gemini returned no video.", { status: 502, code: "empty_generation", provider: "gemini" });
  return { ...block, usage: interaction.usage || null };
}

/* ---------------- OpenAI ---------------- */

export async function openaiImage({ provider, model, prompt, size = "1024x1024", images = [], signal, timeoutMs = 240000 }) {
  const body = { model, prompt: String(prompt), n: 1, size };
  if (images.length) {
    const form = new FormData();
    form.append("model", model);
    form.append("prompt", String(prompt));
    form.append("size", size);
    form.append("image", new Blob([images[0].buffer], { type: images[0].mime || "image/png" }), "image.png");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
    try {
      const response = await fetch(provider.baseUrl + "/images/edits", {
        method: "POST",
        headers: provider.apiKey ? { authorization: "Bearer " + provider.apiKey } : {},
        body: form,
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) throw mediaError("OpenAI", response.status, text);
      return openaiImageResult(JSON.parse(text));
    } finally {
      clearTimeout(timer);
    }
  }
  const response = await postJson(provider.baseUrl + "/images/generations", {
    headers: provider.apiKey ? { authorization: "Bearer " + provider.apiKey } : {},
    body,
    signal,
    timeoutMs,
  });
  const text = await response.text();
  if (!response.ok) throw mediaError("OpenAI", response.status, text);
  return openaiImageResult(JSON.parse(text));
}

function openaiImageResult(payload) {
  const item = payload?.data?.[0] || {};
  if (item.b64_json) return { data: Buffer.from(item.b64_json, "base64"), mime: "image/png", usage: payload.usage || null, revisedPrompt: item.revised_prompt || null };
  if (item.url) return { uri: item.url, mime: null, usage: payload.usage || null, revisedPrompt: item.revised_prompt || null };
  throw new UpstreamError("OpenAI returned no image.", { status: 502, code: "empty_generation", provider: "openai" });
}

export async function openaiSpeech({ provider, model, input, voice = "alloy", signal, timeoutMs = 240000 }) {
  const response = await postJson(provider.baseUrl + "/audio/speech", {
    headers: provider.apiKey ? { authorization: "Bearer " + provider.apiKey } : {},
    body: { model, input: String(input), voice, response_format: "wav" },
    signal,
    timeoutMs,
  });
  if (!response.ok) {
    const text = await response.text();
    throw mediaError("OpenAI", response.status, text);
  }
  return { data: Buffer.from(await response.arrayBuffer()), mime: "audio/wav", usage: null };
}

/* ---------------- audio conveniences ---------------- */

export function ensureWav(buffer, mime) {
  if (!buffer?.length) return { buffer, mime: mime || "audio/wav" };
  if (String(mime || "").includes("wav")) return { buffer, mime: "audio/wav" };
  if (String(mime || "").includes("L16") || String(mime || "").includes("pcm")) {
    const rate = Number((/rate=(\d+)/.exec(mime) || [])[1]) || 24000;
    return { buffer: pcmToWav(buffer, { sampleRate: rate, channels: 1, bits: 16 }), mime: "audio/wav" };
  }
  return { buffer, mime: mime || "audio/wav" };
}

export function pcmToWav(pcm, { sampleRate = 24000, channels = 1, bits = 16 } = {}) {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bits) / 8;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE((channels * bits) / 8, 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function extensionForMime(mime, fallback = "bin") {
  const type = String(mime || "").toLowerCase();
  if (type.includes("png")) return "png";
  if (type.includes("jpeg") || type.includes("jpg")) return "jpg";
  if (type.includes("webp")) return "webp";
  if (type.includes("gif")) return "gif";
  if (type.includes("mp4")) return "mp4";
  if (type.includes("webm")) return "webm";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  if (type.includes("wav")) return "wav";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("flac")) return "flac";
  return fallback;
}

/**
 * A keyless last resort for images when the configured provider is out of
 * quota. Pollinations renders from the prompt in the URL and returns a JPEG.
 * It is deliberately not the first choice: Gemini runs first whenever it can.
 */
const fallbackCache = new Map();
const FALLBACK_CACHE_MS = 60 * 60 * 1000;

function promptSeed(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export async function pollinationsImage({ prompt, width = 1024, height = 1024, signal, timeoutMs = 90000, baseUrl = "https://image.pollinations.ai", token = null }) {
  const cacheKey = [String(prompt).slice(0, 1800), width, height].join("|");
  const cached = fallbackCache.get(cacheKey);
  if (cached && Date.now() - cached.at < FALLBACK_CACHE_MS) {
    return { data: cached.data, mime: cached.mime, usage: null, fallback: true, cached: true };
  }
  const seed = promptSeed(cacheKey) % 1000000000;
  const query = "?width=" + width + "&height=" + height + "&nologo=true&seed=" + seed +
    (token ? "&token=" + encodeURIComponent(String(token).slice(0, 200)) : "");
  const encoded = encodeURIComponent(String(prompt).slice(0, 1800));
  const configuredBase = String(baseUrl || "").replace(/\/+$/, "");
  const attempts = configuredBase
    ? [{ base: configuredBase, path: "/prompt/" }]
    : [
        { base: "https://image.pollinations.ai", path: "/prompt/" },
        { base: "https://pollinations.ai", path: "/p/" },
        { base: "https://image.pollinations.ai", path: "/prompt/" },
      ];
  const seen = new Set();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  let lastStatus = 502;
  let lastError = null;
  try {
    for (const attempt of attempts) {
      const url = attempt.base + attempt.path + encoded + query;
      if (seen.has(url)) continue;
      seen.add(url);
      try {
        const response = await fetch(url, {
          signal: controller.signal,
          headers: {
            "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
            accept: "image/avif,image/webp,image/png,image/*,*/*;q=0.8",
            ...(token ? { authorization: "Bearer " + String(token).slice(0, 200) } : {}),
          },
        });
        lastStatus = response.status;
        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          let message = detail;
          try { message = JSON.parse(detail)?.error?.message || detail; } catch {}
          const retry = /retry after (\d+)s/i.exec(message);
          lastError = new UpstreamError(
            "The free image renderer is busy. " +
              (retry ? "It allows one image every 45 seconds; try again in " + retry[1] + " seconds." : "Try again shortly.") +
              (token ? "" : " Add a Pollinations token in Settings for unlimited fallback images."),
            { status: 429, code: "fallback_rate_limited", provider: "pollinations", retryable: true }
          );
          if (retry) lastError.retryAfterS = Number(retry[1]);
          continue;
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        if (!buffer.length) continue;
        const mime = response.headers.get("content-type") || "image/jpeg";
        if (fallbackCache.size >= 24) fallbackCache.delete(fallbackCache.keys().next().value);
        fallbackCache.set(cacheKey, { data: buffer, mime, at: Date.now() });
        return { data: buffer, mime, usage: null, fallback: true };
      } catch (error) {
        if (error?.name === "AbortError") break;
        lastError = error;
      }
    }
    if (lastError) throw lastError;
    throw new UpstreamError("The free image fallback answered " + lastStatus + ".", { status: 502, code: "fallback_failed", provider: "pollinations" });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

export function sizeForAspectRatio(aspect) {
  const table = {
    "1:1": [1024, 1024], "16:9": [1280, 720], "9:16": [720, 1280], "4:3": [1152, 864],
    "3:4": [864, 1152], "3:2": [1200, 800], "2:3": [800, 1200], "5:4": [1120, 896], "4:5": [896, 1120],
  };
  return table[aspect] || table["1:1"];
}


/* ---------------- 8K export ---------------- */

export const EIGHT_K_LONG_EDGE = 7680;

/** True when a size or quality string asks for an 8K export. */
export function isEightK(value) {
  const raw = String(value || "").trim().toLowerCase().replace("×", "x").replace(/\s+/g, "");
  if (!raw) return false;
  if (["8k", "8kuhd", "uhd", "uhd8k", "8k-uhd", "ultra8k", "8kultra"].includes(raw)) return true;
  const match = /^(\d{3,5})x(\d{3,5})$/.exec(raw);
  if (!match) return false;
  return Math.max(Number(match[1]), Number(match[2])) >= 7680;
}

function even(value) {
  const rounded = Math.max(2, Math.round(value / 2) * 2);
  return rounded;
}

/** Output pixels for an 8K export at a given aspect, long edge 7680. */
export function eightKDimensions(aspect = "16:9") {
  const match = /^(\d+):(\d+)$/.exec(String(aspect || "16:9"));
  const w = match ? Number(match[1]) : 16;
  const h = match ? Number(match[2]) : 9;
  if (!w || !h) return { width: 7680, height: 4320 };
  if (w >= h) return { width: 7680, height: even((7680 * h) / w) };
  return { width: even((7680 * w) / h), height: 7680 };
}

/**
 * Exact output pixels for a size string, or null when it is not a pixel size.
 * "8k" uses the supplied aspect. Exact sizes are clamped to a 7680 long edge so
 * a typo cannot ask ffmpeg for a 40,000 pixel frame.
 */
export function outputDimensionsFor(value, aspect = "16:9") {
  const raw = String(value || "").trim().toLowerCase().replace("×", "x").replace(/\s+/g, "");
  if (!raw) return null;
  if (isEightK(raw) && !/^\d+x\d+$/.test(raw)) return eightKDimensions(aspect);
  const match = /^(\d{3,5})x(\d{3,5})$/.exec(raw);
  if (!match) return null;
  let width = Number(match[1]);
  let height = Number(match[2]);
  if (!width || !height) return null;
  const longEdge = Math.max(width, height);
  if (longEdge > 7680) {
    const scale = 7680 / longEdge;
    width *= scale;
    height *= scale;
  }
  return { width: even(width), height: even(height) };
}

function runFfmpeg(args, timeoutMs = 240000) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("The 8K export timed out."));
    }, timeoutMs);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("ffmpeg exited " + code + ": " + stderr.split("\n").slice(-2).join(" ")));
    });
  });
}

/**
 * Upscale an image to exact pixels with Lanczos and encode WebP (alpha kept).
 * This is a real 8K file, not a label: the decoder sees 7680 pixels on the long
 * edge. Detail beyond the source is interpolated, which is what any export at
 * this size does.
 */
export async function upscaleImage(buffer, mime, { width, height, quality = 88, signal } = {}) {
  if (!width || !height) throw new Error("upscaleImage needs a target width and height");
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-8k-image-"));
  const input = path.join(dir, "in." + (String(mime).includes("png") ? "png" : String(mime).includes("webp") ? "webp" : "jpg"));
  const output = path.join(dir, "out.webp");
  try {
    await fsp.writeFile(input, buffer);
    const filter = "scale=2048:-2:flags=lanczos,scale=" + width + ":" + height + ":flags=lanczos";
    await runFfmpeg([
      "-y", "-i", input,
      "-vf", filter,
      "-c:v", "libwebp", "-quality", String(quality), "-compression_level", "4", "-preset", "picture",
      output,
    ], 300000);
    let out = await fsp.readFile(output);
    if (out.length > 60 * 1024 * 1024) {
      await runFfmpeg([
        "-y", "-i", input,
        "-vf", filter,
        "-c:v", "libwebp", "-quality", "72", "-compression_level", "5", "-preset", "picture",
        output,
      ], 300000);
      out = await fsp.readFile(output);
    }
    if (!out.length) throw new Error("The 8K encoder produced an empty image.");
    return { buffer: out, mime: "image/webp", width, height, upscaled: true };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Re-encode a video at exact pixels. Used for the 8K resolution option. */
export async function upscaleVideo(buffer, mime, { width, height } = {}) {
  if (!width || !height) throw new Error("upscaleVideo needs a target width and height");
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-8k-video-"));
  const input = path.join(dir, "in." + (String(mime).includes("webm") ? "webm" : "mp4"));
  const output = path.join(dir, "out.mp4");
  try {
    await fsp.writeFile(input, buffer);
    const filter = "scale=" + width + ":" + height + ":flags=lanczos";
    const common = [
      "-y", "-i", input,
      "-vf", filter,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "24",
      "-profile:v", "high", "-level", "6.2", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
    ];
    try {
      await runFfmpeg([...common, "-c:a", "copy", output], 600000);
    } catch {
      await runFfmpeg([...common, "-an", output], 600000);
    }
    const out = await fsp.readFile(output);
    if (!out.length) throw new Error("The 8K encoder produced an empty video.");
    return { buffer: out, mime: "video/mp4", width, height, upscaled: true };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

