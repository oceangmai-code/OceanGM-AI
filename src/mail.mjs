/**
 * Ocean Mail — sign in to a real mailbox and generate real, deliverable
 * aliases for it, with zero npm dependencies.
 *
 * A tiny IMAP reader and SMTP writer over net/tls is enough for the three
 * things people actually want: see the inbox, read a message, send one.
 * Presets cover Google Workspace / Gmail (app passwords), Outlook, iCloud,
 * Yahoo and any custom IMAP/SMTP host. The credentials are encrypted with the
 * same AES-GCM master key as the provider keys and never leave the server.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { decryptSecret, encryptSecret } from "./config.mjs";

export const MAIL_PRESETS = {
  google: {
    id: "google", label: "Google Workspace / Gmail",
    imap: { host: "imap.gmail.com", port: 993, secure: true },
    smtp: { host: "smtp.gmail.com", port: 465, secure: true },
    note: "Turn on 2-Step Verification, then create a 16-character App Password at myaccount.google.com/apppasswords and paste that here (not your normal password).",
  },
  outlook: {
    id: "outlook", label: "Outlook / Microsoft 365",
    imap: { host: "outlook.office365.com", port: 993, secure: true },
    smtp: { host: "smtp.office365.com", port: 587, secure: false },
    note: "Microsoft 365 and Outlook.com accept an app password when two-step verification is on.",
  },
  icloud: {
    id: "icloud", label: "iCloud Mail",
    imap: { host: "imap.mail.me.com", port: 993, secure: true },
    smtp: { host: "smtp.mail.me.com", port: 587, secure: false },
    note: "Create an app-specific password at appleid.apple.com.",
  },
  yahoo: {
    id: "yahoo", label: "Yahoo Mail",
    imap: { host: "imap.mail.yahoo.com", port: 993, secure: true },
    smtp: { host: "smtp.mail.yahoo.com", port: 465, secure: true },
    note: "Generate an app password in Yahoo Account Security.",
  },
  custom: {
    id: "custom", label: "Custom IMAP / SMTP",
    imap: { host: "", port: 993, secure: true },
    smtp: { host: "", port: 465, secure: true },
    note: "Any host works. Port 993 / 465 use TLS, port 143 / 587 use STARTTLS or plain on a LAN.",
  },
};

/* ---------------- socket helpers ---------------- */

function connect({ host, port, secure, servername, rejectUnauthorized = true, timeoutMs = 12000 }) {
  return new Promise((resolve, reject) => {
    const socket = secure
      ? tls.connect({ host, port, servername: servername || host, rejectUnauthorized, timeout: timeoutMs })
      : net.connect({ host, port, timeout: timeoutMs });
    const ready = secure ? "secureConnect" : "connect";
    const done = (error) => {
      socket.removeListener(ready, onReady);
      socket.removeListener("error", onError);
      socket.setTimeout(0);
      if (error) reject(error);
      else resolve(socket);
    };
    const onReady = () => done(null);
    const onError = (error) => done(new Error("Could not reach " + host + ":" + port + " — " + error.message));
    socket.once(ready, onReady);
    socket.once("error", onError);
    socket.once("timeout", () => {
      socket.destroy();
      done(new Error("Timed out connecting to " + host + ":" + port));
    });
  });
}

function lineReader(socket) {
  let buffer = Buffer.alloc(0);
  const waiters = [];
  let closed = null;
  const pump = () => {
    while (waiters.length) {
      const waiter = waiters[0];
      if (waiter.kind === "literal") {
        if (buffer.length < waiter.size) return;
        waiters.shift();
        const chunk = buffer.subarray(0, waiter.size);
        buffer = buffer.subarray(waiter.size);
        waiter.resolve(chunk);
        continue;
      }
      const index = buffer.indexOf("\r\n");
      if (index === -1) return;
      waiters.shift();
      const line = buffer.subarray(0, index).toString("utf8");
      buffer = buffer.subarray(index + 2);
      waiter.resolve(line);
    }
  };
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    pump();
  });
  socket.on("error", (error) => {
    closed = error;
    while (waiters.length) waiters.shift().reject(error);
  });
  socket.on("close", () => {
    closed = closed || new Error("Connection closed");
    while (waiters.length) waiters.shift().reject(closed);
  });
  function line() {
    if (closed) return Promise.reject(closed);
    return new Promise((resolve, reject) => {
      waiters.push({ kind: "line", resolve, reject });
      pump();
    });
  }
  function literal(size) {
    if (closed) return Promise.reject(closed);
    return new Promise((resolve, reject) => {
      waiters.push({ kind: "literal", size, resolve, reject });
      pump();
    });
  }
  return { line, literal };
}

function quote(value) {
  return '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

/** Upgrade a plain socket to TLS in place (for STARTTLS on 143 / 587). */
function upgradeTls(socket, host, rejectUnauthorized) {
  return new Promise((resolve, reject) => {
    const upgraded = tls.connect({ socket, servername: host, rejectUnauthorized });
    upgraded.once("secureConnect", () => resolve(upgraded));
    upgraded.once("error", (error) => reject(new Error("STARTTLS failed: " + error.message)));
  });
}

/** Read an IMAP response until the tagged line, collecting literals. */
async function readTagged(reader, tag) {
  const lines = [];
  const literals = [];
  let line = await reader.line();
  while (true) {
    lines.push(line);
    if (line.startsWith(tag + " ")) {
      const ok = /^OK\b/i.test(line.slice(tag.length + 1));
      return { ok, lines, literals, final: line };
    }
    // A literal follows the line ending in {n}: read those n bytes before
    // asking for the next line, or the header bytes get eaten as a line.
    const match = /\{(\d+)\}$/.exec(line);
    if (match) literals.push(await reader.literal(Number(match[1])));
    line = await reader.line();
  }
}

async function imapSession(account, options, work) {
  const { host, port, secure } = account.imap || {};
  const useTls = secure !== false;
  let reject = options.tlsRejectUnauthorized !== false;
  let socket = await connect({
    host, port: Number(port) || 993, secure: useTls,
    rejectUnauthorized: reject,
  });
  let reader = lineReader(socket);
  const greeting = await reader.line();
  if (!/^\* OK/i.test(greeting)) {
    socket.destroy();
    throw new Error("IMAP server refused the connection: " + greeting.slice(0, 120));
  }
  let counter = 0;
  const command = async (text) => {
    counter += 1;
    const tag = "A" + counter;
    socket.write(tag + " " + text + "\r\n");
    const result = await readTagged(reader, tag);
    if (!result.ok) {
      const error = new Error(String(result.final || "IMAP error").replace(/^A\d+ /, "").slice(0, 240));
      error.code = "imap_error";
      throw error;
    }
    return result;
  };
  try {
    if (!useTls && Number(port) === 143) {
      const start = await command("STARTTLS");
      if (!start.ok) throw new Error("IMAP server refused STARTTLS: " + start.final.slice(0, 120));
      socket = await upgradeTls(socket, host, reject);
      reader = lineReader(socket);
    }
    await command("LOGIN " + quote(account.address) + " " + quote(account.password));
    return await work(command);
  } finally {
    try { socket.write("A99 LOGOUT\r\n"); } catch {}
    socket.destroy();
  }
}

/* ---------------- header and mime parsing ---------------- */

function decodeWord(value) {
  return String(value || "")
    .replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=/g, (_, charset, encoding, text) => {
      try {
        if (encoding.toLowerCase() === "b") return Buffer.from(text, "base64").toString(charset.toLowerCase() === "utf-8" ? "utf8" : "latin1");
        return Buffer.from(text.replace(/_/g, " ").replace(/=([0-9a-fA-F]{2})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16))), "latin1").toString("utf8");
      } catch { return text; }
    })
    .replace(/\s+/g, " ")
    .trim();
}

function parseHeaders(block) {
  const unfolded = String(block || "").replace(/\r?\n[ \t]+/g, " ");
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index === -1) continue;
    const key = line.slice(0, index).trim().toLowerCase();
    if (!(key in headers)) headers[key] = line.slice(index + 1).trim();
  }
  return headers;
}

function stripHtml(html) {
  return String(html || "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeBody(text, encoding) {
  const enc = String(encoding || "").toLowerCase();
  if (enc === "base64") {
    try { return Buffer.from(String(text).replace(/\s+/g, ""), "base64").toString("utf8"); } catch { return text; }
  }
  if (enc === "quoted-printable") {
    return String(text).replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  return text;
}

function extractText(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n");
  const split = source.indexOf("\n\n");
  const head = parseHeaders(split === -1 ? source : source.slice(0, split));
  const body = split === -1 ? "" : source.slice(split + 2);
  const type = String(head["content-type"] || "text/plain");
  const boundaryMatch = /boundary="?([^";]+)"?/i.exec(type);
  if (/^multipart\//i.test(type) && boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = body.split(new RegExp("--" + boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:--)?[ \\t]*\\n?"));
    let plain = null;
    let html = null;
    for (const part of parts) {
      if (!part.trim()) continue;
      const partSplit = part.indexOf("\n\n");
      if (partSplit === -1) continue;
      const partHead = parseHeaders(part.slice(0, partSplit));
      const partType = String(partHead["content-type"] || "text/plain").toLowerCase();
      const partBody = decodeBody(part.slice(partSplit + 2), partHead["content-transfer-encoding"]);
      if (partType.startsWith("text/plain") && plain === null) plain = partBody;
      else if (partType.startsWith("text/html") && html === null) html = partBody;
      else if (partType.startsWith("multipart/") && plain === null) {
        const nested = extractText(part);
        if (nested.body) plain = nested.body;
      }
    }
    return { headers: head, body: plain !== null ? plain : stripHtml(html || ""), html: html || null };
  }
  const decoded = decodeBody(body, head["content-transfer-encoding"]);
  if (/^text\/html/i.test(type)) return { headers: head, body: stripHtml(decoded), html: decoded };
  return { headers: head, body: decoded, html: null };
}

function formatAddress(value) {
  const decoded = decodeWord(value || "");
  const match = /^(.*?)\s*<([^>]+)>/.exec(decoded);
  if (match) return { name: match[1].replace(/^"|"$/g, "").trim(), address: match[2].trim() };
  return { name: "", address: decoded.trim() };
}

/* ---------------- IMAP operations ---------------- */

export async function imapTest(account, options = {}) {
  return imapSession(account, options, async (command) => {
    const box = await command("SELECT INBOX");
    const exists = /(\d+)\s+EXISTS/i.exec(box.lines.join("\n")) || /(\d+)\s+EXISTS/i.exec(String(box.final || ""));
    return { ok: true, mailbox: "INBOX", messages: exists ? Number(exists[1]) : 0 };
  });
}

export async function imapInbox(account, { limit = 10 } = {}, options = {}) {
  const count = Math.max(1, Math.min(30, Number(limit) || 10));
  return imapSession(account, options, async (command) => {
    await command("SELECT INBOX");
    const search = await command("UID SEARCH ALL");
    const uids = String(search.final || "").replace(/^A\d+ OK.*/i, "").match(/\d+/g) || search.lines
      .filter((line) => /^\* SEARCH\b/i.test(line))
      .flatMap((line) => line.replace(/^\* SEARCH\b/i, "").match(/\d+/g) || []);
    const recent = [...new Set(uids.map(Number))].sort((a, b) => a - b).slice(-count).reverse();
    const messages = [];
    for (const uid of recent) {
      const fetched = await command("UID FETCH " + uid + " (FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)])");
      const raw = fetched.literals.map((buffer) => buffer.toString("utf8")).join("\n");
      const parsed = extractText(raw + "\n\n");
      const headers = parsed.headers;
      const flagLine = fetched.lines.find((line) => /FLAGS \(/i.test(line)) || "";
      const seen = /\\Seen/i.test(flagLine);
      messages.push({
        uid,
        from: formatAddress(headers.from),
        to: formatAddress(headers.to),
        subject: decodeWord(headers.subject || "(no subject)"),
        date: headers.date || null,
        seen,
        snippet: "",
      });
    }
    return { mailbox: "INBOX", count: messages.length, messages };
  });
}

export async function imapMessage(account, uid, options = {}) {
  return imapSession(account, options, async (command) => {
    await command("SELECT INBOX");
    const fetched = await command("UID FETCH " + Number(uid) + " (BODY.PEEK[])");
    const raw = fetched.literals.map((buffer) => buffer.toString("utf8")).join("");
    if (!raw) throw Object.assign(new Error("No message with that uid."), { code: "mail_not_found" });
    const parsed = extractText(raw);
    const headers = parsed.headers;
    return {
      uid: Number(uid),
      from: formatAddress(headers.from),
      to: formatAddress(headers.to),
      subject: decodeWord(headers.subject || "(no subject)"),
      date: headers.date || null,
      message_id: headers["message-id"] || null,
      body: parsed.body || "",
    };
  });
}

/* ---------------- SMTP ---------------- */

async function expect(socket, reader, codes, label) {
  const replies = [];
  let line = await reader.line();
  replies.push(line);
  const first = Number(String(line).slice(0, 3));
  while (/^\d{3}-/.test(line)) {
    line = await reader.line();
    replies.push(line);
  }
  const code = Number(String(line).slice(0, 3));
  const ok = codes.includes(first) || codes.includes(code);
  if (!ok) throw new Error((label || "SMTP") + " failed: " + replies.join(" ").slice(0, 220));
  return replies.join("\n");
}

export async function smtpSend(account, message, options = {}) {
  const { host, port, secure } = account.smtp || {};
  const useTls = secure !== false;
  const reject = options.tlsRejectUnauthorized !== false;
  let socket = await connect({
    host, port: Number(port) || 465, secure: useTls,
    rejectUnauthorized: reject,
  });
  let reader = lineReader(socket);
  await expect(socket, reader, [220], "SMTP greeting");
  socket.write("EHLO ocean.local\r\n");
  await expect(socket, reader, [250], "SMTP EHLO");
  if (!useTls && Number(port) === 587) {
    socket.write("STARTTLS\r\n");
    await expect(socket, reader, [220], "SMTP STARTTLS");
    socket = await upgradeTls(socket, host, reject);
    reader = lineReader(socket);
    socket.write("EHLO ocean.local\r\n");
    await expect(socket, reader, [250], "SMTP EHLO TLS");
  }
  socket.write("AUTH LOGIN\r\n");
  await expect(socket, reader, [334], "SMTP AUTH");
  socket.write(Buffer.from(String(account.address)).toString("base64") + "\r\n");
  await expect(socket, reader, [334], "SMTP AUTH user");
  socket.write(Buffer.from(String(account.password)).toString("base64") + "\r\n");
  await expect(socket, reader, [235], "SMTP AUTH password");
  socket.write("MAIL FROM:<" + account.address + ">\r\n");
  await expect(socket, reader, [250], "SMTP MAIL FROM");
  const recipients = (Array.isArray(message.to) ? message.to : String(message.to || "").split(/[,;]/)).map((item) => String(item).trim()).filter(Boolean);
  if (!recipients.length) throw Object.assign(new Error("At least one recipient is required."), { code: "missing_to" });
  for (const recipient of recipients) {
    socket.write("RCPT TO:<" + recipient + ">\r\n");
    await expect(socket, reader, [250, 251], "SMTP RCPT TO");
  }
  socket.write("DATA\r\n");
  await expect(socket, reader, [354], "SMTP DATA");
  const headers = [
    "From: " + (/</.test(account.displayName || "") ? account.displayName : (account.displayName ? quote(account.displayName) + " " : "") + "<" + account.address + ">"),
    "To: " + recipients.join(", "),
    "Subject: " + String(message.subject || "(no subject)").replace(/[\r\n]+/g, " "),
    "Date: " + new Date().toUTCString().replace("GMT", "+0000"),
    "Message-ID: <" + crypto.randomBytes(12).toString("hex") + "@" + String(account.address).split("@")[1] + ">",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
  ];
  const body = String(message.text || "").replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
  socket.write(headers.join("\r\n") + "\r\n\r\n" + body + "\r\n.\r\n");
  await expect(socket, reader, [250], "SMTP send");
  socket.write("QUIT\r\n");
  try { await reader.line(); } catch {}
  socket.destroy();
  return { ok: true, to: recipients, message_id: headers[4].slice(12) };
}

/* ---------------- real account generator ---------------- */

export function randomPassword(length = 18) {
  const alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_";
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let index = 0; index < length; index += 1) out += alphabet[bytes[index] % alphabet.length];
  return out;
}

function slug(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD").replace(/[^\x20-\x7e]/g, "")
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 24);
}

/**
 * Mint a real, deliverable address. Google Workspace and Gmail route every
 * "+tag" straight into the main inbox, so the alias is usable the moment it
 * is made — no admin console, no waiting. `code` is also created as a
 * firstname.lastname-style address when `style: "alias-local"` is asked for.
 */
export function generateIdentity({ baseAddress, domain, label, purpose, displayName, style = "plus" }) {
  const base = String(baseAddress || "").trim().toLowerCase();
  const at = base.lastIndexOf("@");
  const local = at > 0 ? base.slice(0, at) : (base || "ocean");
  const host = String(domain || (at > 0 ? base.slice(at + 1) : "oceangm.shop")).trim().toLowerCase();
  const tag = slug(label) || slug(purpose) || "ocean";
  const short = crypto.randomBytes(2).toString("hex");
  const aliasLocal = style === "dot" ? slug(label + "." + short) || tag + "." + short : local + "+" + (tag || "ocean") + (style === "plus" ? "" : "." + short);
  const address = aliasLocal + "@" + host;
  const password = randomPassword(18);
  const name = String(displayName || "").trim() || (label ? label.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Ocean");
  return {
    id: "acct_" + crypto.randomBytes(5).toString("hex"),
    address,
    base: base || null,
    label: String(label || tag).slice(0, 60),
    purpose: String(purpose || "").slice(0, 200),
    display_name: name,
    username: aliasLocal,
    password,
    signature: name + "\n" + address,
    deliverable: Boolean(base),
    created_at: new Date().toISOString(),
  };
}

/* ---------------- store ---------------- */

export class MailStore {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, "mail.json");
    this.data = { version: 1, account: null, aliases: [] };
  }

  async init() {
    try {
      const raw = await fs.promises.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        this.data = {
          version: 1,
          account: parsed.account && typeof parsed.account === "object" ? parsed.account : null,
          aliases: Array.isArray(parsed.aliases) ? parsed.aliases : [],
        };
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  async save() {
    await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const tmp = this.file + "." + crypto.randomBytes(4).toString("hex") + ".tmp";
    await fs.promises.writeFile(tmp, JSON.stringify(this.data, null, 2) + "\n", { mode: 0o600 });
    await fs.promises.rename(tmp, this.file);
  }

  /** Account with the decrypted password, for IMAP/SMTP calls only. */
  secretAccount() {
    const saved = this.data.account;
    if (!saved) return null;
    return {
      ...saved,
      password: saved.passwordEnc ? decryptSecret(saved.passwordEnc) : (saved.password || ""),
    };
  }

  publicAccount() {
    const saved = this.data.account;
    if (!saved) return null;
    const { passwordEnc, password, ...rest } = saved;
    return { ...rest, has_password: Boolean(passwordEnc || password), connected: Boolean(saved.address && (passwordEnc || password)) };
  }

  async saveAccount(input) {
    const current = this.secretAccount() || {};
    const address = String(input.address ?? current.address ?? "").trim().toLowerCase();
    if (!address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      throw Object.assign(new Error("Enter a valid email address."), { code: "invalid_address", status: 400 });
    }
    const preset = MAIL_PRESETS[input.preset] || null;
    const imap = input.imap || current.imap || preset?.imap || { host: "", port: 993, secure: true };
    const smtp = input.smtp || current.smtp || preset?.smtp || { host: "", port: 465, secure: true };
    if (!imap.host) throw Object.assign(new Error("An IMAP host is required."), { code: "invalid_imap", status: 400 });
    if (!smtp.host) throw Object.assign(new Error("An SMTP host is required."), { code: "invalid_smtp", status: 400 });
    const password = input.password != null && input.password !== "" ? String(input.password) : (input.passwordEnc ? decryptSecret(input.passwordEnc) : current.password || "");
    const record = {
      address,
      display_name: String(input.displayName ?? input.display_name ?? current.display_name ?? "").slice(0, 80),
      preset: input.preset || current.preset || "custom",
      imap: { host: String(imap.host).trim(), port: Number(imap.port) || 993, secure: imap.secure !== false && imap.secure !== "false" },
      smtp: { host: String(smtp.host).trim(), port: Number(smtp.port) || 465, secure: smtp.secure !== false && smtp.secure !== "false" },
      signature: String(input.signature ?? current.signature ?? "").slice(0, 400),
      domain: String(input.domain ?? current.domain ?? (address.split("@")[1] || "")).trim().toLowerCase(),
      passwordEnc: password ? encryptSecret(password) : current.passwordEnc || null,
      updated_at: new Date().toISOString(),
    };
    this.data.account = record;
    await this.save();
    return this.publicAccount();
  }

  async addAlias(identity) {
    this.data.aliases = [identity, ...(this.data.aliases || [])].slice(0, 200);
    await this.save();
    return identity;
  }

  async removeAlias(id) {
    const before = (this.data.aliases || []).length;
    this.data.aliases = (this.data.aliases || []).filter((item) => item.id !== id);
    if (this.data.aliases.length === before) return false;
    await this.save();
    return true;
  }
}
