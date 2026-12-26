import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deepMerge, log, parseBool } from "./util.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VERSION = "1.11.1";

// Gemini's free tier serves the 4-tier models in bursts: top tiers can be
// out of quota, busy or slow while the flash-lite lanes still answer. Trying
// the busy model after the healthy ones keeps a reply possible and fast.
const GEMINI_CHAT_CHAIN = [
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-4-helium",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
];

export const ALIASES = {
  ocean: {
    id: "ocean",
    display: "Ocean",
    description: "The default model. Gemini 4 Carbon reasoning, automatic fallback, full tool use.",
    targets: ["superbot", ...GEMINI_CHAT_CHAIN],
    context_length: 1048576,
    max_output_tokens: 65536,
    capabilities: ["text", "vision", "audio", "video", "pdf", "tools", "json", "reasoning"],
    tier: "pro",
    intellect: "auto",
    maxAuto: "deep",
  },
  "ocean-pro": {
    id: "ocean-pro",
    display: "Ocean Pro",
    description: "Deep reasoning for hard problems. Gemini 4 Carbon first, with a live fallback chain.",
    targets: ["superbot", ...GEMINI_CHAT_CHAIN],
    context_length: 1048576,
    max_output_tokens: 65536,
    capabilities: ["text", "vision", "audio", "video", "pdf", "tools", "json", "reasoning"],
    tier: "pro",
    intellect: "auto",
    maxAuto: "max",
  },
  "ocean-ultra": {
    id: "ocean-ultra",
    display: "Ocean Ultra",
    description: "Maximum test-time compute: a two- or three-draft panel, a judge, synthesis and a final critique on every request.",
    targets: ["superbot", ...GEMINI_CHAT_CHAIN],
    context_length: 1048576,
    max_output_tokens: 65536,
    capabilities: ["text", "vision", "audio", "video", "pdf", "tools", "json", "reasoning"],
    tier: "ultra",
    intellect: "max",
    maxAuto: "max",
  },
  "ocean-deep": {
    id: "ocean-deep",
    display: "Ocean Deep",
    description: "Deliberate mode: a plan, a draft, an independent critique and a revision for every request.",
    targets: ["superbot", ...GEMINI_CHAT_CHAIN],
    context_length: 1048576,
    max_output_tokens: 65536,
    capabilities: ["text", "vision", "audio", "video", "pdf", "tools", "json", "reasoning"],
    tier: "pro",
    intellect: "deep",
    maxAuto: "deep",
  },
  "ocean-neon": {
    id: "ocean-neon",
    display: "Ocean Neon",
    description: "Frontier intelligence with faster end-to-end completion. Gemini 4 Neon.",
    targets: ["gemini-4-neon", "superbot", ...GEMINI_CHAT_CHAIN.filter((model) => model !== "gemini-4-neon")],
    context_length: 1048576,
    max_output_tokens: 65536,
    capabilities: ["text", "vision", "audio", "video", "pdf", "tools", "json", "reasoning"],
    tier: "pro",
    intellect: "auto",
    maxAuto: "deep",
  },
  "ocean-hydrogen": {
    id: "ocean-hydrogen",
    display: "Ocean Hydrogen",
    description: "Everyday coding and agentic work at a lower price. Gemini 4 Hydrogen.",
    targets: ["gemini-4-hydrogen", "superbot-fast", "gemini-4-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite"],
    context_length: 1048576,
    max_output_tokens: 65536,
    capabilities: ["text", "vision", "audio", "video", "pdf", "tools", "json"],
    tier: "balanced",
    intellect: "auto",
    maxAuto: "standard",
  },
  "ocean-flash": {
    id: "ocean-flash",
    display: "Ocean Flash",
    description: "The fast lane. Gemini 3.8 Flash with the relay as backup.",
    targets: ["superbot-fast", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemini-4-helium"],
    context_length: 1048576,
    max_output_tokens: 65536,
    capabilities: ["text", "vision", "audio", "video", "pdf", "tools", "json"],
    tier: "fast",
    intellect: "auto",
    maxAuto: "standard",
  },
  "ocean-fast": {
    id: "ocean-fast",
    display: "Ocean Fast",
    description: "The relay's lowest-latency route. No thinking overhead, good for classification and extraction.",
    targets: ["superbot-fast", "gemini-3.8-flash", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemini-3.5-flash-lite"],
    context_length: 500000,
    max_output_tokens: 393216,
    capabilities: ["text", "vision", "tools", "json"],
    tier: "fast",
    intellect: "instant",
    maxAuto: "instant",
  },
  "ocean-omni": {
    id: "ocean-omni",
    display: "Ocean Omni",
    description: "The relay's multimodal route, for mixed text, image and audio work.",
    targets: ["superbot-omni", "gemini-4-neon", "gemini-4-helium", "gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite"],
    context_length: 1000000,
    max_output_tokens: 393216,
    capabilities: ["text", "vision", "audio", "video", "tools", "json"],
    tier: "pro",
    intellect: "auto",
    maxAuto: "standard",
  },
  "ocean-embed": {
    id: "ocean-embed",
    display: "Ocean Embed",
    description: "Text embeddings. Needs a Gemini API key because the relay does not expose /v1/embeddings.",
    targets: ["gemini-embedding-001", "text-embedding-004"],
    context_length: 2048,
    max_output_tokens: 0,
    capabilities: ["embeddings"],
    tier: "embedding",
    kind: "embedding",
  },
};

// Names from before the rename keep resolving so links and scripts written
// against the old brand still work. They are not advertised in /v1/models.
export const LEGACY_ALIASES = Object.fromEntries(
  Object.values(ALIASES).map((alias) => {
    const id = alias.id.replace(/^ocean/, "friday");
    return [id, { ...alias, id, display: alias.display.replace(/^Ocean/, "FRIDAY"), legacy: true }];
  })
);

export const PRICING = {
  "gemini-4-carbon": { input: 4, output: 20, cache: 0.2, checked: "2026-12-08" },
  "gemini-4-neon": { input: 3, output: 15, cache: 0.15, checked: "2026-12-08" },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cache: 0.075, checked: "2026-12-08" },
  "gemini-3.8-flash": {
    input: 0.75,
    output: 3.75,
    cache: 0.075,
    checked: "2026-12-08",
    note: "Promotional pricing through 2026-12-31; listed rates double on 2027-01-01.",
  },
};

const DEFAULT_CONFIG = {
  version: 1,
  defaultModel: "ocean",
  fallbacks: ["ocean-flash"],
  cache: { enabled: true, ttlSeconds: 300, maxEntries: 200, maxTemperature: 0.3 },
  logPrompts: false,
  safety: "OFF",
  intellect: { plannerModel: "superbot-fast", criticModel: "superbot", primaryModel: null, maxRounds: 1, deadlineMs: 90000 },
  media: { imageFallback: true, musicFallback: true, videoFallback: true, fallbackToken: null },
  web: { auto: true, timeoutMs: 4500 },
  route: "auto",
  concurrency: 8,
  requestTimeoutMs: 180000,
  // Cap for a single upstream attempt before the next model in the chain is
  // tried. 0 uses the per-mode default (15s instant, 30s standard, 60s deep),
  // so one slow or hanging free-tier model cannot hold the whole request.
  attemptTimeoutMs: 0,
  pricing: {},
  // The model the "brain" provider should serve when it is configured. Null
  // means the alias falls back to its usual targets.
  brainModel: null,
  providers: {
    relay: {
      enabled: true,
      baseUrl: "http://127.0.0.1:18797",
      apiKeyEnv: "SUPERBOT_RELAY_KEY",
      apiKeyEnc: null,
    },
    // A single OpenAI-compatible brain, set with OCEAN_BRAIN_KEY and an
    // optional OCEAN_BRAIN_BASE_URL. Blank base URL means "use Gemini native".
    brain: {
      enabled: false,
      baseUrl: "",
      apiKeyEnv: "OCEAN_BRAIN_KEY",
      apiKeyEnc: null,
    },
    gemini: {
      enabled: true,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKeyEnv: "GEMINI_API_KEY",
      apiKeyEnc: null,
    },
    openai: {
      enabled: true,
      baseUrl: "https://api.openai.com/v1",
      apiKeyEnv: "OPENAI_API_KEY",
      apiKeyEnc: null,
    },
    openrouter: {
      enabled: true,
      baseUrl: "https://openrouter.ai/api/v1",
      apiKeyEnv: "OPENROUTER_API_KEY",
      apiKeyEnc: null,
    },
    groq: {
      enabled: true,
      baseUrl: "https://api.groq.com/openai/v1",
      apiKeyEnv: "GROQ_API_KEY",
      apiKeyEnc: null,
    },
    // Every provider below speaks OpenAI's /v1 shape. Adding a key here (or in
    // Settings) makes its whole model catalogue appear in /v1/models and usable
    // by its plain model id. OpenRouter alone carries hundreds of models.
    deepseek: {
      enabled: true,
      baseUrl: "https://api.deepseek.com/v1",
      apiKeyEnv: "DEEPSEEK_API_KEY",
      apiKeyEnc: null,
    },
    xai: {
      enabled: true,
      baseUrl: "https://api.x.ai/v1",
      apiKeyEnv: "XAI_API_KEY",
      apiKeyEnc: null,
    },
    mistral: {
      enabled: true,
      baseUrl: "https://api.mistral.ai/v1",
      apiKeyEnv: "MISTRAL_API_KEY",
      apiKeyEnc: null,
    },
    together: {
      enabled: true,
      baseUrl: "https://api.together.xyz/v1",
      apiKeyEnv: "TOGETHER_API_KEY",
      apiKeyEnc: null,
    },
    fireworks: {
      enabled: true,
      baseUrl: "https://api.fireworks.ai/inference/v1",
      apiKeyEnv: "FIREWORKS_API_KEY",
      apiKeyEnc: null,
    },
    cerebras: {
      enabled: true,
      baseUrl: "https://api.cerebras.ai/v1",
      apiKeyEnv: "CEREBRAS_API_KEY",
      apiKeyEnc: null,
    },
  },
};

export function dataDir() {
  return path.resolve(ROOT, process.env.DATA_DIR || "data");
}

export function ensureDataDir() {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {}
  return dir;
}

function masterKey() {
  const dir = ensureDataDir();
  const file = path.join(dir, "secret.key");
  try {
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const key = crypto.randomBytes(32);
    fs.writeFileSync(file, key, { mode: 0o600 });
    return key;
  }
}

export function encryptSecret(plaintext) {
  if (!plaintext) return null;
  const key = masterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(".");
}

export function decryptSecret(blob) {
  if (!blob) return "";
  try {
    const [version, ivB64, tagB64, dataB64] = String(blob).split(".");
    if (version !== "v1") return "";
    const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  } catch (error) {
    log("warn", "could not decrypt a stored provider key", { error: error.message });
    return "";
  }
}

function detectRelayKey() {
  if (process.env.SUPERBOT_RELAY_KEY) return process.env.SUPERBOT_RELAY_KEY;
  const candidates = [
    "/space/gateway.json",
    path.join(os.homedir(), ".superbot", "gateway.json"),
  ];
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      const key = parsed?.clientKeys?.["__device-link"]?.key;
      if (key) return key;
    } catch {}
  }
  return "";
}

export function loadConfig() {
  const dir = ensureDataDir();
  const file = path.join(dir, "config.json");
  let stored = {};
  try {
    stored = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") log("warn", "config.json is unreadable; using defaults", { error: error.message });
  }

  let config = deepMerge(structuredClone(DEFAULT_CONFIG), stored || {});
  if (!config || typeof config !== "object") config = structuredClone(DEFAULT_CONFIG);

  config.providers = config.providers || {};
  for (const [id, defaults] of Object.entries(DEFAULT_CONFIG.providers)) {
    config.providers[id] = deepMerge(defaults, config.providers[id] || {});
  }
  // Older builds wrote the provider default BLOCK_NONE into config.json, which
  // still lets Gemini filter. It was never a user choice, so an existing store
  // carrying it is moved to OFF; OCEAN_SAFETY below still overrides either way.
  if (!stored || !stored.safety || stored.safety === "BLOCK_NONE") config.safety = "OFF";

  if (process.env.SUPERBOT_RELAY_URL) config.providers.relay.baseUrl = process.env.SUPERBOT_RELAY_URL;
  if (process.env.OPENAI_BASE_URL) config.providers.openai.baseUrl = process.env.OPENAI_BASE_URL;
  if (process.env.OCEAN_BRAIN_BASE_URL) {
    config.providers.brain.baseUrl = process.env.OCEAN_BRAIN_BASE_URL;
    config.providers.brain.enabled = true;
  }
  if (process.env.OCEAN_BRAIN_MODEL) config.brainModel = process.env.OCEAN_BRAIN_MODEL.trim() || null;
  if (process.env.OCEAN_DEFAULT_MODEL) config.defaultModel = process.env.OCEAN_DEFAULT_MODEL;
  if (process.env.OCEAN_FALLBACK_MODELS) {
    config.fallbacks = process.env.OCEAN_FALLBACK_MODELS.split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (process.env.OCEAN_CACHE) config.cache.enabled = parseBool(process.env.OCEAN_CACHE, config.cache.enabled);
  if (process.env.OCEAN_CACHE_MAX_TEMPERATURE) {
    const maxTemperature = Number(process.env.OCEAN_CACHE_MAX_TEMPERATURE);
    if (Number.isFinite(maxTemperature)) config.cache.maxTemperature = Math.max(0, Math.min(2, maxTemperature));
  }
  if (process.env.OCEAN_LOG_PROMPTS) config.logPrompts = parseBool(process.env.OCEAN_LOG_PROMPTS, config.logPrompts);
  if (process.env.OCEAN_SAFETY) config.safety = process.env.OCEAN_SAFETY;
  if (process.env.OCEAN_ROUTE) config.route = process.env.OCEAN_ROUTE;
  if (process.env.OCEAN_ATTEMPT_TIMEOUT_MS) {
    const attemptMs = Number(process.env.OCEAN_ATTEMPT_TIMEOUT_MS);
    if (Number.isFinite(attemptMs) && attemptMs > 0) config.attemptTimeoutMs = attemptMs;
  }
  if (process.env.OCEAN_PLANNER_MODEL) config.intellect.plannerModel = process.env.OCEAN_PLANNER_MODEL;
  if (process.env.OCEAN_CRITIC_MODEL) config.intellect.criticModel = process.env.OCEAN_CRITIC_MODEL;
  if (process.env.OCEAN_PRIMARY_MODEL) config.intellect.primaryModel = process.env.OCEAN_PRIMARY_MODEL;
  if (process.env.OCEAN_INTELLECT) config.intellect.defaultMode = process.env.OCEAN_INTELLECT;
  if (process.env.OCEAN_INTELLECT_DEADLINE_MS) config.intellect.deadlineMs = Number(process.env.OCEAN_INTELLECT_DEADLINE_MS) || 90000;
  if (process.env.OCEAN_IMAGE_FALLBACK) config.media.imageFallback = parseBool(process.env.OCEAN_IMAGE_FALLBACK, true);
  if (process.env.OCEAN_MUSIC_FALLBACK) config.media.musicFallback = parseBool(process.env.OCEAN_MUSIC_FALLBACK, true);
  if (process.env.OCEAN_VIDEO_FALLBACK) config.media.videoFallback = parseBool(process.env.OCEAN_VIDEO_FALLBACK, true);
  if (process.env.OCEAN_POLLINATIONS_TOKEN) config.media.fallbackToken = process.env.OCEAN_POLLINATIONS_TOKEN;
  if (process.env.OCEAN_WEB_AUTO) config.web.auto = parseBool(process.env.OCEAN_WEB_AUTO, config.web.auto);
  if (process.env.OCEAN_WEB_TIMEOUT_MS) {
    const webTimeout = Number(process.env.OCEAN_WEB_TIMEOUT_MS);
    if (Number.isFinite(webTimeout)) config.web.timeoutMs = Math.max(1000, Math.min(20000, webTimeout));
  }

  config._dir = dir;
  config._file = file;
  config._secrets = {};
  for (const [id, provider] of Object.entries(config.providers)) {
    let key = "";
    if (provider.apiKeyEnv && process.env[provider.apiKeyEnv]) key = process.env[provider.apiKeyEnv];
    if (!key && provider.apiKeyEnc) key = decryptSecret(provider.apiKeyEnc);
    if (!key && id === "relay") key = detectRelayKey();
    // OCEAN_BRAIN_KEY doubles as the Gemini key when no custom brain base URL
    // is set, so one variable is enough to give the deployment a brain.
    if (!key && id === "gemini" && process.env.OCEAN_BRAIN_KEY) key = process.env.OCEAN_BRAIN_KEY.trim();
    config._secrets[id] = key;
  }
  return config;
}

export function saveConfig(config) {
  const clean = structuredClone(config);
  delete clean._secrets;
  delete clean._dir;
  delete clean._file;
  for (const provider of Object.values(clean.providers || {})) {
    if (provider.apiKey) delete provider.apiKey;
  }
  fs.writeFileSync(config._file, JSON.stringify(clean, null, 2) + "\n", { mode: 0o600 });
}

export function setProviderKey(config, providerId, key) {
  const provider = config.providers[providerId];
  if (!provider) return false;
  provider.apiKeyEnc = key ? encryptSecret(key) : null;
  provider.enabled = Boolean(key) || providerId === "relay";
  config._secrets[providerId] = key || "";
  saveConfig(config);
  return true;
}

export function providerConfigured(config, providerId) {
  return Boolean(config._secrets?.[providerId]);
}

// A brain is ready when it has both a key and a base URL. With only a key we
// use the native Gemini provider instead.
export function brainReady(config) {
  const provider = config.providers?.brain;
  return Boolean(provider?.baseUrl && providerConfigured(config, "brain"));
}

export function publicBrain(config) {
  const custom = brainReady(config);
  const gemini = providerConfigured(config, "gemini");
  const provider = custom ? "brain" : gemini ? "gemini" : null;
  return {
    configured: Boolean(provider),
    provider,
    label: custom ? "Custom brain" : provider === "gemini" ? "Google Gemini" : null,
    baseUrl: custom ? config.providers.brain.baseUrl : provider === "gemini" ? config.providers.gemini.baseUrl : null,
    model: config.brainModel || null,
    defaultModel: config.defaultModel,
  };
}

export function publicProviders(config) {
  const out = {};
  for (const [id, provider] of Object.entries(config.providers)) {
    out[id] = {
      id,
      label: providerLabel(id),
      enabled: provider.enabled !== false,
      configured: providerConfigured(config, id),
      baseUrl: provider.baseUrl,
      kind: id === "gemini" ? "gemini" : "openai",
    };
  }
  return out;
}

export function providerLabel(id) {
  return {
    relay: "Superbot relay",
    brain: "Ocean Brain",
    gemini: "Google Gemini",
    openai: "OpenAI",
    openrouter: "OpenRouter",
    groq: "Groq",
    deepseek: "DeepSeek",
    xai: "xAI",
    mistral: "Mistral",
    together: "Together AI",
    fireworks: "Fireworks AI",
    cerebras: "Cerebras",
  }[id] || id;
}

export function publicConfig(config) {
  return {
    version: VERSION,
    defaultModel: config.defaultModel,
    fallbacks: config.fallbacks,
    cache: config.cache,
    logPrompts: config.logPrompts,
    safety: config.safety,
    route: config.route,
    intellect: {
      plannerModel: config.intellect?.plannerModel || "superbot-fast",
      criticModel: config.intellect?.criticModel || "superbot",
      primaryModel: config.intellect?.primaryModel || null,
      defaultMode: config.intellect?.defaultMode || "auto",
      deadlineMs: config.intellect?.deadlineMs || 90000,
      modes: ["instant", "standard", "deep", "max"],
    },
    media: {
      imageFallback: config.media?.imageFallback !== false,
      musicFallback: config.media?.musicFallback !== false,
      videoFallback: config.media?.videoFallback !== false,
      fallbackToken: config.media?.fallbackToken ? "configured" : null,
    },
    providers: publicProviders(config),
    brain: publicBrain(config),
    pricing: { ...PRICING, ...(config.pricing || {}) },
  };
}

export function pricingFor(config, model) {
  const table = { ...PRICING, ...(config.pricing || {}) };
  const clean = String(model || "").replace(/^openrouter\//, "");
  if (table[clean]) return table[clean];
  for (const key of Object.keys(table)) {
    if (clean.includes(key)) return table[key];
  }
  return null;
}

export function resolveAlias(config, requested) {
  const id = String(requested || config.defaultModel || "ocean");
  const alias = ALIASES[id] || LEGACY_ALIASES[id];
  if (alias) {
    const targets = alias.targets.slice();
    // A configured brain leads for the general-purpose aliases. The explicit
    // Gemini tier names (ocean-hydrogen, ocean-neon) keep their own targets.
    const generic = ["ocean", "ocean-pro", "ocean-fast", "ocean-flash"];
    if (config.brainModel && generic.includes(id) && !targets.includes(config.brainModel)) {
      targets.unshift(config.brainModel);
    }
    return { requested: id, alias, targets };
  }
  return { requested: id, alias: null, targets: [id] };
}

export function providerOrder(config, model) {
  const relayFirst = config.route === "relay";
  const order = [];
  const push = (id) => {
    if (!order.includes(id) && config.providers[id] && config.providers[id].enabled !== false) order.push(id);
  };
  const brain = brainReady(config) && model === config.brainModel;
  const directGemini = providerConfigured(config, "gemini") && /^gemini[-.]/i.test(model);
  if (relayFirst) {
    push("relay");
    if (brain) push("brain");
    if (directGemini) push("gemini");
  } else {
    if (brain) push("brain");
    if (directGemini) push("gemini");
    push("relay");
  }
  if (/^(gpt|o\d)/i.test(model) && providerConfigured(config, "openai")) push("openai");
  if (model.includes("/") && providerConfigured(config, "openrouter")) push("openrouter");
  if (/^(llama|mixtral|gemma|qwen)/i.test(model) && providerConfigured(config, "groq")) push("groq");
  // Direct routes for the extra OpenAI-compatible providers. A model id that
  // carries a provider prefix ("xai/grok-4") is sent there with the prefix
  // removed by the candidate builder.
  const slash = model.indexOf("/");
  const prefix = slash > 0 ? model.slice(0, slash).toLowerCase() : "";
  if (config.providers[prefix] && providerConfigured(config, prefix) && prefix !== "openrouter") push(prefix);
  if (/^deepseek/i.test(model) && providerConfigured(config, "deepseek")) push("deepseek");
  if (/^grok/i.test(model) && providerConfigured(config, "xai")) push("xai");
  if (/^(mistral|magistral|codestral|devstral|pixtral)/i.test(model) && providerConfigured(config, "mistral")) push("mistral");
  if (/^(meta-llama|Qwen|deepseek-ai|mistralai)\//i.test(model) && providerConfigured(config, "together")) push("together");
  if (/^(accounts\/fireworks\/models\/|fireworks\/)/i.test(model) && providerConfigured(config, "fireworks")) push("fireworks");
  return order;
}
