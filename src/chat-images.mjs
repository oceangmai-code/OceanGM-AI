/**
 * Detect when a chat turn should also produce an image.
 *
 * A chat request stays a normal text request. When the last user message ask
 * for a picture, Ocean generates it alongside the answer and returns it as a
 * normal image attachment, so every chat surface (Playground, Talk, Muse,
 * Studio and OpenAI-compatible clients) gets the same result.
 */

const IMAGE_NOUN = "(?:images?|pictures?|photos?|photographs?|illustrations?|drawings?|paintings?|artworks?|posters?|logos?|wallpapers?|avatars?|icons?|diagrams?|infographics?)";
const DESCRIPTOR = "(?:(?:quick|simple|detailed|beautiful|stunning|photorealistic|realistic|digital|cinematic|wide|full(?:-screen)?|hd|4k|8k|ultra(?:\\s+hd)?|square|portrait|landscape|vertical|horizontal|new|nice|cool|original|professional|high(?:-|\\s)?quality|[0-9]+(?::[0-9]+)?|two|three|four|2|3|4)\\s+){0,4}";
const CODE_START = /^(?:generator|tool|app|application|script|code|component|button|website|web\s+page|page|function|api|endpoint|prompt|model|snippet|program|tutorial)\b/i;
const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4 };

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
  let eightK = false;
  if (/\b(?:8k|8k\s+uhd|ultra\s*hd|ultra\s+high\s+definition)\b/i.test(prompt)) {
    eightK = true;
    prompt = prompt.replace(/\b(?:8k\s+uhd|8k|ultra\s*hd|ultra\s+high\s+definition)\b/gi, " ");
  }

  let aspect = "1:1";
  const ratio = prompt.match(/\b(?:in\s+)?(16:9|9:16|1:1|4:3|3:4|3:2|2:3)\b/);
  if (ratio) {
    aspect = ratio[1];
    prompt = prompt.replace(ratio[0], " ");
  } else if (/\b(?:in\s+)?(?:landscape\s+(?:format|orientation)|widescreen)\b/i.test(prompt)) {
    aspect = "16:9";
    prompt = prompt.replace(/\b(?:in\s+)?(?:landscape\s+(?:format|orientation)|widescreen)\b/gi, " ");
  } else if (/\b(?:in\s+)?(?:portrait\s+(?:format|orientation)|vertical\s+format)\b/i.test(prompt)) {
    aspect = "9:16";
    prompt = prompt.replace(/\b(?:in\s+)?(?:portrait\s+(?:format|orientation)|vertical\s+format)\b/gi, " ");
  } else if (/\b(?:in\s+)?(?:square\s+(?:format|image|aspect))\b/i.test(prompt)) {
    aspect = "1:1";
    prompt = prompt.replace(/\b(?:in\s+)?(?:square\s+(?:format|image|aspect))\b/gi, " ");
  }

  let count = 1;
  const countMatch = prompt.match(/\b(2|3|4|two|three|four)\s+(?:images|pictures|photos|illustrations|drawings)\b/i);
  if (countMatch) {
    const token = countMatch[1].toLowerCase();
    count = COUNT_WORDS[token] || Number(token) || 1;
    prompt = prompt.replace(countMatch[0], " ");
  }

  prompt = cleanPrompt(prompt).replace(/\s+(?:in\s+)?(?:the\s+)?(?:style\s+of\s+)?$/i, "").trim();
  return { prompt, aspect, eightK, count };
}

/**
 * @param {string} input last user message
 * @param {{force?: boolean|object|null}} options
 * @returns {{prompt:string, aspect:string, eightK:boolean, count:number, explicit:boolean}|null}
 */
export function detectImageRequest(input, options = {}) {
  const force = options.force;
  if (force === false) return null;
  const raw = String(input ?? "").trim();
  if (force && typeof force === "object") {
    const prompt = parseOptions(cleanPrompt(force.prompt || raw));
    if (!prompt.prompt) return null;
    return {
      ...prompt,
      aspect: force.aspect || force.aspect_ratio || prompt.aspect,
      eightK: force.eightK === true || force.size === "8k" || force.quality === "8k" || prompt.eightK,
      count: Math.max(1, Math.min(4, Number(force.n) || prompt.count || 1)),
      explicit: true,
    };
  }
  if (!raw || raw.length > 8000) return null;
  // A message that is a code block is a code request, not an image request.
  if (/^```/.test(raw) && force !== true) return null;

  let text = raw
    .replace(/^(?:ocean|friday)[,:]?\s+/i, "")
    .replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:also\s+)?/i, "")
    .trim();

  const explicit = /^\/(?:image|img|draw|picture|pic)\b[\s:,-]*(.+)$/is.exec(text);
  if (explicit) {
    const parsed = parseOptions(cleanPrompt(explicit[1]));
    if (!parsed.prompt) return null;
    return { ...parsed, explicit: true };
  }

  const patterns = [
    new RegExp(`^(?:generate|create|make|draw|paint|sketch|render|illustrate|design|produce)\\s+(?:me\\s+)?(?:(?:a|an|the|some)\\s+)?${DESCRIPTOR}${IMAGE_NOUN}\\b\\s*(?:(?:of|showing|depicting|with|for)\\s+)?[:,-]?\\s*([\\s\\S]+)$`, "i"),
    new RegExp(`^(?:show|give|send)(?:\\s+me)?\\s+(?:(?:a|an|the|some)\\s+)?${IMAGE_NOUN}\\b\\s*(?:(?:of|showing|depicting|with)\\s+)?[:,-]?\\s*([\\s\\S]+)$`, "i"),
    new RegExp(`^(?:a|an)\\s+${IMAGE_NOUN}\\s+of\\s+([\\s\\S]+)$`, "i"),
    /^(?:draw|paint|sketch|illustrate)\s+(?:me\s+)?([\s\S]+)$/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const parsed = parseOptions(cleanPrompt(match[1]));
    if (!parsed.prompt) continue;
    // "Generate an image generator in Python" is a code request, not a picture.
    if (CODE_START.test(parsed.prompt)) continue;
    const fullCount = match[0].match(/\b(2|3|4|two|three|four)\s+(?:images?|pictures?|photos?|illustrations?|drawings?)\b/i);
    if (fullCount) {
      const token = fullCount[1].toLowerCase();
      parsed.count = COUNT_WORDS[token] || Number(token) || 1;
    }
    return { ...parsed, explicit: false };
  }

  if (force === true) {
    const parsed = parseOptions(cleanPrompt(raw));
    return parsed.prompt ? { ...parsed, explicit: true } : null;
  }
  return null;
}

export function imageMarkdown(items, alt = "Generated image") {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && item.url)
    .map((item) => "![" + alt + "](" + item.url + ")")
    .join("\n\n");
}
