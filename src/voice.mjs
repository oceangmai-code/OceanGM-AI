import { UpstreamError } from "./providers/errors.mjs";
import { isAbortError, timeoutSignal } from "./util.mjs";

/**
 * Voice Studio for OCEAN AI.
 *
 * The voice catalog (30 neural voices with character notes), the presets, the
 * prosody compiler that turns slider tweaks into a performance direction for
 * the speech model, a zero-dependency WAV "humanizer" (high-pass, warmth and
 * presence shelves, gentle compression, peak normalise, fades), crisp-audio
 * transcription and an optional ElevenLabs engine for the most lifelike tier.
 */

const GENDERS = { f: "female", m: "male" };

export const VOICE_PROFILES = [
  { id: "Kore", gender: "f", tags: ["warm", "firm", "grounded"], description: "Warm and firm. The default Ocean voice: calm authority with a human softness." },
  { id: "Puck", gender: "m", tags: ["upbeat", "playful"], description: "Bright and upbeat, quick to smile." },
  { id: "Charon", gender: "m", tags: ["deep", "informative"], description: "Low, measured and informative. The J.A.R.V.I.S. register." },
  { id: "Fenrir", gender: "m", tags: ["energetic", "excited"], description: "Energetic and forward-driving." },
  { id: "Aoede", gender: "f", tags: ["breezy", "light"], description: "Breezy and light, easy on the ear." },
  { id: "Leda", gender: "f", tags: ["youthful", "bright"], description: "Youthful and bright, conversational." },
  { id: "Orus", gender: "m", tags: ["firm", "clear"], description: "Firm and clear, built for instructions." },
  { id: "Zephyr", gender: "f", tags: ["bright", "airy"], description: "Bright and airy with an easy lift." },
  { id: "Callirrhoe", gender: "f", tags: ["easy-going", "relaxed"], description: "Easy-going and unhurried." },
  { id: "Autonoe", gender: "f", tags: ["bright", "open"], description: "Bright and open, news-desk clarity." },
  { id: "Enceladus", gender: "m", tags: ["breathy", "intimate"], description: "Breathy and close-mic." },
  { id: "Iapetus", gender: "m", tags: ["clear", "even"], description: "Clear and even, neutral narrator." },
  { id: "Umbriel", gender: "m", tags: ["easy-going", "casual"], description: "Easy-going and conversational." },
  { id: "Algieba", gender: "m", tags: ["smooth", "warm"], description: "Smooth, warm and unhurried." },
  { id: "Despina", gender: "f", tags: ["smooth", "poised"], description: "Smooth and poised, broadcast-ready." },
  { id: "Erinome", gender: "f", tags: ["clear", "crisp"], description: "Clear and crisp, every consonant present." },
  { id: "Algenib", gender: "m", tags: ["gravelly", "character"], description: "Gravelly and textured, a storyteller's edge." },
  { id: "Rasalgethi", gender: "m", tags: ["informative", "steady"], description: "Informative and steady, documentary tone." },
  { id: "Laomedeia", gender: "f", tags: ["upbeat", "lively"], description: "Upbeat and lively, a smile in the voice." },
  { id: "Achernar", gender: "f", tags: ["soft", "gentle"], description: "Soft and gentle, late-night radio." },
  { id: "Alnilam", gender: "m", tags: ["firm", "assured"], description: "Firm and assured, leading-man weight." },
  { id: "Schedar", gender: "m", tags: ["even", "measured"], description: "Even and measured, perfect for long reads." },
  { id: "Gacrux", gender: "f", tags: ["mature", "wry"], description: "Mature and wry, a knowing half-smile." },
  { id: "Pulcherrima", gender: "f", tags: ["forward", "bright"], description: "Forward and bright, drives the point home." },
  { id: "Achird", gender: "m", tags: ["friendly", "approachable"], description: "Friendly and approachable, next-door warmth." },
  { id: "Zubenelgenubi", gender: "m", tags: ["casual", "relaxed"], description: "Casual and relaxed, like a friend on the phone." },
  { id: "Vindemiatrix", gender: "f", tags: ["gentle", "kind"], description: "Gentle and kind, soothing delivery." },
  { id: "Sadachbia", gender: "m", tags: ["lively", "quick"], description: "Lively and quick, punchy timing." },
  { id: "Sadaltager", gender: "m", tags: ["knowledgeable", "thoughtful"], description: "Knowledgeable and thoughtful, professor energy." },
  { id: "Sulafat", gender: "f", tags: ["warm", "smooth"], description: "Warm and smooth, the all-rounder." },
];

export const VOICES_FULL = VOICE_PROFILES.map((voice) => ({
  ...voice,
  engine: "gemini",
  label: voice.id + " (" + GENDERS[voice.gender] + ")",
}));

export const EMOTIONS = [
  { id: "warm", label: "Warm", phrase: "warm and genuinely glad to be talking" },
  { id: "calm", label: "Calm", phrase: "calm, steady and unhurried" },
  { id: "confident", label: "Confident", phrase: "confident and in control, never smug" },
  { id: "cheerful", label: "Cheerful", phrase: "cheerful with a real smile in the voice" },
  { id: "playful", label: "Playful", phrase: "playful and lightly teasing" },
  { id: "sultry", label: "Sultry", phrase: "low, sultry and close to the microphone" },
  { id: "empathetic", label: "Empathetic", phrase: "empathetic, patient and reassuring" },
  { id: "serious", label: "Serious", phrase: "serious, focused and precise" },
  { id: "excited", label: "Excited", phrase: "excited and infectious, a little breathless" },
  { id: "deadpan", label: "Deadpan", phrase: "dry, deadpan and understated" },
];

export const ACCENTS = [
  { id: "neutral", label: "Neutral", phrase: "" },
  { id: "irish", label: "Irish", phrase: "a soft, natural Irish lilt, subtle rather than performed" },
  { id: "british", label: "British (RP)", phrase: "a clean modern British English accent" },
  { id: "london", label: "London", phrase: "a relaxed London English accent" },
  { id: "american", label: "American", phrase: "a natural General American accent" },
  { id: "australian", label: "Australian", phrase: "a light Australian accent" },
  { id: "scottish", label: "Scottish", phrase: "a gentle Scottish accent" },
  { id: "indian", label: "Indian English", phrase: "a clear urban Indian English accent" },
  { id: "french", label: "French-inflected", phrase: "a faint French inflection under fluent English" },
];

export const VOICE_CONTROLS = [
  { id: "pace", label: "Pace", min: 0.75, max: 1.35, step: 0.01, default: 1.0, unit: "x" },
  { id: "pitch", label: "Pitch", min: -6, max: 6, step: 0.5, default: 0, unit: "semitones" },
  { id: "warmth", label: "Warmth", min: -100, max: 100, step: 1, default: 20, unit: "%" },
  { id: "presence", label: "Presence", min: -100, max: 100, step: 1, default: 15, unit: "%" },
  { id: "breathiness", label: "Breathiness", min: 0, max: 100, step: 1, default: 25, unit: "%" },
  { id: "energy", label: "Energy", min: 0, max: 100, step: 1, default: 55, unit: "%" },
  { id: "articulation", label: "Articulation", min: 0, max: 100, step: 1, default: 60, unit: "%" },
];

const CONTROL_BOUNDS = Object.fromEntries(VOICE_CONTROLS.map((control) => [control.id, control]));

/** Named voice characters. Each bundle sets voice + sliders + style seed. */
export const VOICE_PRESETS = [
  {
    id: "friday", name: "F.R.I.D.A.Y.", tagline: "Warm, quick, quietly funny.",
    voice: "Kore", emotion: "warm", accent: "irish", pace: 1.04, pitch: 0.5, warmth: 35, presence: 25, breathiness: 25, energy: 60, articulation: 65,
    style: "You are a trusted colleague who has known him for years: quick, unshockable, with a dry half-smile.",
  },
  {
    id: "jarvis", name: "J.A.R.V.I.S.", tagline: "Lower, calmer, butler-precise.",
    voice: "Charon", emotion: "confident", accent: "british", pace: 0.95, pitch: -1.5, warmth: 20, presence: 15, breathiness: 10, energy: 40, articulation: 80,
    style: "Impeccably composed, lightly wry, every word placed with care. Never rushed.",
  },
  {
    id: "natural", name: "Natural", tagline: "Balanced everyday Ocean.",
    voice: "Kore", emotion: "warm", accent: "neutral", pace: 1.0, pitch: 0, warmth: 20, presence: 15, breathiness: 25, energy: 55, articulation: 60,
    style: "Speak as naturally as a person on a good phone line: small breaths, tiny pauses, real emphasis.",
  },
  {
    id: "nova", name: "Nova", tagline: "Crisp studio podcast host.",
    voice: "Despina", emotion: "cheerful", accent: "american", pace: 1.03, pitch: 0.5, warmth: 10, presence: 40, breathiness: 20, energy: 65, articulation: 80,
    style: "A polished podcast host: bright, close-mic and engaging, with clean punchy sentence endings.",
  },
  {
    id: "whisper", name: "Whisper", tagline: "Late-night, soft and close.",
    voice: "Achernar", emotion: "sultry", accent: "neutral", pace: 0.9, pitch: -0.5, warmth: 45, presence: 0, breathiness: 75, energy: 30, articulation: 50,
    style: "Almost a whisper, right beside his ear. Slow, humid and intimate, with real audible breaths.",
  },
  {
    id: "narrator", name: "Narrator", tagline: "Audiobook calm with weight.",
    voice: "Alnilam", emotion: "calm", accent: "british", pace: 0.94, pitch: -1, warmth: 35, presence: 10, breathiness: 15, energy: 45, articulation: 75,
    style: "An audiobook narrator: unhurried, resonant, letting sentences land before moving on.",
  },
  {
    id: "newsroom", name: "Newsroom", tagline: "Anchor-clear, zero filler.",
    voice: "Autonoe", emotion: "serious", accent: "american", pace: 1.06, pitch: 0, warmth: 5, presence: 35, breathiness: 5, energy: 65, articulation: 90,
    style: "A network news anchor: authoritative, crisp and perfectly paced, no vocal fry.",
  },
];

/** ElevenLabs premade voices. Only offered when ELEVENLABS_API_KEY is set. */
export const ELEVEN_VOICES = [
  { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel", gender: "f", description: "Calm, collected, natural." },
  { id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah", gender: "f", description: "Soft, confident, mature." },
  { id: "cgSgspJ2msm6clMCkdW9", name: "Jessica", gender: "f", description: "Expressive, young, bright." },
  { id: "FGY2WhTYpPnrIDTdsKH5", name: "Laura", gender: "f", description: "Enthusiastic, quirky warmth." },
  { id: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice", gender: "f", description: "Clear, engaging, British." },
  { id: "pFZP5JQG7iQjIQuC4Bku", name: "Lily", gender: "f", description: "Velvety, sultry, British." },
  { id: "XrExE9yKIg1WjnnlVkGX", name: "Matilda", gender: "f", description: "Warm, wholesome, American." },
  { id: "TX3LPaxmHKxFdv7VOQHJ", name: "Liam", gender: "m", description: "Articulate, confident." },
  { id: "nPczCjzI2devNBz1zQrb", name: "Brian", gender: "m", description: "Deep, comforting." },
  { id: "JBFqnCBsd6RMkjVDRZzb", name: "George", gender: "m", description: "Warm, gravelly, British." },
  { id: "onwK4e9ZLuTAKqWW03F9", name: "Daniel", gender: "m", description: "Steady, news-anchor crisp." },
];

export function voiceProfile(name) {
  const key = String(name || "").trim().toLowerCase();
  return VOICE_PROFILES.find((voice) => voice.id.toLowerCase() === key) || null;
}

export function voicePreset(id) {
  const key = String(id || "").trim().toLowerCase();
  return VOICE_PRESETS.find((preset) => preset.id === key) || null;
}

export function emotionById(id) {
  const key = String(id || "").trim().toLowerCase();
  return EMOTIONS.find((item) => item.id === key) || null;
}

export function accentById(id) {
  const key = String(id || "").trim().toLowerCase();
  return ACCENTS.find((item) => item.id === key) || null;
}

function clampNumber(value, bounds, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, n));
}

/** Resolve preset defaults + explicit request fields into normalised params. */
export function voiceParams(body = {}) {
  const preset = voicePreset(body.preset);
  const base = preset || {
    voice: "Kore", emotion: "warm", accent: "neutral", pace: 1.0, pitch: 0,
    warmth: 20, presence: 15, breathiness: 25, energy: 55, articulation: 60,
  };
  const pick = (key) => (body[key] !== undefined && body[key] !== null && body[key] !== "" ? body[key] : base[key]);
  const params = {
    pace: clampNumber(pick("pace"), CONTROL_BOUNDS.pace, base.pace),
    pitch: clampNumber(pick("pitch"), CONTROL_BOUNDS.pitch, base.pitch),
    warmth: clampNumber(pick("warmth"), CONTROL_BOUNDS.warmth, base.warmth),
    presence: clampNumber(pick("presence"), CONTROL_BOUNDS.presence, base.presence),
    breathiness: clampNumber(pick("breathiness"), CONTROL_BOUNDS.breathiness, base.breathiness),
    energy: clampNumber(pick("energy"), CONTROL_BOUNDS.energy, base.energy),
    articulation: clampNumber(pick("articulation"), CONTROL_BOUNDS.articulation, base.articulation),
  };
  const emotion = emotionById(pick("emotion")) || emotionById("warm");
  const accent = accentById(pick("accent")) || accentById("neutral");
  const pauses = ["tight", "natural", "dramatic"].includes(String(body.pauses || "").toLowerCase())
    ? String(body.pauses).toLowerCase()
    : "natural";
  return {
    preset: preset ? preset.id : null,
    voice: body.voice && voiceProfile(body.voice) ? voiceProfile(body.voice).id : (preset?.voice || "Kore"),
    emotion: emotion.id,
    accent: accent.id,
    pauses,
    style: String(body.style || body.instructions || preset?.style || "").trim().slice(0, 400),
    params,
    custom: String(body.custom || "").trim().slice(0, 240),
  };
}

function signedPercent(value, max = 30) {
  const pct = Math.round((value - 50) / 50 * max);
  return pct;
}

/**
 * Compile the structured tweaks into a performance direction the TTS model can
 * actually act on. Human performers need adjectives and pacing, not numbers.
 */
export function compileVoiceStyle(body = {}) {
  const resolved = voiceParams(body);
  const { params } = resolved;
  const emotion = emotionById(resolved.emotion);
  const accent = accentById(resolved.accent);
  const parts = [];

  const paceDelta = Math.round((params.pace - 1) * 100);
  const pacePhrase = paceDelta <= -12 ? "noticeably slower than neutral, with room to breathe"
    : paceDelta <= -4 ? "a touch slower than neutral, relaxed"
      : paceDelta >= 12 ? "noticeably quicker and more animated"
        : paceDelta >= 4 ? "a touch quicker than neutral, lively"
          : "a natural conversational pace";
  parts.push("Delivery: " + (emotion?.phrase || "warm and natural") + ". " + (accent?.phrase ? "Accent: " + accent.phrase + ". " : "") + "Pace: " + pacePhrase + ".");

  const pitchWord = params.pitch <= -3 ? "noticeably lower and chestier"
    : params.pitch < -0.5 ? "slightly lower"
      : params.pitch >= 3 ? "noticeably higher and brighter"
        : params.pitch > 0.5 ? "slightly higher and brighter"
          : "at a natural middle pitch";
  parts.push("Pitch: " + pitchWord + ".");

  const breath = params.breathiness >= 70 ? "very soft and close-mic, with clearly audible natural breaths"
    : params.breathiness >= 45 ? "soft and airy, with audible breaths between phrases"
      : params.breathiness >= 20 ? "natural breath support, a little air in the tone"
        : "clean and full-voiced, with minimal breath noise";
  const energy = params.energy <= 30 ? "low-key and intimate"
    : params.energy >= 75 ? "high-energy and driving"
      : params.energy >= 55 ? "engaged and animated"
        : "relaxed and even";
  parts.push("Breath: " + breath + ". Energy: " + energy + ".");

  const articulation = params.articulation >= 80 ? "crisp consonants and exact word endings"
    : params.articulation <= 30 ? "loose, casual consonants that blend words like speech"
      : "clear, natural articulation";
  const pause = resolved.pauses === "tight" ? "keep pauses short so the thought never stalls"
    : resolved.pauses === "dramatic" ? "use deliberate pauses before key words, like a stage actor"
      : "use natural micro-pauses at commas and a breath between ideas";
  parts.push("Articulation: " + articulation + ". Pauses: " + pause + ".");

  parts.push("Make it sound like a real person talking: subtle pitch movement, varied rhythm, tiny imperfections. Never robotic, never sing-song, never an announcer unless the emotion says so.");

  if (resolved.style) parts.push("Character: " + resolved.style);
  if (resolved.custom) parts.push("Extra direction: " + resolved.custom);

  return {
    ...resolved,
    character: resolved.style,
    style: parts.join(" ").slice(0, 1200),
  };
}

/* ---------------- WAV humanizer ---------------- */

function dbToGain(db) {
  return Math.pow(10, db / 20);
}

/**
 * Parse a PCM WAV. Returns null when the file is not 16-bit PCM (so callers
 * can pass the buffer through untouched).
 */
export function parseWav(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44) return null;
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") return null;
  let offset = 12;
  let fmt = null;
  let data = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt " && size >= 16) {
      fmt = {
        format: buffer.readUInt16LE(start),
        channels: buffer.readUInt16LE(start + 2),
        sampleRate: buffer.readUInt32LE(start + 4),
        bits: buffer.readUInt16LE(start + 14),
      };
    } else if (id === "data") {
      data = { start, size: Math.min(size, buffer.length - start) };
      break;
    }
    offset = start + size + (size % 2);
  }
  if (!fmt || !data || fmt.format !== 1 || fmt.bits !== 16) return null;
  if (!fmt.channels || !fmt.sampleRate) return null;
  return { fmt, data };
}

/** Peak level in dBFS for a PCM16 buffer. */
export function wavPeakDb(buffer) {
  const parsed = parseWav(buffer);
  if (!parsed) return null;
  let peak = 0;
  for (let i = parsed.data.start; i + 1 < parsed.data.start + parsed.data.size; i += 2) {
    const v = Math.abs(buffer.readInt16LE(i));
    if (v > peak) peak = v;
  }
  return peak ? 20 * Math.log10(peak / 32768) : -120;
}

/**
 * Humanize speech: high-pass rumble, warmth shelf, presence shelf, gentle
 * soft-knee compression, peak normalise to -1 dBFS and short edge fades.
 * Deterministic and dependency-free; returns the original buffer unchanged if
 * it is not a 16-bit PCM WAV.
 */
export function humanizeWav(buffer, options = {}) {
  const parsed = parseWav(buffer);
  if (!parsed) return buffer;
  const { fmt, data } = parsed;
  const channels = fmt.channels;
  const frames = Math.floor(data.size / (2 * channels));
  if (frames < 32) return buffer;

  const rate = fmt.sampleRate;
  const warmthDb = Math.max(-6, Math.min(6, Number(options.warmth ?? 20) / 100 * 4.5));
  const presenceDb = Math.max(-6, Math.min(6, Number(options.presence ?? 15) / 100 * 4.5));
  const normalize = options.normalize !== false;
  const compress = options.compress !== false;

  const hpA = 1 / (1 + (2 * Math.PI * 70) / rate);
  const warmA = 1 - Math.exp(-2 * Math.PI * 180 / rate);
  const presA = 1 - Math.exp(-2 * Math.PI * 3200 / rate);
  const warmGain = dbToGain(warmthDb) - 1;
  const presGain = dbToGain(presenceDb) - 1;

  const out = Buffer.alloc(data.size);
  // Compressor state (shared envelope across channels).
  let env = 0;
  const threshold = 0.25; // about -12 dBFS full scale
  const ratio = 2.2;
  const attack = Math.exp(-1 / (0.008 * rate));
  const release = Math.exp(-1 / (0.12 * rate));
  const state = new Float64Array(channels * 4); // hpX, hpY, warmLp, presLp per channel

  for (let f = 0; f < frames; f++) {
    let framePeak = 0;
    const floor = Math.floor(frames * 0.004);
    const ceiling = Math.floor(frames * 0.992);
    const fade = f < floor ? f / floor : f > ceiling ? (frames - 1 - f) / (frames - ceiling) : 1;
    for (let c = 0; c < channels; c++) {
      const idx = data.start + (f * channels + c) * 2;
      let x = buffer.readInt16LE(idx) / 32768;
      const s = c * 4;
      // High-pass (rumble).
      const y = hpA * (state[s + 1] + x - state[s]);
      state[s] = x;
      state[s + 1] = y;
      x = y;
      // Warmth low shelf.
      state[s + 2] += warmA * (x - state[s + 2]);
      x = x + warmGain * state[s + 2];
      // Presence high shelf.
      state[s + 3] += presA * (x - state[s + 3]);
      x = x + presGain * (x - state[s + 3]);
      // Soft-knee compressor envelope.
      const level = Math.abs(x);
      env = level > env ? attack * env + (1 - attack) * level : release * env + (1 - release) * level;
      if (compress && env > threshold) {
        const over = env - threshold;
        const reduced = threshold + over / ratio;
        const gain = reduced / env;
        x *= gain;
      }
      x *= fade;
      const clipped = Math.max(-1, Math.min(1, x));
      out.writeInt16LE(Math.round(clipped * 32767), (f * channels + c) * 2);
      if (Math.abs(clipped) > framePeak) framePeak = Math.abs(clipped);
    }
  }

  // Peak normalise to -1 dBFS.
  if (normalize) {
    let peak = 0;
    for (let i = 0; i + 1 < out.length; i += 2) {
      const v = Math.abs(out.readInt16LE(i));
      if (v > peak) peak = v;
    }
    if (peak > 64) {
      const target = 0.891; // -1 dBFS
      const gain = target / (peak / 32768);
      if (Math.abs(gain - 1) > 0.005) {
        for (let i = 0; i + 1 < out.length; i += 2) {
          const v = Math.max(-32768, Math.min(32767, Math.round(out.readInt16LE(i) * gain)));
          out.writeInt16LE(v, i);
        }
      }
    }
  }

  out.copy(buffer, data.start);
  return buffer;
}

/* ---------------- transcription ---------------- */

export const TRANSCRIBE_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.1-flash-lite"];

export function transcribePrompt({ language = "", hint = "" } = {}) {
  const lines = [
    "You are a precision speech-to-text engine. Transcribe the audio VERBATIM.",
    "Rules:",
    "- Return only the transcript. No preamble, no commentary, no quotation marks around it.",
    "- Use correct punctuation, capitalisation and sentence breaks.",
    "- Keep filler words that were actually spoken (um, uh, like) unless they are pure noise.",
    "- Write numbers and units the way the speaker said them.",
    "- If the audio has no speech (silence, music, noise), return an empty string.",
  ];
  if (language) lines.push("- The speech is in or should be written in: " + String(language).slice(0, 40) + ".");
  if (hint) lines.push("- Context hint (may contain names or jargon): " + String(hint).slice(0, 200));
  return lines.join("\n");
}

/**
 * Transcribe an audio clip with Gemini's native audio understanding.
 * Accepts a Buffer + mime; returns the cleaned transcript.
 */
export async function transcribeAudio({ provider, model, buffer, mime = "audio/wav", language = "", hint = "", signal, timeoutMs = 60000 }) {
  const prompt = transcribePrompt({ language, hint });
  const body = {
    contents: [{
      role: "user",
      parts: [
        { inline_data: { mime_type: mime, data: buffer.toString("base64") } },
        { text: prompt },
      ],
    }],
    generationConfig: { temperature: 0, maxOutputTokens: 2048 },
  };
  let response;
  try {
    response = await fetch(provider.baseUrl + "/models/" + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": provider.apiKey },
      body: JSON.stringify(body),
      signal: timeoutSignal(signal, timeoutMs),
    });
  } catch (error) {
    if (isAbortError(error)) throw new UpstreamError("Transcription timed out.", { status: 504, code: "upstream_timeout", provider: "gemini", retryable: true });
    throw new UpstreamError("Could not reach Gemini for transcription: " + (error.message || "network error"), { status: 502, code: "upstream_unreachable", provider: "gemini", retryable: true });
  }
  const text = await response.text();
  if (!response.ok) {
    throw new UpstreamError("Transcription failed: HTTP " + response.status + " " + text.slice(0, 200), {
      status: response.status === 429 ? 429 : 502,
      code: response.status === 429 ? "provider_quota_exceeded" : "transcription_failed",
      provider: "gemini",
    });
  }
  let payload;
  try { payload = JSON.parse(text); } catch {
    throw new UpstreamError("Gemini returned a body that is not JSON.", { status: 502, code: "upstream_bad_response", provider: "gemini", retryable: true });
  }
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  const transcript = parts.map((part) => part.text || "").join("").trim()
    .replace(/^["“']+|["”']+$/g, "")
    .trim();
  return { text: transcript, usage: payload.usageMetadata || null, model };
}

/* ---------------- ElevenLabs (optional most-realistic tier) ---------------- */

export function elevenLabsKey() {
  return String(process.env.ELEVENLABS_API_KEY || "").trim();
}

export async function elevenSpeech({ apiKey, voiceId, model = "eleven_v3", text, style = "", params = {}, signal, timeoutMs = 120000 }) {
  const wanted = String(voiceId || "").trim();
  let id;
  if (/^[A-Za-z0-9]{10,40}$/.test(wanted)) id = wanted;
  else if (ELEVEN_VOICES.find((v) => v.name.toLowerCase() === wanted.toLowerCase())) id = ELEVEN_VOICES.find((v) => v.name.toLowerCase() === wanted.toLowerCase()).id;
  else {
    // Map the 30 Gemini voice names onto the matching ElevenLabs stable so the
    // same selection works whichever engine is active.
    const idx = VOICE_PROFILES.findIndex((voice) => voice.id.toLowerCase() === wanted.toLowerCase());
    id = ELEVEN_VOICES[(idx >= 0 ? idx : 0) % ELEVEN_VOICES.length].id;
  }
  const stability = Math.max(0.1, Math.min(0.9, 0.5 - (Number(params.energy ?? 55) - 50) / 300 + (Number(params.articulation ?? 60) - 60) / 400));
  const speed = Math.max(0.7, Math.min(1.2, Number(params.pace ?? 1)));
  const body = {
    text: String(text).slice(0, 4000),
    model_id: model,
    voice_settings: {
      stability: Number(stability.toFixed(2)),
      similarity_boost: 0.8,
      style: Math.max(0, Math.min(1, Number(params.breathiness ?? 25) / 100 * 0.5 + 0.25)),
      use_speaker_boost: true,
      speed: Number(speed.toFixed(2)),
    },
  };
  let response;
  try {
    response = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(id) + "?output_format=mp3_44100_128", {
      method: "POST",
      headers: { "content-type": "application/json", "xi-api-key": apiKey },
      body: JSON.stringify(body),
      signal: timeoutSignal(signal, timeoutMs),
    });
  } catch (error) {
    if (isAbortError(error)) throw new UpstreamError("ElevenLabs took too long.", { status: 504, code: "upstream_timeout", provider: "elevenlabs", retryable: true });
    throw new UpstreamError("Could not reach ElevenLabs: " + (error.message || "network error"), { status: 502, code: "upstream_unreachable", provider: "elevenlabs", retryable: true });
  }
  if (!response.ok) {
    const errorText = await response.text();
    throw new UpstreamError("ElevenLabs: HTTP " + response.status + " " + errorText.slice(0, 200), {
      status: response.status === 429 ? 429 : 502,
      code: response.status === 429 ? "provider_quota_exceeded" : "media_generation_failed",
      provider: "elevenlabs",
    });
  }
  return { data: Buffer.from(await response.arrayBuffer()), mime: "audio/mpeg", usage: null };
}

/* ---------------- catalog ---------------- */

export function voiceCatalog({ gemini = false, openai = false } = {}) {
  const eleven = Boolean(elevenLabsKey());
  const engines = [
    { id: "ocean", label: "Ocean Neural (Gemini 3.8 Flash TTS)", available: gemini, realism: "high", note: "30 neural voices, style-directed, server humanizer." },
    { id: "elevenlabs", label: "ElevenLabs v3", available: eleven, realism: "highest", note: "Set ELEVENLABS_API_KEY to enable the most lifelike tier." },
    { id: "openai", label: "OpenAI gpt-4o-mini-tts", available: openai, realism: "high", note: "Set OPENAI_API_KEY to enable." },
  ];
  return {
    object: "ocean.voices",
    data: VOICES_FULL,
    presets: VOICE_PRESETS,
    controls: VOICE_CONTROLS,
    emotions: EMOTIONS.map(({ id, label }) => ({ id, label })),
    accents: ACCENTS.map(({ id, label }) => ({ id, label })),
    engines,
    elevenlabs_voices: eleven ? ELEVEN_VOICES : [],
    defaults: { voice: "Kore", preset: "natural", emotion: "warm", accent: "neutral", pace: 1, pitch: 0, warmth: 20, presence: 15, breathiness: 25, energy: 55, articulation: 60, pauses: "natural", humanize: true },
    endpoints: { speech: "POST /v1/audio/speech", transcribe: "POST /v1/audio/transcriptions" },
    note: "Every field on /v1/audio/speech is optional. Presets set defaults; any explicit field wins. humanize applies a light studio chain to WAV output.",
  };
}
