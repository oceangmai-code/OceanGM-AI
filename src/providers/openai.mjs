import { parseSse } from "../util.mjs";
import { UpstreamError, friendlyStatus, isRetryableStatus } from "./errors.mjs";

export class OpenAIProvider {
  constructor({ id, baseUrl, apiKey, extraHeaders = {}, timeoutMs = 180000 }) {
    this.id = id;
    this.kind = "openai";
    this.baseUrl = String(baseUrl || "").replace(/\/+$/, "");
    this.apiKey = apiKey || "";
    this.extraHeaders = extraHeaders;
    this.timeoutMs = timeoutMs;
  }

  get configured() {
    return Boolean(this.baseUrl) && (Boolean(this.apiKey) || this.id === "relay");
  }

  headers(extra = {}) {
    const headers = { "content-type": "application/json", ...this.extraHeaders, ...extra };
    if (this.apiKey) headers.authorization = "Bearer " + this.apiKey;
    return headers;
  }

  async request(pathname, { method = "GET", body = null, signal = null, timeoutMs = this.timeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("upstream timeout")), timeoutMs);
    const onAbort = () => controller.abort(signal.reason);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await fetch(this.baseUrl + pathname, {
        method,
        headers: this.headers(),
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
        throw new UpstreamError("The upstream model took too long to answer.", {
          status: 504, code: "upstream_timeout", retryable: true, provider: this.id,
        });
      }
      throw new UpstreamError(error?.message || "Could not reach the upstream model.", {
        status: 502, code: "upstream_unreachable", retryable: true, provider: this.id,
      });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  errorFrom(status, text) {
    let message = text || "Upstream request failed";
    let code = null;
    let type = null;
    try {
      const parsed = JSON.parse(text);
      const error = parsed?.error || parsed;
      if (typeof error === "string") message = error;
      else {
        message = error?.message || message;
        code = error?.code || null;
        type = error?.type || null;
      }
    } catch {}
    const modelMissing = /model.*(not found|does not exist|unknown)|no such model/i.test(message);
    return new UpstreamError("Upstream " + this.id + ": " + message, {
      status: friendlyStatus(status),
      code: code || (modelMissing ? "model_not_found" : "upstream_error"),
      type: type || "upstream_error",
      retryable: isRetryableStatus(status) || modelMissing || status === 401 || status === 403,
      provider: this.id,
      upstreamStatus: status,
      detail: message.slice(0, 1000),
    });
  }

  async listModels() {
    const response = await this.request("/models", { timeoutMs: 20000 });
    const payload = await response.json();
    const items = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : [];
    return items.map((model) => ({
      id: String(model.id || model.name || "").replace(/^models\//, ""),
      owned_by: model.owned_by || this.id,
      context_length: model.context_length || model.context_window || null,
      max_output_tokens: model.max_output_tokens || null,
      capabilities: model.capabilities || null,
    })).filter((model) => model.id);
  }

  async chat({ body, model, signal }) {
    const response = await this.request("/chat/completions", {
      method: "POST",
      body: { ...body, model, stream: false },
      signal,
    });
    return response.json();
  }

  async *stream({ body, model, signal }) {
    const response = await this.request("/chat/completions", {
      method: "POST",
      body: { ...body, model, stream: true },
      signal,
    });
    if (!response.body) throw new UpstreamError("The upstream returned an empty stream.", { status: 502, provider: this.id, retryable: true });
    for await (const event of parseSse(response.body)) {
      if (event.data === "[DONE]") return;
      let chunk;
      try {
        chunk = JSON.parse(event.data);
      } catch {
        continue;
      }
      if (chunk?.error) {
        throw new UpstreamError(chunk.error.message || "The upstream stream failed.", {
          status: 502, code: chunk.error.code || "upstream_stream_error", provider: this.id, retryable: true,
        });
      }
      yield chunk;
    }
  }

  async embeddings({ model, input, signal }) {
    const response = await this.request("/embeddings", {
      method: "POST",
      body: { model, input },
      signal,
    });
    return response.json();
  }
}
