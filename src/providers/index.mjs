import { GeminiProvider } from "./gemini.mjs";
import { OpenAIProvider } from "./openai.mjs";

export function createProviders(config) {
  const providers = {};
  for (const [id, settings] of Object.entries(config.providers)) {
    const key = config._secrets?.[id] || "";
    if (id === "gemini") {
      providers[id] = new GeminiProvider({
        id,
        baseUrl: settings.baseUrl,
        apiKey: key,
        safety: config.safety,
        timeoutMs: config.requestTimeoutMs,
      });
    } else {
      providers[id] = new OpenAIProvider({
        id,
        baseUrl: settings.baseUrl,
        apiKey: key,
        timeoutMs: config.requestTimeoutMs,
      });
    }
  }
  return providers;
}

export function usable(provider) {
  return Boolean(provider && provider.configured);
}
