import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { HttpError } from "./util.mjs";

export const MAX_FILE_BYTES = 150 * 1024 * 1024;
export const MAX_REQUEST_MEDIA_BYTES = 150 * 1024 * 1024;
export const MAX_MEDIA_SECONDS = 600;
const MAX_STORED_FILES = 1000;
const MAX_TEXT_CHARS = 400000;
const MAX_AGE_DAYS = 30;

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/heic", "image/heif", "image/avif"]);
const AUDIO_MIMES = new Set(["audio/wav", "audio/x-wav", "audio/wave", "audio/mpeg", "audio/mp3", "audio/midi", "audio/x-midi", "audio/aiff", "audio/x-aiff", "audio/aac", "audio/ogg", "audio/flac", "audio/x-flac", "audio/webm", "audio/mp4"]);
const VIDEO_MIMES = new Set(["video/mp4", "video/mpeg", "video/quicktime", "video/webm", "video/x-msvideo", "video/x-flv", "video/x-ms-wmv", "video/3gpp", "video/ogg"]);
const OFFICE_MIMES = new Map([
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
]);
const OFFICE_EXTS = new Map([["docx", "docx"], ["pptx", "pptx"], ["xlsx", "xlsx"]]);
const TEXT_EXTS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "xml", "yaml", "yml", "html", "htm",
  "css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rb", "go", "rs", "java", "c", "h", "cpp",
  "hpp", "cs", "php", "sh", "bash", "zsh", "sql", "log", "ini", "toml", "env", "rtf", "srt", "vtt",
]);

const MIME_BY_EXT = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  heic: "image/heic", heif: "image/heif", avif: "image/avif",
  mp3: "audio/mpeg", wav: "audio/wav", mid: "audio/midi", midi: "audio/midi", aiff: "audio/aiff", aif: "audio/aiff", aac: "audio/aac",
  ogg: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", avi: "video/x-msvideo",
  mkv: "video/x-matroska", mpeg: "video/mpeg", mpg: "video/mpeg",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json",
  html: "text/html", xml: "application/xml", yaml: "text/yaml", yml: "text/yaml",
};

export function publicFile(meta) {
  const out = {
    id: meta.id,
    object: "file",
    bytes: meta.bytes,
    created_at: meta.created_at,
    filename: meta.filename,
    purpose: meta.purpose || "assistant",
    mime_type: meta.mime,
    kind: meta.kind,
    status: "processed",
  };
  if (typeof meta.duration_seconds === "number") out.duration_seconds = meta.duration_seconds;
  return out;
}

function wavDuration(buffer) {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") return null;
  let byteRate = 0;
  let dataBytes = 0;
  let pointer = 12;
  while (pointer + 8 <= buffer.length) {
    const id = buffer.toString("ascii", pointer, pointer + 4);
    const size = buffer.readUInt32LE(pointer + 4);
    const body = pointer + 8;
    if (id === "fmt " && body + 12 <= buffer.length) byteRate = buffer.readUInt32LE(body + 8);
    if (id === "data") {
      dataBytes = Math.min(size, buffer.length - body);
      break;
    }
    pointer = body + size + (size % 2);
  }
  if (!byteRate || !dataBytes) return null;
  return dataBytes / byteRate;
}

function mp4Duration(buffer) {
  const marker = buffer.indexOf("mvhd", 0, "latin1");
  if (marker < 0) return null;
  const start = marker + 4;
  if (start + 20 > buffer.length) return null;
  const version = buffer.readUInt8(start);
  const timescale = version === 1 ? buffer.readUInt32BE(start + 20) : buffer.readUInt32BE(start + 12);
  const duration = version === 1 ? Number(buffer.readBigUInt64BE(start + 24)) : buffer.readUInt32BE(start + 16);
  if (!timescale || !Number.isFinite(duration) || duration <= 0) return null;
  return duration / timescale;
}

function ffprobeDuration(buffer, mime) {
  return new Promise((resolve) => {
    const temp = path.join(os.tmpdir(), "ocean-probe-" + crypto.randomBytes(6).toString("hex"));
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fsp.rm(temp, { force: true }).catch(() => {});
      resolve(value);
    };
    let timer;
    try {
      fs.writeFileSync(temp, buffer, { mode: 0o600 });
    } catch {
      resolve(null);
      return;
    }
    const child = spawn("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      temp,
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch {}
      finish(null);
    }, 15000);
    child.stdout.on("data", (chunk) => { if (stdout.length < 200) stdout += chunk.toString("utf8"); });
    child.on("error", () => finish(null));
    child.on("close", () => {
      const seconds = Number.parseFloat(stdout.trim());
      finish(Number.isFinite(seconds) && seconds > 0 ? seconds : null);
    });
  });
}

/**
 * Measure an audio or video clip. Fast header readers cover WAV and MP4/MOV;
 * everything else goes through ffprobe, which is installed in the container.
 */
export async function probeMediaDuration(buffer, mime) {
  const type = String(mime || "").toLowerCase();
  if (type.includes("wav")) {
    const value = wavDuration(buffer);
    if (value != null) return value;
  }
  if (type.startsWith("video/mp4") || type.startsWith("video/quicktime")) {
    const value = mp4Duration(buffer);
    if (value != null) return value;
  }
  return ffprobeDuration(buffer, type);
}

function formatDuration(seconds) {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return minutes + ":" + String(rest).padStart(2, "0");
}

export function guessMime(filename, provided) {
  const clean = String(provided || "").split(";")[0].trim().toLowerCase();
  if (clean && clean !== "application/octet-stream") return clean;
  const ext = extensionOf(filename);
  return MIME_BY_EXT[ext] || clean || "application/octet-stream";
}

function extensionOf(filename) {
  const match = /\.([a-z0-9]+)$/i.exec(String(filename || ""));
  return match ? match[1].toLowerCase() : "";
}

function cleanFilename(input) {
  let name = String(input || "upload").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  if (!name || name === "." || name === "..") name = "upload";
  return name.slice(0, 120);
}

function looksLikeText(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  if (sample.includes(0)) return false;
  const text = sample.toString("utf8");
  const bad = (text.match(/\uFFFD/g) || []).length;
  return bad / Math.max(1, text.length) < 0.01;
}

function classify(buffer, mime, filename) {
  const type = String(mime || "").toLowerCase();
  if (type === "application/pdf" || extensionOf(filename) === "pdf") return { kind: "pdf", mime: "application/pdf" };
  if (IMAGE_MIMES.has(type)) return { kind: "image", mime: type === "image/jpg" ? "image/jpeg" : type };
  if (AUDIO_MIMES.has(type)) return { kind: "audio", mime: type === "audio/x-wav" || type === "audio/wave" ? "audio/wav" : type };
  if (VIDEO_MIMES.has(type)) return { kind: "video", mime: type };
  const ext = extensionOf(filename);
  const office = OFFICE_MIMES.get(type) || OFFICE_EXTS.get(ext);
  if (office) return { kind: "office", mime: OFFICE_MIMES.has(type) ? type : guessMime(filename, ""), office };
  if (type.startsWith("text/") || type === "application/json" || type === "application/xml" || type === "application/x-yaml") {
    return { kind: "text", mime: type.startsWith("text/") ? type : "text/plain" };
  }
  if (TEXT_EXTS.has(ext)) return { kind: "text", mime: "text/plain" };
  if (looksLikeText(buffer)) return { kind: "text", mime: "text/plain" };
  return null;
}

function audioFormat(mime) {
  const type = String(mime || "").toLowerCase();
  if (type.includes("wav")) return "wav";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  if (type.includes("aiff")) return "aiff";
  if (type.includes("aac")) return "aac";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("flac")) return "flac";
  return "wav";
}

function textPart(meta, raw) {
  let text = String(raw || "").replace(/^\uFEFF/, "");
  if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS) + "\n...[file truncated at " + MAX_TEXT_CHARS + " characters]";
  return {
    type: "text",
    text:
      'The user attached a file named "' + meta.filename + '" (' + (meta.mime || "unknown type") + "). Its contents are between the markers.\n" +
      '<file name="' + meta.filename + '">\n' +
      text +
      "\n</file>",
  };
}

/* ---------------- Office documents ---------------- */

function findEndOfCentralDirectory(buffer) {
  const earliest = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= earliest; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function readZipEntries(buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd < 0) throw new Error("not a zip archive");
  const total = buffer.readUInt16LE(eocd + 10);
  const offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  let pointer = offset;
  for (let i = 0; i < total; i += 1) {
    if (pointer + 46 > buffer.length || buffer.readUInt32LE(pointer) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(pointer + 10);
    const compressedSize = buffer.readUInt32LE(pointer + 20);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const name = buffer.toString("utf8", pointer + 46, pointer + 46 + nameLength);
    entries.set(name, { method, compressedSize, localOffset });
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readZipEntry(buffer, entry) {
  if (!entry) return null;
  const pointer = entry.localOffset;
  if (pointer + 30 > buffer.length || buffer.readUInt32LE(pointer) !== 0x04034b50) return null;
  const nameLength = buffer.readUInt16LE(pointer + 26);
  const extraLength = buffer.readUInt16LE(pointer + 28);
  const start = pointer + 30 + nameLength + extraLength;
  const data = buffer.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    try {
      return zlib.inflateRawSync(data, { maxOutputLength: 32 * 1024 * 1024 });
    } catch {
      return null;
    }
  }
  return null;
}

function decodeXmlEntities(value) {
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlToText(xml) {
  return decodeXmlEntities(
    String(xml)
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br\/>/g, "\n")
      .replace(/<\/(w:p|a:p|w:tr|row|si|sheetData)>/g, "\n")
      .replace(/<\/c>/g, "\t")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function partNumber(name) {
  const match = /(\d+)\.xml$/.exec(name);
  return match ? Number(match[1]) : 0;
}

function extractOfficeText(buffer, kind) {
  const entries = readZipEntries(buffer);
  const names = [...entries.keys()];
  const chunks = [];
  if (kind === "docx") {
    for (const name of ["word/document.xml", "word/footnotes.xml", "word/endnotes.xml"]) {
      const data = readZipEntry(buffer, entries.get(name));
      if (data) chunks.push(xmlToText(data.toString("utf8")));
    }
  } else if (kind === "pptx") {
    const slides = names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => partNumber(a) - partNumber(b));
    for (const name of slides) {
      const data = readZipEntry(buffer, entries.get(name));
      if (!data) continue;
      const text = xmlToText(data.toString("utf8"));
      if (text) chunks.push("[Slide " + partNumber(name) + "]\n" + text);
    }
    const notes = names.filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name)).sort((a, b) => partNumber(a) - partNumber(b));
    for (const name of notes) {
      const data = readZipEntry(buffer, entries.get(name));
      if (data) {
        const text = xmlToText(data.toString("utf8"));
        if (text) chunks.push("[Notes for slide " + partNumber(name) + "]\n" + text);
      }
    }
  } else if (kind === "xlsx") {
    const sharedData = readZipEntry(buffer, entries.get("xl/sharedStrings.xml"));
    const shared = sharedData
      ? [...sharedData.toString("utf8").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeXmlEntities(match[1]))
      : [];
    const sheets = names.filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort((a, b) => partNumber(a) - partNumber(b));
    for (const name of sheets) {
      const data = readZipEntry(buffer, entries.get(name));
      if (!data) continue;
      const xml = data.toString("utf8");
      const rows = [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)];
      const lines = [];
      for (const row of rows) {
        const cells = [...row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)];
        const values = cells.map((cell) => {
          const attrs = cell[1] || "";
          const body = cell[2] || "";
          if (/t="s"/.test(attrs)) {
            const index = Number((/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1]);
            return shared[index] != null ? shared[index] : "";
          }
          const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body);
          if (inline) return decodeXmlEntities(inline[1]);
          const value = /<v>([\s\S]*?)<\/v>/.exec(body);
          return value ? decodeXmlEntities(value[1]) : "";
        });
        if (values.some((value) => value !== "")) lines.push(values.join("\t"));
      }
      if (lines.length) chunks.push("[Sheet " + partNumber(name) + "]\n" + lines.join("\n"));
    }
  }
  const text = chunks.join("\n\n").trim();
  if (!text) throw new Error("no readable text in the document");
  return text;
}

/* ---------------- file store ---------------- */

export class FileStore {
  constructor(dir) {
    this.dir = dir;
    this.files = new Map();
  }

  async init() {
    await fsp.mkdir(this.dir, { recursive: true });
    let names = [];
    try {
      names = await fsp.readdir(this.dir);
    } catch {
      names = [];
    }
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      try {
        const meta = JSON.parse(await fsp.readFile(path.join(this.dir, name), "utf8"));
        if (!meta || !meta.id) continue;
        const stat = await fsp.stat(this.bytesPath(meta.id)).catch(() => null);
        if (!stat) {
          await fsp.rm(path.join(this.dir, name), { force: true });
          continue;
        }
        meta.bytes = stat.size;
        this.files.set(meta.id, meta);
      } catch {
        // A half-written or corrupt record is skipped rather than crashing startup.
      }
    }
    await this.prune();
    return this;
  }

  bytesPath(id) {
    return path.join(this.dir, id);
  }

  textPath(id) {
    return path.join(this.dir, id + ".txt");
  }

  metaPath(id) {
    return path.join(this.dir, id + ".json");
  }

  async prune() {
    const cutoff = (Date.now() - MAX_AGE_DAYS * 86400000) / 1000;
    const ordered = [...this.files.values()].sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
    let count = this.files.size;
    for (const meta of ordered) {
      const tooOld = (meta.created_at || 0) < cutoff;
      const tooMany = count > MAX_STORED_FILES;
      if (!tooOld && !tooMany) continue;
      await this.delete(meta.id);
      count -= 1;
    }
  }

  async put({ buffer, filename, mime, purpose = "assistant", owner = null, limit = MAX_FILE_BYTES }) {
    if (!buffer || !buffer.length) {
      throw new HttpError(400, "The file is empty.", { code: "empty_file", param: "file" });
    }
    if (buffer.length > limit) {
      throw new HttpError(413, "Files are limited to " + Math.round(limit / 1024 / 1024) + " MB each.", {
        code: "file_too_large",
        param: "file",
      });
    }
    const name = cleanFilename(filename);
    const type = guessMime(name, mime);
    const info = classify(buffer, type, name);
    if (!info) {
      throw new HttpError(415, "Ocean cannot read " + (type || "that file type") + ". Send a photo, PDF, audio clip, video, text file, or a .docx, .pptx or .xlsx document.", {
        code: "unsupported_file_type",
        param: "file",
      });
    }
    let durationSeconds = null;
    if (info.kind === "audio" || info.kind === "video") {
      const duration = await probeMediaDuration(buffer, info.mime).catch(() => null);
      if (duration != null) {
        if (duration > MAX_MEDIA_SECONDS + 0.5) {
          throw new HttpError(
            413,
            "Audio and video files are limited to " + Math.round(MAX_MEDIA_SECONDS / 60) + " minutes. That file is " + formatDuration(duration) + ".",
            { code: "media_too_long", param: "file" }
          );
        }
        durationSeconds = Math.round(duration * 10) / 10;
      }
    }
    const id = "file_" + crypto.randomBytes(9).toString("hex");
    const meta = {
      id,
      created_at: Math.floor(Date.now() / 1000),
      created_ms: Date.now(),
      filename: name,
      mime: info.mime,
      kind: info.kind,
      purpose: String(purpose || "assistant").slice(0, 40),
      owner: owner || null,
      bytes: buffer.length,
    };
    if (durationSeconds != null) meta.duration_seconds = durationSeconds;
    await fsp.writeFile(this.bytesPath(id), buffer, { mode: 0o600 });
    if (info.kind === "office") {
      try {
        const text = extractOfficeText(buffer, info.office);
        await fsp.writeFile(this.textPath(id), text, { mode: 0o600 });
        meta.office = info.office;
      } catch (error) {
        await fsp.rm(this.bytesPath(id), { force: true });
        throw new HttpError(415, "That " + String(info.office || "document").toUpperCase() + " could not be read. It may be password-protected or damaged.", {
          code: "unreadable_document",
          param: "file",
        });
      }
    }
    await fsp.writeFile(this.metaPath(id), JSON.stringify(meta), { mode: 0o600 });
    this.files.set(id, meta);
    return meta;
  }

  get(id) {
    return this.files.get(String(id || "")) || null;
  }

  require(id, record) {
    const meta = this.get(id);
    const allowed = meta && (!meta.owner || !record || meta.owner === record.id || record.role === "admin");
    if (!allowed) {
      throw new HttpError(404, "No file with that id. Upload it again with POST /v1/files.", {
        type: "invalid_request_error",
        code: "file_not_found",
        param: "file",
      });
    }
    return meta;
  }

  async read(id) {
    return fsp.readFile(this.bytesPath(id));
  }

  list(record) {
    return [...this.files.values()]
      .filter((meta) => !record || record.role === "admin" || !meta.owner || meta.owner === record.id)
      .sort((a, b) => {
        const delta = (b.created_ms || (b.created_at || 0) * 1000) - (a.created_ms || (a.created_at || 0) * 1000);
        return delta !== 0 ? delta : String(b.id).localeCompare(String(a.id));
      });
  }

  async delete(id) {
    const meta = this.files.get(String(id || ""));
    if (!meta) return false;
    this.files.delete(meta.id);
    await Promise.all([
      fsp.rm(this.bytesPath(meta.id), { force: true }),
      fsp.rm(this.metaPath(meta.id), { force: true }),
      fsp.rm(this.textPath(meta.id), { force: true }),
    ]);
    return true;
  }

  async partFor(meta) {
    if (meta.kind === "text") {
      const buffer = await this.read(meta.id);
      return textPart(meta, buffer.toString("utf8"));
    }
    if (meta.kind === "office") {
      const text = await fsp.readFile(this.textPath(meta.id), "utf8").catch(() => "");
      if (!text) throw new HttpError(415, "That document has no readable text in it.", { code: "unreadable_document", param: "file" });
      return textPart(meta, text);
    }
    const buffer = await this.read(meta.id);
    const base64 = buffer.toString("base64");
    if (meta.kind === "image") {
      return { type: "image_url", image_url: { url: "data:" + meta.mime + ";base64," + base64 }, mediaBytes: buffer.length };
    }
    if (meta.kind === "audio") {
      if (meta.mime === "audio/midi" || meta.mime === "audio/x-midi") {
        return {
          type: "text",
          text:
            'The user attached a standard MIDI file named "' + meta.filename + '" (' + (meta.bytes || buffer.length) + " bytes). " +
            "It stores notes, tempo and instruments as symbolic MIDI data, not waveform audio. Treat it as sheet music to describe or arrange; do not claim to have listened to a recording.",
        };
      }
      return { type: "input_audio", input_audio: { data: base64, format: audioFormat(meta.mime) }, mediaBytes: buffer.length };
    }
    return {
      type: "file",
      file: { filename: meta.filename, file_data: "data:" + meta.mime + ";base64," + base64 },
      mediaBytes: buffer.length,
    };
  }

  async expandMessages(messages, record) {
    const out = [];
    let mediaBytes = 0;
    for (const message of messages) {
      if (!message || !Array.isArray(message.content)) {
        out.push(message);
        continue;
      }
      const parts = [];
      for (const item of message.content) {
        const resolved = await this.expandPart(item, record);
        if (!resolved) {
          parts.push(item);
          continue;
        }
        mediaBytes += resolved.mediaBytes || 0;
        parts.push(resolved.part);
      }
      out.push({ ...message, content: parts });
    }
    if (mediaBytes > MAX_REQUEST_MEDIA_BYTES) {
      throw new HttpError(413, "Attachments are limited to " + Math.round(MAX_REQUEST_MEDIA_BYTES / 1024 / 1024) + " MB per request in total. Remove a file or start a new chat.", {
        code: "attachments_too_large",
        param: "messages",
      });
    }
    return out;
  }

  async expandPart(item, record) {
    if (!item || typeof item !== "object") return null;
    let fileId = null;
    let dataUri = null;
    if (item.type === "file" || item.type === "input_file") {
      const payload = item.file || item.input_file || item;
      fileId = payload.file_id || item.file_id || null;
      dataUri = payload.file_data || item.file_data || null;
    } else if (item.type === "image_url" && item.image_url && item.image_url.file_id) {
      fileId = item.image_url.file_id;
    }
    if (fileId) {
      const meta = this.require(fileId, record);
      const part = await this.partFor(meta);
      return { part, mediaBytes: part.mediaBytes || 0 };
    }
    if (dataUri) {
      const parsed = parseDataUri(dataUri);
      if (!parsed) {
        throw new HttpError(400, "A file part has an invalid data URI.", { code: "invalid_file_data", param: "messages" });
      }
      const meta = {
        filename: cleanFilename(item.filename || item.file?.filename || "attachment"),
        mime: parsed.mime,
        kind: null,
      };
      const info = classify(parsed.buffer, parsed.mime, meta.filename);
      if (!info) {
        throw new HttpError(415, "Ocean cannot read " + (parsed.mime || "that file type") + ".", { code: "unsupported_file_type", param: "messages" });
      }
      meta.mime = info.mime;
      if (info.kind === "office") {
        meta.kind = "office";
        return { part: textPart(meta, extractOfficeText(parsed.buffer, info.office)), mediaBytes: 0 };
      }
      meta.kind = info.kind;
      const base64 = parsed.buffer.toString("base64");
      if (info.kind === "text") return { part: textPart(meta, parsed.buffer.toString("utf8")), mediaBytes: 0 };
      if (info.kind === "image") {
        return { part: { type: "image_url", image_url: { url: "data:" + meta.mime + ";base64," + base64 } }, mediaBytes: parsed.buffer.length };
      }
      if (info.kind === "audio") {
        if (info.mime === "audio/midi" || info.mime === "audio/x-midi") {
          return { part: textPart(meta, "Standard MIDI file: symbolic note data, not waveform audio."), mediaBytes: 0 };
        }
        return { part: { type: "input_audio", input_audio: { data: base64, format: audioFormat(meta.mime) } }, mediaBytes: parsed.buffer.length };
      }
      return {
        part: { type: "file", file: { filename: meta.filename, file_data: "data:" + meta.mime + ";base64," + base64 } },
        mediaBytes: parsed.buffer.length,
      };
    }
    return null;
  }
}

export function parseDataUri(uri) {
  const match = /^data:([^;,]*)?(;base64)?,([\s\S]*)$/.exec(String(uri || ""));
  if (!match) return null;
  const mime = (match[1] || "application/octet-stream").toLowerCase();
  const isBase64 = Boolean(match[2]);
  try {
    const buffer = isBase64
      ? Buffer.from(match[3], "base64")
      : Buffer.from(decodeURIComponent(match[3]), "utf8");
    return { mime, buffer };
  } catch {
    return null;
  }
}

/* ---------------- multipart ---------------- */

export function parseMultipart(buffer, boundary) {
  const delimiter = Buffer.from("--" + boundary);
  const parts = [];
  let pointer = buffer.indexOf(delimiter);
  while (pointer !== -1) {
    const start = pointer + delimiter.length;
    if (buffer.subarray(start, start + 2).toString() === "--") break;
    const headerEnd = buffer.indexOf("\r\n\r\n", start);
    if (headerEnd === -1) break;
    const headers = parsePartHeaders(buffer.subarray(start, headerEnd).toString("utf8"));
    const bodyStart = headerEnd + 4;
    let next = buffer.indexOf(delimiter, bodyStart);
    if (next === -1) next = buffer.length;
    let bodyEnd = next;
    if (buffer.subarray(bodyEnd - 2, bodyEnd).toString() === "\r\n") bodyEnd -= 2;
    parts.push({
      name: headers.name,
      filename: headers.filename,
      contentType: headers.contentType,
      data: buffer.subarray(bodyStart, bodyEnd),
    });
    pointer = next;
  }
  return parts;
}

function parsePartHeaders(raw) {
  const out = { name: null, filename: null, contentType: null };
  for (const line of raw.split("\r\n")) {
    const lower = line.toLowerCase();
    if (lower.startsWith("content-disposition:")) {
      const name = /name="([^"]*)"/i.exec(line);
      const filename = /filename="([^"]*)"/i.exec(line);
      if (name) out.name = name[1];
      if (filename) out.filename = filename[1];
    } else if (lower.startsWith("content-type:")) {
      out.contentType = line.slice(13).trim().toLowerCase();
    }
  }
  return out;
}
