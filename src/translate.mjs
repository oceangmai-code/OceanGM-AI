import crypto from "node:crypto";
import { estimateTokens, safeJson } from "./util.mjs";

const SAFETY_CATEGORIES = [
  "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_HATE_SPEECH",
  "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_DANGEROUS_CONTENT",
  "HARM_CATEGORY_JAILBREAK",
];

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

export function safetySettings(mode) {
  if (!mode || mode === "default") return undefined;
  return SAFETY_CATEGORIES.map((category) => ({
    category,
    threshold: mode === "OFF" ? "OFF" : "BLOCK_NONE",
  }));
}

export async function buildGeminiRequest(body, { model, safety = "OFF" } = {}) {
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new Error("messages must be a non-empty array");
  }

  const systemTexts = [];
  const contents = [];
  const toolNames = new Map();

  for (const message of body.messages) {
    const role = String(message.role || "user");
    if (role === "system" || role === "developer") {
      const text = contentToText(message.content);
      if (text) systemTexts.push(text);
      continue;
    }

    if (role === "tool" || role === "function") {
      const name = message.name || toolNames.get(message.tool_call_id) || "tool";
      const response = normalizeToolResponse(message.content);
      const functionResponse = { name, response };
      if (message.tool_call_id) functionResponse.id = message.tool_call_id;
      contents.push({ role: "user", parts: [{ functionResponse }] });
      continue;
    }

    if (role === "assistant") {
      const parts = [];
      const text = contentToText(message.content);
      if (text) parts.push({ text });
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      for (const call of calls) {
        const name = call?.function?.name;
        if (!name) continue;
        const args = safeJson(call.function.arguments, {});
        const functionCall = { name, args: args && typeof args === "object" ? args : {} };
        if (call.id) {
          functionCall.id = call.id;
          toolNames.set(call.id, name);
        }
        parts.push({ functionCall });
      }
      if (parts.length) contents.push({ role: "model", parts });
      continue;
    }

    const parts = await contentToParts(message.content);
    if (parts.length) contents.push({ role: "user", parts });
  }

  const merged = mergeConsecutive(contents);
  const request = {
    contents: merged,
    generationConfig: buildGenerationConfig(body, model),
  };
  if (systemTexts.length) {
    request.systemInstruction = { parts: [{ text: systemTexts.join("\n\n") }] };
  }
  const tools = buildTools(body.tools);
  if (tools.length) {
    request.tools = [{ functionDeclarations: tools }];
    const toolConfig = buildToolConfig(body.tool_choice);
    if (toolConfig) request.toolConfig = toolConfig;
  }
  const safetySettingsValue = safetySettings(safety);
  if (safetySettingsValue) request.safetySettings = safetySettingsValue;
  return request;
}

export function buildTools(tools) {
  if (!Array.isArray(tools)) return [];
  const out = [];
  for (const tool of tools) {
    if (!tool || tool.type !== "function" || !tool.function?.name) continue;
    const declaration = {
      name: tool.function.name,
      description: tool.function.description || "",
    };
    const schema = sanitizeSchema(tool.function.parameters || { type: "object", properties: {} });
    if (schema && Object.keys(schema).length) {
      declaration.parametersJsonSchema = schema;
    }
    out.push(declaration);
  }
  return out.slice(0, 128);
}

export function buildToolConfig(choice) {
  if (!choice) return null;
  if (choice === "auto") return { functionCallingConfig: { mode: "AUTO" } };
  if (choice === "none") return { functionCallingConfig: { mode: "NONE" } };
  if (choice === "required") return { functionCallingConfig: { mode: "ANY" } };
  if (choice && typeof choice === "object") {
    if (choice.type === "function" && choice.function?.name) {
      return {
        functionCallingConfig: {
          mode: "ANY",
          allowedFunctionNames: [choice.function.name],
        },
      };
    }
  }
  return null;
}

export function buildGenerationConfig(body, model) {
  const config = {};
  const setNumber = (key, target, min, max) => {
    if (body[key] == null) return;
    const value = Number(body[key]);
    if (!Number.isFinite(value)) return;
    config[target] = Math.max(min, Math.min(max, value));
  };

  setNumber("temperature", "temperature", 0, 2);
  setNumber("top_p", "topP", 0, 1);
  setNumber("top_k", "topK", 1, 100);
  setNumber("presence_penalty", "presencePenalty", -2, 2);
  setNumber("frequency_penalty", "frequencyPenalty", -2, 2);
  if (body.seed != null && Number.isFinite(Number(body.seed))) config.seed = Math.trunc(Number(body.seed));

  const maxTokens = body.max_completion_tokens ?? body.max_tokens ?? body.max_output_tokens;
  if (maxTokens != null && Number.isFinite(Number(maxTokens))) {
    config.maxOutputTokens = Math.max(1, Math.min(1000000, Math.trunc(Number(maxTokens))));
  }

  if (body.stop != null) {
    const stops = (Array.isArray(body.stop) ? body.stop : [body.stop])
      .map((s) => String(s))
      .filter(Boolean)
      .slice(0, 5);
    if (stops.length) config.stopSequences = stops;
  }

  if (body.n != null) {
    const n = Math.trunc(Number(body.n));
    if (n >= 1 && n <= 8) config.candidateCount = n;
  }

  const format = body.response_format;
  if (format && typeof format === "object") {
    if (format.type === "json_object") {
      config.responseMimeType = "application/json";
    } else if (format.type === "json_schema" && format.json_schema?.schema) {
      config.responseMimeType = "application/json";
      config.responseJsonSchema = sanitizeSchema(format.json_schema.schema);
    }
  } else if (body.json_schema && typeof body.json_schema === "object") {
    config.responseMimeType = "application/json";
    config.responseJsonSchema = sanitizeSchema(body.json_schema);
  }

  const thinking = buildThinkingConfig(body, model);
  if (thinking) config.thinkingConfig = thinking;

  return config;
}

function buildThinkingConfig(body, model) {
  const effort = body.reasoning_effort || body.reasoning?.effort;
  const explicitBudget = body.thinking_budget ?? body.thinkingBudget;
  const includeThoughts = body.include_thoughts !== false;

  if (explicitBudget != null && Number.isFinite(Number(explicitBudget))) {
    return { thinkingBudget: Math.max(0, Math.trunc(Number(explicitBudget))), includeThoughts };
  }
  if (!effort) return null;

  const levelMap = {
    none: "MINIMAL",
    minimal: "MINIMAL",
    low: "LOW",
    medium: "MEDIUM",
    high: "HIGH",
    xhigh: "XHIGH",
    max: "XHIGH",
    ultra: "XHIGH",
  };
  const level = levelMap[String(effort).toLowerCase()];
  if (!level) return null;

  if (/gemini-(3|4)/i.test(model)) {
    // Gemini 3 and 4 reject MINIMAL ("Thinking level MINIMAL is not supported
    // for this model"); LOW is the floor they accept, so a none/instant
    // request lands there instead of bouncing with a 400.
    const supported = level === "MINIMAL" ? "LOW" : level;
    return { thinkingLevel: supported, includeThoughts };
  }
  if (/gemini-2\.5/i.test(model)) {
    const budgetMap = { MINIMAL: 0, LOW: 1024, MEDIUM: 8192, HIGH: 24576, XHIGH: 32768 };
    return { thinkingBudget: budgetMap[level], includeThoughts };
  }
  return null;
}

export function geminiToOpenAI(json, { model, alias, created = Math.floor(Date.now() / 1000), id = "chatcmpl-" + crypto.randomUUID() } = {}) {
  const choices = [];
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];
  const blockReason = json.promptFeedback?.blockReason;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const parts = candidate?.content?.parts || [];
    let text = "";
    let reasoning = "";
    const toolCalls = [];
    const images = [];
    for (const part of parts) {
      if (typeof part.text === "string") {
        if (part.thought) reasoning += part.text;
        else text += part.text;
      }
      if (part.functionCall?.name) {
        toolCalls.push({
          id: part.functionCall.id || "call_" + crypto.randomBytes(12).toString("hex"),
          type: "function",
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args || {}),
          },
        });
      }
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType || "image/png";
        images.push({ type: "image_url", image_url: { url: "data:" + mime + ";base64," + part.inlineData.data } });
      }
    }
    if (!text && !toolCalls.length && blockReason && i === 0) {
      text = "";
    }
    const message = {
      role: "assistant",
      content: toolCalls.length && !text ? null : text,
    };
    if (reasoning) message.reasoning_content = reasoning;
    if (toolCalls.length) message.tool_calls = toolCalls;
    if (images.length) message.images = images;
    choices.push({
      index: candidate.index ?? i,
      message,
      finish_reason: mapFinishReason(candidate.finishReason, toolCalls.length > 0, blockReason),
      logprobs: null,
    });
  }

  if (!choices.length) {
    choices.push({
      index: 0,
      message: { role: "assistant", content: "", refusal: blockReason || null },
      finish_reason: "content_filter",
      logprobs: null,
    });
  }

  const usage = mapUsage(json.usageMetadata);
  return {
    id,
    object: "chat.completion",
    created,
    model: alias || model,
    choices,
    usage,
    system_fingerprint: "ocean_" + (json.modelVersion || "gemini"),
  };
}

export function geminiChunkToOpenAI(json, state, { model, alias, created = Math.floor(Date.now() / 1000), id } = {}) {
  const chunks = [];
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];
  const usage = json.usageMetadata ? mapUsage(json.usageMetadata) : null;
  if (usage) state.usage = usage;

  for (const candidate of candidates) {
    const parts = candidate?.content?.parts || [];
    for (const part of parts) {
      if (typeof part.text === "string" && part.text.length) {
        chunks.push(makeChunk({
          id, created, model: alias || model,
          delta: part.thought ? { reasoning_content: part.text } : { content: part.text },
          finish: null,
        }));
      }
      if (part.functionCall?.name) {
        const index = state.toolIndex++;
        chunks.push(makeChunk({
          id,
          created,
          model: alias || model,
          delta: {
            tool_calls: [{
              index,
              id: part.functionCall.id || "call_" + crypto.randomBytes(12).toString("hex"),
              type: "function",
              function: {
                name: part.functionCall.name,
                arguments: JSON.stringify(part.functionCall.args || {}),
              },
            }],
          },
          finish: null,
        }));
      }
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType || "image/png";
        chunks.push(makeChunk({
          id,
          created,
          model: alias || model,
          delta: { images: [{ type: "image_url", image_url: { url: "data:" + mime + ";base64," + part.inlineData.data } }] },
          finish: null,
        }));
      }
    }
    if (candidate.finishReason) {
      state.finishReason = mapFinishReason(candidate.finishReason, state.toolIndex > 0, json.promptFeedback?.blockReason);
    }
  }

  if (state.finishReason) {
    chunks.push(makeChunk({
      id,
      created,
      model: alias || model,
      delta: {},
      finish: state.finishReason,
      usage: state.usage,
    }));
  }
  return chunks;
}

function makeChunk({ id, created, model, delta, finish, usage }) {
  const chunk = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finish ?? null, logprobs: null }],
  };
  if (usage) chunk.usage = usage;
  return chunk;
}

export function mapUsage(usageMetadata) {
  if (!usageMetadata) {
    return { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  }
  const prompt = usageMetadata.promptTokenCount || 0;
  const candidates = usageMetadata.candidatesTokenCount || 0;
  const thoughts = usageMetadata.thoughtsTokenCount || 0;
  const cached = usageMetadata.cachedContentTokenCount || 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: candidates + thoughts,
    total_tokens: usageMetadata.totalTokenCount || prompt + candidates + thoughts,
    completion_tokens_details: { reasoning_tokens: thoughts },
    prompt_tokens_details: { cached_tokens: cached },
  };
}

export function mapFinishReason(reason, hasTools = false, blockReason = null) {
  if (blockReason && !reason) return "content_filter";
  switch (String(reason || "").toUpperCase()) {
    case "STOP":
      return hasTools ? "tool_calls" : "stop";
    case "MAX_TOKENS":
      return "length";
    case "SAFETY":
    case "RECITATION":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
    case "IMAGE_SAFETY":
      return "content_filter";
    case "MALFORMED_FUNCTION_CALL":
    case "UNEXPECTED_TOOL_CALL":
      return "tool_calls";
    case "":
    case "FINISH_REASON_UNSPECIFIED":
      return hasTools ? "tool_calls" : null;
    default:
      return hasTools ? "tool_calls" : "stop";
  }
}

function contentToText(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part?.type === "text" || typeof part?.text === "string") return String(part.text || "");
        return "";
      })
      .join("");
  }
  return String(content);
}

async function contentToParts(content) {
  if (content == null) return [];
  if (typeof content === "string") return content ? [{ text: content }] : [];
  if (!Array.isArray(content)) return [{ text: String(content) }];
  const parts = [];
  for (const item of content) {
    if (item == null) continue;
    if (typeof item === "string") {
      parts.push({ text: item });
      continue;
    }
    if (item.type === "text" || typeof item.text === "string") {
      if (item.text) parts.push({ text: String(item.text) });
      continue;
    }
    if (item.type === "image_url") {
      const url = typeof item.image_url === "string" ? item.image_url : item.image_url?.url;
      if (url) parts.push(await mediaPart(url));
      continue;
    }
    if (item.type === "input_audio" && item.input_audio?.data) {
      parts.push({
        inlineData: {
          mimeType: "audio/" + String(item.input_audio.format || "wav").replace(/^audio\//, ""),
          data: item.input_audio.data,
        },
      });
      continue;
    }
    if (item.type === "file" && item.file?.file_data) {
      const dataUri = String(item.file.file_data);
      if (dataUri.startsWith("data:")) parts.push(parseDataUri(dataUri));
      continue;
    }
    if (typeof item.image === "string") {
      parts.push(await mediaPart(item.image));
      continue;
    }
  }
  return parts;
}

async function mediaPart(url) {
  const value = String(url);
  if (value.startsWith("data:")) return parseDataUri(value);
  assertPublicUrl(value);
  const response = await fetch(value, { signal: AbortSignal.timeout(20000), redirect: "follow" });
  if (!response.ok) throw new Error("could not fetch media (" + response.status + ")");
  const mime = (response.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
  const allowed = /^(image|audio|video)\//.test(mime) || mime === "application/pdf" || mime.startsWith("text/");
  if (!allowed) throw new Error("unsupported media type: " + mime);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_MEDIA_BYTES) throw new Error("media is larger than 20 MB");
  return { inlineData: { mimeType: mime, data: buffer.toString("base64") } };
}

function parseDataUri(uri) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(uri);
  if (!match) throw new Error("invalid data URI");
  const mime = match[1] || "application/octet-stream";
  const isBase64 = Boolean(match[2]);
  const data = isBase64 ? match[3] : Buffer.from(decodeURIComponent(match[3]), "utf8").toString("base64");
  return { inlineData: { mimeType: mime, data } };
}

function assertPublicUrl(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("media URL must be http or https");
  const host = url.hostname.toLowerCase();
  const blocked =
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "169.254.169.254";
  if (blocked) throw new Error("media URL points at a private address");
}

function normalizeToolResponse(content) {
  if (content == null) return { result: null };
  if (typeof content === "object") return content;
  const parsed = safeJson(String(content), null);
  if (parsed && typeof parsed === "object") return parsed;
  return { result: String(content) };
}

function mergeConsecutive(contents) {
  const out = [];
  for (const content of contents) {
    const last = out[out.length - 1];
    if (last && last.role === content.role) {
      last.parts.push(...content.parts);
    } else {
      out.push({ role: content.role, parts: content.parts.slice() });
    }
  }
  return out;
}

export function sanitizeSchema(input, depth = 0) {
  if (!input || typeof input !== "object" || depth > 10) return { type: "object", properties: {} };
  const schema = Array.isArray(input) ? input[0] : input;
  const out = {};
  const allowed = [
    "type", "properties", "required", "items", "enum", "format", "description",
    "nullable", "anyOf", "oneOf", "allOf", "minimum", "maximum", "minItems",
    "maxItems", "minLength", "maxLength", "pattern", "additionalProperties",
    "propertyOrdering", "title", "default", "const",
  ];
  for (const key of allowed) {
    if (schema[key] !== undefined) out[key] = schema[key];
  }
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((t) => t !== "null");
    out.type = types[0] || "string";
    if (schema.type.includes("null")) out.nullable = true;
  }
  if (out.properties && typeof out.properties === "object") {
    out.properties = Object.fromEntries(
      Object.entries(out.properties).map(([key, value]) => [key, sanitizeSchema(value, depth + 1)])
    );
  }
  if (out.items) out.items = sanitizeSchema(out.items, depth + 1);
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    if (Array.isArray(out[key])) out[key] = out[key].map((item) => sanitizeSchema(item, depth + 1));
  }
  if (out.type === "object" && !out.properties) out.properties = {};
  if (!out.type && out.properties) out.type = "object";
  return out;
}

export function estimateRequestTokens(body) {
  let total = 0;
  for (const message of body.messages || []) total += estimateTokens(contentToText(message.content));
  for (const tool of body.tools || []) total += estimateTokens(JSON.stringify(tool));
  return total;
}
