import crypto from "node:crypto";
import { isAbortError, parseSse, timeoutSignal } from "../util.mjs";
import { buildGeminiRequest, estimateRequestTokens, geminiChunkToOpenAI, geminiToOpenAI, mapUsage } from "../translate.mjs";
import { UpstreamError, friendlyStatus, isRetryableStatus } from "./errors.mjs";

// Inline request parts above this size go through the Gemini Files API, so a
// ten-minute audio or video upload never has to fit inside one JSON body.
const INLINE_MEDIA_LIMIT_BYTES = 10 * 1024 * 1024;
const FILE_CACHE_MS = 47 * 3600 * 1000;

// "42s", "9h24m4.855s", "1500ms" and bare seconds all become whole seconds.
export function parseDuration(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.max(1, Math.ceil(Number(text)));
  let seconds = 0;
  let matched = false;
  for (const [, amount, unit] of text.matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)/gi)) {
    matched = true;
    const n = Number(amount);
    const u = unit.toLowerCase();
    seconds += u === "ms" ? n / 1000 : u === "s" ? n : u === "m" ? n * 60 : u === "h" ? n * 3600 : n * 86400;
  }
  return matched ? Math.max(1, Math.ceil(seconds)) : null;
}

export class GeminiProvider {
  constructor({ id = "gemini", baseUrl, apiKey, safety = "OFF", timeoutMs = 180000 }) {
    this.id = id;
    this.kind = "gemini";
    this.baseUrl = String(baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    this.apiKey = apiKey || "";
    this.safety = safety;
    this.timeoutMs = timeoutMs;
    this.fileCache = new Map();
  }

  get uploadBaseUrl() {
    try {
      const url = new URL(this.baseUrl);
      url.pathname = url.pathname.replace(/\/?v1beta\/?$/, "/upload/v1beta");
      return url.toString().replace(/\/+$/, "");
    } catch {
      return this.baseUrl.replace(/\/?v1beta\/?$/, "/upload/v1beta");
    }
  }

  async uploadMedia(buffer, mimeType, displayName, signal = null) {
    const digest = crypto.createHash("sha256").update(mimeType || "").update(buffer).digest("hex");
    const cached = this.fileCache.get(digest);
    if (cached && cached.expiresAt > Date.now()) return cached;
    const headers = { "x-goog-api-key": this.apiKey };
    let started;
    try {
      started = await fetch(this.uploadBaseUrl + "/files?uploadType=resumable", {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "application/json",
          "x-goog-upload-protocol": "resumable",
          "x-goog-upload-command": "start",
          "x-goog-upload-header-content-length": String(buffer.length),
          "x-goog-upload-header-content-type": mimeType || "application/octet-stream",
        },
        body: JSON.stringify({ file: { display_name: String(displayName || "ocean-upload").slice(0, 120) } }),
        signal: timeoutSignal(signal, 30000),
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new UpstreamError("Gemini file upload could not start: " + (error?.message || "network error"), {
        status: 502, code: "gemini_upload_failed", retryable: true, provider: this.id,
      });
    }
    if (!started.ok) {
      const text = await started.text().catch(() => "");
      throw this.errorFrom(started.status, text);
    }
    const session = started.headers.get("x-goog-upload-url") || started.headers.get("location");
    if (!session) {
      throw new UpstreamError("Gemini did not return a file upload session.", {
        status: 502, code: "gemini_upload_failed", retryable: true, provider: this.id,
      });
    }
    let finished;
    try {
      finished = await fetch(session, {
        method: "POST",
        headers: {
          ...headers,
          "content-type": mimeType || "application/octet-stream",
          "x-goog-upload-offset": "0",
          "x-goog-upload-command": "upload, finalize",
        },
        body: buffer,
        signal: timeoutSignal(signal, 120000),
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new UpstreamError("Gemini file upload failed: " + (error?.message || "network error"), {
        status: 502, code: "gemini_upload_failed", retryable: true, provider: this.id,
      });
    }
    if (!finished.ok) {
      const text = await finished.text().catch(() => "");
      throw this.errorFrom(finished.status, text);
    }
    const payload = await finished.json().catch(() => null);
    let file = payload?.file || payload;
    for (let attempt = 0; attempt < 30 && file && file.state === "PROCESSING"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const name = String(file.name || "").replace(/^\/+/, "");
      if (!name) break;
      const polled = await this.request("/" + name, { method: "GET", signal, timeoutMs: 30000 });
      const body = await polled.json().catch(() => null);
      file = body?.file || body;
    }
    if (!file || file.state === "FAILED" || !file.uri) {
      throw new UpstreamError("Gemini could not process that upload" + (file?.error?.message ? ": " + file.error.message : "."), {
        status: 502, code: "gemini_upload_failed", retryable: false, provider: this.id,
      });
    }
    const entry = { uri: file.uri, mimeType: file.mimeType || mimeType, expiresAt: Date.now() + FILE_CACHE_MS };
    this.fileCache.set(digest, entry);
    return entry;
  }

  async prepareMedia(request, signal = null) {
    for (const content of request.contents || []) {
      for (const part of content.parts || []) {
        if (!part.inlineData?.data) continue;
        const raw = Buffer.from(part.inlineData.data, "base64");
        if (raw.length <= INLINE_MEDIA_LIMIT_BYTES) continue;
        const mimeType = part.inlineData.mimeType || "application/octet-stream";
        const uploaded = await this.uploadMedia(raw, mimeType, "ocean-media", signal);
        delete part.inlineData;
        part.fileData = { mimeType: uploaded.mimeType, fileUri: uploaded.uri };
      }
    }
    return request;
  }

  get configured() {
    return Boolean(this.baseUrl) && Boolean(this.apiKey);
  }

  async request(pathname, { method = "POST", body = null, signal = null, timeoutMs = this.timeoutMs } = {}) {
    try {
      const response = await fetch(this.baseUrl + pathname, {
        method,
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: body == null ? undefined : JSON.stringify(body),
        signal: timeoutSignal(signal, timeoutMs),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw this.errorFrom(response.status, text);
      }
      return response;
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      if (isAbortError(error)) {
        throw new UpstreamError("Gemini took too long to answer.", {
          status: 504, code: "upstream_timeout", retryable: true, provider: this.id,
        });
      }
      throw new UpstreamError(error?.message || "Could not reach Gemini.", {
        status: 502, code: "upstream_unreachable", retryable: true, provider: this.id,
      });
    }
  }

  errorFrom(status, text) {
    let message = text || "Gemini request failed";
    let reason = null;
    let retryAfterS = null;
    let quotaText = "";
    try {
      const parsed = JSON.parse(text);
      const err = parsed?.error || {};
      message = err.message || message;
      reason = err.status || null;
      for (const detail of Array.isArray(err.details) ? err.details : []) {
        if (/RetryInfo/i.test(String(detail?.["@type"] || "")) && detail.retryDelay) {
          retryAfterS = parseDuration(detail.retryDelay);
        }
        if (detail?.description) quotaText += " " + detail.description;
        for (const violation of Array.isArray(detail?.violations) ? detail.violations : []) {
          if (violation?.description) quotaText += " " + violation.description;
        }
      }
    } catch {}
    if (retryAfterS == null) {
      const hinted = message.match(/Please retry in ([0-9hmsd.]+)/i);
      if (hinted) retryAfterS = parseDuration(hinted[1]);
    }
    const modelMissing = /model.*(not found|does not exist|not supported)|not found for API version/i.test(message);
    // A free-tier key that has no allowance for a model reports 429 with
    // "limit: 0". That is not a spent quota; the model is not in the tier at
    // all, so say so instead of "you exceeded your quota".
    const notInTier = status === 429 && /limit:\s*0\b/i.test(quotaText + " " + message);
    const modelId = message.match(/\bmodel:\s*([a-z0-9._-]+)/i)?.[1] || "That Gemini model";
    const error = new UpstreamError(
      notInTier
        ? "Gemini " + modelId + " is not included in this API key's tier (quota limit 0). Enable billing in Google AI Studio, or use a free-tier model such as ocean-hydrogen."
        : "Gemini: " + message,
      {
        status: friendlyStatus(status),
        code: modelMissing ? "model_not_found" : notInTier ? "model_unavailable" : (reason || "upstream_error"),
        type: status === 429 ? "rate_limit_error" : "upstream_error",
        retryable: isRetryableStatus(status) || modelMissing || status === 401 || status === 403,
        provider: this.id,
        upstreamStatus: status,
        detail: message.slice(0, 1000),
      }
    );
    if (retryAfterS != null) error.retryAfterS = retryAfterS;
    return error;
  }

  async listModels() {
    const response = await this.request("/models?pageSize=1000", { method: "GET", timeoutMs: 20000 });
    const payload = await response.json();
    const items = Array.isArray(payload?.models) ? payload.models : [];
    return items
      .filter((model) => (model.supportedGenerationMethods || []).some((m) => m === "generateContent" || m === "embedContent"))
      .map((model) => {
        const id = String(model.name || "").replace(/^models\//, "");
        const methods = model.supportedGenerationMethods || [];
        return {
          id,
          owned_by: "google",
          context_length: model.inputTokenLimit || null,
          max_output_tokens: model.outputTokenLimit || null,
          capabilities: methods.includes("embedContent") && !methods.includes("generateContent") ? ["embeddings"] : ["text", "tools", "json"],
        };
      })
      .filter((model) => model.id);
  }

  async chat({ body, model, alias, signal }) {
    const request = await buildGeminiRequest(body, { model, safety: this.safety });
    await this.prepareMedia(request, signal);
    const response = await this.request("/models/" + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      body: request,
      signal,
    });
    const payload = await response.json();
    return geminiToOpenAI(payload, { model, alias });
  }

  async *stream({ body, model, alias, signal }) {
    const request = await buildGeminiRequest(body, { model, safety: this.safety });
    await this.prepareMedia(request, signal);
    const response = await this.request(
      "/models/" + encodeURIComponent(model) + ":streamGenerateContent?alt=sse",
      { method: "POST", body: request, signal }
    );
    const id = "chatcmpl-" + crypto.randomUUID();
    const created = Math.floor(Date.now() / 1000);
    const state = { toolIndex: 0, finishReason: null, usage: null };
    if (!response.body) throw new UpstreamError("Gemini returned an empty stream.", { status: 502, provider: this.id, retryable: true });
    for await (const event of parseSse(response.body)) {
      if (!event.data || event.data === "[DONE]") continue;
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        continue;
      }
      if (payload?.error) {
        throw new UpstreamError("Gemini: " + (payload.error.message || "stream failed"), {
          status: 502, code: "upstream_stream_error", provider: this.id, retryable: true,
        });
      }
      const chunks = geminiChunkToOpenAI(payload, state, { model, alias, created, id });
      for (const chunk of chunks) yield chunk;
    }
    if (!state.finishReason) {
      yield {
        id,
        object: "chat.completion.chunk",
        created,
        model: alias || model,
        choices: [{ index: 0, delta: {}, finish_reason: state.toolIndex > 0 ? "tool_calls" : "stop", logprobs: null }],
        usage: state.usage || undefined,
      };
    }
  }

  async embeddings({ model, input, signal }) {
    const inputs = Array.isArray(input) ? input : [input];
    if (inputs.length > 100) {
      throw new UpstreamError("Gemini accepts at most 100 inputs per embedding request.", {
        status: 400, code: "too_many_inputs", provider: this.id,
      });
    }
    const embeddingModel = model.startsWith("models/") ? model : "models/" + model;
    const response = await this.request("/models/" + encodeURIComponent(model.replace(/^models\//, "")) + ":batchEmbedContents", {
      method: "POST",
      body: {
        requests: inputs.map((value) => ({
          model: embeddingModel,
          content: { parts: [{ text: String(value ?? "") }] },
        })),
      },
      signal,
    });
    const payload = await response.json();
    const vectors = Array.isArray(payload?.embeddings) ? payload.embeddings : [];
    const data = vectors.map((item, index) => ({
      object: "embedding",
      index,
      embedding: item.values || [],
    }));
    const tokens = inputs.reduce((sum, value) => sum + Math.ceil(String(value || "").length / 4), 0);
    return {
      object: "list",
      data,
      model,
      usage: { prompt_tokens: tokens, total_tokens: tokens },
    };
  }
}
