const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
// The address every sample, copy button and docs snippet shows.
const PUBLIC_ORIGIN = "https://oceangm.shop";
const STORAGE_KEY = "ocean.api.key";
const LEGACY_STORAGE_KEY = "friday.api.key";
const MAX_ATTACHMENTS = 6;
const MAX_FILE_BYTES = 150 * 1024 * 1024;
const MAX_TOTAL_BYTES = 150 * 1024 * 1024;
const ATTACH_ACCEPT = "image/*,video/*,audio/*,application/pdf,.txt,.md,.markdown,.csv,.json,.xml,.yaml,.yml,.html,.css,.js,.ts,.tsx,.py,.sh,.sql,.log,.docx,.pptx,.xlsx";
const SEND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>';

const ACCESS_LEVELS = [
  { id: "admin", label: "Admin" },
  { id: "member", label: "Member" },
  { id: "tester", label: "Data tester" },
];

// Console views each access level may open. The server enforces the same
// split on its routes; this only decides what the console draws.
const VIEWS_BY_LEVEL = {
  admin: ["overview", "playground", "create", "train", "data", "docs", "keys", "settings"],
  member: ["overview", "playground", "create", "train", "docs"],
  tester: ["overview", "playground", "create", "train", "data", "docs"],
};

const state = {
  key: "",
  me: null,
  status: null,
  view: "overview",
  overview: null,
  models: [],
  keys: [],
  settings: null,
  chat: [],
  attachments: [],
  chatModel: (() => { try { return localStorage.getItem("ocean.play.model") || "ocean"; } catch { return "ocean"; } })(),
  chatIntellect: (() => { try { return localStorage.getItem("ocean.play.intellect") || "auto"; } catch { return "auto"; } })(),
  chatWeb: (() => { try { return localStorage.getItem("ocean.play.web") !== "0"; } catch { return true; } })(),
  chatTemp: 0.7,
  chatSystem: "You are Ocean, a sharp, direct assistant. Answer the question in the first sentence. No filler. Be warm but concise.",
  toolsDemo: true,
  busy: false,
  lastRequest: null,
  lastResponse: null,
  inspectorTab: "request",
  docsTab: "curl",
  viewAs: "member",
  createKind: "image",
  createBusy: false,
  creations: [],
  createResult: null,
  videoTimer: null,
  sessions: [],
  contractChecks: null,
  contractRunning: false,
  toastTimer: null,
  abort: null,
  currentRequestId: null,
  gatePlatform: null,
  chats: [],
  chatsLoaded: false,
  chatsQuery: "",
  chatsRestored: false,
  currentChatId: null,
  chatTitle: "",
  chatSaveTimer: null,
  chatSavePromise: null,
  chatSaveState: "idle",
  libraryFilter: "all",
  libraryItems: null,
  createPromptUsed: "",
};

const HANDOFF_KEY = "ocean.handoff";

function chatIdStorageKey() {
  const id = state.me?.key?.id || state.me?.key?.prefix || "default";
  return "ocean.play.chatId:" + id;
}

const TITLES = {
  overview: ["Overview", "Everything at a glance."],
  playground: ["Playground", "Talk to your endpoint. Watch the wire."],
  create: ["Create", "Images, video, voice, music and real files."],
  train: ["Train", "Reward what works and teach what does not."],
  data: ["Data", "Contract checks and the request trail."],
  keys: ["Access", "Three levels: admin, member and data tester."],
  docs: ["Docs", "Everything you need to wire it up."],
  settings: ["Settings", "Providers, routing and limits."],
};

class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

document.addEventListener("DOMContentLoaded", boot);

function boot() {
  wireGlobal();
  wirePlatformGate();
  const params = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const linkToken = params.get("session") || params.get("access") || hash.get("session");
  if (linkToken) {
    localStorage.setItem(STORAGE_KEY, linkToken);
    params.delete("session");
    params.delete("access");
    const query = params.toString();
    const keepHash = location.hash.startsWith("#/") ? location.hash : "";
    history.replaceState(null, "", location.pathname + (query ? "?" + query : "") + keepHash);
  }
  const hashKey = hash.get("key");
  const stored = linkToken || hashKey || localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY) || "";
  if (hashKey) history.replaceState(null, "", location.pathname);
  loadStatus();
  if (stored) {
    authenticate(stored, true);
  } else {
    showLogin();
  }
}

function wireGlobal() {
  $("#login-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const key = $("#login-key").value.trim();
    if (!key) return;
    authenticate(key, false);
  });
  $("#logout")?.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    state.key = "";
    state.me = null;
    state.overview = null;
    state.keys = [];
    state.settings = null;
    state.chats = [];
    state.chatsLoaded = false;
    state.chatsRestored = false;
    state.chatsQuery = "";
    state.currentChatId = null;
    state.chatTitle = "";
    state.chat = [];
    state.attachments = [];
    state.libraryItems = null;
    showLogin();
  });
  window.addEventListener("resize", () => syncPlaygroundHeight());
  $$("#rail-nav [data-view], #tabbar [data-view]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  $("#tab-more")?.addEventListener("click", openMoreSheet);
  $$("#more-sheet [data-more-close]").forEach((element) => element.addEventListener("click", closeMoreSheet));
  buildMoreSheet();
  wireScrollHeader();
  $("#endpoint-copy")?.addEventListener("click", () => {
    copyText(PUBLIC_ORIGIN + "/v1");
    toast("Base URL copied");
  });
  $("#modal-close")?.addEventListener("click", closeModal);
  $$("#modal [data-close]").forEach((element) => element.addEventListener("click", closeModal));
  $("#cmdk-open")?.addEventListener("click", openCommandPalette);
  $("#cmdk-input")?.addEventListener("input", (event) => renderCommandPalette(event.target.value));
  $("#cmdk")?.addEventListener("keydown", handleCommandKeydown);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("#modal").hidden) closeModal();
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openCommandPalette();
      return;
    }
    const target = event.target;
    const typing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !typing && $("#cmdk")?.hidden) {
      event.preventDefault();
      openCommandPalette();
      return;
    }
    // Browser shortcuts: ? opens the shortcut sheet, Alt+1..7 jump between views.
    if (event.key === "?" && !typing && !event.metaKey && !event.ctrlKey && $("#cmdk")?.hidden && $("#platform-gate")?.hidden) {
      event.preventDefault();
      showShortcuts();
      return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey && /^[1-7]$/.test(event.key) && !$("#shell").hidden && $("#platform-gate")?.hidden) {
      const order = (VIEWS_BY_LEVEL[state.viewAs] || VIEWS_BY_LEVEL.member);
      const view = order[Number(event.key) - 1];
      if (view) {
        event.preventDefault();
        setView(view);
      }
    }
  });
  document.addEventListener("click", (event) => {
    const copy = event.target.closest("[data-copy], [data-copy-text]");
    if (copy) {
      const target = copy.dataset.copy;
      const text = target ? (document.querySelector(target)?.textContent || "") : copy.dataset.copyText || "";
      if (text) {
        copyText(text);
        toast("Copied");
      }
    }
  });
  window.addEventListener("hashchange", () => {
    const view = location.hash.replace(/^#\/?/, "") || "overview";
    if (view !== state.view) setView(view, { skipHash: true });
  });
}

// ---------------- status & auth ----------------

async function loadStatus() {
  try {
    const status = await fetch("/public/status").then((response) => response.json());
    state.status = status;
    const configured = Object.entries(status.providers || {})
      .filter(([, provider]) => provider.configured)
      .map(([id]) => providerName(id));
    const loginStatus = $("#login-status");
    if (loginStatus) {
      loginStatus.innerHTML = configured.length
        ? '<span class="dot ok"></span>' + escapeHtml(configured.join(" + ") + " connected")
        : '<span class="dot bad"></span>No upstream configured yet';
    }
    const version = $("#aside-version");
    if (version) version.textContent = "v" + status.version;
    const railDot = $("#rail-dot");
    const railText = $("#rail-status-text");
    if (railDot) railDot.className = "dot " + (configured.length ? "ok" : "bad");
    if (railText) railText.textContent = configured.length ? "Endpoint live" : "No upstream";
  } catch {
    const loginStatus = $("#login-status");
    if (loginStatus) loginStatus.innerHTML = '<span class="dot bad"></span>Endpoint unreachable';
  }
}

async function authenticate(key, silent) {
  const errorElement = $("#login-error");
  if (errorElement) errorElement.textContent = "";
  try {
    const me = await api("/v1/me", { key });
    state.key = key;
    state.me = me;
    localStorage.setItem(STORAGE_KEY, key);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    showShell();
    await loadModels();
    const hashView = location.hash.replace(/^#\/?/, "");
    setView(TITLES[hashView] ? hashView : "overview", { skipHash: false });
    // A handoff link (?handoff=1) skips the first-run gate; the param is left
    // alone so a cross-document view transition is never aborted mid-flight.
    const handoff = new URLSearchParams(location.search).has("handoff");
    if (handoff) {
      setTimeout(() => {
        try {
          const next = new URLSearchParams(location.search);
          next.delete("handoff");
          history.replaceState(null, "", location.pathname + (next.toString() ? "?" + next.toString() : "") + location.hash);
        } catch {}
      }, 700);
    }
    if (!handoff && !window.OceanPlatform?.chosen?.()) openPlatformGate();
    prefetchRoutes();
  } catch (error) {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    state.key = "";
    state.me = null;
    if (!silent && errorElement) errorElement.textContent = error.message;
    showLogin();
  }
}

function showLogin() {
  $("#boot").hidden = true;
  $("#shell").hidden = true;
  $("#login").hidden = false;
  setTimeout(() => $("#login-key")?.focus(), 60);
}

function showShell() {
  $("#boot").hidden = true;
  $("#login").hidden = true;
  $("#shell").hidden = false;
  const actual = state.me?.role || (state.me?.admin ? "admin" : "member");
  state.viewAs = VIEWS_BY_LEVEL[actual] ? actual : "member";
  renderAccessSwitch();
  applyAccessVisibility();
  const railKey = $("#rail-key");
  if (railKey) {
    const label = state.me?.session?.name || state.me?.key?.name || "";
    railKey.textContent = (state.me?.key?.prefix || "") + " · " + label;
  }
  const endpointUrl = $("#endpoint-url");
  if (endpointUrl) endpointUrl.textContent = PUBLIC_ORIGIN.replace(/^https?:\/\//, "") + "/v1";
}

function renderAccessSwitch() {
  const host = $("#access-switch");
  if (!host) return;
  const actual = state.me?.role || "member";
  if (actual !== "admin") {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  host.innerHTML =
    '<span class="access-label">View as</span>' +
    ACCESS_LEVELS.map((level) =>
      '<button type="button" class="access-btn ' + (state.viewAs === level.id ? "active" : "") +
      '" data-view-as="' + level.id + '" aria-pressed="' + (state.viewAs === level.id) + '">' +
      escapeHtml(level.label) + "</button>"
    ).join("");
  $$("[data-view-as]", host).forEach((button) => {
    button.addEventListener("click", () => switchAccess(button.dataset.viewAs));
  });
}

function switchAccess(level) {
  if (!VIEWS_BY_LEVEL[level]) return;
  state.viewAs = level;
  renderAccessSwitch();
  applyAccessVisibility();
  setView(VIEWS_BY_LEVEL[level].includes(state.view) ? state.view : "overview", { skipHash: true });
}

function applyAccessVisibility() {
  const views = VIEWS_BY_LEVEL[state.viewAs] || VIEWS_BY_LEVEL.member;
  $$("#rail-nav [data-view], #tabbar [data-view]").forEach((element) => {
    element.classList.toggle("hidden", !views.includes(element.dataset.view));
  });
  const moreButton = $("#tab-more");
  if (moreButton) {
    moreButton.hidden = !$$("#tabbar [data-secondary]").some((element) => !element.classList.contains("hidden"));
  }
}

// ---------------- routing ----------------

function setView(view, { skipHash = false } = {}) {
  const allowed = VIEWS_BY_LEVEL[state.viewAs] || VIEWS_BY_LEVEL.member;
  if (!TITLES[view]) view = "overview";
  if (!allowed.includes(view)) view = "overview";
  state.view = view;
  if (!skipHash && location.hash !== "#/" + view) {
    history.replaceState(null, "", "#/" + view);
  }
  $("#page-title").textContent = TITLES[view][0];
  $("#page-sub").textContent = TITLES[view][1];
  $$("#rail-nav [data-view], #tabbar [data-view]").forEach((button) => {
    const current = button.dataset.view === view;
    button.classList.toggle("active", current);
    if (current) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const container = $("#view");
  container.innerHTML = "";
  container.classList.toggle("view-playground", view === "playground");
  if (view === "overview") renderOverview();
  if (view === "playground") renderPlayground();
  if (view === "create") renderCreate();
  if (view === "train") renderTrainView();
  if (view === "data") renderDataView();
  if (view === "keys") renderKeysView();
  if (view === "docs") renderDocs();
  if (view === "settings") renderSettingsView();
  container.scrollTop = 0;
  try { window.scrollTo(0, 0); } catch {}
  syncPlaygroundHeight();
  revealView(container);
}

function revealView(container) {
  if (typeof container.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  container.animate(
    [
      { opacity: 0, transform: "translateY(7px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
  );
}

// ---------------- overview ----------------

async function renderOverview() {
  if (state.viewAs === "admin") return renderAdminOverview();
  if (state.viewAs === "tester") return renderTesterOverview();
  return renderMemberOverview();
}

async function renderAdminOverview() {
  const container = $("#view");
  container.innerHTML = '<div class="empty">Loading the endpoint…</div>';
  try {
    const data = await api("/admin/overview");
    state.overview = data;
    const totals = data.usage?.totals || { requests: 0, tokens: 0, costUsd: 0 };
    const today = data.today || { requests: 0, tokens: 0, costUsd: 0 };
    const cache = data.cache || { hits: 0, misses: 0 };
    const hitRate = cache.hits + cache.misses > 0 ? Math.round((cache.hits / (cache.hits + cache.misses)) * 100) : 0;
    const providers = (data.providers || []).filter((provider) => provider.id !== "brain");
    const series = data.usage?.series || [];
    const mix = data.usage?.model_mix || [];
    const recent = data.recent || [];
    const baseUrl = PUBLIC_ORIGIN + "/v1";
    const brain = data.brain || {};

    container.innerHTML = `
      <section class="hero">
        <div>
          <span class="eyebrow">Live endpoint</span>
          <h2>One key. Every Gemini 4 model.</h2>
          <p>Your API is serving on <span class="mono">${escapeHtml(baseUrl)}</span>. Point any OpenAI client at this URL and go. ${brain.configured ? "Ocean has a brain: " + escapeHtml(brain.provider === "brain" ? brain.baseUrl || "a custom endpoint" : "Google Gemini, native") + "." : "Connect a brain key in Settings and Ocean answers with a real model."}</p>
          <div class="hero-actions">
            <button class="btn primary" id="go-play">Open playground</button>
            <button class="btn ghost" id="go-create">Create an image, video or file</button>
            <a class="btn ghost" href="/muse">Open Ocean Muse</a>
            <button class="btn ghost" id="copy-curl">Copy cURL</button>
            <a class="btn ghost" href="/openapi.json" target="_blank" rel="noreferrer">OpenAPI</a>
          </div>
        </div>
        <div class="hero-code">
          <div class="hero-code-head"><span>POST /v1/chat/completions</span><span class="badge ok">200</span></div>
          <pre><code>export OCEAN_BASE="${PUBLIC_ORIGIN}/v1"
curl $OCEAN_BASE/chat/completions \\
  -H "Authorization: Bearer $OCEAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "ocean",
    "messages": [
      { "role": "user",
        "content": "Hello, Ocean." }
    ]
  }'</code></pre>
        </div>
      </section>

      <section class="muse-banner">
        <div class="muse-banner-mark">
          <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".35"/><path d="M24 7a17 17 0 0 1 14.7 8.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="24" cy="24" r="4.5" fill="currentColor"/><path d="M24 24l8-8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </div>
        <div class="muse-banner-copy">
          <span class="eyebrow">Ocean Muse · phone agent</span>
          <h3>She makes the call, the message, the directions.</h3>
          <p>Open Muse on your phone, ask in your own words, and tap once to hand the prepared action to Phone, Messages, Mail, Maps or Calendar. Voice, photo reading and goals are built in.</p>
        </div>
        <a class="btn primary" href="/muse">Open Muse</a>
      </section>

      ${brain.configured ? "" : `<div class="notice"><span class="dot wait"></span><div><strong>Ocean has no brain yet.</strong> Paste a Gemini key, or any OpenAI-compatible key and base URL, in Settings. Until then the relay serves the same API through the models your account already has.</div><button class="btn sm" id="connect-gemini">Connect the brain</button></div>`}

      <div class="stat-grid">
        <div class="stat"><div class="stat-label">Requests · 14 days</div><div class="stat-value">${num(totals.requests)}</div><div class="stat-foot"><strong>${num(today.requests)}</strong> today</div></div>
        <div class="stat"><div class="stat-label">Tokens · 14 days</div><div class="stat-value">${compact(totals.tokens)}</div><div class="stat-foot">${compact(today.tokens)} today</div></div>
        <div class="stat"><div class="stat-label">Est. direct spend</div><div class="stat-value">${money(totals.costUsd)}</div><div class="stat-foot">Direct Gemini calls only</div></div>
        <div class="stat"><div class="stat-label">Cache hit rate</div><div class="stat-value">${hitRate}<small>%</small></div><div class="stat-foot">${num(cache.entries)} entries · temp 0 only</div></div>
      </div>

      <div class="grid-2">
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Requests</h2><p class="card-sub">Last 14 days, counted at this endpoint.</p></div><span class="badge neutral">14d</span></div>
          ${barChart(series)}
          <div class="chart-legend"><span><span class="swatch"></span>Requests per day</span><span class="mono">peak ${num(Math.max(0, ...series.map((day) => day.requests)))}</span></div>
        </section>
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Model mix</h2><p class="card-sub">What your keys are actually calling.</p></div></div>
          ${mix.length ? mix.map((model) => `
            <div class="mix-row"><div><div class="name">${escapeHtml(model.model || "unknown")}</div><div class="mix-bar"><span style="width:${Math.max(3, Math.round((model.requests / Math.max(1, mix[0].requests)) * 100))}%"></span></div></div><span class="count">${num(model.requests)}</span></div>
          `).join("") : '<div class="empty">No calls yet. Open the playground.</div>'}
        </section>
      </div>

      <div class="grid-2 mt-16">
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Providers</h2><p class="card-sub">Where the intelligence comes from.</p></div><button class="btn sm ghost" id="go-settings">Manage</button></div>
          ${providers.map((provider) => `
            <div class="check-row">
              <div><div class="cell-strong">${escapeHtml(provider.label || providerName(provider.id))}</div><div class="tiny muted">${escapeHtml(provider.base_url || "")} · ${num(provider.models || 0)} models</div></div>
              <span class="badge ${provider.configured ? "ok" : "err"}">${provider.configured ? "Connected" : "No key"}</span>
            </div>
          `).join("")}
        </section>
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Recent requests</h2><p class="card-sub">Metadata only. Prompt text is never stored by default.</p></div><span class="badge neutral">live</span></div>
          ${recentTable(recent)}
        </section>
      </div>
    `;

    $("#go-play")?.addEventListener("click", () => setView("playground"));
    $("#go-create")?.addEventListener("click", () => setView("create"));
    $("#go-settings")?.addEventListener("click", () => setView("settings"));
    $("#connect-gemini")?.addEventListener("click", () => {
      setView("settings");
      setTimeout(() => {
        const input = document.querySelector("#brain-key");
        input?.scrollIntoView({ block: "center", behavior: "smooth" });
        input?.focus();
      }, 120);
    });
    $("#copy-curl")?.addEventListener("click", () => {
      copyText(`curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer $OCEAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"ocean","messages":[{"role":"user","content":"Hello, Ocean."}]}'`);
      toast("cURL copied");
    });
  } catch (error) {
    container.innerHTML = `<div class="card"><h2 class="card-title">Could not load the overview</h2><p class="muted">${escapeHtml(error.message)}</p><button class="btn mt-16" id="retry-overview">Retry</button></div>`;
    $("#retry-overview")?.addEventListener("click", renderOverview);
  }
}

async function renderMemberOverview() {
  const container = $("#view");
  container.innerHTML = '<div class="empty">Loading your usage…</div>';
  try {
    const [me, usage] = await Promise.all([api("/v1/me"), api("/v1/usage?days=14")]);
    const totals = usage.totals || { requests: 0, tokens: 0, costUsd: 0 };
    const today = me.today || { requests: 0, tokens: 0, costUsd: 0 };
    const limits = me.limits || {};
    container.innerHTML = `
      <section class="hero">
        <div>
          <span class="eyebrow">Member key</span>
          <h2>You are on the endpoint.</h2>
          <p><strong>${escapeHtml(me.key.name)}</strong> can call the models its owner allows, with its own rate limit and daily caps. Keys, providers and access links belong to the admin.</p>
          <div class="hero-actions"><button class="btn primary" id="go-play">Open playground</button><button class="btn ghost" id="go-create">Create something</button><a class="btn ghost" href="/muse">Open Ocean Muse</a></div>
        </div>
        <div class="hero-code">
          <div class="hero-code-head"><span>YOUR KEY</span><span class="badge neutral">member</span></div>
          <pre><code>Authorization: Bearer ${escapeHtml(me.key.prefix)}...
Base URL: ${escapeHtml(PUBLIC_ORIGIN)}/v1
Requests/min: ${num(limits.rpm || 60)}
Daily requests: ${limits.dailyRequests == null ? "unlimited" : num(limits.dailyRequests)}
Daily tokens: ${limits.dailyTokens == null ? "unlimited" : compact(limits.dailyTokens)}</code></pre>
        </div>
      </section>
      <section class="muse-banner">
        <div class="muse-banner-mark">
          <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".35"/><path d="M24 7a17 17 0 0 1 14.7 8.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="24" cy="24" r="4.5" fill="currentColor"/><path d="M24 24l8-8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </div>
        <div class="muse-banner-copy">
          <span class="eyebrow">Ocean Muse · phone agent</span>
          <h3>She makes the call, the message, the directions.</h3>
          <p>Ask in your own words and tap once to hand the prepared action to Phone, Messages, Mail, Maps or Calendar. Voice, photo reading and goals are built in.</p>
        </div>
        <a class="btn primary" href="/muse">Open Muse</a>
      </section>
      <div class="stat-grid">
        <div class="stat"><div class="stat-label">Requests · 14 days</div><div class="stat-value">${num(totals.requests)}</div><div class="stat-foot"><strong>${num(today.requests)}</strong> today</div></div>
        <div class="stat"><div class="stat-label">Tokens · 14 days</div><div class="stat-value">${compact(totals.tokens)}</div><div class="stat-foot">${compact(today.tokens)} today</div></div>
        <div class="stat"><div class="stat-label">Est. direct spend</div><div class="stat-value">${money(totals.costUsd)}</div><div class="stat-foot">Direct Gemini calls only</div></div>
        <div class="stat"><div class="stat-label">Access level</div><div class="stat-value">${escapeHtml(roleLabel(state.viewAs))}</div><div class="stat-foot">Ask the owner to raise it</div></div>
      </div>
      <div class="card"><div class="card-head"><div><h2 class="card-title">Need more?</h2><p class="card-sub">The owner can raise your per-minute limit, daily caps or model access.</p></div></div><p class="tiny muted">Every request is metered against this key. Revocation takes effect on the next request.</p></div>
    `;
    $("#go-play")?.addEventListener("click", () => setView("playground"));
    $("#go-create")?.addEventListener("click", () => setView("create"));
  } catch (error) {
    container.innerHTML = `<div class="card"><h2 class="card-title">Could not load your usage</h2><p class="muted">${escapeHtml(error.message)}</p></div>`;
  }
}

async function renderTesterOverview() {
  const container = $("#view");
  container.innerHTML = '<div class="empty">Loading your test bench…</div>';
  try {
    const [me, usage] = await Promise.all([api("/v1/me"), api("/v1/usage?days=14")]);
    const totals = usage.totals || { requests: 0, tokens: 0, costUsd: 0 };
    const today = me.today || { requests: 0, tokens: 0, costUsd: 0 };
    const limits = me.limits || {};
    container.innerHTML =
      '<section class="hero"><div>' +
        '<span class="eyebrow">Data tester key</span>' +
        '<h2>Check the data, not the paperwork.</h2>' +
        '<p><strong>' + escapeHtml(me.key.name) + '</strong> can call every model its owner allows and read its own request log. Contract tests, sample payloads and the raw request trail live on the Data tab.</p>' +
        '<div class="hero-actions"><button class="btn primary" id="go-data">Open the data bench</button><button class="btn ghost" id="go-play">Open playground</button><button class="btn ghost" id="go-create">Create something</button></div>' +
      '</div><div class="hero-code">' +
        '<div class="hero-code-head"><span>YOUR KEY</span><span class="badge tester">data tester</span></div>' +
        '<pre><code>Authorization: Bearer ' + escapeHtml(me.key.prefix) + '...\nBase URL: ' + escapeHtml(PUBLIC_ORIGIN) + '/v1\nRequests/min: ' + num(limits.rpm || 120) + '\nDaily requests: ' + (limits.dailyRequests == null ? "unlimited" : num(limits.dailyRequests)) + '\nDaily tokens: ' + (limits.dailyTokens == null ? "unlimited" : compact(limits.dailyTokens)) + '</code></pre>' +
      '</div></section>' +
      '<div class="stat-grid">' +
        statCard("Requests · 14 days", num(totals.requests), num(today.requests) + " today") +
        statCard("Tokens · 14 days", compact(totals.tokens), compact(today.tokens) + " today") +
        statCard("Requests today", num(today.requests), limits.dailyRequests == null ? "no daily cap" : "of " + num(limits.dailyRequests)) +
        statCard("Access level", "Data tester", "Own request log · contract tests") +
      '</div>' +
      '<div class="grid-2 mt-16">' +
        '<section class="card"><div class="card-head"><div><h2 class="card-title">What this level unlocks</h2><p class="card-sub">Enough to prove the API, not enough to break it.</p></div></div>' +
          '<div class="check-row"><span>Call every model the owner allows</span><span class="badge ok">yes</span></div>' +
          '<div class="check-row"><span>Read your own request log</span><span class="badge ok">yes</span></div>' +
          '<div class="check-row"><span>Run contract tests against the endpoint</span><span class="badge ok">yes</span></div>' +
          '<div class="check-row"><span>Manage keys, providers or access links</span><span class="badge err">no</span></div>' +
        '</section>' +
        '<section class="card"><div class="card-head"><div><h2 class="card-title">Start here</h2><p class="card-sub">The fastest path to a real answer.</p></div></div>' +
          '<p class="tiny muted">Run the contract suite first. It checks health, auth, the model catalog, a live chat call and the request log in one pass, then leaves the evidence in your request trail.</p>' +
          '<div class="btnrow"><button class="btn primary" id="run-contract-quick">Run contract tests</button><a class="btn ghost" href="/openapi.json" target="_blank" rel="noreferrer">OpenAPI</a></div>' +
        '</section>' +
      '</div>';
    $("#go-data")?.addEventListener("click", () => setView("data"));
    $("#go-play")?.addEventListener("click", () => setView("playground"));
    $("#go-create")?.addEventListener("click", () => setView("create"));
    $("#run-contract-quick")?.addEventListener("click", () => { setView("data"); setTimeout(runContractTests, 60); });
  } catch (error) {
    container.innerHTML = '<div class="card"><h2 class="card-title">Could not load your test bench</h2><p class="muted">' + escapeHtml(error.message) + '</p></div>';
  }
}

function statCard(label, value, foot) {
  return '<div class="stat"><div class="stat-label">' + escapeHtml(label) + '</div><div class="stat-value">' + value + '</div><div class="stat-foot">' + foot + '</div></div>';
}

const CONTRACT_CHECKS = [
  { id: "health", label: "Health endpoint", method: "GET", path: "/healthz", detail: "200 with ok: true",
    verify: (status, body) => status === 200 && body?.ok === true },
  { id: "models", label: "Model catalog", method: "GET", path: "/v1/models", detail: "Lists at least one model",
    verify: (status, body) => status === 200 && Array.isArray(body?.data) && body.data.length > 0 },
  { id: "me", label: "Key identity", method: "GET", path: "/v1/me", detail: "Returns the role and limits",
    verify: (status, body) => status === 200 && Boolean(body?.key?.role) },
  { id: "chat", label: "Chat completion", method: "POST", path: "/v1/chat/completions", detail: "200 with choices[0].message.content",
    body: () => ({ model: state.chatModel || "ocean", messages: [{ role: "user", content: "Reply with the single word OK." }], max_tokens: 8, temperature: 0 }),
    verify: (status, body) => status === 200 && Array.isArray(body?.choices) && typeof body.choices[0]?.message?.content === "string" },
  { id: "requests", label: "Request log", method: "GET", path: "/v1/requests?limit=3", detail: "Lists your own recent calls",
    verify: (status, body) => status === 200 && Array.isArray(body?.data) },
];

function renderDataView() {
  const container = $("#view");
  container.innerHTML =
    '<div class="docs-top"><div><span class="eyebrow">Data bench</span><h2>Prove the wire, then read the trail.</h2><p>Every check runs against this endpoint with your own key. The only network call beyond this server is the model call inside the chat check.</p></div><button class="btn primary" id="run-contract">Run contract tests</button></div>' +
    '<div class="grid-2">' +
      '<section class="card"><div class="card-head"><div><h2 class="card-title">Contract checks</h2><p class="card-sub">Shape, auth, usage and the request log, end to end.</p></div><span class="badge neutral" id="contract-badge">not run</span></div><div class="check-list" id="contract-list">' + renderContractList() + '</div></section>' +
      '<section class="card"><div class="card-head"><div><h2 class="card-title">Your request log</h2><p class="card-sub">Metadata for calls made with this key. Prompt text is stored only when the admin turns it on.</p></div><button class="btn sm ghost" id="refresh-requests">Refresh</button></div><div id="request-log">Loading…</div></section>' +
    '</div>' +
    '<section class="card mt-16"><div class="card-head"><div><h2 class="card-title">Sample payloads</h2><p class="card-sub">Copy one into cURL, fetch or the OpenAI SDK.</p></div></div>' +
      '<div class="grid-2">' +
        '<div><h3 class="mini-title">Chat completion</h3><pre class="code">' + escapeHtml(chatSample()) + '</pre></div>' +
        '<div><h3 class="mini-title">Upload a file</h3><pre class="code">' + escapeHtml(fileSample()) + '</pre></div>' +
      '</div>' +
    '</section>';
  $("#run-contract")?.addEventListener("click", runContractTests);
  $("#refresh-requests")?.addEventListener("click", loadRequestLog);
  renderContractList();
  loadRequestLog();
}

function chatSample() {
  const BS = String.fromCharCode(92);
  return [
    'curl ' + PUBLIC_ORIGIN + '/v1/chat/completions ' + BS,
    '  -H "Authorization: Bearer ' + (state.me?.key?.prefix || "ocn_live_...") + '" ' + BS,
    '  -H "Content-Type: application/json" ' + BS,
    '  -d ' + String.fromCharCode(39) + '{"model":"' + (state.chatModel || "ocean") + '","messages":[{"role":"user","content":"Hello"}]}' + String.fromCharCode(39),
  ].join("\n");
}

function fileSample() {
  const BS = String.fromCharCode(92);
  return [
    'curl ' + PUBLIC_ORIGIN + '/v1/files ' + BS,
    '  -H "Authorization: Bearer ' + (state.me?.key?.prefix || "ocn_live_...") + '" ' + BS,
    '  -F "file=@receipt.jpg"',
  ].join("\n");
}

function renderContractList() {
  const host = $("#contract-list");
  const badge = $("#contract-badge");
  if (badge) {
    const checks = state.contractChecks || [];
    const passed = checks.filter((check) => check.state === "pass").length;
    const failed = checks.filter((check) => check.state === "fail").length;
    badge.className = "badge " + (failed ? "err" : checks.length ? "ok" : "neutral");
    badge.textContent = checks.length ? passed + "/" + checks.length + " pass" : "not run";
  }
  if (!host) return;
  const checks = state.contractChecks;
  if (!checks) {
    host.innerHTML = CONTRACT_CHECKS.map((check) =>
      '<div class="check-item"><div class="check-main"><div class="check-title">' + escapeHtml(check.label) + '</div><div class="check-detail">' + escapeHtml(check.method + " " + check.path + " · " + check.detail) + '</div></div><span class="badge neutral">ready</span></div>'
    ).join("");
    return;
  }
  host.innerHTML = checks.map((check) => {
    const stateLabel = { pending: "queued", running: "running", pass: "pass", fail: "fail" }[check.state] || check.state;
    const badgeClass = check.state === "pass" ? "ok" : check.state === "fail" ? "err" : check.state === "running" ? "warn" : "neutral";
    return '<div class="check-item"><div class="check-main"><div class="check-title">' + escapeHtml(check.label) + '</div><div class="check-detail">' + escapeHtml(check.detail || "") + (check.ms ? " · " + num(check.ms) + "ms" : "") + '</div></div><span class="badge ' + badgeClass + '">' + escapeHtml(stateLabel) + '</span></div>';
  }).join("");
}

async function runContractTests() {
  if (state.contractRunning) return;
  state.contractRunning = true;
  state.contractChecks = CONTRACT_CHECKS.map((check) => ({ id: check.id, label: check.label, detail: check.method + " " + check.path, state: "pending", ms: 0 }));
  renderContractList();
  for (const check of CONTRACT_CHECKS) {
    const entry = state.contractChecks.find((item) => item.id === check.id);
    entry.state = "running";
    renderContractList();
    const started = Date.now();
    try {
      const response = await fetch(check.path, {
        method: check.method,
        headers: {
          authorization: "Bearer " + state.key,
          ...(check.body ? { "content-type": "application/json" } : {}),
        },
        body: check.body ? JSON.stringify(check.body()) : undefined,
      });
      const text = await response.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch {}
      const ok = check.verify(response.status, body);
      entry.state = ok ? "pass" : "fail";
      entry.detail = ok ? check.detail : "HTTP " + response.status + (body?.error?.message ? " · " + body.error.message : "");
    } catch (error) {
      entry.state = "fail";
      entry.detail = error.message;
    }
    entry.ms = Date.now() - started;
    renderContractList();
  }
  state.contractRunning = false;
  const failed = state.contractChecks.filter((check) => check.state === "fail");
  toast(failed.length ? failed.length + " check(s) failed" : "All contract checks passed");
  loadRequestLog();
}

async function loadRequestLog() {
  const host = $("#request-log");
  if (!host) return;
  try {
    const data = await api("/v1/requests?limit=25");
    const entries = data.data || [];
    if (!entries.length) {
      host.innerHTML = '<div class="empty">No calls with this key yet. Run a contract test or open the playground.</div>';
      return;
    }
    host.innerHTML = '<div class="table-wrap"><table><thead><tr><th>Time</th><th>Model</th><th>Tokens</th><th>Latency</th><th>Status</th></tr></thead><tbody>' +
      entries.map((entry) =>
        '<tr><td class="cell-mono">' + clock(entry.ts) + '</td>' +
        '<td class="cell-strong">' + escapeHtml(entry.model || "—") + '</td>' +
        '<td class="cell-mono">' + num(entry.totalTokens) + '</td>' +
        '<td class="cell-mono">' + num(entry.latencyMs) + 'ms</td>' +
        '<td><span class="status-cell ' + (entry.status < 400 ? "ok" : "err") + '"><span class="dot ' + (entry.status < 400 ? "ok" : "bad") + '"></span>' + num(entry.status) + '</span></td></tr>'
      ).join("") + '</tbody></table></div>';
  } catch (error) {
    host.innerHTML = '<div class="empty">' + escapeHtml(error.message) + '</div>';
  }
}

function roleLabel(role) {
  return { admin: "Admin", member: "Member", tester: "Data tester" }[role] || "Member";
}

function barChart(series) {
  if (!Array.isArray(series) || !series.length) return '<div class="empty">No request data yet.</div>';
  const max = Math.max(1, ...series.map((day) => day.requests));
  return '<div class="chart">' + series.map((day, index) => {
    const height = Math.max(2, Math.round((day.requests / max) * 100));
    const label = day.date.slice(5).replace("-", "/");
    const today = index === series.length - 1;
    return `<div class="bar-col ${today ? "today" : ""}">
      <span class="tip">${num(day.requests)} req · ${compact(day.tokens)} tok</span>
      <div class="bar-track"><div class="bar" style="height:${height}%"></div></div>
      <span class="bar-label">${label}</span>
    </div>`;
  }).join("") + "</div>";
}

function recentTable(recent) {
  if (!recent.length) return '<div class="empty">No requests yet.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Model</th><th>Provider</th><th>Tokens</th><th>Latency</th><th>Status</th></tr></thead><tbody>
    ${recent.slice(0, 12).map((entry) => `<tr>
      <td class="cell-mono">${clock(entry.ts)}</td>
      <td class="cell-strong">${escapeHtml(entry.model || "—")}</td>
      <td class="cell-mono">${escapeHtml(entry.provider || "—")}</td>
      <td class="cell-mono">${num(entry.totalTokens)}</td>
      <td class="cell-mono">${num(entry.latencyMs)}ms</td>
      <td><span class="status-cell ${entry.status < 400 ? "ok" : "err"}"><span class="dot ${entry.status < 400 ? "ok" : "bad"}"></span>${entry.status}</span></td>
    </tr>`).join("")}
  </tbody></table></div>`;
}

// ---------------- playground ----------------

async function renderPlayground() {
  const container = $("#view");
  if (!state.models.length) await loadModels();
  const aliases = state.models.filter((model) => model.ocean?.alias || model.owned_by === "ocean");
  const options = (aliases.length ? aliases : [{ id: "ocean" }]).map((model) =>
    `<option value="${escapeHtml(model.id)}" ${model.id === state.chatModel ? "selected" : ""}>${escapeHtml(model.id)}</option>`
  ).join("");
  container.innerHTML = `
    <div class="playground">
      <aside class="chat-side" id="chat-side" aria-label="Saved chats">
        <div class="chat-side-head">
          <div class="chat-side-title"><strong>Chats</strong><span class="tiny muted" id="chat-count"></span></div>
          <div class="chat-side-head-actions">
            <button class="btn sm primary" id="new-chat-side" type="button">+ New</button>
            <button class="chat-side-close" id="chats-close" type="button" aria-label="Close saved chats">✕</button>
          </div>
        </div>
        <div class="chat-search-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
          <input id="chat-search" type="search" placeholder="Search chats" aria-label="Search saved chats" autocomplete="off" value="${escapeHtml(state.chatsQuery)}">
        </div>
        <div class="chat-list" id="chat-list" role="list"></div>
      </aside>
      <div class="chats-backdrop" id="chats-backdrop" aria-hidden="true"></div>
      <section class="card chat-panel">
        <div class="chat-head">
          <div class="chat-head-left">
            <button class="btn sm ghost chats-toggle" id="chats-toggle" type="button" aria-label="Open saved chats" aria-expanded="false" aria-controls="chat-side">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4v4.5H8"/><path d="M12 7.5V12l3 1.8"/></svg>
              <span>Chats</span>
            </button>
            <div class="chat-head-info">
              <strong class="chat-title" id="chat-title">${escapeHtml(state.chatTitle || "New chat")}</strong>
              <span class="chat-save-state" id="chat-save-state" data-state="idle"></span>
            </div>
          </div>
          <div class="chat-head-actions">
            <button class="btn sm ghost" id="new-chat" type="button" title="Start a new chat">New</button>
            <a class="btn sm ghost" href="#/create">Create</a>
          </div>
        </div>
        <div class="messages" id="messages" role="log" aria-live="polite" aria-label="Conversation with Ocean"></div>
        <div class="suggestions-row" id="suggestions"></div>
        <form class="composer" id="composer">
          <div class="pending hidden" id="pending"></div>
          <div class="composer-row">
            <button class="attach-btn" id="attach-btn" type="button" aria-label="Attach photos or files" title="Attach photos, PDFs, audio, video or documents (10-minute media, up to 150 MB)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5 12.5 20a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.9 17.7a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></svg>
            </button>
            <button class="attach-btn" id="library-btn" type="button" aria-label="Pull from your library" title="Pull music, images, video, voice or files from Studio, Create and uploads into this message">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><path d="M17.5 14v7M14 17.5h7"/></svg>
            </button>
            <input id="file-input" type="file" hidden multiple accept="${ATTACH_ACCEPT}">
            <textarea id="chat-input" rows="1" placeholder="Ask Ocean…" aria-label="Message"></textarea>
            <button class="send-btn" id="send-btn" type="submit" aria-label="Send">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>
            </button>
          </div>
          <div class="play-controls">
            <div class="play-tools">
              <label>Model <select id="chat-model">${options}</select></label>
              <span class="tiny muted" id="attach-note">Photos, PDFs, audio, video or documents · 10-min media · 150 MB</span>
              <label class="play-temp">Temp <input type="range" id="chat-temp" class="range" min="0" max="1.5" step="0.1" value="${state.chatTemp}"><span class="mono tiny" id="temp-val">${state.chatTemp.toFixed(1)}</span></label>
              <label class="row" style="gap:6px;cursor:pointer"><span class="switch"><input type="checkbox" id="tools-demo" ${state.toolsDemo ? "checked" : ""}><span></span></span><span>Weather tool</span></label>
              <label class="row" style="gap:6px;cursor:pointer" title="Let Ocean search the live web when a question needs current facts"><span class="switch"><input type="checkbox" id="web-search" ${state.chatWeb ? "checked" : ""}><span></span></span><span>Web</span></label>
              <button class="btn sm ghost" type="button" id="toggle-system">System prompt</button>
            </div>
            <div class="play-tools">
              <label>Intellect
                <select id="chat-intellect">
                  <option value="auto">Adaptive</option>
                  <option value="instant">Instant</option>
                  <option value="standard">Standard</option>
                  <option value="deep">Deep reasoning</option>
                  <option value="max">Maximum reasoning</option>
                </select>
              </label>
              <span class="tiny muted" id="intellect-note">Adaptive thinks longer on hard questions.</span>
            </div>
          </div>
          <div id="system-wrap" class="hidden">
            <div class="field"><label for="system-prompt">System prompt</label><textarea id="system-prompt" rows="3">${escapeHtml(state.chatSystem)}</textarea></div>
          </div>
        </form>
      </section>
      <section class="card inspector">
        <div class="tabs" id="inspector-tabs">
          <button class="tab ${state.inspectorTab === "request" ? "active" : ""}" data-tab="request">Request</button>
          <button class="tab ${state.inspectorTab === "response" ? "active" : ""}" data-tab="response">Response</button>
          <button class="tab ${state.inspectorTab === "curl" ? "active" : ""}" data-tab="curl">cURL</button>
        </div>
        <div class="inspector-body" id="inspector-body"></div>
        <div class="inspector-foot"><span id="inspector-model">${escapeHtml(state.chatModel)}</span><span id="inspector-latency">ready</span></div>
      </section>
    </div>
  `;
  renderMessages();
  renderSuggestions();
  renderInspector();
  renderPending();
  renderChatList();
  renderChatTitle();
  setChatSaveState(state.chatSaveState || "idle");
  const messagesEl = $("#messages");
  if (messagesEl && !messagesEl.dataset.copyWired) {
    messagesEl.dataset.copyWired = "1";
    messagesEl.addEventListener("click", (event) => {
      const feedbackButton = event.target.closest("[data-feedback]");
      if (feedbackButton) {
        sendFeedback(Number(feedbackButton.dataset.index), feedbackButton.dataset.feedback);
        return;
      }
      const button = event.target.closest("[data-copy-index]");
      if (!button) return;
      const message = state.chat[Number(button.dataset.copyIndex)];
      if (!message || !message.content) return;
      navigator.clipboard.writeText(message.content).then(
        () => toast("Copied"),
        () => toast("Copy blocked by the browser")
      );
    });
  }
  $("#attach-btn").addEventListener("click", () => $("#file-input").click());
  $("#library-btn").addEventListener("click", () => openLibrary());
  $("#file-input").addEventListener("change", (event) => {
    addFiles(event.target.files);
    event.target.value = "";
  });
  const panel = $(".chat-panel");
  if (panel) {
    panel.addEventListener("dragover", (event) => {
      if (!event.dataTransfer) return;
      event.preventDefault();
      panel.classList.add("dragging");
    });
    panel.addEventListener("dragleave", () => panel.classList.remove("dragging"));
    panel.addEventListener("drop", (event) => {
      event.preventDefault();
      panel.classList.remove("dragging");
      if (event.dataTransfer) addFiles(event.dataTransfer.files);
    });
  }
  $("#chat-input").addEventListener("paste", (event) => {
    const files = Array.from(event.clipboardData?.files || []);
    if (files.length) {
      event.preventDefault();
      addFiles(files);
    }
  });
  const sendButton = $("#send-btn");
  if (sendButton) {
    sendButton.addEventListener("click", (event) => {
      if (state.busy && state.abort) {
        event.preventDefault();
        state.abort.abort();
      }
    });
  }
  $("#chat-model").addEventListener("change", (event) => {
    state.chatModel = event.target.value;
    try { localStorage.setItem("ocean.play.model", state.chatModel); } catch (error) {}
    $("#inspector-model").textContent = state.chatModel;
  });
  $("#chat-temp").addEventListener("input", (event) => {
    state.chatTemp = Number(event.target.value);
    $("#temp-val").textContent = state.chatTemp.toFixed(1);
  });
  $("#tools-demo").addEventListener("change", (event) => {
    state.toolsDemo = event.target.checked;
    const note = $("#intellect-note");
    if (note) note.textContent = (state.chatIntellect === "auto" ? "Adaptive thinks longer on hard questions." : "") + (state.toolsDemo ? " Tools take a single pass." : "");
  });
  $("#web-search").addEventListener("change", (event) => {
    state.chatWeb = event.target.checked;
    try { localStorage.setItem("ocean.play.web", state.chatWeb ? "1" : "0"); } catch (error) {}
  });
  const intellectSelect = $("#chat-intellect");
  if (intellectSelect) {
    const intellectNotes = {
      auto: "Adaptive thinks longer on hard questions.",
      instant: "One fast pass. Cheapest and quickest.",
      standard: "One careful pass with a reasoning contract.",
      deep: "Plan, draft, critique and revise. Slower, stronger.",
      max: "Two or three drafts, a judge, synthesis and a critique. Slowest, strongest.",
    };
    const syncIntellectNote = () => {
      const note = $("#intellect-note");
      if (note) note.textContent = (intellectNotes[state.chatIntellect] || "") + (state.toolsDemo ? " Tools take a single pass." : "");
    };
    intellectSelect.value = state.chatIntellect;
    syncIntellectNote();
    intellectSelect.addEventListener("change", (event) => {
      state.chatIntellect = event.target.value;
      try { localStorage.setItem("ocean.play.intellect", state.chatIntellect); } catch (error) {}
      syncIntellectNote();
    });
  }
  $("#toggle-system").addEventListener("click", () => $("#system-wrap").classList.toggle("hidden"));
  $("#system-prompt").addEventListener("input", (event) => { state.chatSystem = event.target.value; });
  $("#composer").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.busy) return;
    const input = $("#chat-input");
    const text = input.value.trim();
    if (!text && !state.attachments.length) return;
    const attachments = state.attachments.slice();
    input.value = "";
    input.style.height = "auto";
    clearPending();
    await waitForUploads(attachments);
    sendMessage(text, { attachments });
  });
  $("#chat-input").addEventListener("input", (event) => {
    event.target.style.height = "auto";
    event.target.style.height = Math.min(96, event.target.scrollHeight) + "px";
  });
  $("#chat-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      $("#composer").requestSubmit();
    }
  });
  $$("#inspector-tabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.inspectorTab = tab.dataset.tab;
      $$("#inspector-tabs .tab").forEach((other) => other.classList.toggle("active", other === tab));
      renderInspector();
    });
  });
  // Saved chats: sidebar (desktop) or drawer (tablet / phone).
  $("#chats-toggle")?.addEventListener("click", () => setChatDrawer(!$("#chat-side")?.classList.contains("open")));
  $("#chats-close")?.addEventListener("click", () => setChatDrawer(false));
  $("#chats-backdrop")?.addEventListener("click", () => setChatDrawer(false));
  $("#new-chat")?.addEventListener("click", () => startNewChat());
  $("#new-chat-side")?.addEventListener("click", () => startNewChat());
  let searchTimer = null;
  $("#chat-search")?.addEventListener("input", (event) => {
    state.chatsQuery = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadChats(), 220);
  });
  $("#chat-list")?.addEventListener("click", (event) => {
    const openButton = event.target.closest("[data-chat-open]");
    if (openButton) { openChat(openButton.dataset.chatOpen); return; }
    const pinButton = event.target.closest("[data-chat-pin]");
    if (pinButton) { togglePinChat(pinButton.dataset.chatPin); return; }
    const renameButton = event.target.closest("[data-chat-rename]");
    if (renameButton) { beginRenameChat(renameButton.dataset.chatRename); return; }
    const deleteButton = event.target.closest("[data-chat-delete]");
    if (deleteButton) { confirmDeleteChat(deleteButton.dataset.chatDelete); return; }
  });
  bootPlaygroundChats();
}

function renderSuggestions() {
  const wrap = $("#suggestions");
  if (!wrap) return;
  const prompts = [
    "Explain your own API in one paragraph.",
    "Generate an image of a neon-lit Dublin street in the rain, 16:9",
    "Write a Python function that tails a log file.",
    "Use the weather tool for Dublin.",
    "Return JSON with three startup names.",
  ];
  wrap.innerHTML = prompts.map((prompt) => `<button type="button" class="btn sm ghost" data-prompt="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`).join("");
  $$("[data-prompt]", wrap).forEach((button) => {
    button.addEventListener("click", () => sendMessage(button.dataset.prompt));
  });
}

// ---------------- saved chats, handoff and the pull library ----------------

function syncPlaygroundHeight() {
  const container = $("#view");
  if (!container || !container.classList.contains("view-playground")) return;
  if (window.matchMedia("(max-width: 980px)").matches) {
    const top = container.getBoundingClientRect().top + window.scrollY;
    const tabbar = $("#tabbar");
    const tabHeight = tabbar && getComputedStyle(tabbar).display !== "none" ? tabbar.getBoundingClientRect().height : 0;
    const height = Math.max(300, Math.round(window.innerHeight - top - tabHeight - 10));
    container.style.setProperty("--play-h", height + "px");
  } else {
    container.style.removeProperty("--play-h");
  }
}

function setChatDrawer(open) {
  const side = $("#chat-side");
  if (!side) return;
  side.classList.toggle("open", Boolean(open));
  $("#chats-backdrop")?.classList.toggle("show", Boolean(open));
  $("#chats-toggle")?.setAttribute("aria-expanded", String(Boolean(open)));
}

function chatMessageForSave(message) {
  if (!message || !["user", "assistant", "tool"].includes(message.role)) return null;
  if (message.streaming && !message.content) return null;
  const out = { role: message.role };
  if (typeof message.content === "string") out.content = message.content;
  if (message.ts) out.ts = message.ts;
  if (message.attachments?.length) {
    const saved = message.attachments
      .filter((item) => item && (item.id || item.url || item.name))
      .map((item) => {
        const entry = { name: item.name || "file", mime: item.mime || "", size: item.size || 0 };
        if (item.id) entry.id = item.id;
        const url = item.url || (item.previewUrl && /^https?:/.test(item.previewUrl) ? item.previewUrl : "");
        if (url) entry.url = url;
        if (item.kind) entry.kind = item.kind;
        if (item.duration_seconds != null) entry.duration_seconds = item.duration_seconds;
        return entry;
      });
    if (saved.length) out.attachments = saved;
  }
  for (const key of ["reasoning", "reasoningSteps", "webLinks", "tool_calls", "intellect", "model", "latency", "usage", "web", "prompt", "requestId", "feedback"]) {
    if (message[key] !== undefined && message[key] !== null && message[key] !== "") out[key] = message[key];
  }
  return out;
}

function currentChatMessages() {
  return state.chat.map(chatMessageForSave).filter(Boolean);
}

function setChatSaveState(next) {
  state.chatSaveState = next || "idle";
  const el = $("#chat-save-state");
  if (!el) return;
  el.dataset.state = state.chatSaveState;
  el.textContent = { saving: "Saving…", error: "Not saved", saved: "Saved", idle: "" }[state.chatSaveState] || "";
}

function chatSummaryFrom(chat) {
  return {
    id: chat.id,
    object: "ocean.chat.summary",
    title: chat.title || "Untitled chat",
    preview: chat.preview || "",
    message_count: Array.isArray(chat.messages) ? chat.messages.length : (chat.message_count || 0),
    created_at: chat.created_at,
    updated_at: chat.updated_at,
    pinned: Boolean(chat.pinned),
    model: chat.model || null,
    surface: chat.surface || "playground",
  };
}

function sortChatSummaries(list) {
  return list.slice().sort((a, b) => {
    const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pin) return pin;
    return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
  });
}

function updateChatSummary(chat) {
  if (!chat || !chat.id) return;
  const summary = chatSummaryFrom(chat);
  const needle = state.chatsQuery.trim().toLowerCase();
  const matches = !needle || (summary.title + " " + summary.preview).toLowerCase().includes(needle);
  const rest = state.chats.filter((item) => item.id !== chat.id);
  if (matches) rest.push(summary);
  state.chats = sortChatSummaries(rest);
  renderChatList();
}

function renderChatList() {
  const host = $("#chat-list");
  const countEl = $("#chat-count");
  if (countEl) countEl.textContent = state.chats.length ? state.chats.length + (state.chatsQuery.trim() ? " found" : " saved") : "";
  if (!host) return;
  if (!state.chatsLoaded && !state.chats.length) {
    host.innerHTML = '<div class="chat-empty">Loading chats…</div>';
    return;
  }
  if (!state.chats.length) {
    host.innerHTML = '<div class="chat-empty">' + (state.chatsQuery.trim() ? "No chats match that search." : "No saved chats yet. Every reply you send is saved here automatically.") + "</div>";
    return;
  }
  host.innerHTML = state.chats.map((chat) => {
    const active = chat.id === state.currentChatId;
    const meta = [timeAgo(chat.updated_at)];
    if (chat.message_count) meta.push(chat.message_count + (chat.message_count === 1 ? " message" : " messages"));
    if (chat.surface === "talk") meta.push("Talk");
    return `<div class="chat-item${active ? " active" : ""}${chat.pinned ? " pinned" : ""}" role="listitem" data-chat-id="${escapeHtml(chat.id)}">
      <button type="button" class="chat-open" data-chat-open="${escapeHtml(chat.id)}" aria-current="${active ? "true" : "false"}">
        <span class="chat-title">${escapeHtml(chat.title || "Untitled chat")}</span>
        <span class="chat-sub">${escapeHtml(meta.join(" · "))}</span>
      </button>
      <div class="chat-acts">
        <button type="button" class="chat-act" data-chat-pin="${escapeHtml(chat.id)}" aria-label="${chat.pinned ? "Unpin chat" : "Pin chat"}" title="${chat.pinned ? "Unpin" : "Pin to top"}">${chat.pinned ? "★" : "☆"}</button>
        <button type="button" class="chat-act" data-chat-rename="${escapeHtml(chat.id)}" aria-label="Rename chat" title="Rename">✎</button>
        <button type="button" class="chat-act danger" data-chat-delete="${escapeHtml(chat.id)}" aria-label="Delete chat" title="Delete">✕</button>
      </div>
    </div>`;
  }).join("");
}

function renderChatTitle() {
  const el = $("#chat-title");
  if (el) el.textContent = state.chatTitle || "New chat";
  const stateEl = $("#chat-save-state");
  if (stateEl) setChatSaveState(state.chatSaveState);
}

async function loadChats() {
  try {
    const query = state.chatsQuery.trim();
    const payload = await api("/v1/chats?limit=80" + (query ? "&q=" + encodeURIComponent(query) : ""));
    state.chats = payload.data || [];
    state.chatsLoaded = true;
  } catch {
    if (!state.chatsLoaded) state.chatsLoaded = true;
  }
  renderChatList();
}

function queueChatSave() {
  clearTimeout(state.chatSaveTimer);
  state.chatSaveTimer = null;
  const run = async () => {
    const messages = currentChatMessages();
    if (!messages.length) return null;
    setChatSaveState("saving");
    try {
      if (!state.currentChatId) {
        const chat = await api("/v1/chats", { method: "POST", body: { messages, model: state.chatModel, surface: "playground" } });
        state.currentChatId = chat.id;
        state.chatTitle = chat.title || "";
        try { localStorage.setItem(chatIdStorageKey(), chat.id); } catch {}
        updateChatSummary(chat);
      } else {
        const chat = await api("/v1/chats/" + encodeURIComponent(state.currentChatId), { method: "PATCH", body: { messages } });
        state.chatTitle = chat.title || state.chatTitle;
        updateChatSummary(chat);
      }
      setChatSaveState("saved");
      renderChatTitle();
      return state.currentChatId;
    } catch (error) {
      setChatSaveState("error");
      throw error;
    }
  };
  const next = (state.chatSavePromise || Promise.resolve()).catch(() => {}).then(run);
  state.chatSavePromise = next;
  return next;
}

function scheduleChatSave(delay = 700) {
  if (!state.chat.length) return;
  clearTimeout(state.chatSaveTimer);
  state.chatSaveTimer = setTimeout(() => { queueChatSave().catch(() => {}); }, delay);
}

async function saveChatNow() {
  if (!state.chat.length && !state.currentChatId) return null;
  return queueChatSave().catch(() => null);
}

function clearChatView() {
  state.currentChatId = null;
  state.chatTitle = "";
  state.chat = [];
  state.attachments = [];
  state.lastRequest = null;
  state.lastResponse = null;
  try { localStorage.removeItem(chatIdStorageKey()); } catch {}
  renderPending();
  renderMessages();
  renderInspector();
  renderChatTitle();
  setChatSaveState("idle");
  renderChatList();
}

async function startNewChat({ focus = true } = {}) {
  if (state.busy && state.abort) { try { state.abort.abort(); } catch {} }
  try { await saveChatNow(); } catch {}
  clearChatView();
  setChatDrawer(false);
  if (focus) setTimeout(() => $("#chat-input")?.focus(), 30);
}

function applyLoadedChat(chat) {
  state.currentChatId = chat.id;
  state.chatTitle = chat.title || "";
  try { localStorage.setItem(chatIdStorageKey(), chat.id); } catch {}
  state.chat = (chat.messages || []).map((message) => ({
    ...message,
    streaming: false,
    attachments: (message.attachments || []).map((item) => ({
      ...item,
      uid: Math.random().toString(36).slice(2, 9),
      status: "ready",
      previewUrl: item.url && /^image\//.test(item.mime || "") ? item.url : null,
    })),
  }));
  state.attachments = [];
  state.lastRequest = null;
  state.lastResponse = null;
  state.chatSaveState = "saved";
  renderPending();
  renderMessages();
  renderInspector();
  renderChatTitle();
  renderChatList();
}

async function openChat(id) {
  if (!id) return;
  if (id === state.currentChatId) { setChatDrawer(false); return; }
  if (state.busy && state.abort) { try { state.abort.abort(); } catch {} }
  try { await saveChatNow(); } catch {}
  try {
    const chat = await api("/v1/chats/" + encodeURIComponent(id));
    applyLoadedChat(chat);
    setChatDrawer(false);
    const messagesEl = $("#messages");
    if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight;
    toast("Opened · " + (chat.title || "saved chat"));
  } catch (error) {
    toast(error.message);
    loadChats();
  }
}

async function restoreLastChat() {
  let savedId = null;
  try { savedId = localStorage.getItem(chatIdStorageKey()); } catch {}
  if (!savedId) return;
  try {
    const chat = await api("/v1/chats/" + encodeURIComponent(savedId));
    if (state.chat.length || state.busy || state.view !== "playground" || !$("#messages")) return;
    applyLoadedChat(chat);
  } catch {
    try { localStorage.removeItem(chatIdStorageKey()); } catch {}
  }
}

function bootPlaygroundChats() {
  const handoff = readHandoff();
  if (handoff) {
    state.chatsRestored = true;
    applyHandoff(handoff);
    loadChats();
    return;
  }
  loadChats();
  if (!state.chatsRestored) {
    state.chatsRestored = true;
    if (!state.chat.length) restoreLastChat();
  }
}

function beginRenameChat(id) {
  const host = $("#chat-list");
  const items = host ? Array.from(host.querySelectorAll("[data-chat-id]")) : [];
  const row = items.find((item) => item.dataset.chatId === id);
  const titleEl = row?.querySelector(".chat-title");
  if (!titleEl) return;
  const existing = state.chats.find((chat) => chat.id === id);
  const current = existing?.title || titleEl.textContent || "";
  const input = document.createElement("input");
  input.className = "chat-rename";
  input.value = current;
  input.maxLength = 90;
  input.setAttribute("aria-label", "Chat name");
  titleEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    if (save && value && value !== current) {
      try {
        const chat = await api("/v1/chats/" + encodeURIComponent(id), { method: "PATCH", body: { title: value } });
        updateChatSummary(chat);
        if (state.currentChatId === id) { state.chatTitle = chat.title; renderChatTitle(); }
        toast("Chat renamed");
        return;
      } catch (error) { toast(error.message); }
    }
    renderChatList();
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); finish(true); }
    else if (event.key === "Escape") { event.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("click", (event) => event.stopPropagation());
}

async function togglePinChat(id) {
  const chat = state.chats.find((item) => item.id === id);
  if (!chat) return;
  try {
    const updated = await api("/v1/chats/" + encodeURIComponent(id), { method: "PATCH", body: { pinned: !chat.pinned } });
    updateChatSummary(updated);
    toast(updated.pinned ? "Pinned to top" : "Unpinned");
  } catch (error) { toast(error.message); }
}

function confirmDeleteChat(id) {
  const chat = state.chats.find((item) => item.id === id);
  if (!chat) return;
  confirmModal({
    title: "Delete this chat?",
    message: "“" + (chat.title || "Untitled chat") + "” will be removed from your saved chats. This cannot be undone.",
    confirmLabel: "Delete",
    danger: true,
    onConfirm: async () => {
      await api("/v1/chats/" + encodeURIComponent(id), { method: "DELETE" });
      state.chats = state.chats.filter((item) => item.id !== id);
      if (state.currentChatId === id) clearChatView();
      else renderChatList();
      toast("Chat deleted");
    },
  });
}

function readHandoff() {
  let raw = null;
  try {
    raw = localStorage.getItem(HANDOFF_KEY);
    if (raw) localStorage.removeItem(HANDOFF_KEY);
  } catch { return null; }
  if (!raw) return null;
  let data = null;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || typeof data !== "object") return null;
  if (data.at && Date.now() - data.at > 15 * 60 * 1000) return null;
  return data;
}

function attachmentFromItem(item) {
  const mime = item.mime || item.mime_type || "application/octet-stream";
  const url = item.url || "";
  return {
    uid: Math.random().toString(36).slice(2, 9),
    file: null,
    name: item.name || item.filename || "file",
    mime,
    size: item.size ?? item.bytes ?? 0,
    status: "ready",
    id: item.id || item.file_id || null,
    dataUrl: null,
    url,
    previewUrl: url && /^image\//.test(mime) ? url : null,
    duration_seconds: item.duration_seconds,
  };
}

function addExistingAttachment(item) {
  const id = item && (item.id || item.file_id);
  if (!id) { toast("That item has no saved file to attach."); return false; }
  if (state.attachments.some((existing) => existing.id === id)) { toast("Already attached."); return true; }
  if (state.attachments.length >= MAX_ATTACHMENTS) { toast("Up to " + MAX_ATTACHMENTS + " files per message."); return false; }
  state.attachments.push(attachmentFromItem({ ...item, id }));
  renderPending();
  return true;
}

async function applyHandoff(data) {
  if (state.chat.length) await startNewChat({ focus: false });
  const input = $("#chat-input");
  if (input && typeof data.prompt === "string" && data.prompt.trim()) {
    input.value = data.prompt.slice(0, 4000);
    input.dispatchEvent(new Event("input"));
  }
  let attached = 0;
  for (const item of (Array.isArray(data.attachments) ? data.attachments.slice(0, MAX_ATTACHMENTS) : [])) {
    if (addExistingAttachment(item)) attached += 1;
  }
  const source = data.source ? data.source + " → " : "";
  if (data.send && ((input && input.value.trim()) || state.attachments.length)) {
    const text = input ? input.value.trim() : "";
    if (input) { input.value = ""; input.style.height = "auto"; }
    const attachments = state.attachments.slice();
    clearPending();
    await waitForUploads(attachments);
    sendMessage(text, { attachments });
    return;
  }
  toast(source + "loaded in chat" + (attached ? " with " + attached + " file" + (attached === 1 ? "" : "s") : "") + " — press send");
  setTimeout(() => input?.focus(), 60);
}

function handoffToChat(payload) {
  try {
    localStorage.setItem(HANDOFF_KEY, JSON.stringify({ ...payload, at: Date.now() }));
  } catch {
    toast("Could not stage that handoff.");
    return;
  }
  if (state.view === "playground") {
    const data = readHandoff();
    if (data) applyHandoff(data);
  } else {
    setView("playground");
  }
}

function libraryCategory(item) {
  const purpose = String(item.purpose || "");
  const mime = String(item.mime || "");
  if (purpose === "assistant" || purpose === "user") return { id: "upload", label: "Upload" };
  if (purpose === "composition" || purpose.includes("music") || /midi/.test(mime)) return { id: "music", label: "Music" };
  if (item.kind === "image") return { id: "image", label: "Image" };
  if (item.kind === "video") return { id: "video", label: "Video" };
  if (item.kind === "audio") return { id: "voice", label: "Voice" };
  return { id: "doc", label: "Doc" };
}

async function loadLibraryItems() {
  const [creations, files] = await Promise.all([
    api("/v1/creations?limit=100").catch(() => ({ data: [] })),
    api("/v1/files").catch(() => ({ data: [] })),
  ]);
  const map = new Map();
  for (const item of [...(creations.data || []), ...(files.data || [])]) {
    if (!item || !item.id) continue;
    const prev = map.get(item.id) || {};
    map.set(item.id, {
      id: item.id,
      name: item.filename || prev.name || "file",
      mime: item.mime_type || item.mime || prev.mime || "",
      size: item.bytes ?? prev.size ?? 0,
      kind: item.kind || prev.kind || "file",
      purpose: item.purpose || prev.purpose || "",
      url: item.url || prev.url || "",
      duration_seconds: item.duration_seconds ?? prev.duration_seconds,
      created_at: item.created_at || prev.created_at || 0,
    });
  }
  return Array.from(map.values()).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

function renderLibrary(items, filter) {
  const host = $("#library");
  if (!host) return;
  const categories = ["music", "image", "video", "voice", "doc", "upload"];
  const labels = { music: "Music", image: "Images", video: "Video", voice: "Voice", doc: "Docs", upload: "Uploads" };
  const counts = {};
  items.forEach((item) => {
    const cat = libraryCategory(item).id;
    counts[cat] = (counts[cat] || 0) + 1;
  });
  const tabs = [["all", "All", items.length], ...categories.filter((id) => counts[id]).map((id) => [id, labels[id], counts[id]])];
  const shown = items.filter((item) => filter === "all" || libraryCategory(item).id === filter);
  const isAdded = (id) => state.attachments.some((attachment) => attachment.id === id);
  const rows = shown.map((item) => {
    const cat = libraryCategory(item);
    const mime = item.mime || "";
    const thumb = mime.startsWith("image/") && item.url
      ? `<img src="${escapeHtml(item.url)}" alt="" loading="lazy">`
      : `<span>${escapeHtml(mime.includes("midi") ? "MIDI" : (fileExtension(item.name) || cat.label.slice(0, 4).toUpperCase()))}</span>`;
    const metaBits = [cat.label, item.duration_seconds ? formatDuration(item.duration_seconds) : "", formatBytes(item.size), item.created_at ? timeAgo(new Date(item.created_at * 1000).toISOString()) : ""].filter(Boolean);
    const added = isAdded(item.id);
    return `<button type="button" class="library-item${added ? " added" : ""}" data-library-pick="${escapeHtml(item.id)}" role="listitem">
      <span class="library-thumb">${thumb}</span>
      <span class="library-main"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(metaBits.join(" · "))}</small></span>
      <span class="library-add">${added ? "Added ✓" : "Attach"}</span>
    </button>`;
  }).join("");
  host.innerHTML =
    `<div class="library-tabs" role="tablist">${tabs.map(([id, label, count]) => `<button type="button" class="library-tab${filter === id ? " active" : ""}" data-library-filter="${id}" role="tab" aria-selected="${filter === id}">${escapeHtml(label)} <span>${count}</span></button>`).join("")}</div>` +
    `<div class="library-list">${rows || '<div class="library-note">Nothing here yet. Compose in Studio or make something in Create and it lands here.</div>'}</div>` +
    `<div class="library-foot"><span class="tiny muted">Tap to attach to your next message · up to ${MAX_ATTACHMENTS} files</span><button type="button" class="btn sm primary" data-library-done>Done</button></div>`;
  host.onclick = (event) => {
    const tab = event.target.closest("[data-library-filter]");
    if (tab) { state.libraryFilter = tab.dataset.libraryFilter; renderLibrary(items, state.libraryFilter); return; }
    const done = event.target.closest("[data-library-done]");
    if (done) { closeModal(); setTimeout(() => $("#chat-input")?.focus(), 40); return; }
    const pick = event.target.closest("[data-library-pick]");
    if (!pick) return;
    const item = items.find((entry) => entry.id === pick.dataset.libraryPick);
    if (item && addExistingAttachment(item)) {
      toast(item.name + " attached — ask Ocean about it");
      renderLibrary(items, filter);
    }
  };
}

async function openLibrary() {
  state.libraryItems = null;
  state.libraryFilter = "all";
  openModal("Pull from your library", '<div id="library" class="library"><div class="library-note">Loading your music, images, videos, voice and files…</div></div>');
  try {
    const items = await loadLibraryItems();
    renderLibrary(items, state.libraryFilter);
  } catch (error) {
    const host = $("#library");
    if (host) host.innerHTML = '<div class="library-note">' + escapeHtml(error.message) + "</div>";
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const total = Math.round(seconds);
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

function fileExtension(name) {
  const match = /\.([a-z0-9]+)$/i.exec(String(name || ""));
  return match ? match[1].slice(0, 4).toUpperCase() : "FILE";
}

function renderPending() {
  const wrap = $("#pending");
  if (!wrap) return;
  wrap.classList.toggle("hidden", !state.attachments.length);
  wrap.innerHTML = state.attachments.map((attachment) => {
    const thumb = attachment.previewUrl
      ? `<img src="${escapeHtml(attachment.previewUrl)}" alt="">`
      : `<span>${escapeHtml(fileExtension(attachment.name))}</span>`;
    const status = attachment.status === "uploading" ? "Uploading…" : attachment.status === "error" ? "Failed" : [formatDuration(attachment.duration_seconds), formatBytes(attachment.size)].filter(Boolean).join(" · ");
    return `<div class="attachment ${attachment.status}" data-uid="${escapeHtml(attachment.uid)}" title="${escapeHtml(attachment.name)}">
      <div class="attachment-thumb">${thumb}</div>
      <div class="attachment-body"><span class="attachment-name">${escapeHtml(attachment.name)}</span><span class="attachment-meta">${escapeHtml(status)}</span></div>
      <button type="button" class="attachment-remove" data-remove="${escapeHtml(attachment.uid)}" aria-label="Remove ${escapeHtml(attachment.name)}">×</button>
    </div>`;
  }).join("");
  $$("[data-remove]", wrap).forEach((button) => {
    button.addEventListener("click", () => removeAttachment(button.dataset.remove));
  });
}

function addFiles(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (state.attachments.length >= MAX_ATTACHMENTS) {
      toast(`Up to ${MAX_ATTACHMENTS} files per message.`);
      break;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast(`${file.name || "That file"} is over 150 MB. Audio and video can be up to 10 minutes.`);
      continue;
    }
    const total = state.attachments.reduce((sum, attachment) => sum + attachment.size, 0) + file.size;
    if (total > MAX_TOTAL_BYTES) {
      toast("Attachments are limited to 150 MB in total per message.");
      continue;
    }
    const attachment = {
      uid: Math.random().toString(36).slice(2, 9),
      file,
      name: file.name || "photo",
      mime: file.type || "application/octet-stream",
      size: file.size,
      status: "uploading",
      id: null,
      dataUrl: null,
      previewUrl: /^image\/(png|jpe?g|webp|gif|avif)$/.test(file.type) ? URL.createObjectURL(file) : null,
    };
    state.attachments.push(attachment);
    attachment.upload = uploadAttachment(attachment);
  }
  renderPending();
}

async function uploadAttachment(attachment) {
  try {
    const form = new FormData();
    form.append("file", attachment.file, attachment.name);
    const response = await fetch("/v1/files", {
      method: "POST",
      headers: { authorization: "Bearer " + state.key },
      body: form,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = new Error(payload?.error?.message || "upload failed (" + response.status + ")");
      failure.fatal = response.status >= 400 && response.status < 500;
      throw failure;
    }
    attachment.id = payload.id;
    attachment.url = payload.url || null;
    attachment.kind = payload.kind || null;
    attachment.duration_seconds = payload.duration_seconds;
    attachment.status = "ready";
  } catch (error) {
    if (error?.fatal) {
      attachment.status = "error";
      toast(attachment.name + ": " + error.message);
    } else {
      try {
        attachment.dataUrl = await readAsDataUrl(attachment.file);
        attachment.status = "ready";
      } catch {
        attachment.status = "error";
        toast(attachment.name + ": " + (error?.message || "upload failed"));
      }
    }
  }
  renderPending();
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error("could not read the file"));
    reader.readAsDataURL(file);
  });
}

function removeAttachment(uid) {
  state.attachments = state.attachments.filter((attachment) => attachment.uid !== uid);
  renderPending();
}

function clearPending() {
  state.attachments = [];
  renderPending();
}

function waitForUploads(attachments) {
  const jobs = attachments.map((attachment) => attachment.upload).filter(Boolean);
  return Promise.all(jobs.map((job) => job.catch(() => {})));
}

function attachmentPart(attachment) {
  if (attachment.id) return { type: "file", file: { file_id: attachment.id } };
  if (attachment.dataUrl) return { type: "file", file: { filename: attachment.name, file_data: attachment.dataUrl } };
  return null;
}

function renderMessages() {
  const wrap = $("#messages");
  if (!wrap) return;
  if (!state.chat.length) {
    wrap.innerHTML = `<div class="msg msg-assistant"><div class="msg-bubble"><p>I am Ocean, running on your own endpoint. Ask me anything.</p><p class="tiny muted">The Web toggle lets me search live pages when a question needs current facts. The weather toggle gives me one real function to call. The inspector shows the exact request and response.</p></div></div>`;
    return;
  }
  wrap.innerHTML = state.chat.map((message, index) => {
    const mine = message.role === "user";
    if (message.role === "tool") {
      return `<div class="msg msg-tool"><div class="msg-bubble">tool · ${escapeHtml(message.name || "result")}\n${escapeHtml(truncate(message.content, 500))}</div></div>`;
    }
    const content = message.streaming && !message.content
      ? '<div class="msg-thinking"><span class="thinking-dot"></span><span class="thinking-dot"></span><span class="thinking-dot"></span>' + (message.reasoningSteps?.length ? '<span class="thinking-label">' + escapeHtml(message.reasoningSteps[message.reasoningSteps.length - 1].name) + '…</span>' : '') + '</div>'
      : markdown(message.content || "");
    const attachments = mine && message.attachments?.length
      ? `<div class="msg-attachments">${message.attachments.map((attachment) => attachment.previewUrl
          ? `<img src="${escapeHtml(attachment.previewUrl)}" alt="${escapeHtml(attachment.name)}">`
          : `<span class="msg-file">${escapeHtml(attachment.name)}</span>`).join("")}</div>`
      : "";
    const copyButton = !mine && !message.streaming && message.content
      ? `<button type="button" class="msg-copy" data-copy-text="${escapeHtml(message.content)}">Copy</button>`
      : "";
    const reasoningSteps = Array.isArray(message.reasoningSteps) ? message.reasoningSteps : [];
    const reasoningText = String(message.reasoning || "").trim();
    const waitingForFirstToken = Boolean(message.streaming && !String(message.content || "").trim() && !reasoningText && !reasoningSteps.length);
    const imagePending = Boolean(message.imagePending);
    const hasThoughts = Boolean(reasoningText || reasoningSteps.length || waitingForFirstToken || imagePending || message.imageError || message.videoPending);
    let thoughtHtml = "";
    if (hasThoughts) {
      const stepHtml = reasoningSteps.length
        ? '<ul class="thought-steps">' + reasoningSteps.map((step) => (
          '<li class="thought-step' + (step.error ? ' failed' : '') + '">' +
          '<span class="step-name">' + escapeHtml(step.name || step.phase || 'step') + '</span>' +
          (step.verdict ? '<span class="step-meta">' + escapeHtml(step.verdict) + '</span>' : '') +
          (step.ms ? '<span class="step-meta">' + (Math.round(step.ms / 100) / 10) + 's</span>' : '') +
          (step.skipped ? '<span class="step-meta">skipped</span>' : '') +
          (step.error ? '<span class="step-meta">' + escapeHtml(truncate(step.error, 120)) + '</span>' : '') +
          '</li>'
        )).join('') + '</ul>'
        : '';
      const reasonHtml = reasoningText ? '<div class="thought-reasoning">' + escapeHtml(reasoningText) + '</div>' : '';
      const pendingHtml = waitingForFirstToken && !reasoningText
        ? '<div class="thought-pending">' + (reasoningSteps.length
            ? '<span>' + escapeHtml(reasoningSteps[reasoningSteps.length - 1].name || 'Working') + '…</span>'
            : '<span class="thinking-dot"></span><span class="thinking-dot"></span><span class="thinking-dot"></span><span>Working through it…</span>') + '</div>'
        : '';
      const imageHtml = imagePending
        ? '<div class="thought-pending"><span class="thinking-dot"></span><span>Generating image…</span></div>'
        : (message.imageError ? '<div class="thought-pending">Image: ' + escapeHtml(message.imageError) + '</div>' : '');
      const videoHtml = message.videoPending
        ? '<div class="thought-pending"><span class="thinking-dot"></span><span>Rendering video…</span></div>'
        : (message.videoMeta?.status === "failed" ? '<div class="thought-pending">Video: ' + escapeHtml(message.videoMeta.error || "render failed") + '</div>' : '');
      const summaryRight = message.streaming
        ? '<span class="thoughts-live">Live</span>'
        : (reasoningSteps.length ? '<span class="tiny muted">' + reasoningSteps.length + ' step' + (reasoningSteps.length === 1 ? '' : 's') + '</span>' : '');
      thoughtHtml = '<details class="thoughts"' + ((message.streaming || hasThoughts) ? ' open' : '') + '>' +
        '<summary><span>Thought process</span>' + summaryRight + '</summary>' +
        '<div class="thoughts-body">' + stepHtml + reasonHtml + pendingHtml + imageHtml + videoHtml + '</div>' +
        '</details>';
    }
    const meta = [];
    if (message.intellect?.mode) {
      const requested = message.intellect.requested && message.intellect.requested !== message.intellect.mode
        ? ' (' + escapeHtml(message.intellect.requested) + ' requested)'
        : '';
      meta.push('intellect: ' + escapeHtml(message.intellect.mode) + requested + (message.intellect.fallback ? ' · fallback' : ''));
    }
    if (message.model) meta.push(escapeHtml(message.model));
    if (message.latency) meta.push(message.latency + "ms");
    if (message.usage) meta.push(num(message.usage.total_tokens || 0) + " tok");
    if (message.web) meta.push("web: " + escapeHtml(message.web));
    if (message.cached) meta.push("cache hit");
    const tools = message.tool_calls?.length
      ? `<div class="msg-meta">${message.tool_calls.map((call) => "→ " + escapeHtml(call.function?.name || "tool") + "(" + escapeHtml(truncate(call.function?.arguments || "", 80)) + ")").join("<br>")}</div>`
      : "";
    const feedback = !mine && !message.streaming && message.content && !message.error
      ? `<div class="msg-feedback" role="group" aria-label="Reward this reply">
          <button type="button" class="feedback-btn ${message.feedback === "up" ? "active" : ""}" data-feedback="up" data-index="${index}" aria-label="Good reply" aria-pressed="${message.feedback === "up"}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 11v9H4v-9z"/><path d="M7 11l4-8a2 2 0 0 1 2 2v5h5.2a2 2 0 0 1 2 2.4l-1.4 6.6a2 2 0 0 1-2 2H7"/></svg>
          </button>
          <button type="button" class="feedback-btn ${message.feedback === "down" ? "active" : ""}" data-feedback="down" data-index="${index}" aria-label="Bad reply" aria-pressed="${message.feedback === "down"}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 13V4h3v9z"/><path d="M17 13l-4 8a2 2 0 0 1-2-2v-5H5.8a2 2 0 0 1-2-2.4l1.4-6.6a2 2 0 0 1 2-2H17"/></svg>
          </button>
          <span class="tiny muted">${message.feedback === "up" ? "Rewarded · Ocean will lean into that" : message.feedback === "down" ? "Noted · Ocean will learn from it" : "Rate this reply to train Ocean"}</span>
        </div>`
      : "";
    return `<div class="msg ${mine ? "msg-user" : "msg-assistant"}" data-index="${index}">
      ${thoughtHtml}
      <div class="msg-bubble">${attachments}${content}</div>
      ${!mine && message.webLinks?.length && window.OceanMarkdown?.renderLinks ? window.OceanMarkdown.renderLinks(message.webLinks) : ""}
      ${tools}
      ${copyButton}
      ${feedback}
      ${meta.length ? `<div class="msg-meta">${meta.join(" · ")}</div>` : ""}
    </div>`;
  }).join("");
  wrap.scrollTop = wrap.scrollHeight;
}

function renderInspector() {
  const body = $("#inspector-body");
  if (!body) return;
  const request = state.lastRequest;
  const response = state.lastResponse;
  if (state.inspectorTab === "request") {
    body.innerHTML = request
      ? '<pre class="code">' + escapeHtml(JSON.stringify(request, null, 2)) + "</pre>"
      : '<div class="empty">Send a message to see the request.</div>';
  } else if (state.inspectorTab === "response") {
    if (!response) {
      body.innerHTML = '<div class="empty">No response yet.</div>';
    } else {
      const usage = response.usage || {};
      body.innerHTML = `
        <div class="metrics">
          <div class="metric"><span>Latency</span><strong>${num(response.latencyMs || 0)}ms</strong></div>
          <div class="metric"><span>Model</span><strong>${escapeHtml(response.model || "—")}</strong></div>
          <div class="metric"><span>Tokens in</span><strong>${num(usage.prompt_tokens || 0)}</strong></div>
          <div class="metric"><span>Tokens out</span><strong>${num(usage.completion_tokens || 0)}</strong></div>
        </div>
        <pre class="code">${escapeHtml(JSON.stringify(response.payload || response, null, 2))}</pre>
      `;
    }
  } else {
    const curl = request
      ? `curl ${PUBLIC_ORIGIN}/v1/chat/completions \\
  -H "Authorization: Bearer \$OCEAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(request)}'`
      : `curl ${PUBLIC_ORIGIN}/v1/chat/completions \\
  -H "Authorization: Bearer \$OCEAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"ocean","messages":[{"role":"user","content":"Hello"}]}'`;
    body.innerHTML = '<div class="snippet-wrap"><button class="btn sm ghost copy-chip" data-copy-text="' + escapeHtml(curl) + '">Copy</button><pre class="code">' + escapeHtml(curl) + "</pre></div>";
  }
  const latency = $("#inspector-latency");
  if (latency) latency.textContent = response?.latencyMs ? response.latencyMs + "ms" : "ready";
}

async function sendMessage(text, { toolRound = 0, attachments = [] } = {}) {
  if (state.busy) return;
  const usable = attachments.filter((attachment) => attachment.id || attachment.dataUrl);
  if (!text && !usable.length) {
    toast("That attachment did not upload. Try again.");
    return;
  }
  if (!state.chat.length || state.chat[state.chat.length - 1]?.role !== "tool") {
    state.chat.push({ role: "user", content: text, attachments });
  }
  const assistant = { role: "assistant", content: "", streaming: true, tool_calls: [], prompt: lastUserPromptText() };
  state.chat.push(assistant);
  renderMessages();
  scheduleChatSave(350);

  const messages = [];
  if (state.chatSystem.trim()) messages.push({ role: "system", content: state.chatSystem.trim() });
  for (const message of state.chat) {
    if (message === assistant) continue;
    if (message.role === "tool") {
      messages.push({ role: "tool", tool_call_id: message.tool_call_id, name: message.name, content: message.content });
    } else if (message.tool_calls?.length) {
      messages.push({ role: message.role, content: message.content, tool_calls: message.tool_calls });
    } else if (message.role === "user" && message.attachments?.length) {
      const parts = [];
      if (message.content) parts.push({ type: "text", text: message.content });
      for (const attachment of message.attachments) {
        const part = attachmentPart(attachment);
        if (part) parts.push(part);
      }
      messages.push({ role: "user", content: parts.length ? parts : "" });
    } else {
      messages.push({ role: message.role, content: message.content });
    }
  }

  const body = {
    model: state.chatModel,
    messages,
    temperature: state.chatTemp,
    stream: true,
    stream_options: { include_usage: true },
    intellect: state.chatIntellect,
    web: state.chatWeb ? "auto" : false,
  };
  if (state.toolsDemo) {
    body.tools = [{
      type: "function",
      function: {
        name: "get_weather",
        description: "Get the current weather for a city.",
        parameters: {
          type: "object",
          properties: { city: { type: "string", description: "City name" } },
          required: ["city"],
        },
      },
    }];
    body.tool_choice = "auto";
  }

  state.lastRequest = body;
  state.busy = true;
  const sendBtn = $("#send-btn");
  if (sendBtn) {
    sendBtn.disabled = false;
    sendBtn.innerHTML = STOP_ICON;
    sendBtn.setAttribute("aria-label", "Stop");
    sendBtn.title = "Stop";
  }
  $("#inspector-model").textContent = state.chatModel;
  renderInspector();
  const started = Date.now();
  let usage = null;
  let reasoning = "";
  const toolCalls = new Map();

  try {
    state.currentRequestId = null;
    state.lastWeb = null;
    await streamChat(body, (event) => {
      if (event.type === "text") {
        assistant.content += event.text;
        renderMessages();
      } else if (event.type === "reasoning") {
        reasoning += event.text;
        assistant.reasoning = reasoning;
        renderMessages();
      } else if (event.type === "tool") {
        const index = event.call.index ?? 0;
        const current = toolCalls.get(index) || { id: "", type: "function", function: { name: "", arguments: "" } };
        if (event.call.id) current.id = event.call.id;
        if (event.call.function?.name) current.function.name += event.call.function.name;
        if (event.call.function?.arguments) current.function.arguments += event.call.function.arguments;
        toolCalls.set(index, current);
      } else if (event.type === "usage") {
        usage = event.usage;
      } else if (event.type === "image") {
        assistant.imagePending = false;
        assistant.imageError = null;
        if (!assistant.content.includes(event.url)) {
          assistant.content += (assistant.content ? "\n\n" : "") + "![Generated image](" + event.url + ")";
        }
        renderMessages();
      } else if (event.type === "video") {
        assistant.videoPending = false;
        if (!assistant.content.includes(event.url)) {
          assistant.content += (assistant.content ? "\n\n" : "") + "![video](" + event.url + ")";
        }
        renderMessages();
      } else if (event.type === "meta") {
        assistant.meta = assistant.meta || {};
        if (event.meta?.intellect) {
          assistant.intellect = { ...(assistant.intellect || {}), ...event.meta.intellect };
          if (event.meta.intellect.step) {
            assistant.reasoningSteps = assistant.reasoningSteps || [];
            assistant.reasoningSteps.push(event.meta.intellect.step);
          }
          renderMessages();
        }
        if (event.meta?.image) {
          assistant.imageMeta = { ...(assistant.imageMeta || {}), ...event.meta.image };
          assistant.imagePending = event.meta.image.status === "generating";
          if (event.meta.image.status === "generated") assistant.imageError = null;
          if (event.meta.image.status === "failed") assistant.imageError = event.meta.image.error || "Image generation failed.";
          renderMessages();
        }
        if (event.meta?.image_error) {
          assistant.imageError = event.meta.image_error;
          assistant.imagePending = false;
          renderMessages();
        }
        if (event.meta?.video) {
          assistant.videoMeta = { ...(assistant.videoMeta || {}), ...event.meta.video };
          assistant.videoPending = event.meta.video.status === "generating" || event.meta.video.status === "processing";
          renderMessages();
        }
        if (event.meta?.web?.links?.length) {
          assistant.webLinks = event.meta.web.links;
          renderMessages();
        }
        if (event.meta && !event.meta.intellect && !event.meta.image && !event.meta.image_error && !event.meta.video && !event.meta.web) assistant.meta = event.meta;
      }
    });

    assistant.streaming = false;
    assistant.imagePending = false;
    assistant.videoPending = false;
    assistant.requestId = state.currentRequestId;
    assistant.tool_calls = Array.from(toolCalls.values()).filter((call) => call.function.name);
    assistant.usage = usage;
    assistant.latency = Date.now() - started;
    assistant.model = state.chatModel;
    if (state.lastWeb) assistant.web = state.lastWeb;
    if (reasoning) assistant.reasoning = reasoning;
    state.lastResponse = {
      model: state.chatModel,
      latencyMs: assistant.latency,
      usage,
      payload: {
        model: state.chatModel,
        content: assistant.content,
        tool_calls: assistant.tool_calls,
        reasoning: reasoning || undefined,
        intellect: assistant.intellect || undefined,
        usage,
      },
    };
    renderMessages();
    renderInspector();
    queueChatSave().catch(() => {});

    if (assistant.tool_calls.length && state.toolsDemo && toolRound < 2) {
      for (const call of assistant.tool_calls) {
        const args = safeParse(call.function.arguments);
        const result = call.function.name === "get_weather"
          ? { city: args.city || "unknown", temp_c: 14, condition: "clear", wind_kph: 11 }
          : { error: "unknown tool" };
        state.chat.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.function.name,
          content: JSON.stringify(result),
        });
      }
      state.busy = false;
      $("#send-btn").disabled = false;
      await sendMessage("", { toolRound: toolRound + 1 });
      return;
    }
  } catch (error) {
    assistant.streaming = false;
    assistant.content = assistant.content || "Request failed: " + error.message;
    assistant.error = true;
    state.lastResponse = { model: state.chatModel, latencyMs: Date.now() - started, usage, payload: { error: error.message } };
    renderMessages();
    renderInspector();
    queueChatSave().catch(() => {});
    toast(error.message);
  } finally {
    state.busy = false;
    const button = $("#send-btn");
    if (button) {
      button.disabled = false;
      button.innerHTML = SEND_ICON;
      button.setAttribute("aria-label", "Send");
      button.title = "Send";
    }
    state.abort = null;
  }
}

async function streamChat(body, onEvent) {
  const controller = new AbortController();
  state.abort = controller;
  const response = await fetch("/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + state.key,
    },
    body: JSON.stringify(body),
    signal: controller.signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new ApiError(payload?.error?.message || "HTTP " + response.status, response.status, payload);
  }
  state.currentRequestId = response.headers.get("x-request-id") || null;
  state.lastWeb = response.headers.get("x-ocean-web") || null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const dataLines = raw.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6));
      if (!dataLines.length) continue;
      const data = dataLines.join("\n");
      if (data === "[DONE]") return;
      let json;
      try { json = JSON.parse(data); } catch { continue; }
      if (json.error) throw new ApiError(json.error.message || "Stream failed", 502, json);
      if (json.ocean) onEvent({ type: "meta", meta: json.ocean });
      if (json.usage) onEvent({ type: "usage", usage: json.usage });
      const delta = json.choices?.[0]?.delta;
      if (delta) {
        if (delta.content) onEvent({ type: "text", text: delta.content });
        if (delta.reasoning_content || delta.reasoning) onEvent({ type: "reasoning", text: delta.reasoning_content || delta.reasoning });
        if (Array.isArray(delta.tool_calls)) {
          for (const call of delta.tool_calls) onEvent({ type: "tool", call });
        }
        if (Array.isArray(delta.images)) {
          for (const image of delta.images) {
            if (image.image_url?.url) onEvent({ type: "image", url: image.image_url.url });
          }
        }
        if (Array.isArray(delta.videos)) {
          for (const video of delta.videos) {
            const videoUrl = video?.video_url?.url || video?.url;
            if (videoUrl) onEvent({ type: "video", url: videoUrl });
          }
        }
      }
    }
  }
}

// ---------------- keys ----------------

// ---------------- create ----------------

const CREATE_KINDS = [
  { id: "image", label: "Image", verb: "Generate image", placeholder: "A moody product shot of a black ceramic mug on wet slate, morning light, shallow depth of field" },
  { id: "video", label: "Video", verb: "Generate video", placeholder: "A red ball bouncing across a wooden floor, slow motion, warm afternoon light" },
  { id: "voice", label: "Voice", verb: "Generate voice", placeholder: "Paste the script you want Ocean to read out loud…" },
  { id: "music", label: "Music", verb: "Generate music", placeholder: "A calm lo-fi beat with vinyl crackle, warm keys, no vocals" },
  { id: "file", label: "File", verb: "Generate file", placeholder: "A one-page project brief for a coffee subscription startup" },
];

const CREATE_VOICES = ["Kore", "Puck", "Charon", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr", "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat"];

const CREATE_FORMATS = [
  ["pdf", "PDF document"], ["docx", "Word document"], ["xlsx", "Excel workbook"],
  ["pptx", "PowerPoint deck"], ["csv", "CSV"], ["md", "Markdown"], ["html", "HTML page"],
  ["svg", "SVG image"], ["txt", "Text"], ["json", "JSON"], ["ics", "Calendar"], ["zip", "ZIP archive"],
];

const aspectSizes = {
  "1:1": "1024x1024", "16:9": "1536x1024", "9:16": "1024x1536",
  "4:3": "1536x1024", "3:4": "1024x1536", "3:2": "1536x1024", "2:3": "1024x1536",
};

function createKind() {
  return CREATE_KINDS.find((kind) => kind.id === state.createKind) || CREATE_KINDS[0];
}

function renderCreate() {
  const container = $("#view");
  state.createBusy = false;
  const kind = createKind();
  container.innerHTML =
    '<div class="create">' +
      '<section class="card create-panel">' +
        '<div class="create-head"><div><h2 class="card-title">Make something</h2><p class="card-sub">Pick a kind, describe it, and Ocean builds the file.</p></div><span class="badge ok">Live</span></div>' +
        '<div class="kind-tabs" role="tablist">' +
          CREATE_KINDS.map((item) => '<button type="button" class="kind-tab ' + (item.id === kind.id ? "active" : "") + '" data-kind="' + item.id + '" role="tab" aria-selected="' + (item.id === kind.id) + '">' + item.label + "</button>").join("") +
        "</div>" +
        '<form id="create-form">' +
          '<textarea id="create-prompt" placeholder="' + escapeHtml(kind.placeholder) + '" aria-label="Prompt"></textarea>' +
          '<div class="create-options" id="create-options">' + createOptionsHtml(kind.id) + "</div>" +
          '<div class="create-actions"><span class="tiny muted" id="create-note">' + escapeHtml(createNote(kind.id)) + '</span><button class="btn primary" id="create-go" type="submit">' + escapeHtml(kind.verb) + "</button></div>" +
        "</form>" +
        '<div class="create-status" id="create-status"></div>' +
        '<div id="create-result"></div>' +
      "</section>" +
      '<section class="card">' +
        '<div class="card-head"><div><h2 class="card-title">Your creations</h2><p class="card-sub">Everything this key has generated, newest first.</p></div><button class="btn sm ghost" id="refresh-creations" type="button">Refresh</button></div>' +
        '<div class="creations" id="creations"><div class="empty creations-empty">Loading…</div></div>' +
      "</section>" +
    "</div>";

  $$("#view [data-kind]").forEach((button) => {
    button.addEventListener("click", () => {
      state.createKind = button.dataset.kind;
      state.createResult = null;
      renderCreate();
    });
  });
  $("#create-form").addEventListener("submit", submitCreate);
  const ref = $("#create-reference");
  if (ref) {
    ref.addEventListener("change", () => {
      const file = ref.files?.[0];
      const label = $("#reference-label");
      if (label) label.textContent = file ? file.name : "No image";
    });
  }
  $("#refresh-creations").addEventListener("click", () => loadCreations());
  const creationsHost = $("#creations");
  if (creationsHost) {
    creationsHost.addEventListener("click", (event) => {
      const button = event.target.closest("[data-ask-creation]");
      if (!button) return;
      const item = state.creations.find((entry) => entry.id === button.dataset.askCreation);
      if (!item) return;
      const mime = String(item.mime_type || "");
      const kindLabel = item.kind === "audio" ? (mime.includes("midi") ? "MIDI file" : "audio track") : (item.kind || "file");
      handoffToChat({
        prompt: 'I made this ' + kindLabel + ' in Create ("' + item.filename + '"). Look at it, tell me what works, and suggest how to make it better.',
        attachments: [{ id: item.id, name: item.filename, mime, size: item.bytes || 0, url: item.url }],
        source: "Create",
      });
    });
  }
  if (state.createResult) showCreateResult(state.createResult);
  renderCreations();
  loadCreations();
}

function createNote(kind) {
  if (kind === "image") return "Gemini 3 Pro Image · up to 8K UHD";
  if (kind === "video") return "Gemini Omni · 8K export available";
  if (kind === "voice") return "Gemini TTS · up to 4,000 characters";
  if (kind === "music") return "Lyria 3.5 · instrumental or vocal";
  return "Built on this server · no provider needed for the file itself";
}

function createOptionsHtml(kind) {
  if (kind === "image" || kind === "video") {
    const aspects = kind === "image" ? ["1:1", "16:9", "9:16", "4:3", "3:4"] : ["16:9", "9:16"];
    return '<div class="field"><label for="create-aspect">Aspect</label><select id="create-aspect">' +
      aspects.map((value) => '<option value="' + value + '">' + value + "</option>").join("") +
      '</select></div>' +
      (kind === "image"
        ? '<div class="field"><label for="create-model">Model</label><select id="create-model"><option value="ocean-image">Ocean Image (Pro)</option><option value="ocean-image-fast">Ocean Image Fast</option></select></div>' +
          '<div class="field"><label for="create-quality">Quality</label><select id="create-quality"><option value="standard">Standard</option><option value="8k">8K UHD · 7680 px</option></select></div>'
        : '<div class="field"><label for="create-resolution">Resolution</label><select id="create-resolution"><option value="720p">720p</option><option value="1080p">1080p</option><option value="4k">4K UHD</option><option value="8k">8K UHD · 7680 px</option></select></div>') +
      '<div class="field" style="grid-column:1/-1"><label for="create-reference">Reference image</label><input id="create-reference" type="file" accept="image/*"><span class="hint" id="reference-label">Optional: Ocean edits or starts from this image</span></div>';
  }
  if (kind === "voice") {
    return '<div class="field"><label for="create-voice">Voice</label><select id="create-voice">' +
      CREATE_VOICES.map((voice) => '<option value="' + voice + '">' + voice + "</option>").join("") +
      '</select></div><div class="field"><label for="create-style">Style</label><input id="create-style" type="text" placeholder="warm and confident"></div>';
  }
  if (kind === "music") {
    return '<div class="field"><label for="create-music-hint">Length</label><select id="create-music-hint"><option value="short">Around 15 seconds</option><option value="full">Full clip</option></select></div>';
  }
  return '<div class="field"><label for="create-format">Format</label><select id="create-format">' +
    CREATE_FORMATS.map((pair) => '<option value="' + pair[0] + '">' + pair[1] + "</option>").join("") +
    '</select></div><div class="field"><label for="create-title">Title</label><input id="create-title" type="text" placeholder="Optional file title"></div>';
}

function setCreateStatus(html) {
  const host = $("#create-status");
  if (host) host.innerHTML = html;
}

function setCreateBusy(busy, label) {
  state.createBusy = busy;
  const button = $("#create-go");
  if (button) {
    button.disabled = busy;
    button.textContent = busy ? "Working…" : createKind().verb;
  }
  if (busy) setCreateStatus('<div class="progress-line"><span class="spinner"></span><span>' + escapeHtml(label || "Generating…") + "</span></div>");
}

function createError(error) {
  const message = error?.payload?.error?.message || error?.message || "That did not work.";
  const retry = error?.payload?.error?.retry_after
    ? '<div class="create-note">Quota resets at ' + escapeHtml(new Date(error.payload.error.retry_after).toLocaleString()) + ".</div>"
    : "";
  const speakable = state.createKind === "voice" && "speechSynthesis" in window
    ? '<div style="margin-top:8px"><button class="btn sm ghost" id="speak-here" type="button">Read this script aloud here instead</button></div>'
    : "";
  setCreateStatus('<div class="create-error">' + escapeHtml(message) + speakable + "</div>" + retry);
  $("#speak-here")?.addEventListener("click", () => {
    const text = $("#create-prompt")?.value?.trim();
    if (!text) return;
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const female = voices.find((voice) => /female|samantha|victoria|karen|moira|tessa|zira|aria|jenny|sonia/i.test(voice.name));
    if (female) utterance.voice = female;
    utterance.rate = 1;
    utterance.pitch = 1.05;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  });
}

async function referenceImage() {
  const input = $("#create-reference");
  const file = input?.files?.[0];
  if (!file) return null;
  return readAsDataUrl(file);
}

async function submitCreate(event) {
  event.preventDefault();
  if (state.createBusy) return;
  const prompt = $("#create-prompt").value.trim();
  if (!prompt) {
    $("#create-prompt").focus();
    return;
  }
  const kind = state.createKind;
  state.createPromptUsed = prompt;
  try {
    if (kind === "image") await createImage(prompt);
    else if (kind === "video") await createVideo(prompt);
    else if (kind === "voice") await createVoice(prompt);
    else if (kind === "music") await createMusic(prompt);
    else await createFile(prompt);
    loadCreations();
  } catch (error) {
    setCreateBusy(false);
    createError(error);
  }
}

async function createImage(prompt) {
  setCreateBusy(true, "Painting your image…");
  const aspect = $("#create-aspect").value;
  const model = $("#create-model").value;
  const quality = $("#create-quality")?.value || "standard";
  const body = quality === "8k"
    ? { model, prompt, size: "8k", aspect_ratio: aspect, response_format: "url" }
    : { model, prompt, size: aspectSizes[aspect] || "1024x1024", response_format: "url" };
  const reference = await referenceImage();
  if (reference) body.image = reference;
  const payload = await api("/v1/images/generations", { method: "POST", body });
  const item = payload.data?.[0];
  if (!item) throw new Error("The provider returned no image.");
  setCreateBusy(false);
  setCreateStatus("");
  state.createResult = { kind: "image", url: item.url, file_id: item.file_id, mime: item.mime_type, filename: "ocean-image." + (item.mime_type === "image/jpeg" ? "jpg" : item.mime_type === "image/webp" ? "webp" : "png"), model: payload.model, width: item.width || payload.ocean?.width, height: item.height || payload.ocean?.height };
  showCreateResult(state.createResult);
  toast(payload.ocean?.fallback ? "Gemini was unavailable, so the free fallback drew it" : (quality === "8k" ? "8K image ready" : "Image ready"));
}

async function createVideo(prompt) {
  setCreateBusy(true, "Starting the render…");
  const body = {
    prompt,
    aspect_ratio: $("#create-aspect").value,
    resolution: $("#create-resolution").value,
  };
  const reference = await referenceImage();
  if (reference) body.image = reference;
  const job = await api("/v1/videos/generations", { method: "POST", body });
  setCreateStatus('<div class="progress-line"><span class="spinner"></span><span>Rendering with Gemini Omni… 0s</span></div>');
  await pollVideoJob(job.id);
}

async function pollVideoJob(id) {
  const started = Date.now();
  let job = null;
  while (Date.now() - started < 6 * 60 * 1000) {
    await sleep(3000);
    if (state.view !== "create") {
      state.createBusy = false;
      return;
    }
    try {
      job = await api("/v1/videos/" + id);
    } catch (error) {
      setCreateBusy(false);
      createError(error);
      return;
    }
    if (job.status === "completed") {
      setCreateBusy(false);
      setCreateStatus("");
      state.createResult = { kind: "video", url: job.file.url, filename: job.file.filename, mime: job.file.mime_type, file_id: job.file.id, model: job.model, fallback: job.ocean?.fallback, width: job.output?.width, height: job.output?.height };
      showCreateResult(state.createResult);
      toast(job.ocean?.fallback ? "Gemini video was unavailable, so Ocean made a local motion render" : "Video ready");
      loadCreations();
      return;
    }
    if (job.status === "failed") {
      setCreateBusy(false);
      setCreateStatus('<div class="create-error">' + escapeHtml(job.error?.message || "The render failed.") + "</div>");
      return;
    }
    setCreateStatus('<div class="progress-line"><span class="spinner"></span><span>Rendering with Gemini Omni… ' + job.elapsed_s + "s</span></div>");
  }
  setCreateBusy(false);
  setCreateStatus('<div class="create-error">The render is taking longer than expected. Check Your creations in a minute.</div>');
}

async function createVoice(prompt) {
  setCreateBusy(true, "Recording her voice…");
  const payload = await api("/v1/audio/speech", {
    method: "POST",
    body: {
      model: "ocean-voice",
      input: prompt,
      voice: $("#create-voice").value,
      instructions: $("#create-style").value.trim() || undefined,
      format: "json",
    },
  });
  setCreateBusy(false);
  setCreateStatus("");
  state.createResult = { kind: "audio", url: payload.url, filename: "ocean-voice.wav", mime: payload.mime_type, file_id: payload.file_id, model: payload.model };
  showCreateResult(state.createResult);
  toast("Voice ready");
}

async function createMusic(prompt) {
  setCreateBusy(true, "Composing…");
  const length = $("#create-music-hint")?.value;
  const body = { prompt, model: "ocean-music" };
  if (length === "short") body.seconds = 15;
  const payload = await api("/v1/audio/music", { method: "POST", body });
  setCreateBusy(false);
  setCreateStatus("");
  state.createResult = { kind: "audio", url: payload.url, filename: payload.mime_type?.includes("wav") ? "ocean-music.wav" : "ocean-music.mp3", mime: payload.mime_type, file_id: payload.file_id, model: payload.model, fallback: payload.ocean?.fallback, music: true };
  showCreateResult(state.createResult);
  toast(payload.ocean?.fallback ? "Hosted music was unavailable, so the local synth made this" : "Music ready");
}

async function createFile(prompt) {
  setCreateBusy(true, "Writing the file…");
  const format = $("#create-format").value;
  const title = $("#create-title").value.trim();
  const payload = await api("/v1/files/generate", { method: "POST", body: { format, prompt, title: title || undefined } });
  setCreateBusy(false);
  setCreateStatus("");
  state.createResult = { kind: "file", url: payload.file.url, filename: payload.file.filename, mime: payload.file.mime_type, bytes: payload.file.bytes, file_id: payload.file.id, format: payload.format, model: payload.label };
  showCreateResult(state.createResult);
  toast(payload.label + " ready");
}

function creationAttachment(result) {
  if (!result || !result.file_id) return [];
  return [{ id: result.file_id, name: result.filename, mime: result.mime, size: result.bytes || 0, url: result.url }];
}

function askOceanAboutCreation(result, prompt) {
  const kindLabel = { image: "image", video: "video", audio: result.music ? "music track" : "audio clip", file: "document" }[result.kind] || "file";
  const made = prompt || state.createPromptUsed || "";
  handoffToChat({
    prompt: "I just made this " + kindLabel + " in Create" + (made ? ': "' + made + '"' : "") + ". Look at it, tell me what works and what I should improve, then suggest the next version.",
    attachments: creationAttachment(result),
    source: "Create",
  });
}

function showCreateResult(result) {
  const host = $("#create-result");
  if (!host) return;
  const actions = '<a class="btn sm primary" href="' + result.url + '" download="' + escapeHtml(result.filename) + '">Download</a>' +
    '<button class="btn sm ghost" type="button" data-copy-url="' + result.url + '">Copy link</button>' +
    '<button class="btn sm ghost" type="button" id="create-ask" title="Open this in the main chat and ask Ocean about it">Ask Ocean in chat</button>' +
    '<button class="btn sm ghost" type="button" id="create-again">Change it</button>';
  let media = "";
  if (result.kind === "image") media = '<img class="result-media" src="' + result.url + '" alt="Generated image">';
  else if (result.kind === "video") media = '<video class="result-media" src="' + result.url + '" controls playsinline preload="metadata"></video>';
  else if (result.kind === "audio") media = '<audio class="result-media audio" src="' + result.url + '" controls preload="metadata"></audio>';
  else media = '<div class="file-tile"><div class="file-icon">' + escapeHtml(fileExtension(result.filename)) + '</div><div class="file-meta"><strong>' + escapeHtml(result.filename) + "</strong><span>" + escapeHtml(result.model || "File") + " · " + formatBytes(result.bytes || 0) + "</span></div></div>";
  const noteText = result.kind === "video"
    ? "Local motion render: the hosted video model is not on this key's plan, so Ocean turned a generated still into a short moving clip."
    : "Local synth: the hosted music model is not on this key's plan, so Ocean composed this track offline.";
  const fallbackNote = result.fallback ? '<div class="create-note" style="padding:0 12px 10px">' + escapeHtml(noteText) + "</div>" : "";
  const dims = result.width && result.height ? ' <span class="tiny muted">' + result.width + "x" + result.height + "</span>" : "";
  host.innerHTML = '<div class="result-card">' + media + '<div class="result-bar"><span class="result-name">' + escapeHtml(result.filename) + dims + '</span><div class="result-actions">' + actions + "</div></div>" + fallbackNote + "</div>";
  $$("[data-copy-url]", host).forEach((button) => {
    button.addEventListener("click", () => {
      copyText(button.dataset.copyUrl);
      toast("Link copied");
    });
  });
  $("#create-ask")?.addEventListener("click", () => askOceanAboutCreation(result, state.createPromptUsed));
  $("#create-again")?.addEventListener("click", () => {
    state.createResult = null;
    host.innerHTML = "";
    $("#create-prompt").focus();
  });
}

async function loadCreations() {
  try {
    const payload = await api("/v1/creations?limit=24");
    state.creations = payload.data || [];
  } catch {
    state.creations = [];
  }
  renderCreations();
}

function renderCreations() {
  const host = $("#creations");
  if (!host) return;
  if (!state.creations.length) {
    host.innerHTML = '<div class="empty creations-empty">Nothing generated with this key yet. The first thing you make shows up here.</div>';
    return;
  }
  host.innerHTML = state.creations.map((item) => {
    const badge = item.kind === "image" ? "IMG" : item.kind === "video" ? "VID" : item.kind === "audio" ? "AUD" : fileExtension(item.filename);
    let body = "";
    if (item.kind === "image") body = '<img loading="lazy" src="' + item.url + '" alt="' + escapeHtml(item.filename) + '">';
    else if (item.kind === "video") body = '<video src="' + item.url + '" muted playsinline preload="metadata"></video>';
    else body = '<div class="creation-icon">' + escapeHtml(badge) + "</div>";
    const flag = ["image", "video", "audio"].includes(item.kind) ? '<span class="creation-badge">' + escapeHtml(badge) + "</span>" : "";
    return '<div class="creation">' +
      '<a class="creation-link" href="' + item.url + '" download="' + escapeHtml(item.filename) + '" title="' + escapeHtml(item.filename) + '">' + flag + body + '<span class="creation-label">' + escapeHtml(item.filename) + "</span></a>" +
      '<button type="button" class="creation-ask" data-ask-creation="' + escapeHtml(item.id) + '">Ask Ocean in chat</button>' +
      "</div>";
  }).join("");
}

async function renderKeysView() {
  const container = $("#view");
  container.innerHTML = '<div class="empty">Loading keys…</div>';
  try {
    const data = await api("/admin/keys");
    state.keys = data.data || [];
    const active = state.keys.filter((key) => key.status === "active");
    container.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div><h2 class="card-title">Access keys</h2><p class="card-sub">${num(active.length)} active · ${num(state.keys.length)} total. Three levels, stored as SHA-256 hashes.</p></div>
          <button class="btn primary" id="create-key">Create access</button>
        </div>
        ${state.keys.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Key</th><th>Role</th><th>Limits</th><th>Last used</th><th>Status</th><th></th></tr></thead><tbody>
          ${state.keys.map((key) => `<tr>
            <td class="cell-strong">${escapeHtml(key.name)}</td>
            <td class="key-prefix">${escapeHtml(key.prefix)}</td>
            <td><span class="badge ${key.role === "admin" ? "admin" : key.role === "tester" ? "tester" : "neutral"}">${escapeHtml(roleLabel(key.role))}</span>${key.plan ? ` <span class="badge neutral">${escapeHtml(key.plan)}</span>` : ""}</td>
            <td class="limits">${limitText(key.limits)}</td>
            <td class="cell-mono">${key.lastUsedAt ? timeAgo(key.lastUsedAt) : "never"}</td>
            <td><span class="badge ${key.status === "active" ? "ok" : "err"}">${escapeHtml(key.status)}</span></td>
            <td><div class="actions">
              <button class="btn sm ghost" data-link-key="${escapeHtml(key.id)}">Link</button>
              <button class="btn sm ghost" data-edit-key="${escapeHtml(key.id)}">Edit</button>
              <button class="btn sm ghost" data-rotate-key="${escapeHtml(key.id)}">Rotate</button>
              <button class="btn sm danger" data-revoke-key="${escapeHtml(key.id)}">Revoke</button>
            </div></td>
          </tr>`).join("")}
        </tbody></table></div>` : '<div class="empty">No keys yet. Create one to call the API.</div>'}
      </div>
      <div class="grid-2 mt-16">
        <div class="card"><h2 class="card-title">Using a key</h2><p class="card-sub">Send it as a bearer token. Never put it in a URL.</p><pre class="code mt-16">curl ${PUBLIC_ORIGIN}/v1/chat/completions \\
  -H "Authorization: Bearer ocn_live_..." \\
  -H "Content-Type: application/json" \\
  -d '{"model":"ocean","messages":[{"role":"user","content":"Hi"}]}'</pre></div>
        <div class="card"><h2 class="card-title">Limits that hold</h2><p class="card-sub">Every key gets its own sliding window and daily caps.</p><ul class="muted" style="font-size:12.5px;line-height:1.8;padding-left:18px;margin:12px 0 0"><li>Requests per minute, enforced per key.</li><li>Daily request and token caps, checked before each call.</li><li>Optional model allowlist, matched against aliases and targets.</li><li>Revoke takes effect on the next request.</li></ul></div>
      </div>
    `;
    $("#create-key")?.addEventListener("click", openCreateKey);
    $$("[data-link-key]").forEach((button) => button.addEventListener("click", () => createKeyLink(button.dataset.linkKey)));
    $$("[data-edit-key]").forEach((button) => button.addEventListener("click", () => openEditKey(button.dataset.editKey)));
    $$("[data-rotate-key]").forEach((button) => button.addEventListener("click", () => rotateKey(button.dataset.rotateKey)));
    $$("[data-revoke-key]").forEach((button) => button.addEventListener("click", () => revokeKey(button.dataset.revokeKey)));
  } catch (error) {
    container.innerHTML = `<div class="card"><h2 class="card-title">Could not load keys</h2><p class="muted">${escapeHtml(error.message)}</p></div>`;
  }
}

function limitText(limits = {}) {
  const parts = [];
  parts.push((limits.rpm || 60) + "/min");
  if (limits.dailyRequests != null) parts.push(num(limits.dailyRequests) + " req/day");
  if (limits.dailyTokens != null) parts.push(compact(limits.dailyTokens) + " tok/day");
  if (limits.allowedModels?.length) parts.push(limits.allowedModels.length + " models");
  return parts.join(" · ");
}

function openCreateKey() {
  openModal("Create an API key", `
    <div class="form-grid">
      <div class="field full"><label for="key-name">Name</label><input id="key-name" placeholder="e.g. iPhone shortcut" maxlength="60"></div>
      <div class="field"><label for="key-role">Access level</label><select id="key-role"><option value="member">Member</option><option value="tester">Data tester</option><option value="admin">Admin</option></select></div>
      <div class="field"><label for="key-plan">Plan</label><select id="key-plan"><option value="">Custom limits</option><option value="free">Free (fast lane, 20/min, 50 req/day)</option><option value="plus">Plus (every chat model, 120/min, 500 req/day)</option><option value="pro">Pro (everything, 240/min, 2500 req/day)</option></select></div>
      <div class="field"><label for="key-rpm">Requests per minute</label><input id="key-rpm" type="number" min="1" max="6000" value="60"></div>
      <div class="field"><label for="key-daily-req">Daily requests (blank = none)</label><input id="key-daily-req" type="number" min="0" placeholder="unlimited"></div>
      <div class="field"><label for="key-daily-tok">Daily tokens (blank = none)</label><input id="key-daily-tok" type="number" min="0" placeholder="unlimited"></div>
      <div class="field full"><label for="key-models">Allowed models (blank = all)</label><input id="key-models" placeholder="ocean, ocean-flash"></div>
    </div>
    <p class="tiny muted" style="margin-top:12px">Picking a plan sets its rate, daily caps and model allowlist. Choose Custom limits to set them yourself.</p>
    <p class="tiny muted" style="margin-top:12px">The key is shown once. Store it in your password manager.</p>
    <div class="modal-actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="key-create-submit">Create key</button></div>
  `);
  $("#key-create-submit").addEventListener("click", async () => {
    const button = $("#key-create-submit");
    button.disabled = true;
    try {
      const plan = $("#key-plan").value;
      const payload = {
        name: $("#key-name").value.trim() || "Untitled key",
        role: $("#key-role").value,
      };
      if (plan) {
        payload.plan = plan;
      } else {
        payload.limits = {
          rpm: Number($("#key-rpm").value) || 60,
          dailyRequests: $("#key-daily-req").value === "" ? null : Number($("#key-daily-req").value),
          dailyTokens: $("#key-daily-tok").value === "" ? null : Number($("#key-daily-tok").value),
          allowedModels: $("#key-models").value.trim() ? $("#key-models").value.split(",").map((value) => value.trim()).filter(Boolean) : null,
        };
      }
      const result = await api("/admin/keys", { method: "POST", body: payload });
      showNewKey(result.key, result.record);
      renderKeysView();
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  });
}

function showNewKey(key, record) {
  openModal("Key created", `
    <div class="key-reveal"><p>Copy this now. It is shown once and never again.</p><code id="new-key-value">${escapeHtml(key)}</code><p>${escapeHtml(record?.name || "Key")} · ${escapeHtml(roleLabel(record?.role))}</p></div>
    <div class="modal-actions"><button class="btn primary" data-copy="#new-key-value">Copy key</button><button class="btn ghost" data-close>Done</button></div>
  `);
}

async function createKeyLink(id) {
  const key = state.keys.find((item) => item.id === id);
  try {
    const result = await api("/admin/sessions", {
      method: "POST",
      body: { keyId: id, name: (key?.name || "Access") + " link", days: 30 },
    });
    showAccessLink(result.url, result.role);
  } catch (error) {
    toast(error.message);
  }
}

function showAccessLink(url, role) {
  openModal("Access link", `
    <div class="key-reveal">
      <p>This URL opens the console at <strong>${escapeHtml(roleLabel(role))}</strong> level with no key paste. Anyone with it has that access until you revoke it.</p>
      <code id="access-link-value">${escapeHtml(url)}</code>
    </div>
    <div class="modal-actions">
      <button class="btn primary" data-copy="#access-link-value">Copy link</button>
      <a class="btn ghost" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">Open</a>
      <button class="btn ghost" data-close>Done</button>
    </div>
  `);
}

function roleBadgeClass(role) {
  return role === "admin" ? "admin" : role === "tester" ? "tester" : "neutral";
}

function accessLinkTable() {
  if (!state.sessions.length) {
    return '<div class="empty">No access links yet. Create one for a phone, a teammate or a data tester.</div>';
  }
  return '<div class="table-wrap"><table><thead><tr><th>Name</th><th>Level</th><th>Created</th><th>Last used</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>' +
    state.sessions.slice(0, 20).map((session) =>
      '<tr><td class="cell-strong">' + escapeHtml(session.name) + '</td>' +
      '<td><span class="badge ' + roleBadgeClass(session.key?.role) + '">' + escapeHtml(roleLabel(session.key?.role)) + '</span></td>' +
      '<td class="cell-mono">' + timeAgo(session.createdAt) + '</td>' +
      '<td class="cell-mono">' + (session.lastUsedAt ? timeAgo(session.lastUsedAt) : "never") + '</td>' +
      '<td class="cell-mono">' + (session.expiresAt ? new Date(session.expiresAt).toLocaleDateString() : "never") + '</td>' +
      '<td><span class="badge ' + (session.status === "active" ? "ok" : "err") + '">' + escapeHtml(session.status) + '</span></td>' +
      '<td><button class="btn sm danger" data-revoke-session="' + escapeHtml(session.id) + '">Revoke</button></td></tr>'
    ).join("") + '</tbody></table></div>';
}

function openEditKey(id) {
  const key = state.keys.find((item) => item.id === id);
  if (!key) return;
  openModal("Edit key", `
    <div class="form-grid">
      <div class="field full"><label for="edit-name">Name</label><input id="edit-name" value="${escapeHtml(key.name)}" maxlength="60"></div>
      <div class="field"><label for="edit-role">Access level</label><select id="edit-role"><option value="member" ${key.role === "member" ? "selected" : ""}>Member</option><option value="tester" ${key.role === "tester" ? "selected" : ""}>Data tester</option><option value="admin" ${key.role === "admin" ? "selected" : ""}>Admin</option></select></div>
      <div class="field"><label for="edit-rpm">Requests per minute</label><input id="edit-rpm" type="number" min="1" max="6000" value="${key.limits?.rpm || 60}"></div>
      <div class="field"><label for="edit-daily-req">Daily requests</label><input id="edit-daily-req" type="number" min="0" value="${key.limits?.dailyRequests ?? ""}" placeholder="unlimited"></div>
      <div class="field"><label for="edit-daily-tok">Daily tokens</label><input id="edit-daily-tok" type="number" min="0" value="${key.limits?.dailyTokens ?? ""}" placeholder="unlimited"></div>
      <div class="field full"><label for="edit-models">Allowed models</label><input id="edit-models" value="${escapeHtml((key.limits?.allowedModels || []).join(", "))}" placeholder="blank = all"></div>
    </div>
    <div class="modal-actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="edit-submit">Save</button></div>
  `);
  $("#edit-submit").addEventListener("click", async () => {
    try {
      await api("/admin/keys/" + encodeURIComponent(id), {
        method: "PATCH",
        body: {
          name: $("#edit-name").value.trim(),
          role: $("#edit-role").value,
          limits: {
            rpm: Number($("#edit-rpm").value) || 60,
            dailyRequests: $("#edit-daily-req").value === "" ? null : Number($("#edit-daily-req").value),
            dailyTokens: $("#edit-daily-tok").value === "" ? null : Number($("#edit-daily-tok").value),
            allowedModels: $("#edit-models").value.trim() ? $("#edit-models").value.split(",").map((value) => value.trim()).filter(Boolean) : null,
          },
        },
      });
      closeModal();
      toast("Key updated");
      renderKeysView();
    } catch (error) {
      toast(error.message);
    }
  });
}

function rotateKey(id) {
  const key = state.keys.find((item) => item.id === id);
  if (!key) return;
  confirmModal({
    title: "Rotate key",
    message: "A new key will be issued with the same limits, and " + key.name + " will be revoked immediately.",
    confirmLabel: "Rotate",
    onConfirm: async () => {
      const result = await api("/admin/keys/" + encodeURIComponent(id) + "/rotate", { method: "POST" });
      showNewKey(result.key, result.record);
      renderKeysView();
    },
  });
}

function revokeKey(id) {
  const key = state.keys.find((item) => item.id === id);
  if (!key) return;
  confirmModal({
    title: "Revoke key",
    message: "Any client using " + key.name + " will start getting 401s on its next request. This cannot be undone.",
    confirmLabel: "Revoke",
    danger: true,
    onConfirm: async () => {
      await api("/admin/keys/" + encodeURIComponent(id), { method: "DELETE" });
      toast("Key revoked");
      renderKeysView();
    },
  });
}

// ---------------- docs ----------------

function renderDocs() {
  const container = $("#view");
  const base = PUBLIC_ORIGIN + "/v1";
  const aliases = state.models.filter((model) => model.ocean?.alias || model.owned_by === "ocean");
  const modelList = aliases.length ? aliases : (state.status?.models || []);
  const snippets = docsSnippets(base);
  const active = snippets[state.docsTab] || snippets.curl;
  const localCurl = [
    "curl http://localhost:3000/v1/chat/completions \\",
    '  -H "Authorization: Bearer $(cat data/ADMIN_KEY.txt)" \\',
    '  -H "Content-Type: application/json" \\',
    "  -d '{",
    '    "model": "ocean",',
    '    "messages": [{ "role": "user", "content": "Hello, Ocean." }]',
    "  }'",
  ].join("\n");
  container.innerHTML = `
    <div class="docs-top"><div><span class="eyebrow">Reference</span><h2>Wire it up in a minute.</h2><p>OpenAI-compatible at ${escapeHtml(base)}. Point any client at it, or use the native endpoint.</p></div><a class="btn" href="/openapi.json" target="_blank" rel="noreferrer">OpenAPI 3.1</a></div>
    <div class="grid-2">
      <section class="card">
        <div class="card-head"><div><h2 class="card-title">Quickstart</h2><p class="card-sub">The same request in four dialects.</p></div></div>
        <div class="snippet-tabs">${Object.keys(snippets).map((tab) => `<button class="snippet-tab ${tab === state.docsTab ? "active" : ""}" data-docs-tab="${tab}">${tab === "python-web" ? "python · web" : tab}</button>`).join("")}</div>
        <div class="snippet-wrap"><button class="btn sm ghost copy-chip" data-copy-text="${escapeHtml(active)}">Copy</button><pre class="code">${escapeHtml(active)}</pre></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2 class="card-title">Capabilities</h2><p class="card-sub">What this endpoint actually does.</p></div></div>
        <div class="check-row"><span>Streaming (SSE)</span><span class="badge ok">yes</span></div>
        <div class="check-row"><span>Tool / function calling</span><span class="badge ok">yes</span></div>
        <div class="check-row"><span>Vision (images, PDF, audio)</span><span class="badge ok">yes</span></div>
        <div class="check-row"><span>Uploads (photos, PDFs, Office, audio, video)</span><span class="badge ok">yes</span></div>
        <div class="check-row"><span>Image generation + edits</span><span class="badge ${state.status?.capabilities?.images ? "ok" : "warn"}">${state.status?.capabilities?.images ? "yes" : "needs a key"}</span></div>
        <div class="check-row"><span>Video generation</span><span class="badge ${state.status?.capabilities?.video ? "ok" : "warn"}">${state.status?.capabilities?.video ? "yes" : "needs a key"}</span></div>
        <div class="check-row"><span>Speech and music</span><span class="badge ${state.status?.capabilities?.speech ? "ok" : "warn"}">${state.status?.capabilities?.speech ? "yes" : "needs a key"}</span></div>
        <div class="check-row"><span>Files (PDF, Word, Excel, slides, CSV, ZIP)</span><span class="badge ok">yes</span></div>
        <div class="check-row"><span>JSON object + JSON schema</span><span class="badge ok">yes</span></div>
        <div class="check-row"><span>Live web search and page reading</span><span class="badge ok">auto · citations</span></div>
        <div class="check-row"><span>Intellect engine (auto, deep, max)</span><span class="badge ok">adaptive</span></div>
        <div class="check-row"><span>Reasoning effort</span><span class="badge ok">Gemini thinking levels</span></div>
        <div class="check-row"><span>Embeddings</span><span class="badge ${state.status?.capabilities?.embeddings ? "ok" : "warn"}">${state.status?.capabilities?.embeddings ? "yes" : "needs Gemini key"}</span></div>
        <div class="check-row"><span>Exact-match cache</span><span class="badge ok">low temperature · streaming too</span></div>
      </section>
    </div>

    <section class="card mt-16">
      <div class="card-head"><div><h2 class="card-title">Local quick start</h2><p class="card-sub">The exact call, against the copy running on this machine.</p></div><button class="btn sm ghost copy-chip" data-copy-text="${escapeHtml(localCurl)}">Copy</button></div>
      <pre class="code">${escapeHtml(localCurl)}</pre>
      <p class="tiny muted" style="margin-top:10px">On first boot the server writes its admin key to <code>data/ADMIN_KEY.txt</code>, so the header reads it straight off disk. Swap the host for <code>https://oceangm.shop/v1</code> once the domain is attached, and use a member key for clients you hand out.</p>
    </section>

    <section class="card mt-16">
      <div class="card-head"><div><h2 class="card-title">Intellect</h2><p class="card-sub">A single call is one sample. These modes spend more inference on the requests that need it.</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>Mode</th><th>What happens</th><th>Typical wait</th></tr></thead><tbody>
        <tr><td class="cell-mono">instant</td><td>One fast pass. Greetings and short commands.</td><td>1-3s</td></tr>
        <tr><td class="cell-mono">standard</td><td>One careful pass with a reasoning contract.</td><td>2-5s</td></tr>
        <tr><td class="cell-mono">deep</td><td>A plan, a draft, an independent critique and a revision.</td><td>8-15s</td></tr>
        <tr><td class="cell-mono"><strong>max</strong></td><td>A two- or three-draft panel, a judge, synthesis when needed and a final critique.</td><td>25-45s</td></tr>
      </tbody></table></div>
      <p class="tiny muted" style="margin-top:12px">Send <code>"intellect": "deep"</code> or <code>"max"</code> on any chat request, or use the <code>ocean-deep</code> and <code>ocean-ultra</code> aliases. Adaptive is the default: a local classifier climbs only when the question is hard. The response carries <code>ocean.intellect</code> with every step, and a streamed request sends each step as it finishes.</p>
      <pre class="code">curl $OCEAN_URL/v1/chat/completions \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"ocean-ultra","intellect":"max","messages":[{"role":"user","content":"Design a fault-tolerant job queue."}]}'</pre>
    </section>

    <section class="card mt-16">
      <div class="card-head"><div><h2 class="card-title">Endpoints</h2><p class="card-sub">Everything is bearer-authenticated except the status endpoints.</p></div></div>
      ${endpointRow("POST", "/v1/files", "Upload a photo, PDF, audio, video or document. Audio and video up to 10 minutes; 150 MB per file.")}
      ${endpointRow("GET", "/v1/files/:id/content", "Download the bytes of an uploaded file.")}
      ${endpointRow("POST", "/v1/chat/completions", "OpenAI-compatible chat, streaming, tools, vision, JSON schema. web: true or auto adds live web evidence.")}
      ${endpointRow("POST", "/v1/web/search", "Search the live web. Keyless DuckDuckGo, Bing, Google News and Wikipedia, or a keyed Brave, Tavily or Serper provider.")}
      ${endpointRow("POST", "/v1/web/fetch", "Read a public web page as plain text with its title and links.")}
      ${endpointRow("POST", "/v1/web/links", "Pull up clickable links: search results for a query, or every link on a page.")}
      ${endpointRow("GET", "/v1/knowledge?q=", "Search Ocean's built-in 146-card reference library.")}
      ${endpointRow("GET", "/v1/music/status", "Which music engine is active, whether hosted Lyria is ready, and why not.")}
      ${endpointRow("POST", "/v1/generate", "One-shot prompt to text. A smaller native shape.")}
      ${endpointRow("POST", "/v1/images/generations", "Text to image, and image edits. Returns a file id and a signed URL.")}
      ${endpointRow("GET", "/v1/voices", "Voice catalog: 30 neural voices with character notes, 7 presets, slider controls, emotions, accents and engines.")}
      ${endpointRow("POST", "/v1/audio/speech", "Text to speech with presets and prosody tweaks (emotion, accent, pace, pitch, warmth, presence, breathiness, energy, articulation, style). Humanized WAV by default; JSON with a URL when format is json.")}
      ${endpointRow("POST", "/v1/audio/transcriptions", "Crisp speech-to-text: multipart file, raw audio, base64 JSON or a file_id. Returns a verbatim, punctuated transcript.")}
      ${endpointRow("POST", "/v1/audio/music", "Text to music with Lyria, falling back to Ocean's offline composer with a stated reason.")}
      ${endpointRow("POST", "/v1/music/compose", "Compose harmony, bass, melody and drums. Renders WAV and MIDI offline, up to ten minutes.")}
      ${endpointRow("POST", "/v1/videos/generations", "Start a video render. Returns 202 with a job id to poll.")}
      ${endpointRow("GET", "/v1/videos/:id", "Poll a video render: queued, running, completed or failed.")}
      ${endpointRow("POST", "/v1/files/generate", "Generate a real file: PDF, DOCX, XLSX, PPTX, CSV, MD, HTML, SVG, ICS or ZIP.")}
      ${endpointRow("GET", "/v1/creations", "Everything this key has generated, with signed download URLs: images, video, voice, music (hosted and composed WAV/MIDI) and documents.")}
      ${endpointRow("GET", "/v1/chats", "Saved chats for this key, pinned first, searchable with ?q= and filterable with ?surface=talk.")}
      ${endpointRow("POST", "/v1/chats", "Save a chat: { title?, messages?, model?, surface? }. Untitled chats take their name from the first user message.")}
      ${endpointRow("GET/PATCH/DELETE", "/v1/chats/:id", "Read, rename, pin or replace the messages of a saved chat, or delete it.")}
      ${endpointRow("POST", "/v1/embeddings", "Text embeddings. Needs a Gemini key.")}
      ${endpointRow("GET", "/v1/models", "Aliases plus the upstream catalog.")}
      ${endpointRow("GET", "/v1/me", "The current key, limits and today's usage.")}
      ${endpointRow("GET", "/v1/usage?days=14", "Daily usage for the current key.")}
      ${endpointRow("GET", "/v1/requests?limit=50", "Recent request metadata for the current key.")}
      ${endpointRow("POST", "/v1/feedback", "Rate a reply with rating up or down (or 2-5 stars). A correction becomes a lesson.")}
      ${endpointRow("GET", "/v1/rewards", "Reward statistics, learned policy, lessons, route stats and recent scores.")}
      ${endpointRow("GET", "/v1/rewards/dataset?format=jsonl", "Rewarded prompt/reply pairs as OpenAI fine-tune JSONL.")}
      ${endpointRow("POST", "/v1/teach", "Teach Ocean a lesson that joins her system prompt on the next chat.")}
      ${endpointRow("GET", "/v1/teaching", "Lessons and the current learned policy.")}
      ${endpointRow("GET", "/v1/plans", "Subscription plans, limits and features. Public.")}
      ${endpointRow("POST", "/v1/waitlist", "Join the launch waitlist with an email and a plan. Public.")}
      ${endpointRow("POST", "/v1/checkout", "Start a Plus or Pro subscription checkout when billing is configured.")}
    </section>

    <section class="card mt-16">
      <div class="card-head"><div><h2 class="card-title">Access levels</h2><p class="card-sub">One endpoint, three jobs. The API enforces the same split.</p></div><a class="btn sm ghost" href="#/keys">Open access</a></div>
      <div class="table-wrap"><table><thead><tr><th>Level</th><th>Can do</th><th>Cannot do</th></tr></thead><tbody>
        <tr><td><span class="badge admin">Admin</span></td><td>Everything: keys, links, providers, settings, every request log.</td><td>—</td></tr>
        <tr><td><span class="badge tester">Data tester</span></td><td>Call models, read its own request log, run contract tests.</td><td>Change keys, providers or links.</td></tr>
        <tr><td><span class="badge neutral">Member</span></td><td>Call models and read its own usage.</td><td>Request logs or contract tests.</td></tr>
      </tbody></table></div>
      <p class="tiny muted" style="margin-top:12px">Create a key at any level, or issue an access link for it in <a href="#/settings">Settings</a>. An admin link carries the <strong>View as</strong> switch in the top bar; a member or data-tester link opens at its own level.</p>
    </section>

    <section class="card mt-16">
      <div class="card-head"><div><h2 class="card-title">Models</h2><p class="card-sub">Aliases resolve to the best available upstream, with fallbacks.</p></div></div>
      <div class="model-grid">
        ${modelList.map((model) => `<div class="model-card"><h4>${escapeHtml(model.id)}</h4><p>${escapeHtml(model.description || "")}</p><div class="tags">${(model.capabilities || []).slice(0, 5).map((capability) => `<span class="badge neutral">${escapeHtml(capability)}</span>`).join("")}</div></div>`).join("")}
      </div>
    </section>

    <section class="card mt-16">
      <div class="card-head"><div><h2 class="card-title">Errors</h2><p class="card-sub">OpenAI-shaped, with a request id on every one.</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>Status</th><th>Code</th><th>What it means</th></tr></thead><tbody>
        <tr><td class="cell-mono">400</td><td class="cell-mono">invalid_request_error</td><td>The body is malformed. The message names the field.</td></tr>
        <tr><td class="cell-mono">401</td><td class="cell-mono">invalid_api_key</td><td>Missing, revoked or expired key.</td></tr>
        <tr><td class="cell-mono">403</td><td class="cell-mono">model_not_allowed</td><td>The key's allowlist does not include that model.</td></tr>
        <tr><td class="cell-mono">429</td><td class="cell-mono">rate_limit_exceeded</td><td>Per-minute limit or a daily quota. Retry-After is set.</td></tr>
        <tr><td class="cell-mono">502</td><td class="cell-mono">upstream_error</td><td>The model provider failed. The attempts array shows every try.</td></tr>
      </tbody></table></div>
    </section>
  `;
  $$("[data-docs-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.docsTab = button.dataset.docsTab;
      renderDocs();
    });
  });
}

function endpointRow(method, pathname, description) {
  return `<details class="endpoint"><summary><span class="method ${method.toLowerCase()}">${method}</span><span class="path">${escapeHtml(pathname)}</span><span class="desc">${escapeHtml(description)}</span></summary><div class="endpoint-body"><p>${escapeHtml(description)}</p><p class="tiny">Authenticate with <code>Authorization: Bearer ocn_live_...</code>. Responses are JSON unless <code>stream: true</code>, which returns SSE.</p></div></details>`;
}

function docsSnippets(base) {
  return {
    curl: `curl ${base}/chat/completions \\
  -H "Authorization: Bearer ocn_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "ocean",
    "messages": [
      { "role": "user", "content": "Explain this API in one sentence." }
    ]
  }'`,
    javascript: `const response = await fetch("${base}/chat/completions", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer ocn_live_your_key"
  },
  body: JSON.stringify({
    model: "ocean",
    messages: [{ role: "user", content: "Hello, Ocean." }]
  })
});
const data = await response.json();
console.log(data.choices[0].message.content);`,
    python: `from openai import OpenAI

client = OpenAI(
    api_key="ocn_live_your_key",
    base_url="${base}"
)

response = client.chat.completions.create(
    model="ocean",
    messages=[{"role": "user", "content": "Hello, Ocean."}]
)
print(response.choices[0].message.content)`,
    "python-web": `import json, urllib.error, urllib.request

BASE = "${base}"
KEY = "ocn_live_your_key"

def search_web(query, api_key=KEY, limit=5):
    request = urllib.request.Request(
        BASE + "/web/search",
        data=json.dumps({"query": query, "limit": limit}).encode("utf-8"),
        headers={"Authorization": "Bearer " + api_key, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError("Ocean web search failed: HTTP %s" % error.code) from error
    except (urllib.error.URLError, TimeoutError) as error:
        raise RuntimeError("Ocean web search unreachable: %s" % error) from error
    return payload.get("results", [])

def format_context(results, max_chars=4000):
    parts = [
        "[%d] %s (%s)\\n%s" % (i, item.get("title", ""), item.get("url", ""), item.get("snippet", ""))
        for i, item in enumerate(results, 1)
        if item.get("snippet") or item.get("title")
    ]
    return "\\n\\n".join(parts)[:max_chars]

print(format_context(search_web("latest AI news")))`,
    files: `# 1. Upload a photo, PDF, audio clip, video or document (10-min media, max 150 MB)
curl ${base}/files \\
  -H "Authorization: Bearer ocn_live_your_key" \\
  -F "file=@receipt.jpg"

# 2. Ask about it by file id
curl ${base}/chat/completions \\
  -H "Authorization: Bearer ocn_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "ocean",
    "messages": [{
      "role": "user",
      "content": [
        { "type": "text", "text": "What did I buy here?" },
        { "type": "file", "file": { "file_id": "file_..." } }
      ]
    }]
  }'`,
    stream: `const response = await fetch("${base}/chat/completions", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer ocn_live_your_key"
  },
  body: JSON.stringify({
    model: "ocean",
    stream: true,
    messages: [{ role: "user", content: "Count to five." }]
  })
});

const reader = response.body.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  const events = buffer.split("\\n\\n");
  buffer = events.pop();
  for (const event of events) {
    const line = event.split("\\n").find(l => l.startsWith("data: "));
    if (!line) continue;
    const data = line.slice(6);
    if (data === "[DONE]") break;
    const chunk = JSON.parse(data);
    process.stdout.write(chunk.choices[0]?.delta?.content || "");
  }
}`,
    tools: `const tools = [{
  type: "function",
  function: {
    name: "get_weather",
    description: "Get the current weather for a city.",
    parameters: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"]
    }
  }
}];

const response = await fetch("${base}/chat/completions", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer ocn_live_your_key"
  },
  body: JSON.stringify({
    model: "ocean",
    messages: [{ role: "user", content: "Weather in Dublin?" }],
    tools
  })
});
console.log(await response.json());`,
    generate: `# Image -> file id + signed URL
curl ${base}/images/generations \\
  -H "Authorization: Bearer ocn_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"A black ceramic mug on wet slate, morning light","size":"1024x1024"}'

# Speech -> audio/wav bytes
curl ${base}/audio/speech \\
  -H "Authorization: Bearer ocn_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{"input":"Ocean is online.","voice":"Kore"}' --output hello.wav

# Video -> 202 + job id, then poll
curl ${base}/videos/generations \\
  -H "Authorization: Bearer ocn_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"A red ball bouncing, slow motion"}'
curl ${base}/videos/vid_... -H "Authorization: Bearer ocn_live_your_key"

# File -> a real PDF, Word, Excel, slides, CSV or ZIP
curl ${base}/files/generate \\
  -H "Authorization: Bearer ocn_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{"format":"pdf","prompt":"A one page brief for a coffee startup"}'`,
  };
}

// ---------------- settings ----------------

async function renderSettingsView() {
  const container = $("#view");
  container.innerHTML = '<div class="empty">Loading settings…</div>';
  try {
    const [configData, overview, sessionData] = await Promise.all([
      api("/admin/config"),
      api("/admin/overview"),
      api("/admin/sessions").catch(() => ({ data: [] })),
    ]);
    state.sessions = sessionData?.data || [];
    const config = configData.config;
    state.settings = config;
    const brain = config.brain || {};
    const brainSource = brain.provider === "brain"
      ? (brain.baseUrl || "Custom endpoint")
      : brain.provider === "gemini" ? "Google Gemini, native" : "Not connected";
    const providers = Object.values(config.providers || {}).filter((provider) => provider.id !== "brain");
    const health = new Map((overview.providers || []).map((provider) => [provider.id, provider.health || {}]));
    const aliases = state.models.filter((model) => model.ocean?.alias || model.owned_by === "ocean");
    container.innerHTML = `
      <section class="card">
        <div class="card-head">
          <div><h2 class="card-title">Brain</h2><p class="card-sub">The one key Ocean thinks with. Google Gemini by default, or any OpenAI-compatible endpoint.</p></div>
          <span class="badge ${brain.configured ? "ok" : "err"}">${brain.configured ? "Connected" : "No key"}</span>
        </div>
        <div class="check-row"><span>Source</span><span class="mono tiny">${escapeHtml(brainSource)}</span></div>
        <div class="check-row"><span>Brain model</span><span class="mono tiny">${escapeHtml(brain.model || "alias default")}</span></div>
        <div class="grid-2 mt-16">
          <div class="field"><label for="brain-key">Brain key</label><input id="brain-key" type="password" placeholder="${brain.configured ? "configured — paste a new key to replace" : "paste a Gemini key, or any OpenAI-compatible key"}" autocomplete="off" spellcheck="false"><span class="hint">Stored encrypted in <code>data/config.json</code>, never returned to the browser.</span></div>
          <div class="field"><label for="brain-base">Base URL <span class="tiny muted">optional</span></label><input id="brain-base" placeholder="blank = Google Gemini native" value="${escapeHtml(brain.provider === "brain" ? brain.baseUrl || "" : "")}" spellcheck="false"><span class="hint">Set this to point the brain at any OpenAI-compatible server.</span></div>
        </div>
        <div class="field"><label for="brain-model">Brain model <span class="tiny muted">optional</span></label><input id="brain-model" placeholder="e.g. gemini-4-hydrogen or qwen3:8b" value="${escapeHtml(brain.model || "")}" spellcheck="false"><span class="hint">The model id your brain serves. Ocean, Ocean Pro and Ocean Fast try it first.</span></div>
        <div class="row wrap" style="gap:8px"><button class="btn primary" id="save-brain">Save brain</button><button class="btn ghost" id="test-brain">Test brain</button></div>
        <p class="tiny muted" style="margin-top:10px">On Render, set <code>OCEAN_BRAIN_KEY</code>. Add <code>OCEAN_BRAIN_BASE_URL</code> and <code>OCEAN_BRAIN_MODEL</code> for a custom endpoint. From a script, <code>POST /admin/brain</code> with your admin key and <code>{"apiKey":"…"}</code> does the same.</p>
      </section>

      <div class="grid-2 mt-16">
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Providers</h2><p class="card-sub">Extra routes for specific model ids.</p></div></div>
          <div class="stack">
            ${providers.map((provider) => providerCard(provider, health.get(provider.id) || {})).join("")}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Routing</h2><p class="card-sub">How a request finds a model.</p></div></div>
          <div class="stack">
            <div class="field"><label for="setting-default">Default model</label><select id="setting-default">${aliases.map((model) => `<option value="${escapeHtml(model.id)}" ${config.defaultModel === model.id ? "selected" : ""}>${escapeHtml(model.id)}</option>`).join("")}</select></div>
            <div class="field"><label for="setting-fallbacks">Fallback chain</label><input id="setting-fallbacks" value="${escapeHtml((config.fallbacks || []).join(", "))}" placeholder="ocean-flash"><span class="hint">Comma-separated aliases or model ids. Tried in order when the primary fails.</span></div>
            <div class="field-row">
              <div class="field"><label for="setting-safety">Safety</label><select id="setting-safety"><option value="BLOCK_NONE" ${config.safety === "BLOCK_NONE" ? "selected" : ""}>BLOCK_NONE</option><option value="default" ${config.safety === "default" ? "selected" : ""}>Provider default</option><option value="OFF" ${config.safety === "OFF" ? "selected" : ""}>OFF</option></select></div>
              <div class="field"><label for="setting-route">Gemini route</label><select id="setting-route"><option value="auto" ${config.route === "auto" ? "selected" : ""}>Direct if key, else relay</option><option value="relay" ${config.route === "relay" ? "selected" : ""}>Relay first</option></select></div>
            </div>
            <div class="check-row"><div><div class="cell-strong">Exact-match cache</div><div class="tiny muted">Low-temperature replies, including streamed ones, return instantly.</div></div><label class="switch"><input type="checkbox" id="setting-cache" ${config.cache?.enabled !== false ? "checked" : ""}><span></span></label></div>
            <div class="field-row">
              <div class="field"><label for="setting-ttl">Cache TTL (seconds)</label><input id="setting-ttl" type="number" min="0" max="86400" value="${config.cache?.ttlSeconds ?? 300}"></div>
              <div class="field"><label for="setting-max">Cache entries</label><input id="setting-max" type="number" min="1" max="5000" value="${config.cache?.maxEntries ?? 200}"></div>
            </div>
            <div class="check-row"><div><div class="cell-strong">Log prompt text</div><div class="tiny muted">Off by default. Metadata is always kept.</div></div><label class="switch"><input type="checkbox" id="setting-log" ${config.logPrompts ? "checked" : ""}><span></span></label></div>
            <div class="check-row"><div><div class="cell-strong">Free image fallback</div><div class="tiny muted">When Gemini image quota is out, try the free renderer.</div></div><label class="switch"><input type="checkbox" id="setting-image-fallback" ${config.media?.imageFallback !== false ? "checked" : ""}><span></span></label></div>
            <div class="check-row"><div><div class="cell-strong">Local music fallback</div><div class="tiny muted">Compose a track on this server when Lyria is unavailable.</div></div><label class="switch"><input type="checkbox" id="setting-music-fallback" ${config.media?.musicFallback !== false ? "checked" : ""}><span></span></label></div>
            <div class="check-row"><div><div class="cell-strong">Local motion fallback</div><div class="tiny muted">Turn a still into a short clip when Gemini video is unavailable.</div></div><label class="switch"><input type="checkbox" id="setting-video-fallback" ${config.media?.videoFallback !== false ? "checked" : ""}><span></span></label></div>
            <div class="field"><label for="setting-fallback-token">Pollinations token (optional)</label><input id="setting-fallback-token" placeholder="${config.media?.fallbackToken ? "configured — paste a new token to replace" : "paste a token for unlimited fallback images"}" autocomplete="off" spellcheck="false"><span class="hint">The free renderer allows one image every 45 seconds. A token lifts that limit.</span></div>
            <div class="row wrap" style="gap:8px"><button class="btn primary" id="save-routing">Save routing</button><button class="btn ghost" id="save-media">Save media fallbacks</button></div>
          </div>
        </section>
      </div>

      <div class="grid-2 mt-16">
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Maintenance</h2><p class="card-sub">Small levers for a long-lived endpoint.</p></div></div>
          <div class="row wrap">
            <button class="btn" id="clear-cache">Clear cache</button>
            <button class="btn" id="refresh-catalogs">Refresh model catalog</button>
            <button class="btn" id="export-usage">Export usage</button>
          </div>
          <p class="tiny muted" style="margin-top:12px">Usage is written as NDJSON in <code>data/usage.ndjson</code>. Prompt text is only included when logging is on.</p>
        </section>
        <section class="card">
          <div class="card-head"><div><h2 class="card-title">Server</h2><p class="card-sub">What is running right now.</p></div></div>
          <div class="check-row"><span>Version</span><span class="mono tiny">${escapeHtml(overview.server?.version || "")}</span></div>
          <div class="check-row"><span>Node</span><span class="mono tiny">${escapeHtml(overview.server?.node || "")}</span></div>
          <div class="check-row"><span>Uptime</span><span class="mono tiny">${num(overview.server?.uptime_s || 0)}s</span></div>
          <div class="check-row"><span>Base URL</span><span class="mono tiny">${escapeHtml(PUBLIC_ORIGIN + "/v1")}</span></div>
          <div class="check-row"><span>Keys</span><span class="mono tiny">${num(overview.keys?.active || 0)} active</span></div>
        </section>
      </div>

      <section class="card mt-16">
        <div class="card-head">
          <div><h2 class="card-title">Access links</h2><p class="card-sub">A URL that opens the console signed in. It carries its key's level; revoke it here anytime.</p></div>
          <button class="btn primary" id="new-admin-link">New admin link</button>
        </div>
        ${accessLinkTable()}
      </section>

      <section class="card danger-zone mt-16">
        <div class="card-head"><div><h2 class="card-title">Danger zone</h2><p class="card-sub">Rotate the admin key if it has ever been pasted somewhere public.</p></div></div>
        <button class="btn danger" id="rotate-admin">Rotate my admin key</button>
      </section>
    `;
    wireSettings(config);
  } catch (error) {
    container.innerHTML = `<div class="card"><h2 class="card-title">Could not load settings</h2><p class="muted">${escapeHtml(error.message)}</p></div>`;
  }
}

function providerCard(provider, health) {
  const isRelay = provider.id === "relay";
  return `<div class="provider-card" data-provider="${escapeHtml(provider.id)}">
    <div class="provider-head">
      <div><h3>${escapeHtml(provider.label || providerName(provider.id))}</h3><p>${isRelay ? "Local Superbot relay · auto-detected" : escapeHtml(provider.baseUrl || "")}</p></div>
      <span class="badge ${provider.configured ? "ok" : "err"}">${provider.configured ? "Connected" : "No key"}</span>
    </div>
    <div class="provider-body">
      <div class="field"><label>Base URL</label><input data-provider-base value="${escapeHtml(provider.baseUrl || "")}" ${isRelay ? "" : ""}></div>
      <div class="field"><label>API key</label><input data-provider-key type="password" placeholder="${provider.configured ? "configured — paste a new key to replace" : "paste key"}" autocomplete="off" spellcheck="false"></div>
      <div class="provider-actions">
        <button class="btn sm primary" data-provider-save="${escapeHtml(provider.id)}">Save</button>
        <button class="btn sm ghost" data-provider-test="${escapeHtml(provider.id)}">Test</button>
        ${provider.configured && !isRelay ? `<button class="btn sm danger" data-provider-clear="${escapeHtml(provider.id)}">Remove key</button>` : ""}
        <span class="tiny muted" style="margin-left:auto">${health?.last_error ? escapeHtml(truncate(health.last_error, 42)) : health?.ok ? "healthy" : ""}</span>
      </div>
    </div>
  </div>`;
}

function wireSettings(config) {
  $("#save-brain")?.addEventListener("click", async () => {
    const button = $("#save-brain");
    button.disabled = true;
    try {
      const body = {
        baseUrl: $("#brain-base").value.trim(),
        model: $("#brain-model").value.trim(),
      };
      const key = $("#brain-key").value.trim();
      if (key) body.apiKey = key;
      await api("/admin/brain", { method: "POST", body });
      toast("Brain saved");
      renderSettingsView();
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
    }
  });
  $("#test-brain")?.addEventListener("click", async () => {
    const button = $("#test-brain");
    button.disabled = true;
    try {
      const result = await api("/admin/brain/test", { method: "POST" });
      if (!result.ok) {
        toast("Brain: " + result.error);
      } else if (result.model) {
        toast("Brain: " + num(result.models) + " models, model " + (result.model_found ? "found" : "not listed") + " in " + num(result.latency_ms) + "ms");
      } else {
        toast("Brain: " + num(result.models) + " models in " + num(result.latency_ms) + "ms");
      }
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
    }
  });
  $$("[data-provider-save]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.providerSave;
      const card = button.closest("[data-provider]");
      const key = $("[data-provider-key]", card).value.trim();
      const baseUrl = $("[data-provider-base]", card).value.trim();
      const body = { baseUrl };
      if (key) body.apiKey = key;
      try {
        await api("/admin/providers/" + encodeURIComponent(id), { method: "POST", body });
        toast(providerName(id) + " saved");
        renderSettingsView();
      } catch (error) {
        toast(error.message);
      }
    });
  });
  $$("[data-provider-test]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.providerTest;
      button.disabled = true;
      try {
        const result = await api("/admin/providers/" + encodeURIComponent(id) + "/test", { method: "POST" });
        toast(result.ok ? providerName(id) + ": " + num(result.models) + " models in " + num(result.latency_ms) + "ms" : providerName(id) + ": " + result.error);
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
    });
  });
  $$("[data-provider-clear]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.providerClear;
      confirmModal({
        title: "Remove " + providerName(id) + " key",
        message: "The key is deleted from disk. Requests will fall back to the relay.",
        confirmLabel: "Remove",
        danger: true,
        onConfirm: async () => {
          await api("/admin/providers/" + encodeURIComponent(id), { method: "POST", body: { apiKey: "" } });
          toast("Key removed");
          renderSettingsView();
        },
      });
    });
  });
  $("#save-routing")?.addEventListener("click", async () => {
    try {
      const config = await api("/admin/config", {
        method: "PATCH",
        body: {
          defaultModel: $("#setting-default").value,
          fallbacks: $("#setting-fallbacks").value.split(",").map((value) => value.trim()).filter(Boolean),
          safety: $("#setting-safety").value,
          route: $("#setting-route").value,
          cache: {
            enabled: $("#setting-cache").checked,
            ttlSeconds: Number($("#setting-ttl").value),
            maxEntries: Number($("#setting-max").value),
          },
          logPrompts: $("#setting-log").checked,
        },
      });
      state.settings = config.config;
      toast("Routing saved");
    } catch (error) {
      toast(error.message);
    }
  });
  $("#save-media")?.addEventListener("click", async () => {
    try {
      const media = {
        imageFallback: $("#setting-image-fallback").checked,
        musicFallback: $("#setting-music-fallback").checked,
        videoFallback: $("#setting-video-fallback").checked,
      };
      const token = $("#setting-fallback-token").value.trim();
      if (token) media.fallbackToken = token;
      const config = await api("/admin/config", { method: "PATCH", body: { media } });
      state.settings = config.config;
      toast("Media fallbacks saved");
      renderSettingsView();
    } catch (error) {
      toast(error.message);
    }
  });
  $("#clear-cache")?.addEventListener("click", async () => {
    await api("/admin/cache/clear", { method: "POST" });
    toast("Cache cleared");
  });
  $("#refresh-catalogs")?.addEventListener("click", async () => {
    const result = await api("/admin/catalogs/refresh", { method: "POST" });
    toast("Catalog refreshed: " + Object.values(result.catalogs || {}).reduce((a, b) => a + b, 0) + " models");
  });
  $("#export-usage")?.addEventListener("click", async () => {
    try {
      const response = await fetch("/admin/usage/export", { headers: { authorization: "Bearer " + state.key } });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "ocean-usage.ndjson";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (error) {
      toast(error.message);
    }
  });
  $("#new-admin-link")?.addEventListener("click", async () => {
    try {
      const result = await api("/admin/sessions", { method: "POST", body: { name: "Admin link", days: 90 } });
      showAccessLink(result.url, result.role);
      renderSettingsView();
    } catch (error) {
      toast(error.message);
    }
  });
  $$("[data-revoke-session]").forEach((button) => {
    button.addEventListener("click", () => {
      const session = state.sessions.find((item) => item.id === button.dataset.revokeSession);
      confirmModal({
        title: "Revoke access link",
        message: (session?.name || "This link") + " stops working on the next request. This cannot be undone.",
        confirmLabel: "Revoke",
        danger: true,
        onConfirm: async () => {
          await api("/admin/sessions/" + encodeURIComponent(button.dataset.revokeSession), { method: "DELETE" });
          toast("Access link revoked");
          renderSettingsView();
        },
      });
    });
  });
  $("#rotate-admin")?.addEventListener("click", () => {
    confirmModal({
      title: "Rotate admin key",
      message: "A new admin key will be issued and this one will stop working. Every device using it needs the new key.",
      confirmLabel: "Rotate",
      danger: true,
      onConfirm: async () => {
        const result = await api("/admin/keys/" + encodeURIComponent(state.me.key.id) + "/rotate", { method: "POST" });
        showNewKey(result.key, result.record);
        state.key = result.key;
        localStorage.setItem(STORAGE_KEY, result.key);
        const me = await api("/v1/me", { key: result.key });
        state.me = me;
        showShell();
      },
    });
  });
}

// ---------------- data ----------------

async function loadModels() {
  try {
    const data = await api("/v1/models");
    state.models = data.data || [];
  } catch {
    state.models = [];
  }
}

// ---------------- helpers ----------------

async function api(path, { method = "GET", body, key = state.key } = {}) {
  const response = await fetch(path, {
    method,
    headers: {
      authorization: "Bearer " + key,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
  if (!response.ok) {
    throw new ApiError(payload?.error?.message || "HTTP " + response.status, response.status, payload);
  }
  return payload;
}

let lastFocused = null;
function focusable(root) {
  return $$('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])', root)
    .filter((element) => element.offsetParent !== null || element === document.activeElement);
}
function openOverlay(element, opener) {
  lastFocused = opener || document.activeElement;
  element.hidden = false;
  document.body.style.overflow = "hidden";
  const first = focusable(element)[0];
  if (first) first.focus({ preventScroll: true });
  element.addEventListener("keydown", trapOverlayFocus);
  element.addEventListener("click", overlayBackdropClose);
}
function closeOverlay(element) {
  element.hidden = true;
  document.body.style.overflow = "";
  element.removeEventListener("keydown", trapOverlayFocus);
  element.removeEventListener("click", overlayBackdropClose);
  if (lastFocused && document.contains(lastFocused)) lastFocused.focus({ preventScroll: true });
  lastFocused = null;
}
function trapOverlayFocus(event) {
  if (event.key === "Escape") {
    event.preventDefault();
    closeOverlay(event.currentTarget);
    return;
  }
  if (event.key !== "Tab") return;
  const items = focusable(event.currentTarget);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
function overlayBackdropClose(event) {
  const target = event.target;
  if (
    target.classList.contains("modal-backdrop") ||
    target.classList.contains("sheet-backdrop") ||
    target.classList.contains("cmdk-backdrop") ||
    target.hasAttribute("data-more-close") ||
    target.hasAttribute("data-close")
  ) {
    closeOverlay(event.currentTarget);
  }
}
function openModal(title, html) {
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = html;
  $$("#modal [data-close]").forEach((element) => element.addEventListener("click", () => closeOverlay($("#modal"))));
  openOverlay($("#modal"), document.activeElement);
}

function closeModal() {
  closeOverlay($("#modal"));
}

// ---------------- command palette ----------------

const commandState = { items: [], active: 0 };

function commandIcon(selector) {
  const svg = $(selector);
  return svg ? svg.outerHTML : "";
}

function commandCatalog() {
  const views = VIEWS_BY_LEVEL[state.viewAs] || VIEWS_BY_LEVEL.member;
  const hints = {
    overview: "Home and live status",
    playground: "Chat and inspect requests",
    create: "Images, video, voice, music and files",
    data: "Contract checks and request log",
    train: "Reward feedback, lessons and trained policy",
    docs: "API reference and examples",
    keys: "Admin, member and data tester keys",
    settings: "Brain, providers and limits",
  };
  const items = views.map((view) => ({
    group: "Go to",
    label: TITLES[view][0],
    hint: hints[view] || TITLES[view][1],
    icon: commandIcon(`#rail-nav [data-view="${view}"] svg`),
    run: () => setView(view),
  }));
  const links = [
    ["/talk", "Talk", "Voice conversation", "a[href='/talk']"],
    ["/muse", "Muse", "Phone agent", "a[href='/muse']"],
    ["/studio", "Studio", "Music, web and code", "a[href='/studio']"],
    ["/mail", "Mail", "Sign in to email and generate real accounts", "#rail-nav a[href='/mail'] svg"],
    ["/pricing", "Plans & pricing", "Free, Plus and Pro", "#rail-nav a[href='/pricing']"],
    ["/install.html", "Install app", "Add Ocean to your device", "a[href='/install.html']"],
  ];
  for (const [href, label, hint, selector] of links) {
    items.push({
      group: "Open",
      label,
      hint,
      icon: commandIcon(`#rail-nav ${selector} svg`),
      run: () => { window.location.href = href; },
    });
  }
  items.push({
    group: "Actions",
    label: "Phone privileges",
    hint: "Approve or deny camera, mic, location, contacts…",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.4-2.9 8.4-7 10-4.1-1.6-7-5.6-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
    run: () => window.OceanShell?.openPrivileges(),
  });
  items.push({
    group: "Actions",
    label: "Choose your device",
    hint: "Re-run the iPhone, Android or web optimisation",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M10.5 5h3"/></svg>',
    run: () => openPlatformGate(),
  });
  items.push({
    group: "Actions",
    label: "Keyboard shortcuts",
    hint: "?",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h1M10 10h1M13.5 10h1M17 10h1M8 14h8"/></svg>',
    run: () => showShortcuts(),
  });
  items.push({
    group: "Actions",
    label: "Copy API base URL",
    hint: PUBLIC_ORIGIN + "/v1",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    run: () => { copyText(PUBLIC_ORIGIN + "/v1"); toast("Base URL copied"); },
  });
  items.push({
    group: "Actions",
    label: "Switch light / dark",
    hint: "Theme",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.3 4.3l1.4 1.4M18.3 18.3l1.4 1.4M2.5 12h2M19.5 12h2M4.3 19.7l1.4-1.4M18.3 5.7l1.4-1.4"/></svg>',
    run: () => window.OceanTheme?.toggle(),
  });
  items.push({
    group: "Actions",
    label: "Follow system theme",
    hint: "Auto",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    run: () => window.OceanTheme?.set("auto"),
  });
  if (views.includes("playground")) {
    items.push({
      group: "Actions",
      label: "Focus the chat box",
      hint: "Playground",
      icon: commandIcon("#rail-nav [data-view='playground'] svg"),
      run: () => { setView("playground"); setTimeout(() => $("#chat-input")?.focus(), 60); },
    });
    items.push({
      group: "Actions",
      label: "New chat",
      hint: "Start a fresh conversation",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
      run: () => { setView("playground"); setTimeout(() => startNewChat(), 40); },
    });
    items.push({
      group: "Actions",
      label: "Pull from your library",
      hint: "Attach music, images, video, voice or files to chat",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><path d="M17.5 14v7M14 17.5h7"/></svg>',
      run: () => { setView("playground"); setTimeout(() => openLibrary(), 80); },
    });
    items.push({
      group: "Actions",
      label: "Saved chats",
      hint: "Open the chat history drawer",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4v4.5H8"/><path d="M12 7.5V12l3 1.8"/></svg>',
      run: () => { setView("playground"); setTimeout(() => setChatDrawer(true), 60); },
    });
  }
  return items;
}

function renderCommandPalette(query = "") {
  const list = $("#cmdk-list");
  const input = $("#cmdk-input");
  if (!list) return;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const items = commandCatalog().filter((item) => {
    const haystack = (item.label + " " + item.hint + " " + item.group).toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  commandState.items = items;
  commandState.active = 0;
  list.innerHTML = "";
  if (!items.length) {
    list.innerHTML = '<div class="cmdk-empty">No command matches "' + escapeHtml(query.trim()) + '".</div>';
    input?.removeAttribute("aria-activedescendant");
    return;
  }
  let lastGroup = "";
  items.forEach((item, index) => {
    if (item.group !== lastGroup) {
      const heading = document.createElement("div");
      heading.className = "cmdk-group";
      heading.setAttribute("role", "presentation");
      heading.textContent = item.group;
      list.appendChild(heading);
      lastGroup = item.group;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.id = "cmdk-opt-" + index;
    button.className = "cmdk-item";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(index === commandState.active));
    button.innerHTML = (item.icon || "") +
      '<span class="cmdk-label">' + escapeHtml(item.label) + '</span>' +
      '<span class="cmdk-item-hint">' + escapeHtml(item.hint) + "</span>";
    button.addEventListener("mouseenter", () => selectCommand(index));
    button.addEventListener("click", () => runCommand(index));
    list.appendChild(button);
  });
  updateCommandSelection();
}

function selectCommand(index) {
  const items = $$(".cmdk-item", $("#cmdk-list"));
  if (!items.length) return;
  commandState.active = (index + items.length) % items.length;
  updateCommandSelection();
}

function updateCommandSelection() {
  const items = $$(".cmdk-item", $("#cmdk-list"));
  items.forEach((item, index) => item.setAttribute("aria-selected", String(index === commandState.active)));
  const active = items[commandState.active];
  if (active) {
    $("#cmdk-input")?.setAttribute("aria-activedescendant", active.id);
    active.scrollIntoView({ block: "nearest" });
  }
}

function runCommand(index) {
  const item = commandState.items[index];
  closeCommandPalette();
  if (item) setTimeout(() => item.run(), 20);
}

function openCommandPalette() {
  const overlay = $("#cmdk");
  const input = $("#cmdk-input");
  if (!overlay || !overlay.hidden) return;
  commandState.active = 0;
  if (input) input.value = "";
  renderCommandPalette("");
  openOverlay(overlay, document.activeElement);
  requestAnimationFrame(() => input?.focus());
}

function closeCommandPalette() {
  const overlay = $("#cmdk");
  if (overlay && !overlay.hidden) closeOverlay(overlay);
}

function handleCommandKeydown(event) {
  if (event.key === "ArrowDown") { event.preventDefault(); selectCommand(commandState.active + 1); }
  else if (event.key === "ArrowUp") { event.preventDefault(); selectCommand(commandState.active - 1); }
  else if (event.key === "Enter") { event.preventDefault(); runCommand(commandState.active); }
}

function buildMoreSheet() {
  const grid = $("#more-grid");
  if (!grid) return;
  grid.innerHTML = "";
  $$("#tabbar [data-secondary]").forEach((source) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "more-item";
    item.innerHTML = source.innerHTML;
    item.addEventListener("click", () => {
      closeMoreSheet();
      setView(source.dataset.view);
    });
    grid.appendChild(item);
  });
  const install = document.createElement("a");
  install.className = "more-item";
  install.href = "/install";
  install.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 18v2h16v-2"/></svg><span>Install app</span>';
  grid.appendChild(install);
}
function openMoreSheet() {
  openOverlay($("#more-sheet"), $("#tab-more"));
}
function closeMoreSheet() {
  closeOverlay($("#more-sheet"));
}
function wireScrollHeader() {
  const header = $(".topbar");
  const scroller = $("#view");
  if (!header) return;
  const update = () => {
    const y = (scroller ? scroller.scrollTop : 0) || window.scrollY || 0;
    header.classList.toggle("scrolled", y > 8);
  };
  scroller?.addEventListener("scroll", update, { passive: true });
  window.addEventListener("scroll", update, { passive: true });
  update();
}

function confirmModal({ title, message, confirmLabel = "Confirm", danger = false, onConfirm }) {
  openModal(title, `<p>${escapeHtml(message)}</p><div class="modal-actions"><button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? "danger" : "primary"}" id="confirm-action">${escapeHtml(confirmLabel)}</button></div>`);
  $("#confirm-action").addEventListener("click", async () => {
    const button = $("#confirm-action");
    button.disabled = true;
    try {
      await onConfirm();
      closeModal();
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  });
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("on");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => element.classList.remove("on"), 3200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character]));
}

function markdown(text) {
  if (window.OceanMarkdown && typeof window.OceanMarkdown.render === "function") {
    return window.OceanMarkdown.render(text || "");
  }
  return "<p>" + escapeHtml(text || "").replace(/\n/g, "<br>") + "</p>";
}

function safeParse(value) {
  try { return JSON.parse(value || "{}"); } catch { return {}; }
}

function truncate(value, length) {
  const text = String(value ?? "");
  return text.length > length ? text.slice(0, length - 1) + "…" : text;
}

const compactFormatter = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const numberFormatter = new Intl.NumberFormat("en");
const clockFormatter = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" });

function compact(value) {
  return compactFormatter.format(Number(value) || 0);
}

function num(value) {
  return numberFormatter.format(Number(value) || 0);
}

function money(value) {
  const number = Number(value) || 0;
  return number >= 1 ? "$" + number.toFixed(2) : "$" + number.toFixed(4);
}

function clock(iso) {
  if (!iso) return "—";
  return clockFormatter.format(new Date(iso));
}

function timeAgo(iso) {
  if (!iso) return "never";
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return seconds + "s ago";
  if (seconds < 3600) return Math.round(seconds / 60) + "m ago";
  if (seconds < 86400) return Math.round(seconds / 3600) + "h ago";
  return Math.round(seconds / 86400) + "d ago";
}


// ---------------- first-run platform window ----------------

const PLATFORM_META = {
  ios: {
    name: "iPhone",
    optimizeTitle: "Optimising for iPhone",
    lede: "Ocean now fit your iPhone. The layout, the touch targets and the voice controls are tuned for one hand and a small screen.",
    checks: [
      "Safe areas kept clear of the notch, status bar and home indicator",
      "Inputs set to 16px so Safari never zooms when you type",
      "Touch targets raised to 44px minimum",
      "Home Screen app: standalone title bar, icon and dark splash",
      "Voice and Talk one tap from the thumb zone",
      "Heavy assets prefetched only when the phone is idle",
    ],
    next: `<h3>Add Ocean to your Home Screen</h3>
      <ol class="platform-steps">
        <li>Open this page in <strong>Safari</strong>.</li>
        <li>Tap <strong>Share</strong> (the square with an arrow).</li>
        <li>Scroll and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
      </ol>
      <p class="tiny muted">It opens full screen like a native app. Microphone and notifications work once allowed in the app.</p>`,
  },
  android: {
    name: "Android",
    optimizeTitle: "Optimising for Android",
    lede: "Ocean now fit your Android phone: install prompt, share sheet and touch feedback that matches the system.",
    checks: [
      "One-tap install prompt captured from Chrome",
      "Share text, links and photos straight into Ocean from any app",
      "Touch targets raised to 44px with ripple feedback",
      "Inputs set to 16px so Chrome never zoom when you type",
      "Safe areas respected around the status bar and gesture bar",
      "Heavy assets prefetched only when the phone is idle",
    ],
    next: `<h3>Install the app</h3>
      <p class="tiny muted">Chrome shows the native install prompt when available. Otherwise use the three-dot menu and tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
      <button class="btn primary" id="platform-install-now" hidden>Install Ocean now</button>`,
  },
  web: {
    name: "Web",
    optimizeTitle: "Optimising for the web",
    lede: "Ocean now fit your browser. Wide layout, keyboard control, instant navigation and drag-and-drop files.",
    checks: [
      "Wide desktop layout with the inspector beside the chat",
      "Command palette on Ctrl/Cmd+K, view jumps on Alt+1 to 7",
      "Questions mark (?) opens the keyboard shortcut sheet",
      "Drag files or paste screenshots straight into the composer",
      "Talk, Muse and Studio prefetched while the browser is idle",
      "Versioned assets cached for a year, pages revalidated by ETag",
    ],
    next: `<h3>Pin it like an app</h3>
      <p class="tiny muted">In Chrome or Edge, use the install icon in the address bar. On Safari, use <strong>File → Add to Dock</strong>. Everything works in the tab as well.</p>`,
  },
};

function openPlatformGate() {
  const gate = $("#platform-gate");
  if (!gate) return;
  const detected = window.OceanPlatform?.detected?.() || "web";
  const current = window.OceanPlatform?.get?.() || detected;
  state.gatePlatform = null;
  $("#platform-choose").hidden = false;
  $("#platform-optimize").hidden = true;
  $("#platform-step").textContent = "Step 1 of 2";
  const detectedEl = $("#platform-detected");
  if (detectedEl) detectedEl.textContent = detected === "ios" ? "iPhone or iPad" : detected === "android" ? "Android phone" : "a computer browser";
  $$("[data-detect-chip]", gate).forEach((chip) => { chip.hidden = chip.dataset.detectChip !== detected; });
  $$("[data-platform-choice]", gate).forEach((card) => card.classList.toggle("recommended", card.dataset.platformChoice === detected));
  gate.hidden = false;
  document.body.classList.add("gate-open");
  const focusTarget = $(`[data-platform-choice="${current}"]`, gate) || $("[data-platform-choice]", gate);
  if (focusTarget) focusTarget.focus({ preventScroll: true });
}

function closePlatformGate() {
  const gate = $("#platform-gate");
  if (!gate) return;
  gate.hidden = true;
  document.body.classList.remove("gate-open");
}

function choosePlatform(id) {
  const meta = PLATFORM_META[id];
  if (!meta) return;
  window.OceanPlatform?.set?.(id);
  state.gatePlatform = id;
  $("#platform-choose").hidden = true;
  $("#platform-optimize").hidden = false;
  $("#platform-step").textContent = "Step 2 of 2 · Optimised";
  $("#platform-optimize-title").textContent = meta.optimizeTitle;
  $("#platform-optimize-lede").textContent = meta.lede;
  $("#platform-checks").innerHTML = meta.checks.map((check, index) =>
    `<li style="--i:${index}"><span class="platform-tick" aria-hidden="true">✓</span><span>${escapeHtml(check)}</span></li>`
  ).join("");
  $("#platform-next").innerHTML = meta.next;
  const install = $("#platform-install-now");
  if (install) {
    install.hidden = !window.OceanPlatform?.installable?.();
    install.addEventListener("click", async () => {
      const started = await window.OceanPlatform?.promptInstall?.();
      if (started) toast("Ocean is installing");
    });
  }
  $("#platform-continue")?.focus({ preventScroll: true });
}

function wirePlatformGate() {
  $$("[data-platform-choice]").forEach((button) => {
    button.addEventListener("click", () => choosePlatform(button.dataset.platformChoice));
  });
  $("#platform-back")?.addEventListener("click", () => {
    $("#platform-choose").hidden = false;
    $("#platform-optimize").hidden = true;
    $("#platform-step").textContent = "Step 1 of 2";
  });
  $("#platform-continue")?.addEventListener("click", () => {
    closePlatformGate();
    const platform = window.OceanPlatform?.get?.() || "web";
    toast("Ocean is optimised for " + (PLATFORM_META[platform]?.name || "you"));
    if (state.view === "overview") renderOverview();
  });
  document.addEventListener("keydown", (event) => {
    const gate = $("#platform-gate");
    if (!gate || gate.hidden) return;
    if (event.key === "Escape" && window.OceanPlatform?.chosen?.()) closePlatformGate();
  });
}

let prefetched = false;
function prefetchRoutes() {
  if (prefetched) return;
  prefetched = true;
  const run = () => {
    for (const href of ["/talk", "/muse", "/studio", "/pricing"]) {
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.href = href;
      link.as = "document";
      document.head.appendChild(link);
    }
  };
  if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 1200);
}

function showShortcuts() {
  openModal("Keyboard shortcuts", `
    <div class="shortcut-grid">
      <div><kbd>Ctrl</kbd><kbd>⌘</kbd> + <kbd>K</kbd><span>Command palette</span></div>
      <div><kbd>/</kbd><span>Command palette from anywhere</span></div>
      <div><kbd>?</kbd><span>This shortcut sheet</span></div>
      <div><kbd>Alt</kbd> + <kbd>1</kbd>–<kbd>7</kbd><span>Jump between views</span></div>
      <div><kbd>Enter</kbd><span>Send in the chat</span></div>
      <div><kbd>Shift</kbd> + <kbd>Enter</kbd><span>New line</span></div>
      <div><kbd>Esc</kbd><span>Close panels and overlays</span></div>
    </div>
  `);
}

// ---------------- reward feedback (playground) ----------------

function lastUserPromptText() {
  for (let index = state.chat.length - 1; index >= 0; index -= 1) {
    const message = state.chat[index];
    if (message.role === "user" && typeof message.content === "string" && message.content.trim()) return message.content;
  }
  return "";
}

async function sendFeedback(index, rating) {
  const message = state.chat[index];
  if (!message || message.role !== "assistant" || !message.content) return;
  if (message.feedback === rating) return;
  message.feedback = rating;
  renderMessages();
  try {
    await api("/v1/feedback", {
      method: "POST",
      body: {
        request_id: message.requestId || null,
        rating,
        model: message.model || state.chatModel,
        prompt: message.prompt || lastUserPromptText(),
        reply: message.content,
      },
    });
    toast(rating === "up" ? "Rewarded +1 · Ocean will lean into that" : "Noted −1 · Ocean will learn from this");
    scheduleChatSave(150);
  } catch (error) {
    message.feedback = null;
    renderMessages();
    toast(error.message);
  }
}

// ---------------- train view ----------------

async function renderTrainView() {
  const container = $("#view");
  container.innerHTML = '<div class="empty">Loading rewards…</div>';
  try {
    const data = await api("/v1/rewards");
    const stats = data.stats || {};
    const lessons = data.lessons || [];
    const recent = data.recent || [];
    const avg = stats.avg_reward == null ? "—" : (stats.avg_reward > 0 ? "+" : "") + Number(stats.avg_reward).toFixed(2);
    const positive = stats.positive_rate == null ? "—" : Math.round(stats.positive_rate * 100) + "%";
    const last7 = stats.last7_avg == null ? "—" : (stats.last7_avg > 0 ? "+" : "") + Number(stats.last7_avg).toFixed(2);
    const speed = stats.avg_latency_ms == null ? "—" : (stats.avg_latency_ms / 1000).toFixed(2) + "s";
    const datasetCount = data.dataset?.count || 0;
    const fastest = data.routing?.fastest ? data.routing.fastest.provider + " · " + data.routing.fastest.model : "Learning from calls";
    const isAdmin = state.me?.role === "admin";
    container.innerHTML = `
      <div class="stat-grid">
        ${statCard("Reward score", avg, num(stats.scored || 0) + " replies scored")}
        ${statCard("Thumbs up", positive, num(stats.up || 0) + " up · " + num(stats.down || 0) + " down")}
        ${statCard("Last 7 days", last7, "Average reward")}
        ${statCard("Average speed", speed, fastest)}
        ${statCard("Lessons", num(stats.lessons || 0), "Taught to Ocean")}
      </div>

      <section class="card mt-16">
        <div class="card-head">
          <div><h2 class="card-title">Teach Ocean</h2><p class="card-sub">A lesson becomes part of her system prompt on the next chat. Corrections from a thumbs down are added automatically.</p></div>
        </div>
        <div class="field-row">
          <div class="field" style="max-width:180px"><label for="lesson-kind">Kind</label>
            <select id="lesson-kind">
              <option value="preference">Preference</option>
              <option value="style">Style</option>
              <option value="correction">Correction</option>
              <option value="fact">Fact</option>
              <option value="avoid">Avoid</option>
            </select>
          </div>
          <div class="field" style="flex:1 1 260px"><label for="lesson-text">Lesson Ocean should keep</label><input id="lesson-text" maxlength="400" placeholder="e.g. Lead with the answer, then the detail."></div>
          <button class="btn primary" id="add-lesson" type="button">Teach Ocean</button>
        </div>
        ${lessons.length ? `<div class="lesson-list">${lessons.map((lesson) => `
          <div class="lesson-row">
            <span class="badge neutral">${escapeHtml(lesson.kind)}</span>
            <span class="lesson-text">${escapeHtml(lesson.instruction)}</span>
            ${lesson.source === "feedback" ? '<span class="tiny muted">from feedback</span>' : ""}
            <button class="btn sm ghost" type="button" data-remove-lesson="${escapeHtml(lesson.id)}" aria-label="Remove lesson">Remove</button>
          </div>`).join("")}</div>`
          : '<p class="tiny muted" style="margin-top:12px">No lessons yet. Rate a reply down and add a correction, or type the first lesson above.</p>'}
      </section>

      <section class="card mt-16">
        <div class="card-head">
          <div><h2 class="card-title">Reward loop</h2><p class="card-sub">Every reply gets an automatic score from its shape and quality. A thumbs up or down carries more weight, and feedback trains the policy immediately. The highest-reward exchanges plus every lesson are attached to future chats.</p></div>
          <div class="card-actions">
            <button class="btn ghost" id="export-dataset" type="button">Export training data</button>
            ${isAdmin ? '<button class="btn ghost" id="train-compile" type="button">Train now</button>' : ""}
          </div>
        </div>
        <div class="mini-bars" aria-label="Recent reward balance">
          <span class="mini-bar up" style="width:${stats.up || stats.down ? Math.round(((stats.up || 0) / ((stats.up || 0) + (stats.down || 0))) * 100) : 50}%"></span>
          <span class="mini-bar down" style="width:${stats.up || stats.down ? Math.round(((stats.down || 0) / ((stats.up || 0) + (stats.down || 0))) * 100) : 50}%"></span>
        </div>
        <p class="tiny muted" style="margin-top:8px">Policy block: ${num((data.policy?.prompt_text || "").length)} characters · ${num((data.policy?.exemplars || []).length)} top-rated examples · ${num(datasetCount)} fine-tune pairs ready.</p>
        <p class="tiny muted" style="margin-top:4px">${stats.last_trained_at ? "Last trained " + escapeHtml(timeAgo(stats.last_trained_at)) + "." : "Feedback trains the policy automatically."} Route stats: ${escapeHtml(fastest)}.</p>
      </section>

      <section class="card mt-16">
        <div class="card-head"><div><h2 class="card-title">Recent scores</h2><p class="card-sub">The newest replies in the reward log.</p></div></div>
        ${recent.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Reward</th><th>Prompt</th><th>Reply</th></tr></thead><tbody>
          ${recent.map((item) => `<tr>
            <td class="cell-mono">${escapeHtml(timeAgo(item.ts))}</td>
            <td><span class="badge ${item.reward >= 0.25 ? "ok" : item.reward < 0 ? "err" : "neutral"}">${item.reward > 0 ? "+" : ""}${Number(item.reward || 0).toFixed(2)}${item.user ? (item.user.reward > 0 ? " · 👍" : item.user.reward < 0 ? " · 👎" : "") : ""}</span></td>
            <td class="cell-strong">${escapeHtml(item.prompt || "—")}</td>
            <td class="muted">${escapeHtml(item.reply || "—")}</td>
          </tr>`).join("")}
        </tbody></table></div>` : '<div class="empty">No scored replies yet. Send a message in Playground and rate the reply.</div>'}
      </section>
    `;
    $("#add-lesson")?.addEventListener("click", async () => {
      const input = $("#lesson-text");
      const instruction = input.value.trim();
      if (instruction.length < 2) {
        toast("Type a lesson first");
        input.focus();
        return;
      }
      const button = $("#add-lesson");
      button.disabled = true;
      try {
        await api("/v1/teach", { method: "POST", body: { instruction, kind: $("#lesson-kind").value } });
        toast("Lesson saved · Ocean will use it on the next chat");
        renderTrainView();
      } catch (error) {
        toast(error.message);
        button.disabled = false;
      }
    });
    $$("[data-remove-lesson]").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await api("/v1/teaching/" + encodeURIComponent(button.dataset.removeLesson), { method: "DELETE" });
          toast("Lesson removed");
          renderTrainView();
        } catch (error) {
          toast(error.message);
        }
      });
    });
    $("#export-dataset")?.addEventListener("click", async () => {
      try {
        const response = await fetch("/v1/rewards/dataset?format=jsonl", { headers: { authorization: "Bearer " + state.key } });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "ocean-training-data.jsonl";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        toast("Training data exported ✓");
      } catch (error) {
        toast(error.message);
      }
    });
    $("#train-compile")?.addEventListener("click", async () => {
      const button = $("#train-compile");
      button.disabled = true;
      try {
        const result = await api("/v1/rewards/train", { method: "POST" });
        toast("Trained · " + result.lessons + " lessons · " + result.dataset_examples + " pairs");
        renderTrainView();
      } catch (error) {
        toast(error.message);
        button.disabled = false;
      }
    });
  } catch (error) {
    container.innerHTML = `<div class="card"><h2 class="card-title">Could not load rewards</h2><p class="muted">${escapeHtml(error.message)}</p></div>`;
  }
}

window.__ocean = { state, authenticate, setView, openMoreSheet, closeMoreSheet, openCommandPalette, closeCommandPalette };

function providerName(id) {
  return { relay: "Superbot relay", brain: "Ocean Brain", gemini: "Google Gemini", openai: "OpenAI", openrouter: "OpenRouter", groq: "Groq" }[id] || id;
}
