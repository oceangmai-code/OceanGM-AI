import crypto from "node:crypto";
import { parseSse } from "../util.mjs";
import { buildGeminiRequest, estimateRequestTokens, geminiChunkToOpenAI, geminiToOpenAI, mapUsage } from "../translate.mjs";
import { UpstreamError, friendlyStatus, isRetryableStatus } from "./errors.mjs";

export class GeminiProvider {
  constructor({ id = "gemini", baseUrl, apiKey, safety = "BLOCK_NONE", timeoutMs = 180000 }) {
    this.id = id;
    this.kind = "gemini";
    this.baseUrl = String(baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    this.apiKey = apiKey || "";
    this.safety = safety;
    this.timeoutMs = timeoutMs;
  }

  get configured() {
    return Boolean(this.baseUrl) && Boolean(this.apiKey);
  }

  async request(pathname, { method = "POST", body = null, signal = null, timeoutMs = this.timeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("upstream timeout")), timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await fetch(this.baseUrl + pathname, {
        method,
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: body == null ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw this.errorFrom(response.status, text);
      }
      return response;
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      if (error?.name === "AbortError") {
        throw new UpstreamError("Gemini took too long to answer.", {
          status: 504, code: "upstream_timeout", retryable: true, provider: this.id,
        });
      }
      throw new UpstreamError(error?.message || "Could not reach Gemini.", {
        status: 502, code: "upstream_unreachable", retryable: true, provider: this.id,
      });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  errorFrom(status, text) {
    let message = text || "Gemini request failed";
    let reason = null;
    try {
      const parsed = JSON.parse(text);
      message = parsed?.error?.message || message;
      reason = parsed?.error?.status || null;
    } catch {}
    const modelMissing = /model.*(not found|does not exist|not supported)|not found for API version/i.test(message);
    return new UpstreamError("Gemini: " + message, {
      status: friendlyStatus(status),
      code: modelMissing ? "model_not_found" : (reason || "upstream_error"),
      type: "upstream_error",
      retryable: isRetryableStatus(status) || modelMissing || status === 401 || status === 403,
      provider: this.id,
      upstreamStatus: status,
      detail: message.slice(0, 1000),
    });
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
