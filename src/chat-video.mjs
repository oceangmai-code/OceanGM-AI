/**
 * Detect when a chat turn should also render a short video.
 *
 * Mirrors chat-images.mjs: a chat request stays a normal text request. When
 * the last user message asks for a clip, Ocean starts a video job alongside
 * the answer and attaches the finished video to the reply.
 */

const VIDEO_NOUN = "(?:videos?|clips?|animations?|motion\\s+clips?|film\\s+clips?|reels?|shorts?)";
const DESCRIPTOR = "(?:(?:quick|short|simple|cinematic|slow(?:-|\\s)?motion|looping|detailed|beautiful|stunning|drone|aerial|wide|vertical|horizontal|square|new|nice|cool|hd|4k|8k|ultra(?:\\s+hd)?|[0-9]+(?::[0-9]+)?|[0-9]+\\s*(?:s|sec|secs|seconds?))\\s+){0,4}";
const CODE_START = /^(?:generator|tool|app|application|script|code|component|button|website|web\s+page|page|function|api|endpoint|prompt|model|snippet|program|tutorial|player)\b/i;

function cleanPrompt(value) {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/^[\s:,-]+/, "")
    .replace(/^of\s+/i, "")
    .replace(/^(?:showing|depicting|with)\s+/i, "")
    .replace(/\s+/g, " ")
    .replace(/[\s.,;:!?]+$/, "")
    .trim()
    .slice(0, 1500);
}

function parseOptions(rawPrompt) {
  let prompt = rawPrompt;
  let resolution = "720p";
  const resMatch = prompt.match(/\b(8k|4k|1080p|720p)\b/i);
  if (resMatch) {
    resolution = resMatch[1].toLowerCase();
    prompt = prompt.replace(resMatch[0], " ");
  }

  let aspect = "16:9";
  const ratio = prompt.match(/\b(?:in\s+)?(16:9|9:16|1:1|4:3|3:4|3:2|2:3)\b/);
  if (ratio) {
    aspect = ratio[1];
    prompt = prompt.replace(ratio[0], " ");
  } else if (/\b(?:in\s+)?(?:portrait\s+(?:format|orientation)|vertical\s+(?:format|video))\b/i.test(prompt)) {
    aspect = "9:16";
    prompt = prompt.replace(/\b(?:in\s+)?(?:portrait\s+(?:format|orientation)|vertical\s+(?:format|video))\b/gi, " ");
  } else if (/\b(?:in\s+)?(?:landscape\s+(?:format|orientation)|widescreen)\b/i.test(prompt)) {
    aspect = "16:9";
    prompt = prompt.replace(/\b(?:in\s+)?(?:landscape\s+(?:format|orientation)|widescreen)\b/gi, " ");
  } else if (/\b(?:in\s+)?(?:square\s+(?:format|video|aspect))\b/i.test(prompt)) {
    aspect = "1:1";
    prompt = prompt.replace(/\b(?:in\s+)?(?:square\s+(?:format|video|aspect))\b/gi, " ");
  }

  prompt = cleanPrompt(prompt).replace(/\s+(?:in\s+)?(?:the\s+)?(?:style\s+of\s+)?$/i, "").trim();
  return { prompt, aspect, resolution };
}

/**
 * @param {string} input last user message
 * @param {{force?: boolean|object|null}} options
 */
export function detectVideoRequest(input, options = {}) {
  const force = options.force;
  if (force === false) return null;
  const raw = String(input ?? "").trim();
  if (force && typeof force === "object") {
    const prompt = parseOptions(cleanPrompt(force.prompt || raw));
    if (!prompt.prompt) return null;
    return {
      ...prompt,
      aspect: force.aspect || force.aspect_ratio || prompt.aspect,
      resolution: String(force.resolution || prompt.resolution).toLowerCase(),
      explicit: true,
    };
  }
  if (!raw || raw.length > 8000) return null;
  if (/^```/.test(raw) && force !== true) return null;

  let text = raw
    .replace(/^(?:ocean|friday)[,:]?\s+/i, "")
    .replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:also\s+)?/i, "")
    .trim();

  const explicit = /^\/(?:video|vid|clip|animate)\b[\s:,-]*(.+)$/is.exec(text);
  if (explicit) {
    const parsed = parseOptions(cleanPrompt(explicit[1]));
    if (!parsed.prompt) return null;
    return { ...parsed, explicit: true };
  }

  const patterns = [
    new RegExp(`^(?:generate|create|make|render|produce|shoot|film)\\s+(?:me\\s+)?(?:(?:a|an|the|some)\\s+)?${DESCRIPTOR}${VIDEO_NOUN}\\b\\s*(?:(?:of|showing|depicting|with|for)\\s+)?[:,-]?\\s*([\\s\\S]+)$`, "i"),
    new RegExp(`^(?:show|give|send)(?:\\s+me)?\\s+(?:(?:a|an|the|some)\\s+)?${VIDEO_NOUN}\\b\\s*(?:(?:of|showing|depicting|with)\\s+)?[:,-]?\\s*([\\s\\S]+)$`, "i"),
    new RegExp(`^(?:a|an)\\s+${VIDEO_NOUN}\\s+of\\s+([\\s\\S]+)$`, "i"),
    /^(?:animate|motion[- ]?render)\s+(?:me\s+)?([\s\S]+)$/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const parsed = parseOptions(cleanPrompt(match[1]));
    if (!parsed.prompt) continue;
    // "Make a video player in JavaScript" is code, not a clip.
    if (CODE_START.test(parsed.prompt)) continue;
    return { ...parsed, explicit: false };
  }

  if (force === true) {
    const parsed = parseOptions(cleanPrompt(raw));
    return parsed.prompt ? { ...parsed, explicit: true } : null;
  }
  return null;
}

/** Markdown that every chat renderer turns into an inline video player. */
export function videoMarkdown(items, alt = "Ocean video") {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && item.url)
    .map((item) => "![video](" + item.url + ")")
    .join("\n\n");
}
