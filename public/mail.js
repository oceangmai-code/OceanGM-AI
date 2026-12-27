const $ = (selector, root = document) => root.querySelector(selector);
const KEY_STORAGE = "ocean.api.key";
const LEGACY_KEY = "friday.api.key";

const PRESETS = {
  google: { imap: ["imap.gmail.com", 993], smtp: ["smtp.gmail.com", 465], note: "Google Workspace / Gmail: turn on 2-Step Verification, then create a 16-character App Password at myaccount.google.com/apppasswords and paste that here." },
  outlook: { imap: ["outlook.office365.com", 993], smtp: ["smtp.office365.com", 587], note: "Outlook / Microsoft 365: an app password works when two-step verification is on. Port 587 upgrades to TLS automatically." },
  icloud: { imap: ["imap.mail.me.com", 993], smtp: ["smtp.mail.me.com", 587], note: "iCloud: create an app-specific password at appleid.apple.com, then paste it here." },
  yahoo: { imap: ["imap.mail.yahoo.com", 993], smtp: ["smtp.mail.yahoo.com", 465], note: "Yahoo: generate an app password in Yahoo Account Security." },
  custom: { imap: ["", 993], smtp: ["", 465], note: "Any host works. Port 993 / 465 use TLS directly; 143 / 587 upgrade with STARTTLS." },
};

const state = {
  key: "",
  admin: false,
  account: null,
  presets: PRESETS,
  aliases: [],
  messages: [],
  activeUid: null,
  lastIdentity: null,
};

function getKey() {
  const params = new URLSearchParams(location.search);
  const fromUrl = params.get("session") || params.get("key");
  if (fromUrl) {
    localStorage.setItem(KEY_STORAGE, fromUrl);
    return fromUrl;
  }
  return localStorage.getItem(KEY_STORAGE) || localStorage.getItem(LEGACY_KEY) || "";
}

function toast(message) {
  const node = $("#mail-toast");
  if (!node) return;
  node.textContent = message;
  node.classList.add("on");
  clearTimeout(node._t);
  node._t = setTimeout(() => node.classList.remove("on"), 2800);
}

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function api(path, { method = "GET", body } = {}) {
  const response = await fetch(path, {
    method,
    headers: {
      authorization: "Bearer " + state.key,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch {}
  if (!response.ok) throw new Error(payload?.error?.message || "HTTP " + response.status);
  return payload;
}

function copy(text, label) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => toast((label || "Copied") + " copied"), () => toast("Copy blocked"));
  } else {
    toast("Copy unavailable");
  }
}

/* ---------------- provider form ---------------- */

function applyPreset(id, keepHosts) {
  const preset = PRESETS[id] || PRESETS.custom;
  $("#mail-preset-note").textContent = preset.note;
  if (keepHosts) return;
  $("#mail-imap-host").value = preset.imap[0];
  $("#mail-imap-port").value = preset.imap[1];
  $("#mail-smtp-host").value = preset.smtp[0];
  $("#mail-smtp-port").value = preset.smtp[1];
}

function fillAccount(account) {
  state.account = account;
  if (!account) return;
  const preset = PRESETS[account.preset] || PRESETS.custom;
  $("#mail-preset").value = PRESETS[account.preset] ? account.preset : "custom";
  applyPreset($("#mail-preset").value, true);
  $("#mail-preset-note").textContent = preset.note;
  $("#mail-address").value = account.address || "";
  $("#mail-name").value = account.display_name || "";
  $("#mail-imap-host").value = account.imap?.host || preset.imap[0];
  $("#mail-imap-port").value = account.imap?.port || preset.imap[1];
  $("#mail-smtp-host").value = account.smtp?.host || preset.smtp[0];
  $("#mail-smtp-port").value = account.smtp?.port || preset.smtp[1];
  $("#mail-password").value = "";
  $("#mail-password").placeholder = account.has_password ? "Saved — type a new one to replace" : "16-character app password";
  const status = $("#mail-status");
  status.classList.toggle("on", Boolean(account.connected));
  status.classList.toggle("off", !account.connected);
  $("#mail-status-text").textContent = account.connected ? "Connected · " + account.address : "Not connected";
}

function readForm() {
  const presetId = $("#mail-preset").value;
  const payload = {
    preset: presetId,
    address: $("#mail-address").value.trim(),
    displayName: $("#mail-name").value.trim(),
    domain: presetId === "custom" ? ($("#mail-address").value.split("@")[1] || "").trim() : ($("#mail-address").value.split("@")[1] || "").trim(),
    imap: { host: $("#mail-imap-host").value.trim(), port: Number($("#mail-imap-port").value) || 993, secure: Number($("#mail-imap-port").value) !== 143 },
    smtp: { host: $("#mail-smtp-host").value.trim(), port: Number($("#mail-smtp-port").value) || 465, secure: Number($("#mail-smtp-port").value) === 465 },
  };
  const password = $("#mail-password").value;
  if (password) payload.password = password;
  return payload;
}

async function saveAccount() {
  const error = $("#mail-form-error");
  error.textContent = "";
  const payload = readForm();
  if (!payload.address) { error.textContent = "Enter your email address."; return; }
  if (!payload.password && !state.account?.has_password) { error.textContent = "Paste your app password."; return; }
  try {
    const result = await api("/admin/mail", { method: "POST", body: payload });
    fillAccount(result.account);
    toast("Saved — testing sign-in…");
    await testAccount(true);
  } catch (err) {
    error.textContent = err.message;
  }
}

async function testAccount(silent) {
  const error = $("#mail-form-error");
  error.textContent = "";
  const btn = $("#mail-test-btn");
  btn.disabled = true;
  btn.textContent = "Testing…";
  try {
    const result = await api("/admin/mail/test", { method: "POST", body: {} });
    if (result.ok) {
      error.style.color = "var(--green)";
      error.textContent = "Signed in to INBOX — " + result.messages + " message" + (result.messages === 1 ? "" : "s") + ".";
      toast("Mailbox connected");
      const status = $("#mail-status");
      status.classList.add("on");
      status.classList.remove("off");
      $("#mail-status-text").textContent = "Connected · " + ($("#mail-address").value || state.account?.address || "");
      if (!silent) await loadInbox();
    } else {
      error.style.color = "var(--red)";
      error.textContent = result.error || "The mailbox refused the sign-in.";
    }
  } catch (err) {
    error.style.color = "var(--red)";
    error.textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "Test connection";
  }
}

/* ---------------- inbox ---------------- */

function renderInbox() {
  const list = $("#mail-list");
  if (!state.messages.length) {
    list.innerHTML = '<p class="hint">No messages came back from INBOX.</p>';
    return;
  }
  list.innerHTML = state.messages.map((message) => (
    '<button type="button" class="mail-item' + (message.uid === state.activeUid ? " active" : "") + '" data-uid="' + message.uid + '">' +
    '<span class="who"><span class="from">' + esc(message.from?.name || message.from?.address || "Unknown") + "</span>" +
    "<span>" + esc(message.date ? new Date(message.date).toLocaleDateString([], { month: "short", day: "numeric" }) : "") + "</span></span>" +
    '<span class="subject">' + (message.seen ? "" : "● ") + esc(message.subject || "(no subject)") + "</span>" +
    "</button>"
  )).join("");
}

async function loadInbox() {
  const list = $("#mail-list");
  list.innerHTML = '<p class="hint">Pulling INBOX…</p>';
  try {
    const result = await api("/v1/mail/inbox?limit=12");
    state.messages = result.messages || [];
    renderInbox();
  } catch (err) {
    list.innerHTML = '<p class="hint">' + esc(err.message) + "</p>";
  }
}

async function openMessage(uid) {
  state.activeUid = uid;
  renderInbox();
  const reader = $("#mail-reader");
  reader.hidden = false;
  reader.textContent = "Opening message…";
  try {
    const message = await api("/v1/mail/message?uid=" + encodeURIComponent(uid));
    reader.innerHTML =
      "<p><strong>" + esc(message.subject) + "</strong><br><span class='hint'>From " + esc(message.from?.name || "") + " &lt;" + esc(message.from?.address || "") + "&gt;</span></p>" +
      "<p>" + esc(message.body || "(empty message)") + "</p>" +
      '<div class="mail-actions"><button type="button" class="mail-btn" id="mail-reply-btn">Reply</button></div>';
    $("#mail-reply-btn")?.addEventListener("click", () => {
      $("#mail-to").value = message.from?.address || "";
      $("#mail-subject").value = /^re:/i.test(message.subject || "") ? message.subject : "Re: " + (message.subject || "");
      $("#mail-body").value = "\n\nOn " + (message.date || "") + ", " + (message.from?.name || message.from?.address || "") + " wrote:\n" + String(message.body || "").split("\n").map((line) => "> " + line).join("\n");
      $("#mail-body").focus();
    });
  } catch (err) {
    reader.textContent = err.message;
  }
}

async function sendMail() {
  const status = $("#mail-send-status");
  status.style.color = "";
  const to = $("#mail-to").value.trim();
  const subject = $("#mail-subject").value.trim();
  const text = $("#mail-body").value;
  if (!to) { status.textContent = "Who is it going to?"; return; }
  if (!text.trim()) { status.textContent = "Write a message first."; return; }
  const button = $("#mail-send-btn");
  button.disabled = true;
  status.textContent = "Sending…";
  try {
    const result = await api("/v1/mail/send", { method: "POST", body: { to, subject, text } });
    status.style.color = "var(--green)";
    status.textContent = "Sent to " + (result.to || []).join(", ") + ".";
    $("#mail-subject").value = "";
    $("#mail-body").value = "";
    toast("Message sent");
  } catch (err) {
    status.style.color = "var(--red)";
    status.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

async function draftWithOcean() {
  const button = $("#mail-draft-btn");
  const status = $("#mail-send-status");
  button.disabled = true;
  status.textContent = "Asking Ocean to draft…";
  try {
    const prompt = $("#mail-body").value.trim() || $("#mail-subject").value.trim() || "A short professional email saying hello.";
    const response = await fetch("/v1/chat/completions", {
      method: "POST",
      headers: { authorization: "Bearer " + state.key, "content-type": "application/json" },
      body: JSON.stringify({
        model: "ocean",
        intellect: "instant",
        messages: [
          { role: "system", content: "You write the body of an email. Output only the email body text, no subject line, no markdown, no commentary. Sign as Ocean." },
          { role: "user", content: "To: " + ($("#mail-to").value || "the recipient") + "\nSubject: " + ($("#mail-subject").value || "(none)") + "\nDraft: " + prompt },
        ],
      }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || "HTTP " + response.status);
    const text = payload?.choices?.[0]?.message?.content || "";
    if (text) {
      $("#mail-body").value = text.trim();
      status.textContent = "Draft ready — edit it, then Send.";
    } else {
      status.textContent = "Ocean returned an empty draft.";
    }
  } catch (err) {
    status.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

/* ---------------- real account generator ---------------- */

function identityCard(identity, fresh) {
  return '<div class="mail-alias" data-alias="' + esc(identity.id) + '">' +
    '<div class="meta"><span class="mail-pill">' + (identity.deliverable ? "Live · delivers to inbox" : "Local identity") + "</span>" +
    (identity.label ? "<strong>" + esc(identity.label) + "</strong>" : "") +
    (identity.created_at ? "<small>" + esc(new Date(identity.created_at).toLocaleString()) + "</small>" : "") + "</div>" +
    '<code>' + esc(identity.address) + '</code>' +
    (fresh ? '<small>Password (shown now): <code>' + esc(identity.password) + "</code></small>" : "") +
    '<small>Display name: ' + esc(identity.display_name) + (identity.purpose ? " · " + esc(identity.purpose) : "") + "</small>" +
    '<div class="mail-actions">' +
    '<button type="button" class="mail-btn mail-copy" data-copy-alias="' + esc(identity.address) + '">Copy address</button>' +
    (fresh ? '<button type="button" class="mail-btn mail-copy" data-copy-text="' + esc(identity.password) + '">Copy password</button>' : "") +
    (fresh ? '<button type="button" class="mail-btn mail-copy" data-copy-text="' + esc(identity.signature) + '">Copy signature</button>' : "") +
    '<button type="button" class="mail-btn mail-copy" data-delete-alias="' + esc(identity.id) + '">Remove</button>' +
    "</div></div>";
}

function renderAliases() {
  const wrap = $("#gen-list");
  if (!state.aliases.length) {
    wrap.innerHTML = '<p class="hint" style="margin-top:12px">No generated accounts yet.</p>';
    return;
  }
  wrap.innerHTML = '<div class="mail-priv-group" style="margin-top:16px">Generated accounts (' + state.aliases.length + ")</div>" +
    state.aliases.map((alias) => identityCard({ ...alias, id: alias.id }, false)).join("");
}

async function generateAccount() {
  const button = $("#gen-btn");
  button.disabled = true;
  try {
    const label = $("#gen-label").value.trim();
    const result = await api("/v1/mail/aliases", {
      method: "POST",
      body: {
        label: label || "ocean",
        purpose: label,
        display_name: $("#gen-name").value.trim() || undefined,
        domain: $("#gen-domain").value.trim() || undefined,
        style: $("#gen-style").value,
        base: state.account?.address || undefined,
      },
    });
    const identity = result.alias;
    state.lastIdentity = identity;
    state.aliases = [identity, ...state.aliases];
    $("#gen-result").innerHTML = '<div class="mail-priv-group" style="margin-top:16px">Just created</div>' + identityCard(identity, true);
    renderAliases();
    toast("Account created · " + identity.address);
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
  }
}

async function deleteAlias(id) {
  try {
    await api("/v1/mail/aliases/" + encodeURIComponent(id), { method: "DELETE" });
    state.aliases = state.aliases.filter((alias) => alias.id !== id);
    renderAliases();
    const fresh = state.lastIdentity?.id === id;
    if (fresh) { $("#gen-result").innerHTML = ""; state.lastIdentity = null; }
    toast("Account removed");
  } catch (err) {
    toast(err.message);
  }
}

/* ---------------- boot ---------------- */

async function boot() {
  state.key = getKey();
  $("#mail-preset").addEventListener("change", (event) => applyPreset(event.target.value, false));
  applyPreset("google", false);

  if (!state.key) {
    $("#mail-gate").hidden = false;
    return;
  }
  try {
    const config = await api("/admin/mail");
    state.presets = config.presets || PRESETS;
    state.aliases = config.aliases || [];
    fillAccount(config.account);
    renderAliases();
    if (config.account?.connected) loadInbox();
  } catch (err) {
    if (/401|403|invalid|admin|forbidden/i.test(err.message)) {
      $("#mail-gate").hidden = false;
      $("#mail-gate-error").textContent = "That key was not accepted for mail settings. " + err.message;
    } else {
      toast(err.message);
    }
  }

  $("#mail-gate-save").addEventListener("click", async () => {
    const value = $("#mail-gate-key").value.trim();
    if (!value) return;
    state.key = value;
    localStorage.setItem(KEY_STORAGE, value);
    location.reload();
  });
  $("#mail-save-btn").addEventListener("click", saveAccount);
  $("#mail-test-btn").addEventListener("click", () => testAccount(false));
  $("#mail-refresh").addEventListener("click", loadInbox);
  $("#mail-send-btn").addEventListener("click", sendMail);
  $("#mail-draft-btn").addEventListener("click", draftWithOcean);
  $("#gen-btn").addEventListener("click", generateAccount);

  $("#mail-list").addEventListener("click", (event) => {
    const item = event.target.closest("[data-uid]");
    if (item) openMessage(Number(item.dataset.uid));
  });
  document.addEventListener("click", (event) => {
    const copyAlias = event.target.closest("[data-copy-alias]");
    if (copyAlias) { copy(copyAlias.dataset.copyAlias, "Address"); return; }
    const copyText = event.target.closest("[data-copy-text]");
    if (copyText) { copy(copyText.dataset.copyText, "Text"); return; }
    const del = event.target.closest("[data-delete-alias]");
    if (del) deleteAlias(del.dataset.deleteAlias);
  });
}

boot();
