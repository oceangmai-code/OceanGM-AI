import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALIASES,
  ROOT,
  VERSION,
  brainReady,
  loadConfig,
  pricingFor,
  providerOrder,
  publicBrain,
  publicConfig,
  publicProviders,
  resolveAlias,
  saveConfig,
  setProviderKey,
} from "./config.mjs";
import { ResponseCache } from "./cache.mjs";
import { KeyStore, publicKey } from "./keys.mjs";
import { SessionStore } from "./sessions.mjs";
import { ChatStore, MAX_CHATS_PER_KEY, publicChat } from "./chats.mjs";
import { ROLE_LEVELS, ROLE_PERMISSIONS, normalizeRole, roleLabel } from "./roles.mjs";
import { Semaphore, SlidingWindowLimiter } from "./ratelimit.mjs";
import { createProviders, usable } from "./providers/index.mjs";
import { UpstreamError } from "./providers/errors.mjs";
import { UsageStore } from "./usage.mjs";
import {
  HttpError,
  deepMerge,
  estimateTokens,
  isAbortError,
  log,
  mimeFor,
  nowIso,
  sendError,
  sendJson,
  sseComment,
  sseWrite,
  timeoutSignal,
  uuid,
} from "./util.mjs";
import { openApiSpec } from "./openapi.mjs";
import { FileStore, MAX_FILE_BYTES, MAX_MEDIA_SECONDS, parseDataUri, parseMultipart, probeMediaDuration, publicFile } from "./files.mjs";
import {
  ACCENTS,
  EMOTIONS,
  ELEVEN_VOICES,
  TRANSCRIBE_MODELS,
  VOICE_CONTROLS,
  VOICE_PRESETS,
  VOICE_PROFILES,
  compileVoiceStyle,
  elevenLabsKey,
  elevenSpeech,
  humanizeWav,
  transcribeAudio,
  voiceCatalog,
} from "./voice.mjs";
import { DOCUMENT_FORMATS, buildDocument, normalizeFormat, safeFilename } from "./documents.mjs";
import { renderComposition, renderMusic } from "./synth.mjs";
import { buildMuseSystem, normalizeMusePlan, publicMusePlan, sanitizeDevice } from "./muse.mjs";
import { withKnowledge, withPersona, withRewardPolicy, withSystemNotice } from "./persona.mjs";
import { RewardStore, datasetJsonl } from "./rewards.mjs";
import { RouteLearner } from "./routing.mjs";
import { PLANS, WaitlistStore, createCheckoutSession, normalizePlan, planLimits, publicPlans } from "./plans.mjs";
import { MUSIC_SYSTEM, buildScale, composeMusic, compositionToMidi, diatonicChord } from "./music.mjs";
import { WEB_SYSTEM, autoWebLookup, fetchWebPage, needsWebLookup, webEvidence, webLinks, webResearch, webSearch } from "./web.mjs";
import { KNOWLEDGE_VERSION, knowledgeBlock, knowledgeStats, searchKnowledge } from "./knowledge.mjs";
import { detectImageRequest, imageMarkdown } from "./chat-images.mjs";
import { detectVideoRequest, videoMarkdown } from "./chat-video.mjs";
import { CAPABILITIES, GrantStore, capability, publicCapabilities } from "./device.mjs";
import { MAIL_PRESETS, MailStore, generateIdentity, imapInbox, imapMessage, imapTest, smtpSend } from "./mail.mjs";
import { agentFilePath, deleteWorkspaceFile, runAgent, workspaceFiles } from "./agent.mjs";
import { deliberate } from "./deliberate.mjs";
import {
  applyIntellect,
  cleanReply,
  CRITIQUE_INSTRUCTIONS,
  judgeInstructions,
  parseCritique,
  parseJudge,
  PLAN_INSTRUCTIONS,
  resolveIntellect,
  reviseInstructions,
  synthesisInstructions,
  VERIFY_INSTRUCTIONS,
} from "./intellect.mjs";
import { fetchPublicUrl } from "./safe-fetch.mjs";
import { acceptedEncoding, compressed, isCompressible } from "./compress.mjs";
import { ffmpegAvailable, renderMotionStill } from "./motion.mjs";
import {
  MEDIA_ALIASES,
  VOICES,
  aspectFromSize,
  ensureWav,
  extensionForMime,
  generateImage,
  generateMusic,
  generateSpeech,
  generateVideo,
  mediaKindForModel,
  mediaModelList,
  openaiImage,
  openaiSpeech,
  isEightK,
  outputDimensionsFor,
  pollinationsImage,
  sizeForAspectRatio,
  upscaleImage,
  upscaleVideo,
} from "./media.mjs";

const PUBLIC_DIR = path.join(ROOT, "public");
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

export async function createApp(config = loadConfig()) {
  const app = new App(config);
  await app.init();
  return app;
}

class App {
  constructor(config) {
    this.config = config;
    this.startedAt = new Date().toISOString();
    this.providers = createProviders(config);
    this.catalogs = {};
    this.catalogAt = 0;
    this.health = new Map();
    this.cache = new ResponseCache(config.cache);
    this.limiter = new SlidingWindowLimiter();
    this.semaphore = new Semaphore(config.concurrency || 8);
    this.videoJobs = new Map();
    this.rewards = new RewardStore(this.config._dir);
    this.router = new RouteLearner(this.config._dir);
    this.waitlist = new WaitlistStore(path.join(this.config._dir, "waitlist.ndjson"));
    this.grants = new GrantStore(path.join(this.config._dir, "device-grants.json"));
    this.mail = new MailStore(this.config._dir);
    this.chats = new ChatStore(path.join(this.config._dir, "chats"));
    this.musicEngineStatus = { last_engine: null, last_fallback_reason: null, last_fallback_at: null, last_success_at: null };
    this.routes = this.buildRoutes();
  }

  async init() {
    this.keys = await new KeyStore(path.join(this.config._dir, "keys.json"), { dataDir: this.config._dir }).init();
    this.sessions = await new SessionStore(path.join(this.config._dir, "sessions.json")).init();
    this.usage = await new UsageStore(path.join(this.config._dir, "usage.ndjson")).init();
    this.files = await new FileStore(path.join(this.config._dir, "files")).init();
    await this.rewards.init();
    await this.router.init();
    await this.waitlist.init();
    await this.grants.init();
    await this.mail.init();
    await this.chats.init();
    this.refreshCatalogs().catch((error) => log("warn", "catalog refresh failed", { error: error.message }));
    return this;
  }

  async close() {
    await this.keys.close();
    await this.sessions.close();
    this.limiter.close();
  }

  buildRoutes() {
    // Compact table: get/post/patch/del with optional flags; auth is on unless listed in PUBLIC.
    const PUBLIC = new Set(["/healthz", "/readyz", "/public/status", "/openapi.json", "/v1/capabilities", "/v1/plans", "/v1/waitlist", "/v1/checkout", "/public/media/:id"]);
    const route = (method, path, handler, extra = {}) => ({
      method, path, handler,
      auth: extra.auth ?? !PUBLIC.has(path),
      ...(extra.body ? { body: true } : {}),
      ...(extra.admin ? { admin: true } : {}),
    });
    const get = (path, handler, extra) => route("GET", path, handler, extra);
    // POST with a JSON body by default; pass { json: false } for multipart or no-body routes.
    const post = (path, handler, extra = {}) => route("POST", path, handler, { ...(extra.json === false ? {} : { body: true }), ...extra });
    const patch = (path, handler, extra) => route("PATCH", path, handler, { body: true, ...extra });
    const del = (path, handler) => route("DELETE", path, handler);
    const admin = { admin: true };
    const routes = [
      get("/healthz", this.healthz), get("/readyz", this.readyz), get("/public/status", this.publicStatus), get("/openapi.json", this.openapi),
      get("/v1/models", this.listModels), get("/v1/models/:id", this.getModel), get("/v1/capabilities", this.capabilities),
      post("/v1/chat/completions", this.chatCompletions), post("/v1/embeddings", this.embeddings), post("/v1/generate", this.generate),
      post("/v1/files", this.uploadFile, { json: false }), get("/v1/files", this.listFiles), get("/v1/files/:id", this.getFile),
      get("/v1/files/:id/content", this.fileContent), del("/v1/files/:id", this.deleteFile), post("/v1/files/generate", this.generateFile),
      post("/v1/images/generations", this.generateImages), post("/v1/audio/speech", this.speech), post("/v1/audio/music", this.music),
      get("/v1/voices", this.voices), post("/v1/audio/transcriptions", this.transcriptions, { json: false }),
      post("/v1/music/compose", this.musicCompose), post("/v1/music/ask", this.musicAsk), post("/v1/music/theory", this.musicTheory),
      get("/v1/music/status", this.musicStatus),
      post("/v1/web/search", this.webSearchRoute), post("/v1/web/fetch", this.webFetchRoute), post("/v1/web/links", this.webLinksRoute),
      get("/v1/knowledge", this.knowledgeRoute), get("/v1/knowledge/stats", this.knowledgeStatsRoute),
      post("/v1/agent", this.agentRoute), get("/v1/agent/files", this.agentFiles), get("/v1/agent/file", this.agentFile), del("/v1/agent/file", this.agentFileDelete),
      post("/v1/videos/generations", this.startVideo), get("/v1/videos", this.listVideos), get("/v1/videos/:id", this.getVideo),
      post("/v1/muse", this.muse), get("/v1/creations", this.listCreations), get("/v1/plans", this.plans),
      get("/v1/chats", this.listChats), post("/v1/chats", this.createChat), get("/v1/chats/:id", this.getChat),
      patch("/v1/chats/:id", this.updateChat), del("/v1/chats/:id", this.deleteChat),
      post("/v1/waitlist", this.waitlistJoin, { body: true }), post("/v1/checkout", this.checkout, { body: true }),
      post("/v1/feedback", this.feedback), get("/v1/rewards", this.rewardStats), get("/v1/rewards/dataset", this.rewardDataset),
      get("/v1/device/capabilities", this.deviceCapabilities), get("/v1/device/grants", this.deviceGrants),
      post("/v1/device/grants", this.deviceGrantSet), post("/v1/device/grants/approve-all", this.deviceGrantApproveAll), del("/v1/device/grants", this.deviceGrantRevokeAll),
      get("/admin/mail", this.adminMail), post("/admin/mail", this.adminMailSave), post("/admin/mail/test", this.adminMailTest, { ...admin, json: false }),
      get("/v1/mail/status", this.mailStatus), get("/v1/mail/inbox", this.mailInbox), get("/v1/mail/message", this.mailMessageRoute),
      post("/v1/mail/send", this.mailSendRoute), get("/v1/mail/aliases", this.mailAliases), post("/v1/mail/aliases", this.mailAliasCreate), del("/v1/mail/aliases/:id", this.mailAliasDelete),
      post("/v1/rewards/train", this.rewardTrain, { ...admin, json: false }),
      get("/v1/teaching", this.listTeaching), post("/v1/teach", this.addTeaching), del("/v1/teaching/:id", this.deleteTeaching),
      get("/public/media/:id", this.publicMedia), get("/v1/me", this.me), get("/v1/usage", this.myUsage), get("/v1/requests", this.myRequests),
      get("/admin/overview", this.adminOverview, admin), get("/admin/keys", this.adminKeys, admin), post("/admin/keys", this.adminKeyCreate, admin),
      patch("/admin/keys/:id", this.adminKeyUpdate, admin), del("/admin/keys/:id", this.adminKeyRevoke), post("/admin/keys/:id/rotate", this.adminKeyRotate, { ...admin, json: false }),
      get("/admin/config", this.adminConfig, admin), patch("/admin/config", this.adminConfigPatch, admin),
      post("/admin/providers/:id", this.adminProviderUpdate, admin), post("/admin/providers/:id/test", this.adminProviderTest, { ...admin, json: false }),
      get("/admin/brain", this.adminBrain, admin), post("/admin/brain", this.adminBrainUpdate, admin), post("/admin/brain/test", this.adminBrainTest, { ...admin, json: false }),
      get("/admin/requests", this.adminRequests, admin), get("/admin/usage", this.adminUsage, admin), get("/admin/usage/export", this.adminUsageExport, admin),
      post("/admin/cache/clear", this.adminCacheClear, { ...admin, json: false }), post("/admin/catalogs/refresh", this.adminCatalogRefresh, { ...admin, json: false }),
      get("/admin/keys/:id/reveal", this.adminKeyReveal, admin), get("/admin/sessions", this.adminSessions, admin),
      post("/admin/sessions", this.adminSessionCreate, admin), del("/admin/sessions/:id", this.adminSessionRevoke),
    ].map((item) => {
      // Admin routes are also auth:true.
      if (item.admin) item.auth = true;
      return item;
    });
    // v2 is additive: every v1 route also answers under /v2 so clients can
    // adopt the next API version before the 2.0 cutover.
    const v2 = routes
      .filter((item) => item.path.startsWith("/v1/"))
      .map((item) => ({ ...item, path: "/v2" + item.path.slice(3) }));
    return [...routes, ...v2];
  }

  async handle(req, res) {
    const started = Date.now();
    const requestId = "req_" + crypto.randomBytes(4).toString("hex");
    res.setHeader("x-request-id", requestId);
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.setHeader("access-control-allow-headers", "authorization,content-type,x-api-key,x-ocean-cache");
    res.setHeader(
      "access-control-expose-headers",
      "x-request-id,x-ratelimit-limit-requests,x-ratelimit-remaining-requests,x-ratelimit-reset-requests,x-ocean-model,x-ocean-upstream,x-ocean-latency-ms,x-ocean-cache,x-ocean-intellect,x-ocean-image,x-ocean-video,x-ocean-web,x-ocean-links"
    );
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("x-frame-options", "SAMEORIGIN");
    res.setHeader("x-ocean-version", VERSION);
    res.setHeader("origin-agent-cluster", "?1");
    res.setHeader("x-dns-prefetch-control", "off");
    res.setHeader("referrer-policy", "strict-origin-when-cross-origin");
    res.setHeader("permissions-policy", "camera=(self), microphone=(self), geolocation=(self), payment=()");
    res.setHeader("cross-origin-opener-policy", "same-origin");
    res.setHeader("x-permitted-cross-domain-policies", "none");
    if (String(req.headers["x-forwarded-proto"] || "").includes("https")) {
      res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
    }

    const url = new URL(req.url || "/", "http://localhost");
    const ctx = {
      req,
      res,
      url,
      pathname: decodeURIComponent(url.pathname),
      requestId,
      started,
      body: null,
      record: null,
      rate: null,
      abort: new AbortController(),
    };
    res.on("close", () => {
      if (!res.writableEnded) ctx.abort.abort(new Error("client disconnected"));
    });

    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      const match = this.match(req.method, ctx.pathname);
      if (!match) {
        if (req.method === "GET" || req.method === "HEAD") {
          const served = await this.serveStatic(ctx);
          if (served) return;
        }
        if (ctx.pathname.startsWith("/v1/") || ctx.pathname.startsWith("/admin/")) {
          throw new HttpError(404, "No route matches " + req.method + " " + ctx.pathname, { code: "route_not_found" });
        }
        throw new HttpError(404, "Not found", { code: "not_found" });
      }

      if (match.route.auth) ctx.record = this.authenticate(req, res);
      if (match.route.admin) this.requireAdmin(ctx.record);
      if (match.route.auth) ctx.rate = this.applyRateLimit(ctx.record, res);
      if (match.route.body) ctx.body = await readJson(req);
      await match.route.handler.call(this, ctx, match.params);
    } catch (error) {
      this.handleError(error, ctx);
    } finally {
      const elapsed = Date.now() - started;
      const status = res.statusCode || 500;
      if (ctx.pathname !== "/healthz") {
        log("info", "request", {
          method: req.method,
          path: ctx.pathname,
          status,
          ms: elapsed,
          key: ctx.record?.id || "-",
        });
      }
    }
  }

  match(method, pathname) {
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const params = matchPath(route.path, pathname);
      if (params) return { route, params };
    }
    return null;
  }

  authenticate(req, res) {
    const header = String(req.headers.authorization || "");
    const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    const token = bearer || String(req.headers["x-api-key"] || "").trim();
    const result = this.keys.verify(token);
    if (result.ok) {
      this.keys.touch(result.record);
      return result.record;
    }

    // Access links carry a session token instead of an API key. The session
    // acts as its key, so it keeps that key's role, limits and metering.
    const sessionResult = this.sessions.verify(token);
    if (sessionResult.ok) {
      const key = this.keys.get(sessionResult.record.keyId);
      const expired = key?.expiresAt && Date.parse(key.expiresAt) <= Date.now();
      if (key && !key.revokedAt && !expired) {
        this.sessions.touch(sessionResult.record);
        this.keys.touch(key);
        return { ...key, sessionId: sessionResult.record.id, sessionName: sessionResult.record.name };
      }
      res.setHeader("www-authenticate", 'Bearer realm="ocean"');
      throw new HttpError(401, "The key behind this access link has been revoked or expired.", {
        type: "authentication_error",
        code: "invalid_api_key",
      });
    }

    res.setHeader("www-authenticate", 'Bearer realm="ocean"');
    const message =
      result.reason === "revoked"
        ? "This API key has been revoked."
        : result.reason === "expired"
          ? "This API key has expired."
          : sessionResult.reason === "expired"
            ? "This access link has expired."
            : "Missing or invalid API key. Send Authorization: Bearer ocn_live_...";
    throw new HttpError(401, message, { type: "authentication_error", code: "invalid_api_key" });
  }

  requireAdmin(record) {
    if (!record || record.role !== "admin") {
      throw new HttpError(403, "This action needs an admin key.", { type: "permission_error", code: "admin_required" });
    }
  }

  applyRateLimit(record, res) {
    const limit = record.limits?.rpm || 60;
    const result = this.limiter.check(record.id, limit);
    res.setHeader("x-ratelimit-limit-requests", String(result.limit));
    res.setHeader("x-ratelimit-remaining-requests", String(result.remaining));
    res.setHeader("x-ratelimit-reset-requests", Math.ceil(result.resetMs / 1000) + "s");
    if (!result.allowed) {
      res.setHeader("retry-after", String(Math.max(1, Math.ceil(result.resetMs / 1000))));
      throw new HttpError(429, "Rate limit reached for this key.", {
        type: "rate_limit_error",
        code: "rate_limit_exceeded",
      });
    }
    return result;
  }

  checkQuota(record) {
    const today = this.usage.todayFor(record.id);
    const limits = record.limits || {};
    if (limits.dailyRequests != null && today.requests >= limits.dailyRequests) {
      throw new HttpError(429, "Daily request limit reached for this key.", {
        type: "rate_limit_error",
        code: "daily_request_quota_exceeded",
      });
    }
    if (limits.dailyTokens != null && today.tokens >= limits.dailyTokens) {
      throw new HttpError(429, "Daily token limit reached for this key.", {
        type: "rate_limit_error",
        code: "daily_token_quota_exceeded",
      });
    }
    return today;
  }

  checkAllowed(record, requested, resolved) {
    const allowed = record.limits?.allowedModels;
    if (!Array.isArray(allowed) || !allowed.length) return;
    const set = new Set(allowed);
    const ok =
      set.has("*") ||
      set.has(requested) ||
      (resolved?.targets || []).some((target) => set.has(target));
    if (!ok) {
      throw new HttpError(403, "This key is not allowed to use " + requested + ".", {
        type: "permission_error",
        code: "model_not_allowed",
        param: "model",
      });
    }
  }

  buildPlan(resolved, body) {
    const candidates = [];
    const seen = new Set();
    const add = (model) => {
      if (!model || seen.has(model)) return;
      const alias = ALIASES[model];
      if (alias?.kind === "embedding") return;
      let target = model;
      let providers = providerOrder(this.config, model).filter((id) => usable(this.providers[id]));
      // "provider/model" pins the request to that provider with the prefix removed.
      const slash = model.indexOf("/");
      const prefix = slash > 0 ? model.slice(0, slash).toLowerCase() : "";
      if (prefix && prefix !== "openrouter" && this.config.providers[prefix] && usable(this.providers[prefix])) {
        target = model.slice(slash + 1);
        providers = [prefix];
      }
      // Learned route stats decide which of several healthy providers to try
      // first; with no history this keeps the configured order unchanged.
      providers = this.router.order(providers, target);
      if (!providers.length) return;
      seen.add(model);
      candidates.push({ model: target, providers });
    };
    for (const target of resolved.targets || []) add(target);
    const extra = Array.isArray(body?.fallbacks) ? body.fallbacks : [];
    for (const id of [...extra, ...(this.config.fallbacks || [])]) {
      const next = resolveAlias(this.config, id);
      for (const target of next.targets || []) add(target);
    }
    // Large audio or video only fit the Gemini Files API. Keep those requests
    // on Gemini providers so a relay fallback never receive a 50 MB JSON body.
    const mediaBytes = (Array.isArray(body?.messages) ? body.messages : []).reduce((total, message) => {
      if (!message || !Array.isArray(message.content)) return total;
      return total + message.content.reduce((sum, part) => sum + (Number(part?.mediaBytes) || 0), 0);
    }, 0);
    if (mediaBytes > 20 * 1024 * 1024) {
      const geminiOnly = candidates
        .map((candidate) => ({
          ...candidate,
          providers: candidate.providers.filter((providerId) => this.providers[providerId]?.kind === "gemini"),
        }))
        .filter((candidate) => candidate.providers.length);
      if (geminiOnly.length) return this.rankCandidates(geminiOnly);
    }
    return this.rankCandidates(candidates);
  }

  // A model whose quota the router already saw hit its limit is moved behind
  // the healthy ones, so the request does not spend a round trip on a 429 it
  // can predict. If every candidate is resting, the one that clears first is
  // tried, which keeps the request working the moment a quota resets.
  rankCandidates(candidates) {
    const now = Date.now();
    const ready = [];
    const resting = [];
    for (const candidate of candidates) {
      const waits = candidate.providers.map((id) => this.router.coolingDown(id, candidate.model, now));
      const wait = waits.length ? Math.min(...waits) : 0;
      const scores = candidate.providers.map((id) => this.router.score(id, candidate.model)).filter((score) => score != null);
      const score = scores.length ? Math.max(...scores) : null;
      if (wait === 0) ready.push({ candidate, score, order: ready.length });
      else resting.push({ candidate, wait });
    }
    // The configured order is the priority order: a model that answered or
    // has never been tried keeps its place, and only one with a failed record
    // falls behind the healthy ones. Resting routes always go last.
    const failed = (item) => item.score != null && item.score < 0;
    ready.sort((a, b) => {
      const fa = failed(a);
      const fb = failed(b);
      if (fa !== fb) return fa ? 1 : -1;
      if (fa) return b.score - a.score || a.order - b.order;
      return a.order - b.order;
    });
    resting.sort((a, b) => a.wait - b.wait);
    return [...ready.map((item) => item.candidate), ...resting.map((item) => item.candidate)].slice(0, 12);
  }

  async chatCompletions(ctx) {
    const body = ctx.body || {};
    validateChatBody(body);
    if (Array.isArray(body.messages)) {
      body.messages = withPersona(await this.files.expandMessages(body.messages, ctx.record));
      const rewardPrompt = this.rewards.promptText();
      if (rewardPrompt) {
        body.messages = withRewardPolicy(body.messages, rewardPrompt);
        ctx.res.setHeader("x-ocean-reward-policy", String(this.rewards.listLessons().length));
      }
    }
    if (body.music === true) {
      body.messages = [{ role: "system", content: MUSIC_SYSTEM }, ...body.messages];
      ctx.res.setHeader("x-ocean-music", "on");
    }
    const webSetting = body.web;
    const webString = typeof webSetting === "string" ? webSetting.trim().toLowerCase() : "";
    const webDisabled = webSetting === false || webSetting === 0 || (webString !== "" && /^(false|off|no|none|0)$/.test(webString));
    const webExplicit = Boolean(webSetting) && !webDisabled && webString !== "auto";
    const webAuto = webString === "auto" || (this.config.web?.auto !== false && !/^(off|false|0|no)$/i.test(String(process.env.OCEAN_WEB_AUTO ?? "").trim()));
    if (!webDisabled && (webExplicit || webAuto)) {
      const query = typeof webSetting === "object" && webSetting.query
        ? String(webSetting.query).slice(0, 500)
        : lastUserText(body.messages);
      if (query && (webExplicit || needsWebLookup(query))) {
        try {
          const research = webExplicit
            ? await webResearch(query, { limit: 6, read: 1, maxChars: 4000, deadlineMs: 15000 })
            : await autoWebLookup(query, { deadlineMs: this.config.web?.timeoutMs || 7000, limit: 5, maxChars: 3000 });
          if (research && research.search?.results?.length) {
            body.messages = [
              { role: "system", content: WEB_SYSTEM + "\n\n" + webEvidence(research, { maxChars: 3500 }) },
              ...body.messages,
            ];
            ctx.web = { query, source: research.search.source, results: research.search.results.length, fetched_at: research.search.fetched_at };
            ctx.webSources = webSourceList(research);
            ctx.res.setHeader("x-ocean-web", (webExplicit ? "" : "auto:") + research.search.source + ":" + research.search.results.length);
            ctx.res.setHeader("x-ocean-links", String(ctx.webSources.length));
          }
        } catch (error) {
          log("warn", "web lookup failed", { error: error?.message || String(error) });
          ctx.res.setHeader("x-ocean-web", "unavailable");
        }
      }
    }
    if (body.knowledge !== false) {
      const ask = lastUserText(body.messages);
      const cards = ask ? searchKnowledge(ask, 4) : [];
      if (cards.length) {
        body.messages = withKnowledge(body.messages, knowledgeBlock(cards));
        ctx.res.setHeader("x-ocean-knowledge", String(cards.length));
      }
    }
    const requested = String(body.model || this.config.defaultModel || "ocean").slice(0, 200);
    const media = MEDIA_ALIASES[requested];
    if (media) {
      const endpoint = media.kind === "image" ? "/v1/images/generations" : media.kind === "video" ? "/v1/videos/generations" : media.kind === "music" ? "/v1/audio/music" : "/v1/audio/speech";
      throw new HttpError(400, requested + " makes " + media.kind + ". Use POST " + endpoint + ".", {
        code: "wrong_endpoint",
        param: "model",
      });
    }
    const resolved = resolveAlias(this.config, requested);
    if (resolved.alias?.kind === "embedding") {
      throw new HttpError(400, requested + " is an embedding model. Use /v1/embeddings.", {
        code: "wrong_endpoint",
        param: "model",
      });
    }
    this.checkAllowed(ctx.record, requested, resolved);
    this.checkQuota(ctx.record);
    let plan = this.buildPlan(resolved, body);
    if (!plan.length) {
      throw new HttpError(503, "No upstream provider is configured. Add a Gemini key or start the local relay.", {
        type: "service_unavailable",
        code: "no_provider",
      });
    }
    // A picture request runs alongside the answer, so chat stays fast and
    // still returns the generated image on every chat surface.
    this.startChatImage(ctx, body);
    if (ctx.chatImage) {
      body.messages = withSystemNotice(
        body.messages,
        "AUTO IMAGE: The Ocean server is generating the image the user asked for and will attach it to this reply. Never say you cannot generate, draw, render or create images, and never suggest another tool or give a prompt to paste elsewhere. Reply in one or two short sentences describing the image you are showing. The user's prompt for the image is: \"" + ctx.chatImage.request.prompt + "\"."
      );
    }
    // A clip request runs the same way: text answer plus a rendered video.
    this.startChatVideo(ctx, body);
    if (ctx.chatVideo) {
      body.messages = withSystemNotice(
        body.messages,
        "AUTO VIDEO: The Ocean server is rendering the short video the user asked for and will attach it to this reply with a player. Never say you cannot generate, render or send videos, and never tell the user to use another tool. Reply in one or two short sentences describing the clip you are showing. The user's prompt for the video is: \"" + ctx.chatVideo.request.prompt + "\"."
      );
    }
    if (ctx.webSources?.length) {
      body.messages = withSystemNotice(
        body.messages,
        "LIVE LINKS: These source links were retrieved for this answer and are also shown as blue links under your reply:\n" + ctx.webSources.map((item, index) => (index + 1) + ". " + item.title + " — " + item.url).join("\n") + "\nMention the most relevant ones as markdown links when they help."
      );
    }

    const intellect = resolveIntellect({ body, alias: resolved.alias, messages: body.messages });
    const attemptMs = attemptTimeoutFor(this.config, intellect.mode);
    // A one-line greeting or quick fact is answered fastest by the flash-lite
    // lanes. Alias requests on the instant lane try those first; an explicit
    // model id keeps the order the caller asked for.
    if (intellect.mode === "instant" && ALIASES[requested]) plan = preferFastPlan(plan);
    if (intellect.mode !== "instant") {
      body.messages = applyIntellect(body.messages, intellect.mode);
    }
    // Give providers a sensible default thinking level even for instant
    // requests. Without this Gemini uses its own slow default, which made a
    // one-line reply take several seconds. An explicit caller value wins.
    if (body.reasoning_effort == null) {
      body.reasoning_effort = ({ instant: "none", standard: "low", deep: "high", max: "max" })[intellect.mode] || "none";
    }

    if (intellect.mode === "deep" || intellect.mode === "max") {
      try {
        if (body.stream === true) {
          await this.streamDeliberate(ctx, { body, requested, plan, intellect });
        } else {
          const result = await this.deliberateChat(ctx, { body, requested, plan, intellect });
          this.recordAutoReward(ctx, {
            body, requested, text: extractText(result.response),
            latencyMs: result.latencyMs, mode: intellect.mode, provider: result.provider, upstream: result.upstream,
          });
          this.recordUsage({
            record: ctx.record,
            model: requested,
            upstream: result.upstream,
            provider: result.provider,
            usage: result.response.usage,
            latencyMs: result.latencyMs,
            status: 200,
            stream: false,
            cached: false,
            requestId: ctx.requestId,
            body,
            text: extractText(result.response),
          });
          await this.attachChatImage(ctx, result.response);
          await this.attachChatVideo(ctx, result.response);
          this.attachWebSources(ctx, result.response);
          sendJson(ctx.res, 200, result.response, {
            "x-ocean-model": requested,
            "x-ocean-upstream": result.upstream,
            "x-ocean-latency-ms": String(result.latencyMs),
            "x-ocean-cache": "miss",
            "x-ocean-intellect": intellect.mode,
          });
        }
        return;
      } catch (error) {
        // A single sub-call failing should not lose the whole answer. When the
        // response has not started, fall back to one careful pass.
        if (ctx.abort.signal.aborted || ctx.res.headersSent) throw error;
        log("warn", "deliberation failed; falling back to a single pass", {
          error: error?.message,
          request: ctx.requestId,
        });
        const fallbackIntellect = { ...intellect, mode: "standard", fallback: true };
        const fastPlan = this.buildPlan(resolveAlias(this.config, "ocean-fast"), body);
        const fallbackPlan = fastPlan.length ? fastPlan : plan;
        body.intellect = "standard";
        if (body.reasoning_effort == null || body.reasoning_effort === "max" || body.reasoning_effort === "xhigh") {
          body.reasoning_effort = "low";
        }
        if (!body.max_tokens || Number(body.max_tokens) > 900) body.max_tokens = 900;
        if (body.stream === true) {
          await this.streamChat(ctx, { body, requested, plan: fallbackPlan, intellect: fallbackIntellect, attemptMs });
        } else {
          const fallback = await this.completeChat(ctx, { body, requested, plan: fallbackPlan, attemptMs });
          this.recordAutoReward(ctx, {
            body, requested, text: extractText(fallback.response),
            latencyMs: fallback.latencyMs, mode: "standard", provider: fallback.provider, upstream: fallback.upstream,
          });
          fallback.response.ocean = {
            ...(fallback.response.ocean || {}),
            intellect: { mode: "standard", requested: intellect.mode, fallback: true },
          };
          await this.attachChatImage(ctx, fallback.response);
          await this.attachChatVideo(ctx, fallback.response);
          this.attachWebSources(ctx, fallback.response);
          sendJson(ctx.res, 200, fallback.response, {
            "x-ocean-model": requested,
            "x-ocean-upstream": fallback.upstream,
            "x-ocean-latency-ms": String(fallback.latencyMs),
            "x-ocean-cache": fallback.cached ? "hit" : "miss",
            "x-ocean-intellect": "standard-fallback",
          });
        }
        return;
      }
    }

    if (body.stream === true) {
      await this.streamChat(ctx, { body, requested, plan, intellect, attemptMs });
    } else {
      const result = await this.completeChat(ctx, { body, requested, plan, attemptMs });
      this.recordAutoReward(ctx, {
        body, requested, text: extractText(result.response),
        latencyMs: result.latencyMs, mode: intellect.mode, provider: result.provider, upstream: result.upstream,
      });
      await this.attachChatImage(ctx, result.response);
      await this.attachChatVideo(ctx, result.response);
      this.attachWebSources(ctx, result.response);
      sendJson(ctx.res, 200, result.response, {
        "x-ocean-model": requested,
        "x-ocean-upstream": result.upstream,
        "x-ocean-latency-ms": String(result.latencyMs),
        "x-ocean-cache": ctx.webSources?.length ? "miss" : (result.cached ? "hit" : "miss"),
        "x-ocean-intellect": intellect.mode,
      });
    }
  }

  isCacheable(ctx, body, allowCache = true) {
    if (!allowCache || ctx.chatImage || ctx.chatVideo) return false;
    const bypass = String(ctx.req.headers["x-ocean-cache"] || "").toLowerCase() === "bypass" || body.cache === false;
    if (bypass) return false;
    const ceiling = Number(this.config.cache?.maxTemperature ?? 0.3);
    const temperature = body.temperature == null ? ceiling : Number(body.temperature);
    return Number.isFinite(temperature) && temperature <= ceiling;
  }

  async completeChat(ctx, { body, requested, plan, record = true, allowCache = true, attemptMs = 0 }) {
    // Every model call funnels through here, so the unbound layer lands on
    // Muse, music, the agent and generated documents too, not just chat.
    if (Array.isArray(body.messages)) body = { ...body, messages: withPersona(body.messages) };
    const budgetMs = attemptMs > 0 ? attemptMs : attemptTimeoutFor(this.config);
    const cacheKey = this.cache.key(body, requested);
    const cacheable = this.isCacheable(ctx, body, allowCache) && !body.stream;
    if (cacheable) {
      const hit = this.cache.get(cacheKey);
      if (hit) {
        hit.ocean = { ...(hit.ocean || {}), cached: true, request_id: ctx.requestId };
        if (record) this.recordUsage({
          record: ctx.record,
          model: requested,
          upstream: hit.ocean?.upstream || requested,
          provider: hit.ocean?.provider || "cache",
          usage: hit.usage,
          latencyMs: 0,
          status: 200,
          stream: false,
          cached: true,
          requestId: ctx.requestId,
          body,
          text: "",
        });
        return {
          response: hit,
          cached: true,
          upstream: hit.ocean?.upstream || requested,
          provider: hit.ocean?.provider || "cache",
          latencyMs: 0,
        };
      }
    }

    const id = "chatcmpl-" + uuid();
    const started = Date.now();
    const attempts = [];
    let lastError = null;

    for (const candidate of plan) {
      for (const providerId of candidate.providers) {
        const provider = this.providers[providerId];
        if (!usable(provider)) continue;
        if (!(await this.semaphore.acquire(30000))) {
          throw new HttpError(429, "The server is at its concurrent request limit. Try again shortly.", {
            type: "rate_limit_error",
            code: "server_busy",
          });
        }
        const attemptStarted = Date.now();
        try {
          const raw = await provider.chat({
            body: stripInternal(body),
            model: candidate.model,
            alias: requested,
            signal: timeoutSignal(ctx.abort.signal, budgetMs),
          });
          const attemptMs = Date.now() - attemptStarted;
          const response = {
            ...raw,
            id,
            object: "chat.completion",
            created: raw.created || Math.floor(Date.now() / 1000),
            model: requested,
            ocean: {
              upstream: candidate.model,
              provider: providerId,
              latency_ms: Date.now() - started,
              request_id: ctx.requestId,
              cached: false,
            },
          };
          this.markProvider(providerId, null);
          this.router.record(providerId, candidate.model, { latencyMs: attemptMs, ok: true });
          const rawText = extractText(response);
          if (rawText) {
            const cleaned = cleanReply(rawText);
            if (cleaned !== rawText && typeof response.choices?.[0]?.message?.content === "string") {
              response.choices[0].message.content = cleaned;
            }
          }
          coerceJsonContent(response, body);
          if (record) this.recordUsage({
            record: ctx.record,
            model: requested,
            upstream: candidate.model,
            provider: providerId,
            usage: response.usage,
            latencyMs: Date.now() - started,
            status: 200,
            stream: false,
            cached: false,
            requestId: ctx.requestId,
            body,
            text: extractText(response),
          });
          if (cacheable) this.cache.set(cacheKey, response);
          return {
            response,
            cached: false,
            upstream: candidate.model,
            provider: providerId,
            latencyMs: Date.now() - started,
          };
        } catch (error) {
          lastError = error;
          attempts.push(attempt(candidate.model, providerId, error, started));
          this.markProvider(providerId, error);
          this.router.record(providerId, candidate.model, { latencyMs: Date.now() - attemptStarted, ok: false, error });
          if (!isRetryable(error)) throw error;
        } finally {
          this.semaphore.release();
        }
      }
    }

    if (record) this.recordUsage({
      record: ctx.record,
      model: requested,
      upstream: attempts.at(-1)?.model || requested,
      provider: attempts.at(-1)?.provider || "none",
      usage: null,
      latencyMs: Date.now() - started,
      status: lastError?.status || 502,
      stream: false,
      cached: false,
      requestId: ctx.requestId,
      body,
      error: lastError,
    });
    throw withAttempts(lastError, attempts);
  }

  pickTarget(model, body) {
    if (!model) return null;
    const plan = this.buildPlan(resolveAlias(this.config, model), body);
    return plan[0] || null;
  }

  async deliberateChat(ctx, { body, requested, plan, intellect, onStep = null }) {
    const settings = this.config.intellect || {};
    const primaryTarget = this.pickTarget(settings.primaryModel, body) || plan[0];
    const criticTarget = this.pickTarget(settings.criticModel, body) || primaryTarget;
    const planTarget = this.pickTarget(settings.plannerModel, body) || primaryTarget;
    if (!primaryTarget || !criticTarget) {
      throw new HttpError(503, "No upstream provider is available for deliberation.", { code: "no_provider" });
    }

    const run = (target, messages, overrides) => this.completeChat(ctx, {
      body: { ...stripInternal(body), ...overrides, messages, stream: false },
      requested,
      plan: [target || primaryTarget],
      record: false,
      allowCache: false,
    });

    const result = await deliberate({
      run,
      body,
      mode: intellect.mode,
      planTarget,
      primaryTarget,
      criticTarget,
      maxRounds: settings.maxRounds,
      score: intellect.score,
      onStep,
      deadlineMs: settings.deadlineMs,
    });

    const response = {
      id: "chatcmpl-" + uuid(),
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: requested,
      choices: [{
        index: 0,
        message: { role: "assistant", content: result.content },
        finish_reason: "stop",
        logprobs: null,
      }],
      usage: result.usage,
      ocean: {
        upstream: primaryTarget.model,
        provider: primaryTarget.providers[0] || null,
        latency_ms: result.elapsedMs,
        request_id: ctx.requestId,
        cached: false,
        intellect: {
          mode: intellect.mode,
          auto: intellect.auto,
          score: intellect.score,
          signals: intellect.signals,
          drafts: result.drafts,
          revised: result.revised,
          steps: result.steps,
          trace: result.trace,
        },
      },
    };
    coerceJsonContent(response, body);
    return {
      response,
      cached: false,
      upstream: primaryTarget.model,
      provider: primaryTarget.providers[0] || null,
      latencyMs: result.elapsedMs,
    };
  }

  async streamDeliberate(ctx, { body, requested, plan, intellect }) {
    const id = "chatcmpl-" + uuid();
    const created = Math.floor(Date.now() / 1000);
    const baseOcean = {
      mode: intellect.mode,
      auto: intellect.auto,
      score: intellect.score,
      signals: intellect.signals,
    };
    this.startSse(ctx.res, { "x-ocean-intellect": intellect.mode });
    sseWrite(ctx.res, {
      id,
      object: "chat.completion.chunk",
      created,
      model: requested,
      choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
      ocean: {
        intellect: baseOcean,
        ...(ctx.chatImage ? {
          image: {
            status: "generating",
            prompt: ctx.chatImage.request.prompt,
            aspect: ctx.chatImage.request.aspect,
            eight_k: Boolean(ctx.chatImage.request.eightK),
          },
        } : {}),
        ...(ctx.chatVideo ? {
          video: {
            status: "generating",
            prompt: ctx.chatVideo.request.prompt,
            aspect: ctx.chatVideo.request.aspect,
            resolution: ctx.chatVideo.request.resolution,
          },
        } : {}),
      },
    });
    const result = await this.deliberateChat(ctx, {
      body,
      requested,
      plan,
      intellect,
      onStep: (step) => {
        sseWrite(ctx.res, {
          id,
          object: "chat.completion.chunk",
          created,
          model: requested,
          choices: [{ index: 0, delta: {}, finish_reason: null }],
          ocean: { intellect: { step } },
        });
      },
    });
    const content = result.response.choices?.[0]?.message?.content || "";
    const size = 48;
    for (let index = 0; index < content.length; index += size) {
      sseWrite(ctx.res, {
        id,
        object: "chat.completion.chunk",
        created,
        model: requested,
        choices: [{ index: 0, delta: { content: content.slice(index, index + size) }, finish_reason: null }],
      });
    }
    await this.emitChatImage(ctx, { id, created, model: requested });
    await this.emitChatVideo(ctx, { id, created, model: requested });
    this.emitWebSources(ctx, { id, created, model: requested });
    sseWrite(ctx.res, {
      id,
      object: "chat.completion.chunk",
      created,
      model: requested,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: result.response.usage,
      ocean: { intellect: { ...baseOcean, steps: result.response.ocean?.intellect?.steps || [], trace: result.response.ocean?.intellect?.trace } },
    });
    sseWrite(ctx.res, "[DONE]");
    ctx.res.end();
    this.recordAutoReward(ctx, {
      body, requested, text: content,
      latencyMs: result.latencyMs, mode: intellect.mode, provider: result.provider, upstream: result.upstream,
    });
    this.recordUsage({
      record: ctx.record,
      model: requested,
      upstream: result.upstream,
      provider: result.provider,
      usage: result.response.usage,
      latencyMs: result.latencyMs,
      status: 200,
      stream: true,
      cached: false,
      requestId: ctx.requestId,
      body,
      text: content,
    });
  }

  async streamChat(ctx, { body, requested, plan, intellect = null, attemptMs = 0 }) {
    const budgetMs = attemptMs > 0 ? attemptMs : attemptTimeoutFor(this.config, intellect?.mode);
    const id = "chatcmpl-" + uuid();
    const created = Math.floor(Date.now() / 1000);
    const started = Date.now();
    const cacheKey = this.cache.key(body, requested);
    const cacheable = this.isCacheable(ctx, body) && !(Array.isArray(body.tools) && body.tools.length);
    const attempts = [];
    let lastError = null;
    let connected = false;
    let text = "";
    let usage = null;
    let upstream = null;
    let providerId = null;
    let finishReason = null;
    let sentFirst = false;

    if (cacheable) {
      const hit = this.cache.get(cacheKey);
      if (hit) {
        const cachedText = extractText(hit);
        const cachedUsage = hit.usage || {
          prompt_tokens: estimateRequestTokens(body),
          completion_tokens: estimateTokens(cachedText),
          total_tokens: estimateRequestTokens(body) + estimateTokens(cachedText),
          estimated: true,
        };
        this.startSse(ctx.res, {
          ...(intellect ? { "x-ocean-intellect": intellect.mode } : {}),
          "x-ocean-cache": "hit",
          "x-ocean-latency-ms": "0",
        });
        sseWrite(ctx.res, {
          id,
          object: "chat.completion.chunk",
          created,
          model: requested,
          choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          ocean: { upstream: hit.ocean?.upstream || upstream || requested, provider: hit.ocean?.provider || "cache", cached: true },
        });
        for (let index = 0; index < cachedText.length; index += 48) {
          sseWrite(ctx.res, {
            id,
            object: "chat.completion.chunk",
            created,
            model: requested,
            choices: [{ index: 0, delta: { content: cachedText.slice(index, index + 48) }, finish_reason: null }],
          });
        }
        if (body.stream_options?.include_usage) {
          sseWrite(ctx.res, {
            id,
            object: "chat.completion.chunk",
            created,
            model: requested,
            choices: [],
            usage: cachedUsage,
            ocean: { upstream: hit.ocean?.upstream || requested, provider: hit.ocean?.provider || "cache", cached: true, latency_ms: 0, request_id: ctx.requestId },
          });
        }
        sseWrite(ctx.res, {
          id,
          object: "chat.completion.chunk",
          created,
          model: requested,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        });
        sseWrite(ctx.res, "[DONE]");
        ctx.res.end();
        this.recordUsage({
          record: ctx.record,
          model: requested,
          upstream: hit.ocean?.upstream || requested,
          provider: hit.ocean?.provider || "cache",
          usage: cachedUsage,
          latencyMs: 0,
          status: 200,
          stream: true,
          cached: true,
          requestId: ctx.requestId,
          body,
          text: cachedText,
        });
        return;
      }
    }

    for (const candidate of plan) {
      for (const provider of candidate.providers) {
        const adapter = this.providers[provider];
        if (!usable(adapter)) continue;
        if (!(await this.semaphore.acquire(30000))) {
          throw new HttpError(429, "The server is at its concurrent request limit. Try again shortly.", {
            type: "rate_limit_error",
            code: "server_busy",
          });
        }

        let iterator;
        const attemptStarted = Date.now();
        // A model that has not started answering within its budget is aborted
        // so the next one in the chain can try. The timer is cleared as soon
        // as the first chunk arrives, so a long stream is never cut short.
        const firstChunk = new AbortController();
        const firstTimer = setTimeout(() => firstChunk.abort(), budgetMs);
        try {
          iterator = adapter.stream({
            body: stripInternal(body),
            model: candidate.model,
            alias: requested,
            signal: AbortSignal.any([ctx.abort.signal, firstChunk.signal]),
          })[Symbol.asyncIterator]();
          const first = await withTimeout(iterator.next(), budgetMs, "The upstream took too long to start answering.");
          clearTimeout(firstTimer);
          if (first.done) throw new UpstreamError("The upstream returned an empty stream.", { status: 502, retryable: true, provider });
          this.router.record(provider, candidate.model, { latencyMs: Date.now() - attemptStarted, ok: true });
          this.startSse(ctx.res, {
            ...(intellect ? { "x-ocean-intellect": intellect.mode } : {}),
            "x-ocean-cache": "miss",
          });
          connected = true;
          upstream = candidate.model;
          providerId = provider;
          sseWrite(ctx.res, {
            id,
            object: "chat.completion.chunk",
            created,
            model: requested,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
            ...((intellect || ctx.chatImage || ctx.chatVideo) ? {
              ocean: {
                ...(intellect ? {
                  intellect: {
                    mode: intellect.mode,
                    auto: intellect.auto,
                    score: intellect.score,
                    signals: intellect.signals,
                    requested: intellect.explicit || null,
                    fallback: Boolean(intellect.fallback),
                  },
                } : {}),
                ...(ctx.chatImage ? {
                  image: {
                    status: "generating",
                    prompt: ctx.chatImage.request.prompt,
                    aspect: ctx.chatImage.request.aspect,
                    eight_k: Boolean(ctx.chatImage.request.eightK),
                  },
                } : {}),
                ...(ctx.chatVideo ? {
                  video: {
                    status: "generating",
                    prompt: ctx.chatVideo.request.prompt,
                    aspect: ctx.chatVideo.request.aspect,
                    resolution: ctx.chatVideo.request.resolution,
                  },
                } : {}),
              },
            } : {}),
          });

          let next = first;
          while (!next.done) {
            const raw = next.value;
            const chunk = {
              ...raw,
              id,
              object: "chat.completion.chunk",
              created: raw.created || created,
              model: requested,
            };
            if (chunk.usage) usage = chunk.usage;
            const choice = chunk.choices?.[0];
            if (choice?.delta?.content) text += choice.delta.content;
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            if (!sentFirst) {
              chunk.ocean = { upstream: candidate.model, provider };
              sentFirst = true;
            }
            sseWrite(ctx.res, chunk);
            next = await iterator.next();
          }
          break;
        } catch (error) {
          clearTimeout(firstTimer);
          // The per-attempt abort surfaces as a bare AbortError; treat it as
          // the timeout it is so the router rests that model and the loop
          // moves on to the next candidate.
          const failure = error instanceof UpstreamError || !isAbortError(error) || ctx.abort.signal.aborted
            ? error
            : new UpstreamError("The upstream took too long to start answering.", {
              status: 504, code: "upstream_timeout", retryable: true, provider,
            });
          error = failure;
          this.router.record(provider, candidate.model, { latencyMs: Date.now() - attemptStarted, ok: false, error });
          if (connected) {
            sseWrite(ctx.res, {
              error: {
                message: error?.message || "The upstream stream failed.",
                type: "upstream_error",
                code: error?.code || "stream_error",
                request_id: ctx.requestId,
              },
            });
            sseWrite(ctx.res, "[DONE]");
            ctx.res.end();
            this.recordUsage({
              record: ctx.record,
              model: requested,
              upstream,
              provider: providerId,
              usage,
              latencyMs: Date.now() - started,
              status: 500,
              stream: true,
              cached: false,
              requestId: ctx.requestId,
              body,
              text,
              error,
            });
            this.markProvider(providerId, error);
            return;
          }
          lastError = error;
          attempts.push(attempt(candidate.model, provider, error, started));
          this.markProvider(provider, error);
          if (!isRetryable(error)) {
            this.semaphore.release();
            throw error;
          }
        } finally {
          this.semaphore.release();
        }
      }
      if (connected) break;
    }

    if (!connected) {
      this.recordUsage({
        record: ctx.record,
        model: requested,
        upstream: attempts.at(-1)?.model || requested,
        provider: attempts.at(-1)?.provider || "none",
        usage: null,
        latencyMs: Date.now() - started,
        status: lastError?.status || 502,
        stream: true,
        cached: false,
        requestId: ctx.requestId,
        body,
        error: lastError,
      });
      throw withAttempts(lastError, attempts);
    }

    const totalMs = Date.now() - started;
    const finalUsage = usage || {
      prompt_tokens: estimateRequestTokens(body),
      completion_tokens: estimateTokens(text),
      total_tokens: estimateRequestTokens(body) + estimateTokens(text),
      estimated: true,
    };
    if (cacheable && text) {
      this.cache.set(cacheKey, {
        id,
        object: "chat.completion",
        created,
        model: requested,
        choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: finishReason || "stop" }],
        usage: finalUsage,
        ocean: { upstream, provider: providerId, latency_ms: totalMs, cached: false },
      });
    }
    await this.emitChatImage(ctx, { id, created, model: requested });
    await this.emitChatVideo(ctx, { id, created, model: requested });
    this.emitWebSources(ctx, { id, created, model: requested });
    if (body.stream_options?.include_usage) {
      sseWrite(ctx.res, {
        id,
        object: "chat.completion.chunk",
        created,
        model: requested,
        choices: [],
        usage: finalUsage,
        ocean: {
          upstream,
          provider: providerId,
          latency_ms: totalMs,
          request_id: ctx.requestId,
          finish_reason: finishReason,
        },
      });
    }
    sseWrite(ctx.res, "[DONE]");
    ctx.res.end();
    this.recordAutoReward(ctx, {
      body, requested, text,
      latencyMs: totalMs, mode: intellect?.mode || null, provider: providerId, upstream,
    });
    this.recordUsage({
      record: ctx.record,
      model: requested,
      upstream,
      provider: providerId,
      usage: finalUsage,
      latencyMs: totalMs,
      status: 200,
      stream: true,
      cached: false,
      requestId: ctx.requestId,
      body,
      text,
    });
  }

  recordAutoReward(ctx, { body, requested, text, latencyMs = null, mode = null, provider = null, upstream = null }) {
    try {
      if (!ctx?.requestId || !String(text || "").trim()) return;
      const prompt = lastUserText(Array.isArray(body?.messages) ? body.messages : []);
      this.rewards.recordAuto({
        requestId: ctx.requestId,
        keyId: ctx.record?.id || null,
        model: requested || null,
        prompt,
        reply: String(text).slice(0, 4000),
        latencyMs,
        mode,
        provider,
        upstream,
      });
    } catch (error) {
      log("warn", "could not score a reply", { error: error?.message || String(error) });
    }
  }

  async embeddings(ctx) {
    const body = ctx.body || {};
    const requested = String(body.model || "ocean-embed");
    const resolved = resolveAlias(this.config, requested);
    this.checkAllowed(ctx.record, requested, resolved);
    this.checkQuota(ctx.record);
    if (body.input == null || (Array.isArray(body.input) && body.input.length === 0)) {
      throw new HttpError(400, "input is required", { code: "missing_input", param: "input" });
    }
    const inputs = Array.isArray(body.input) ? body.input : [body.input];
    if (inputs.length > 100) {
      throw new HttpError(400, "At most 100 inputs per request.", { code: "too_many_inputs", param: "input" });
    }
    const targets = resolved.targets || [requested];
    const attempts = [];
    let lastError = null;
    for (const model of targets) {
      for (const providerId of providerOrder(this.config, model)) {
        const provider = this.providers[providerId];
        if (!usable(provider) || typeof provider.embeddings !== "function") continue;
        try {
          const raw = await withTimeout(
            provider.embeddings({ model, input: body.input, signal: ctx.abort.signal }),
            60000,
            "The embedding provider took too long."
          );
          const response = {
            ...raw,
            model: requested,
            ocean: { upstream: model, provider: providerId, request_id: ctx.requestId },
          };
          this.markProvider(providerId, null);
          this.recordUsage({
            record: ctx.record,
            model: requested,
            upstream: model,
            provider: providerId,
            usage: response.usage,
            latencyMs: 0,
            status: 200,
            stream: false,
            cached: false,
            requestId: ctx.requestId,
            body,
            text: "",
          });
          sendJson(ctx.res, 200, response);
          return;
        } catch (error) {
          lastError = error;
          attempts.push(attempt(model, providerId, error, Date.now()));
          this.markProvider(providerId, error);
          if (!isRetryable(error)) throw error;
        }
      }
    }
    if (!lastError) {
      throw new HttpError(501, "Embeddings need a Gemini API key. Add one in Settings, or point ocean-embed at another provider.", {
        type: "not_implemented",
        code: "embeddings_not_configured",
      });
    }
    throw withAttempts(lastError, attempts);
  }

  async generate(ctx) {
    const body = ctx.body || {};
    if (!body.prompt && !body.messages) {
      throw new HttpError(400, "prompt is required", { code: "missing_prompt", param: "prompt" });
    }
    const messages = [];
    if (body.system) messages.push({ role: "system", content: String(body.system) });
    if (Array.isArray(body.messages)) messages.push(...body.messages);
    else {
      const content = body.images?.length
        ? [{ type: "text", text: String(body.prompt || "") }, ...body.images.map((url) => ({ type: "image_url", image_url: { url } }))]
        : String(body.prompt || "");
      messages.push({ role: "user", content });
    }
    const chatBody = {
      model: body.model || this.config.defaultModel,
      messages,
      temperature: body.temperature,
      max_tokens: body.max_tokens,
      response_format: body.json_schema ? { type: "json_schema", json_schema: { name: "output", schema: body.json_schema } } : body.response_format,
      reasoning_effort: body.reasoning_effort,
      stream: false,
    };
    const requested = String(chatBody.model);
    const resolved = resolveAlias(this.config, requested);
    this.checkAllowed(ctx.record, requested, resolved);
    this.checkQuota(ctx.record);
    const plan = this.buildPlan(resolved, chatBody);
    if (!plan.length) throw new HttpError(503, "No upstream provider is configured.", { code: "no_provider" });
    const result = await this.completeChat(
      { ...ctx, body: chatBody },
      { body: chatBody, requested, plan }
    );
    sendJson(ctx.res, 200, {
      object: "ocean.generation",
      model: requested,
      text: extractText(result.response),
      usage: result.response.usage || null,
      ocean: result.response.ocean || null,
    });
  }


  /* ---------------- media generation ---------------- */

  mediaSecret() {
    if (!this._mediaSecret) {
      const file = path.join(this.config._dir, "media.secret");
      try {
        this._mediaSecret = fs.readFileSync(file);
      } catch {
        this._mediaSecret = crypto.randomBytes(32);
        fs.writeFileSync(file, this._mediaSecret, { mode: 0o600 });
      }
    }
    return this._mediaSecret;
  }

  signMedia(meta) {
    return crypto.createHmac("sha256", this.mediaSecret()).update(meta.id + ":" + (meta.owner || "")).digest("base64url").slice(0, 32);
  }

  mediaUrl(meta, base) {
    return base + "/public/media/" + meta.id + "?token=" + this.signMedia(meta);
  }

  mediaProvider(kind) {
    if (usable(this.providers.gemini)) return { id: "gemini", provider: this.providers.gemini };
    if ((kind === "image" || kind === "audio") && usable(this.providers.openai)) return { id: "openai", provider: this.providers.openai };
    return null;
  }

  resolveMediaRequest(requested, kind) {
    const alias = MEDIA_ALIASES[requested];
    if (alias) {
      if (alias.kind !== kind) {
        throw new HttpError(400, requested + " makes " + alias.kind + ", not " + kind + ". Pick a model for this endpoint.", {
          code: "wrong_media_kind",
          param: "model",
        });
      }
      return { alias, model: alias.upstream, fallback: alias.fallbackUpstream || null };
    }
    const modelKind = mediaKindForModel(requested);
    if (modelKind && modelKind !== kind) {
      throw new HttpError(400, requested + " is a " + modelKind + " model. Use the matching endpoint.", {
        code: "wrong_media_kind",
        param: "model",
      });
    }
    return { alias: null, model: requested, fallback: null };
  }

  async storeMedia({ buffer, mime, filename, owner, purpose, limit = MAX_FILE_BYTES }) {
    return this.files.put({ buffer, filename, mime, owner, purpose, limit });
  }

  async readImageInput(value, record) {
    if (!value) return null;
    let buffer = null;
    let mime = "image/png";
    if (typeof value === "string") {
      if (value.startsWith("file_")) {
        const meta = this.files.require(value, record);
        buffer = await this.files.read(meta.id);
        mime = meta.mime;
      } else if (/^data:/.test(value)) {
        const parsed = parseDataUri(value);
        if (!parsed) throw new HttpError(400, "That image data URI is not valid.", { code: "invalid_image", param: "image" });
        buffer = parsed.buffer;
        mime = parsed.mime;
      } else if (/^https?:\/\//.test(value)) {
        try {
          const fetched = await fetchPublicUrl(value, { maxBytes: 10 * 1024 * 1024, timeoutMs: 15000 });
          buffer = fetched.buffer;
          mime = fetched.mime || mime;
        } catch (error) {
          throw new HttpError(400, "Could not fetch the reference image: " + error.message + " Send a public https URL, a file id or a data URI.", { code: "invalid_image", param: "image" });
        }
      }
    } else if (value && typeof value === "object") {
      const id = value.file_id || value.id;
      if (id) return this.readImageInput(id, record);
      if (value.data) {
        buffer = Buffer.from(String(value.data), "base64");
        mime = value.mime_type || value.mime || mime;
      }
    }
    if (!buffer) throw new HttpError(400, "Send the image as a file id, a data URI or an https URL.", { code: "invalid_image", param: "image" });
    if (buffer.length > 10 * 1024 * 1024) throw new HttpError(413, "Reference images are limited to 10 MB.", { code: "image_too_large", param: "image" });
    return { buffer, mime };
  }

  async collectImageInputs(body, record) {
    const out = [];
    const list = Array.isArray(body.images) ? body.images : body.image != null ? [body.image] : [];
    for (const item of list.slice(0, 6)) {
      const parsed = await this.readImageInput(item, record);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  async generateImages(ctx) {
    try {
      return await this.generateImagesInner(ctx);
    } catch (error) {
      throw mediaHttpError(error);
    }
  }

  async generateImageAsset({
    prompt, record, signal, aspect = "1:1", outputSize = null, images = [], base,
    requestedModel = "ocean-image", allowFallback = true, returnB64 = false, index = 0,
  }) {
    const { alias, model, fallback } = this.resolveMediaRequest(requestedModel, "image");
    let provider = this.mediaProvider("image");
    if (provider && /^gpt-image/.test(model) && usable(this.providers.openai)) {
      provider = { id: "openai", provider: this.providers.openai };
    }
    if (!provider) {
      throw new HttpError(503, "Image generation needs a Gemini or OpenAI key. Add one in Settings.", {
        type: "service_unavailable",
        code: "media_not_configured",
      });
    }
    const useOpenAI = provider.id === "openai";
    let result;
    let usedModel = model;
    let usedFallback = false;
    let usedProvider = provider.id;
    let fallbackReason = null;
    try {
      result = useOpenAI
        ? await openaiImage({ provider: provider.provider, model: useOpenAI && !alias ? model : "gpt-image-1", prompt, size: sizeForAspect(aspect), images, signal })
        : await generateImage({ provider: provider.provider, model, prompt, images, aspectRatio: aspect, signal });
    } catch (error) {
      const retryable = !error?.status || [400, 404, 408, 409, 425, 429, 500, 502, 503, 504].includes(error.status) ||
        ["provider_quota_exceeded", "model_not_found", "upstream_unreachable", "upstream_timeout", "empty_generation"].includes(error?.code);
      if (fallback && error?.code === "model_not_found") {
        usedModel = fallback;
        result = await generateImage({ provider: provider.provider, model: fallback, prompt, images, aspectRatio: aspect, signal });
      } else if (allowFallback && retryable) {
        const [width, height] = sizeForAspectRatio(aspect);
        try {
          result = await pollinationsImage({
            prompt,
            width,
            height,
            signal,
            baseUrl: this.config.media?.fallbackBaseUrl,
            token: this.config.media?.fallbackToken,
          });
          usedFallback = true;
          usedProvider = "pollinations";
          usedModel = "pollinations";
          fallbackReason = error.message || "Gemini was unavailable.";
        } catch (fallbackError) {
          error.message = error.message + " The free image fallback also failed: " + fallbackError.message;
          if (fallbackError.retryAfterS) error.retryAfterS = fallbackError.retryAfterS;
          throw error;
        }
      } else {
        throw error;
      }
    }
    let buffer = result.data;
    let mime = result.mime || "image/png";
    if (!buffer && result.uri) {
      const response = await fetch(result.uri);
      if (!response.ok) throw new HttpError(502, "The provider returned an image link that would not download.", { code: "media_download_failed" });
      buffer = Buffer.from(await response.arrayBuffer());
      mime = response.headers.get("content-type") || mime;
    }
    if (!buffer?.length) throw new HttpError(502, "The provider returned an empty image.", { code: "empty_generation" });
    let exported = null;
    if (outputSize) {
      exported = await upscaleImage(buffer, mime, {
        width: outputSize.width,
        height: outputSize.height,
        signal,
      });
      buffer = exported.buffer;
      mime = exported.mime;
    }
    const meta = await this.storeMedia({
      buffer,
      mime,
      filename: "ocean-image-" + Date.now() + "-" + (index + 1) + "." + extensionForMime(mime, "png"),
      owner: record.id,
      purpose: "generated-image",
    });
    const item = {
      file_id: meta.id,
      url: this.mediaUrl(meta, base),
      mime_type: meta.mime,
      width: exported?.width || null,
      height: exported?.height || null,
      upscaled: Boolean(exported),
      revised_prompt: result.revisedPrompt || null,
    };
    if (returnB64) item.b64_json = buffer.toString("base64");
    return { item, provider: usedProvider, model: usedModel, fallback: usedFallback, fallback_reason: fallbackReason };
  }

  async generateImagesInner(ctx) {
    const body = ctx.body || {};
    const prompt = String(body.prompt || "").trim();
    if (!prompt) throw new HttpError(400, "prompt is required", { code: "missing_prompt", param: "prompt" });
    if (prompt.length > 8000) throw new HttpError(400, "prompt is limited to 8,000 characters.", { code: "prompt_too_long", param: "prompt" });
    const requested = String(body.model || "ocean-image").slice(0, 200);
    const { model } = this.resolveMediaRequest(requested, "image");
    this.checkAllowed(ctx.record, requested, { targets: [model] });
    this.checkQuota(ctx.record);
    const count = Math.max(1, Math.min(4, Number(body.n) || 1));
    const sizeHint = String(body.size || body.quality || body.resolution || "").trim().toLowerCase();
    const aspect = aspectFromSize(
      sizeHint === "8k" || sizeHint === "8k-uhd" ? (body.aspect_ratio || "16:9") : (body.size || body.aspect_ratio),
      "1:1"
    );
    const qualityEightK = [body.quality, body.resolution].some((value) => isEightK(value));
    const outputSize = qualityEightK
      ? outputDimensionsFor("8k", aspect)
      : isEightK(sizeHint) ? outputDimensionsFor(sizeHint, aspect) : null;
    const images = await this.collectImageInputs(body, ctx.record);
    const returnB64 = String(body.response_format || "url") === "b64_json";
    const base = publicBaseUrl(ctx.req);
    if (!this.mediaProvider("image")) {
      throw new HttpError(503, "Image generation needs a Gemini or OpenAI key. Add one in Settings.", {
        type: "service_unavailable",
        code: "media_not_configured",
      });
    }
    const data = [];
    const started = Date.now();
    let last = null;
    const allowFallback = this.config.media?.imageFallback !== false && body.fallback !== false;
    for (let i = 0; i < count; i += 1) {
      const asset = await this.generateImageAsset({
        prompt, record: ctx.record, signal: ctx.abort.signal, aspect, outputSize, images, base,
        requestedModel: requested, allowFallback, returnB64, index: i,
      });
      data.push(asset.item);
      last = asset;
    }
    this.markProvider(last.provider, null);
    this.recordUsage({
      record: ctx.record, model: requested, upstream: last.model, provider: last.provider, usage: null,
      latencyMs: Date.now() - started, status: 200, stream: false, cached: false, requestId: ctx.requestId, body, text: "",
    });
    sendJson(ctx.res, 200, {
      created: Math.floor(Date.now() / 1000),
      model: requested,
      data,
      ocean: {
        kind: "image", provider: last.provider, upstream: last.model, fallback: last.fallback,
        fallback_reason: last.fallback_reason ? String(last.fallback_reason).slice(0, 300) : null,
        aspect_ratio: aspect, width: outputSize?.width || null, height: outputSize?.height || null,
        eight_k: Boolean(outputSize), request_id: ctx.requestId,
      },
    });
  }

  startChatImage(ctx, body) {
    if (body.image === false || body.chat_image === false) return null;
    const text = lastUserMessageText(body.messages);
    const force = body.image === true ? true : (body.image && typeof body.image === "object" ? body.image : null);
    const request = detectImageRequest(text, { force });
    if (!request) return null;
    ctx.chatImage = { request, promise: this.createChatImage(ctx, request) };
    ctx.res.setHeader("x-ocean-image", "auto");
    return ctx.chatImage;
  }

  async createChatImage(ctx, request) {
    const started = Date.now();
    const base = publicBaseUrl(ctx.req);
    const outputSize = request.eightK ? outputDimensionsFor("8k", request.aspect) : null;
    const items = [];
    let last = null;
    try {
      const count = Math.max(1, Math.min(4, Number(request.count) || 1));
      for (let index = 0; index < count; index += 1) {
        const asset = await this.generateImageAsset({
          prompt: request.prompt,
          record: ctx.record,
          signal: ctx.abort.signal,
          aspect: request.aspect,
          outputSize,
          images: [],
          base,
          requestedModel: "ocean-image",
          allowFallback: this.config.media?.imageFallback !== false,
          index,
        });
        items.push(asset.item);
        last = asset;
      }
      this.markProvider(last.provider, null);
      const latencyMs = Date.now() - started;
      this.recordUsage({
        record: ctx.record, model: "ocean-image", upstream: last.model, provider: last.provider, usage: null,
        latencyMs, status: 200, stream: false, cached: false, requestId: ctx.requestId,
        body: { prompt: request.prompt, aspect_ratio: request.aspect, n: count, chat_image: true }, text: "",
      });
      return {
        ok: true, request, items, provider: last.provider, model: last.model,
        fallback: last.fallback, fallback_reason: last.fallback_reason, latencyMs,
      };
    } catch (error) {
      log("warn", "chat image generation failed", { error: error?.message || String(error), request: ctx.requestId });
      return {
        ok: false, request, items: [], error: error?.message || String(error),
        code: error?.code || "image_failed", latencyMs: Date.now() - started,
      };
    }
  }

  chatImageSummary(result) {
    return {
      status: result.ok ? "generated" : "failed",
      prompt: result.request.prompt,
      aspect: result.request.aspect,
      eight_k: Boolean(result.request.eightK),
      provider: result.provider || null,
      fallback: Boolean(result.fallback),
      items: (result.items || []).map((item) => ({
        file_id: item.file_id, url: item.url, width: item.width, height: item.height, upscaled: item.upscaled,
      })),
      ...(result.ok ? {} : { error: result.error }),
    };
  }

  async attachChatImage(ctx, response) {
    if (!ctx.chatImage) return response;
    const result = await ctx.chatImage.promise;
    if (!response || typeof response !== "object") return response;
    const message = response.choices?.[0]?.message;
    if (result.ok && result.items.length) {
      if (message) {
        const images = result.items.map((item) => ({
          type: "image_url", image_url: { url: item.url },
          file_id: item.file_id, width: item.width, height: item.height, upscaled: item.upscaled,
        }));
        message.images = [...(Array.isArray(message.images) ? message.images : []), ...images];
        if (typeof message.content === "string") {
          const missing = result.items.filter((item) => !message.content.includes(item.url));
          if (missing.length) {
            message.content = (message.content ? message.content.replace(/\s+$/, "") + "\n\n" : "") + imageMarkdown(missing);
          }
        }
      }
      response.ocean = { ...(response.ocean || {}), image: this.chatImageSummary(result) };
      ctx.res.setHeader("x-ocean-image", result.fallback ? "generated:fallback" : "generated:" + result.items.length);
    } else {
      response.ocean = { ...(response.ocean || {}), image: this.chatImageSummary(result), image_error: result.error };
      if (message && typeof message.content === "string" && !message.content.includes(result.error)) {
        message.content = (message.content ? message.content.replace(/\s+$/, "") + "\n\n" : "") + "Image could not be generated: " + result.error;
      }
      ctx.res.setHeader("x-ocean-image", "failed");
    }
    return response;
  }

  async emitChatImage(ctx, { id, created, model }) {
    if (!ctx.chatImage) return null;
    const result = await ctx.chatImage.promise;
    if (result.ok && result.items.length) {
      sseWrite(ctx.res, {
        id, object: "chat.completion.chunk", created, model,
        choices: [{
          index: 0,
          delta: {
            images: result.items.map((item) => ({
              type: "image_url", image_url: { url: item.url },
              file_id: item.file_id, width: item.width, height: item.height, upscaled: item.upscaled,
            })),
          },
          finish_reason: null,
        }],
        ocean: { image: this.chatImageSummary(result) },
      });
    } else {
      sseWrite(ctx.res, {
        id, object: "chat.completion.chunk", created, model,
        choices: [{ index: 0, delta: { content: "\n\nImage could not be generated: " + result.error }, finish_reason: null }],
        ocean: { image: this.chatImageSummary(result), image_error: result.error },
      });
    }
    return result;
  }

  /* ---------------- chat video + live links ---------------- */

  startChatVideo(ctx, body) {
    if (body.video === false || body.chat_video === false) return null;
    if (ctx.chatImage && body.video !== true) return null;
    const text = lastUserMessageText(body.messages);
    const force = body.video === true ? true : (body.video && typeof body.video === "object" ? body.video : null);
    const request = detectVideoRequest(text, { force });
    if (!request) return null;
    if (!usable(this.providers.gemini)) return null;
    ctx.chatVideo = { request, promise: this.createChatVideo(ctx, request) };
    ctx.res.setHeader("x-ocean-video", "auto");
    return ctx.chatVideo;
  }

  async createChatVideo(ctx, request) {
    const started = Date.now();
    const base = publicBaseUrl(ctx.req);
    try {
      const job = this.createVideoJob(ctx, {
        prompt: request.prompt,
        aspect_ratio: request.aspect,
        resolution: request.resolution,
        model: "ocean-video",
      });
      const waitMs = Math.max(500, Number(this.config.media?.chatVideoWaitMs ?? process.env.OCEAN_CHAT_VIDEO_WAIT_MS ?? 45000));
      const deadline = Date.now() + waitMs;
      while ((job.status === "queued" || job.status === "running") && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, Math.max(40, Number(this.config.media?.chatVideoPollMs ?? 120))));
      }
      const latencyMs = Date.now() - started;
      if (job.status === "completed" && job.file) {
        const item = { file_id: job.file.id, url: this.mediaUrl(job.file, base), mime: job.file.mime_type, bytes: job.file.bytes, width: job.output?.width || null, height: job.output?.height || null };
        return { ok: true, request, job, items: [item], status: "generated", latencyMs, provider: job.fallback ? "ocean-motion" : "gemini", model: job.upstream };
      }
      if (job.status === "failed") {
        return { ok: false, request, job, items: [], status: "failed", error: job.error?.message || "The video render failed.", latencyMs };
      }
      return { ok: true, request, job, items: [], status: "processing", latencyMs, pollUrl: base + "/v1/videos/" + job.id };
    } catch (error) {
      log("warn", "chat video failed", { error: error?.message || String(error), request: ctx.requestId });
      return { ok: false, request, job: null, items: [], status: "failed", error: error?.message || String(error), latencyMs: Date.now() - started };
    }
  }

  chatVideoSummary(result) {
    const base = result.pollUrl || null;
    return {
      status: result.status,
      id: result.job?.id || null,
      prompt: result.request.prompt,
      aspect: result.request.aspect,
      resolution: result.request.resolution,
      provider: result.provider || (result.job?.fallback ? "ocean-motion" : result.job?.upstream ? "gemini" : null),
      poll_url: base,
      items: (result.items || []).map((item) => ({ file_id: item.file_id, url: item.url, mime: item.mime, bytes: item.bytes })),
      ...(result.status === "failed" ? { error: result.error } : {}),
    };
  }

  async attachChatVideo(ctx, response) {
    if (!ctx.chatVideo) return response;
    const result = await ctx.chatVideo.promise;
    if (!response || typeof response !== "object") return response;
    const message = response.choices?.[0]?.message;
    if (result.items.length) {
      if (message) {
        const videos = result.items.map((item) => ({ type: "video_url", video_url: { url: item.url }, file_id: item.file_id, mime: item.mime, bytes: item.bytes }));
        message.videos = [...(Array.isArray(message.videos) ? message.videos : []), ...videos];
        if (typeof message.content === "string") {
          const missing = result.items.filter((item) => !message.content.includes(item.url));
          if (missing.length) message.content = (message.content ? message.content.replace(/\s+$/, "") + "\n\n" : "") + videoMarkdown(missing);
        }
      }
      response.ocean = { ...(response.ocean || {}), video: this.chatVideoSummary(result) };
      ctx.res.setHeader("x-ocean-video", result.provider === "ocean-motion" ? "generated:fallback" : "generated:" + result.items.length);
    } else if (result.status === "processing") {
      response.ocean = { ...(response.ocean || {}), video: this.chatVideoSummary(result) };
      if (message && typeof message.content === "string" && result.pollUrl) {
        message.content = (message.content ? message.content.replace(/\s+$/, "") + "\n\n" : "") + "The video is still rendering: [watch it here](" + result.pollUrl + ")";
      }
      ctx.res.setHeader("x-ocean-video", "processing");
    } else {
      response.ocean = { ...(response.ocean || {}), video: this.chatVideoSummary(result), video_error: result.error };
      if (message && typeof message.content === "string" && result.error && !message.content.includes(result.error)) {
        message.content = (message.content ? message.content.replace(/\s+$/, "") + "\n\n" : "") + "Video could not be rendered: " + result.error;
      }
      ctx.res.setHeader("x-ocean-video", "failed");
    }
    return response;
  }

  async emitChatVideo(ctx, { id, created, model }) {
    if (!ctx.chatVideo) return null;
    const result = await ctx.chatVideo.promise;
    if (result.items.length) {
      sseWrite(ctx.res, {
        id, object: "chat.completion.chunk", created, model,
        choices: [{
          index: 0,
          delta: {
            videos: result.items.map((item) => ({ type: "video_url", video_url: { url: item.url }, file_id: item.file_id, mime: item.mime, bytes: item.bytes })),
          },
          finish_reason: null,
        }],
        ocean: { video: this.chatVideoSummary(result) },
      });
    } else {
      sseWrite(ctx.res, {
        id, object: "chat.completion.chunk", created, model,
        choices: [{ index: 0, delta: result.status === "processing" && result.pollUrl ? { content: "\n\nThe video is still rendering: [watch it here](" + result.pollUrl + ")" } : {}, finish_reason: null }],
        ocean: { video: this.chatVideoSummary(result), ...(result.status === "failed" ? { video_error: result.error } : {}) },
      });
    }
    return result;
  }

  attachWebSources(ctx, response) {
    if (!ctx.webSources?.length || !response || typeof response !== "object") return response;
    response.ocean = {
      ...(response.ocean || {}),
      web: { query: ctx.web?.query || null, source: ctx.web?.source || null, links: ctx.webSources },
    };
    return response;
  }

  emitWebSources(ctx, { id, created, model }) {
    if (!ctx.webSources?.length) return;
    sseWrite(ctx.res, {
      id, object: "chat.completion.chunk", created, model,
      choices: [{ index: 0, delta: {}, finish_reason: null }],
      ocean: { web: { query: ctx.web?.query || null, source: ctx.web?.source || null, links: ctx.webSources } },
    });
  }

  /* ---------------- device privileges ---------------- */

  async deviceCapabilities(ctx) {
    const grants = this.grants.grantsFor(ctx.record.id);
    sendJson(ctx.res, 200, {
      object: "ocean.device.capabilities",
      count: CAPABILITIES.length,
      capabilities: publicCapabilities(grants),
    });
  }

  async deviceGrants(ctx) {
    sendJson(ctx.res, 200, { object: "ocean.device.grants", grants: this.grants.grantsFor(ctx.record.id) });
  }

  async deviceGrantSet(ctx) {
    const body = ctx.body || {};
    const cap = capability(body.capability || body.id);
    if (!cap) throw new HttpError(400, "Unknown capability. See GET /v1/device/capabilities.", { code: "unknown_capability", param: "capability" });
    const state = String(body.state || body.grant || "").toLowerCase();
    const next = state === "approved" || state === "approve" || state === "true" ? "approved" : state === "denied" || state === "deny" || state === "false" ? "denied" : "ask";
    await this.grants.set(ctx.record.id, cap.id, next);
    sendJson(ctx.res, 200, { object: "ocean.device.grant", capability: cap.id, state: next, grants: this.grants.grantsFor(ctx.record.id) });
  }

  async deviceGrantApproveAll(ctx) {
    const body = ctx.body || {};
    const ids = Array.isArray(body.capabilities) ? body.capabilities : CAPABILITIES.map((item) => item.id);
    const grants = await this.grants.approveAll(ctx.record.id, ids);
    sendJson(ctx.res, 200, { object: "ocean.device.grants", grants });
  }

  async deviceGrantRevokeAll(ctx) {
    const grants = await this.grants.revokeAll(ctx.record.id);
    sendJson(ctx.res, 200, { object: "ocean.device.grants", grants });
  }

  /* ---------------- Ocean Mail ---------------- */

  mailOptions(ctx) {
    return { tlsRejectUnauthorized: this.config.mail?.tlsRejectUnauthorized !== false && ctx.req.headers["x-ocean-test-tls"] !== "allow" };
  }

  requireMailAccount() {
    const account = this.mail.secretAccount();
    if (!account || !account.address || !account.password) {
      throw new HttpError(400, "Connect your mailbox first: POST /admin/mail with the address, an app password and the IMAP/SMTP hosts.", { code: "mail_not_connected" });
    }
    return account;
  }

  async adminMail(ctx) {
    sendJson(ctx.res, 200, {
      object: "ocean.mail.config",
      account: this.mail.publicAccount(),
      presets: Object.values(MAIL_PRESETS),
      aliases: (this.mail.data.aliases || []).map(({ password, ...rest }) => rest),
    });
  }

  async adminMailSave(ctx) {
    const body = ctx.body || {};
    try {
      const account = await this.mail.saveAccount(body);
      sendJson(ctx.res, 200, { object: "ocean.mail.config", account, presets: Object.values(MAIL_PRESETS) });
    } catch (error) {
      throw new HttpError(error.status || 400, error.message, { code: error.code || "invalid_mail_config" });
    }
  }

  async adminMailTest(ctx) {
    const account = this.mail.secretAccount();
    if (!account || !account.password) throw new HttpError(400, "Connect a mailbox first.", { code: "mail_not_connected" });
    try {
      const result = await imapTest(account, this.mailOptions(ctx));
      sendJson(ctx.res, 200, { object: "ocean.mail.test", ok: true, ...result });
    } catch (error) {
      sendJson(ctx.res, 200, { object: "ocean.mail.test", ok: false, error: error.message || "The mailbox refused the sign-in." });
    }
  }

  async mailStatus(ctx) {
    const account = this.mail.publicAccount();
    sendJson(ctx.res, 200, {
      object: "ocean.mail.status",
      connected: Boolean(account?.connected),
      account: account ? { address: account.address, display_name: account.display_name, preset: account.preset, domain: account.domain } : null,
      aliases: (this.mail.data.aliases || []).length,
      presets: Object.keys(MAIL_PRESETS),
    });
  }

  async mailInbox(ctx) {
    const account = this.requireMailAccount();
    try {
      const limit = Math.max(1, Math.min(30, Number(ctx.url.searchParams.get("limit")) || 10));
      const result = await imapInbox(account, { limit }, this.mailOptions(ctx));
      sendJson(ctx.res, 200, { object: "ocean.mail.inbox", ...result });
    } catch (error) {
      throw new HttpError(502, "Inbox fetch failed: " + (error.message || "IMAP error"), { code: error.code || "mail_inbox_failed" });
    }
  }

  async mailMessageRoute(ctx) {
    const account = this.requireMailAccount();
    const uid = Number(ctx.url.searchParams.get("uid"));
    if (!Number.isInteger(uid) || uid < 1) throw new HttpError(400, "uid is required", { code: "missing_uid", param: "uid" });
    try {
      const result = await imapMessage(account, uid, this.mailOptions(ctx));
      sendJson(ctx.res, 200, { object: "ocean.mail.message", ...result });
    } catch (error) {
      throw new HttpError(error.code === "mail_not_found" ? 404 : 502, "Message fetch failed: " + (error.message || "IMAP error"), { code: error.code || "mail_message_failed" });
    }
  }

  async mailSendRoute(ctx) {
    const account = this.requireMailAccount();
    const body = ctx.body || {};
    const to = body.to;
    if (!to || (Array.isArray(to) && !to.length)) throw new HttpError(400, "to is required", { code: "missing_to", param: "to" });
    try {
      const result = await smtpSend(account, { to, subject: body.subject || "", text: body.text || body.body || "" }, this.mailOptions(ctx));
      sendJson(ctx.res, 200, { object: "ocean.mail.sent", ...result, from: account.address });
    } catch (error) {
      throw new HttpError(502, "Send failed: " + (error.message || "SMTP error"), { code: error.code || "mail_send_failed" });
    }
  }

  async mailAliases(ctx) {
    sendJson(ctx.res, 200, { object: "ocean.mail.aliases", aliases: this.mail.data.aliases || [] });
  }

  async mailAliasCreate(ctx) {
    const body = ctx.body || {};
    const account = this.mail.publicAccount();
    const baseAddress = body.base || account?.address || this.config.mail?.address || "";
    const identity = generateIdentity({
      baseAddress,
      domain: body.domain || account?.domain || this.config.mail?.domain || (baseAddress.split("@")[1] || "oceangm.shop"),
      label: body.label,
      purpose: body.purpose,
      displayName: body.display_name || body.displayName,
      style: body.style === "dot" ? "dot" : "plus",
    });
    await this.mail.addAlias(identity);
    sendJson(ctx.res, 201, { object: "ocean.mail.alias", alias: identity });
  }

  async mailAliasDelete(ctx, params) {
    const removed = await this.mail.removeAlias(String(params.id || ""));
    if (!removed) throw new HttpError(404, "No generated account with that id.", { code: "alias_not_found" });
    sendJson(ctx.res, 200, { object: "ocean.mail.alias", deleted: true, id: params.id });
  }

  async speech(ctx) {
    try {
      return await this.speechInner(ctx);
    } catch (error) {
      throw mediaHttpError(error);
    }
  }

  async speechInner(ctx) {
    const body = ctx.body || {};
    const input = String(body.input ?? body.text ?? "").trim();
    if (!input) throw new HttpError(400, "input is required", { code: "missing_input", param: "input" });
    if (input.length > 4000) throw new HttpError(400, "Speech is limited to 4,000 characters per request. Split it into parts.", { code: "input_too_long", param: "input" });
    const requested = String(body.model || "ocean-voice").slice(0, 200);
    this.resolveMediaRequest(requested, "audio");
    this.checkAllowed(ctx.record, requested, { targets: [requested] });
    this.checkQuota(ctx.record);
    const provider = this.mediaProvider("audio");
    const elevenKey = elevenLabsKey();
    const wantedEngine = String(body.engine || "").toLowerCase();
    const prefersEleven = wantedEngine === "elevenlabs" || /^eleven/i.test(requested) || /lifelike/i.test(requested);
    let engine;
    if (prefersEleven) {
      if (!elevenKey) {
        throw new HttpError(503, "The ElevenLabs tier needs ELEVENLABS_API_KEY in the environment. The Ocean Neural engine works without it.", { type: "service_unavailable", code: "voice_engine_not_configured" });
      }
      engine = "elevenlabs";
    } else if (provider) {
      engine = provider.id;
    } else if (elevenKey) {
      engine = "elevenlabs";
    } else {
      throw new HttpError(503, "Speech needs a Gemini or OpenAI key, or ELEVENLABS_API_KEY for the lifelike tier. Add one in Settings.", { type: "service_unavailable", code: "media_not_configured" });
    }
    const compiled = compileVoiceStyle(body);
    const engineVoice = normalizeVoice(body.voice || compiled.voice);
    const style = compiled.style || body.instructions || body.style ||
      "Speak as a calm, warm, articulate female assistant: low, unhurried and precise, with subtle warmth. Natural breath and phrasing, never robotic or sing-song.";
    const humanize = body.humanize !== false;
    const started = Date.now();
    let result;
    if (engine === "elevenlabs") {
      result = await elevenSpeech({
        apiKey: elevenKey, voiceId: body.voice || compiled.voice, model: String(body.eleven_model || "eleven_v3"),
        text: input, style, params: compiled.params, signal: ctx.abort.signal,
      });
    } else if (engine === "openai") {
      result = await openaiSpeech({
        provider: provider.provider, model: requested.startsWith("ocean") ? "gpt-4o-mini-tts" : requested, input,
        voice: openaiVoice(body.voice || compiled.voice), instructions: style, speed: compiled.params.pace, signal: ctx.abort.signal,
      });
    } else {
      result = await generateSpeech({
        provider: provider.provider, model: MEDIA_ALIASES[requested]?.upstream || requested, input,
        voice: engineVoice, style, signal: ctx.abort.signal,
      });
    }
    const wav = ensureWav(result.data, result.mime);
    const humanized = humanize && wav.mime === "audio/wav";
    if (humanized) humanizeWav(wav.buffer, { ...compiled.params, normalize: body.normalize !== false });
    const meta = await this.storeMedia({
      buffer: wav.buffer,
      mime: wav.mime,
      filename: "ocean-voice-" + Date.now() + "." + extensionForMime(wav.mime, "wav"),
      owner: ctx.record.id,
      purpose: "generated-audio",
    });
    if (engine !== "elevenlabs") this.markProvider(engine, null);
    this.recordUsage({
      record: ctx.record, model: requested, upstream: engine === "elevenlabs" ? String(body.eleven_model || "eleven_v3") : (MEDIA_ALIASES[requested]?.upstream || requested), provider: engine, usage: result.usage || null,
      latencyMs: Date.now() - started, status: 200, stream: false, cached: false, requestId: ctx.requestId, body, text: "",
    });
    const wantsJson = String(body.format || body.response_format || ctx.url.searchParams.get("format") || "").toLowerCase() === "json";
    const headers = {
      "x-ocean-model": requested,
      "x-ocean-voice": engineVoice,
      "x-ocean-engine": engine,
      "x-ocean-humanized": humanized ? "1" : "0",
      "x-ocean-preset": compiled.preset || "",
    };
    for (const [key, value] of Object.entries(headers)) ctx.res.setHeader(key, value);
    if (wantsJson) {
      sendJson(ctx.res, 200, {
        object: "ocean.speech",
        model: requested,
        voice: engineVoice,
        engine,
        preset: compiled.preset,
        style,
        params: { ...compiled.params, emotion: compiled.emotion, accent: compiled.accent, pauses: compiled.pauses },
        humanized,
        file_id: meta.id,
        url: this.mediaUrl(meta, publicBaseUrl(ctx.req)),
        mime_type: meta.mime,
        bytes: meta.bytes,
        ocean: { provider: engine, request_id: ctx.requestId },
      });
      return;
    }
    ctx.res.writeHead(200, {
      "content-type": meta.mime,
      "content-length": meta.bytes,
      "content-disposition": 'inline; filename="' + meta.filename + '"',
      "cache-control": "no-store",
      ...headers,
      "x-ocean-file-id": meta.id,
      "x-ocean-url": this.mediaUrl(meta, publicBaseUrl(ctx.req)),
    });
    ctx.res.end(wav.buffer);
  }

  async voices(ctx) {
    sendJson(ctx.res, 200, voiceCatalog({
      gemini: usable(this.providers.gemini),
      openai: usable(this.providers.openai),
    }));
  }

  async transcriptions(ctx) {
    try {
      return await this.transcriptionsInner(ctx);
    } catch (error) {
      throw mediaHttpError(error);
    }
  }

  async transcriptionsInner(ctx) {
    const type = String(ctx.req.headers["content-type"] || "");
    let buffer = null;
    let mime = "";
    let filename = "audio";
    let language = String(ctx.url.searchParams.get("language") || "");
    let hint = String(ctx.url.searchParams.get("hint") || ctx.url.searchParams.get("prompt") || "");
    if (type.toLowerCase().includes("multipart/form-data")) {
      const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(type);
      if (!match) throw new HttpError(400, "multipart/form-data needs a boundary.", { code: "invalid_multipart" });
      const raw = await readRaw(ctx.req, MAX_FILE_BYTES + 128 * 1024);
      const parts = parseMultipart(raw, (match[1] || match[2]).trim());
      const filePart = parts.find((part) => part.filename) || parts.find((part) => part.name === "file" || part.name === "audio");
      if (!filePart) throw new HttpError(400, 'Attach the audio in a form field named "file".', { code: "missing_file", param: "file" });
      buffer = Buffer.from(filePart.data);
      filename = filePart.filename || "audio";
      mime = filePart.contentType || mime;
      const langPart = parts.find((part) => part.name === "language");
      if (langPart) language = langPart.data.toString("utf8").trim();
      const hintPart = parts.find((part) => part.name === "prompt" || part.name === "hint");
      if (hintPart) hint = hintPart.data.toString("utf8").trim();
    } else {
      const raw = await readRaw(ctx.req, MAX_FILE_BYTES + 1024);
      if (type.toLowerCase().includes("application/json")) {
        let body;
        try { body = JSON.parse(raw.toString("utf8") || "{}"); } catch {
          throw new HttpError(400, "Send valid JSON or multipart form data.", { code: "invalid_json" });
        }
        language = String(body.language || language || "");
        hint = String(body.prompt || body.hint || hint || "");
        const fileId = body.file_id || body.fileId;
        if (fileId) {
          const meta = this.files.require(String(fileId), ctx.record);
          buffer = await this.files.read(meta.id);
          mime = meta.mime;
          filename = meta.filename || filename;
        } else if (body.audio) {
          const rawAudio = String(body.audio);
          const parsed = /^data:/.test(rawAudio) ? parseDataUri(rawAudio) : null;
          buffer = parsed ? parsed.buffer : Buffer.from(rawAudio, "base64");
          mime = body.mime_type || body.mimeType || parsed?.mime || "audio/wav";
        }
      } else if (raw.length) {
        buffer = raw;
        filename = String(ctx.req.headers["x-filename"] || ctx.url.searchParams.get("name") || "audio.webm");
        mime = type && !type.includes("octet-stream") ? type : "";
      }
    }
    if (!buffer || !buffer.length) throw new HttpError(400, "Send audio as multipart (field file), raw bytes, base64 JSON or a file_id.", { code: "missing_audio", param: "file" });
    const audioMime = (mime || mimeFor(filename) || "audio/wav").split(";")[0].trim().toLowerCase();
    if (!/^audio\//.test(audioMime) && audioMime !== "video/webm") {
      throw new HttpError(415, "Transcription accepts audio files only.", { code: "unsupported_audio_type", param: "file" });
    }
    if (buffer.length > MAX_FILE_BYTES) throw new HttpError(413, "Audio for transcription is limited to 150 MB.", { code: "file_too_large", param: "file" });
    const durationSeconds = await probeMediaDuration(buffer, audioMime).catch(() => null);
    if (Number.isFinite(durationSeconds) && durationSeconds > MAX_MEDIA_SECONDS + 1) {
      throw new HttpError(413, "That clip is " + Math.round(durationSeconds) + " seconds. Transcription accepts up to 10 minutes.", { code: "media_too_long" });
    }
    this.checkQuota(ctx.record);
    if (!usable(this.providers.gemini)) {
      throw new HttpError(503, "Crisp transcription needs a Gemini key. Add one in Settings, or use the browser's own speech recognition.", { type: "service_unavailable", code: "media_not_configured" });
    }
    let result = null;
    let lastError = null;
    for (const model of TRANSCRIBE_MODELS) {
      try {
        result = await transcribeAudio({
          provider: this.providers.gemini, model, buffer, mime: audioMime,
          language, hint, signal: ctx.abort.signal,
        });
        break;
      } catch (error) {
        lastError = error;
        const retryable = [404, 429, 500, 502, 503, 504].includes(error?.status || error?.upstreamStatus);
        if (!retryable) throw error;
      }
    }
    if (!result) throw lastError || new Error("Transcription failed.");
    this.markProvider("gemini", null);
    sendJson(ctx.res, 200, {
      object: "ocean.transcription",
      text: result.text,
      model: result.model,
      language: language || null,
      duration_seconds: Number.isFinite(durationSeconds) ? Math.round(durationSeconds * 10) / 10 : null,
      bytes: buffer.length,
      mime_type: audioMime,
      usage: result.usage,
      ocean: { provider: "gemini", request_id: ctx.requestId },
    });
  }

  async music(ctx) {
    try {
      return await this.musicInner(ctx);
    } catch (error) {
      throw mediaHttpError(error);
    }
  }

  async musicInner(ctx) {
    const body = ctx.body || {};
    const prompt = String(body.prompt || body.input || "").trim();
    if (!prompt) throw new HttpError(400, "prompt is required", { code: "missing_prompt", param: "prompt" });
    if (prompt.length > 4000) throw new HttpError(400, "prompt is limited to 4,000 characters.", { code: "prompt_too_long", param: "prompt" });
    const requested = String(body.model || "ocean-music").slice(0, 200);
    this.resolveMediaRequest(requested, "music");
    this.checkAllowed(ctx.record, requested, { targets: [requested] });
    this.checkQuota(ctx.record);
    const started = Date.now();
    const requestedSeconds = Number(body.seconds);
    const seconds = Number.isFinite(requestedSeconds) && requestedSeconds >= 8
      ? Math.min(120, Math.round(requestedSeconds))
      : null;
    let result;
    let usedFallback = false;
    let fallbackReason = null;
    let synth = null;
    if (body.composition && typeof body.composition === "object") {
      synth = renderComposition(body.composition, { seconds: seconds || undefined });
      result = { data: synth.buffer, mime: synth.mime, usage: null };
      usedFallback = true;
      fallbackReason = "Rendered from the supplied composition.";
    } else if (usable(this.providers.gemini)) {
      try {
        result = await generateMusic({ provider: this.providers.gemini, model: MEDIA_ALIASES[requested]?.upstream || requested, prompt, seconds, signal: ctx.abort.signal });
      } catch (error) {
        const allowFallback = this.config.media?.musicFallback !== false && body.fallback !== false;
        const retryable = !error?.status || [400, 404, 408, 425, 429, 500, 502, 503, 504].includes(error.status) || error?.code === "provider_quota_exceeded";
        if (!allowFallback || !retryable) throw error;
        synth = renderMusic(prompt, { seconds: seconds || undefined });
        result = { data: synth.buffer, mime: synth.mime, usage: null };
        usedFallback = true;
        fallbackReason = error.message || "Lyria was unavailable.";
      }
    } else {
      if (body.fallback === false) {
        throw new HttpError(503, "Music generation needs a Gemini key. Add one in Settings, or allow the local synth.", { type: "service_unavailable", code: "media_not_configured" });
      }
      synth = renderMusic(prompt, { seconds: seconds || undefined });
      result = { data: synth.buffer, mime: synth.mime, usage: null };
      usedFallback = true;
      fallbackReason = "No Gemini key; rendered with the local composer.";
    }
    const meta = await this.storeMedia({
      buffer: result.data,
      mime: result.mime || "audio/wav",
      filename: "ocean-music-" + Date.now() + "." + extensionForMime(result.mime, "wav"),
      owner: ctx.record.id,
      purpose: "generated-music",
    });
    if (usedFallback) {
      this.musicEngineStatus = {
        ...this.musicEngineStatus,
        last_engine: synth && body.composition ? "ocean-composer" : "ocean-synth",
        last_fallback_reason: fallbackReason ? String(fallbackReason).slice(0, 500) : "Fallback renderer used.",
        last_fallback_at: new Date().toISOString(),
      };
    } else {
      this.musicEngineStatus = { ...this.musicEngineStatus, last_engine: "gemini-lyria", last_success_at: new Date().toISOString() };
      this.markProvider("gemini", null);
    }
    ctx.res.setHeader("x-ocean-music-engine", usedFallback ? "ocean-composer" : "gemini-lyria");
    if (fallbackReason) ctx.res.setHeader("x-ocean-fallback-reason", String(fallbackReason).replace(/[\r\n]+/g, " ").slice(0, 300));
    this.recordUsage({
      record: ctx.record, model: requested, upstream: usedFallback ? "ocean-synth" : MEDIA_ALIASES[requested]?.upstream || requested, provider: usedFallback ? "ocean" : "gemini", usage: result.usage || null,
      latencyMs: Date.now() - started, status: 200, stream: false, cached: false, requestId: ctx.requestId, body, text: "",
    });
    sendJson(ctx.res, 201, {
      object: "ocean.music",
      model: requested,
      file_id: meta.id,
      url: this.mediaUrl(meta, publicBaseUrl(ctx.req)),
      mime_type: meta.mime,
      bytes: meta.bytes,
      ocean: {
        provider: usedFallback ? "ocean-synth" : "gemini",
        fallback: usedFallback,
        fallback_reason: fallbackReason ? String(fallbackReason).slice(0, 300) : null,
        seconds: synth?.seconds || seconds || null,
        bpm: synth?.bpm || null,
        key: synth?.key || null,
        request_id: ctx.requestId,
      },
    });
  }

  /* ---------------- video jobs ---------------- */

  pruneVideoJobs() {
    const cutoff = Date.now() - 3600 * 1000;
    for (const [id, job] of this.videoJobs) {
      if (Date.parse(job.updated_at) < cutoff) this.videoJobs.delete(id);
    }
    if (this.videoJobs.size > 60) {
      const oldest = [...this.videoJobs.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      for (const job of oldest.slice(0, this.videoJobs.size - 60)) this.videoJobs.delete(job.id);
    }
  }

  async musicCompose(ctx) {
    const body = ctx.body || {};
    const prompt = String(body.prompt || body.description || body.input || "").trim();
    if (!prompt) throw new HttpError(400, "prompt is required", { code: "missing_prompt", param: "prompt" });
    if (prompt.length > 2000) throw new HttpError(400, "prompt is limited to 2,000 characters.", { code: "prompt_too_long", param: "prompt" });
    this.checkQuota(ctx.record);
    const started = Date.now();
    const composition = composeMusic({
      prompt,
      key: body.key,
      mode: body.mode,
      genre: body.genre,
      bpm: body.bpm,
      bars: body.bars,
      seconds: body.seconds,
      progression: body.progression,
      seed: body.seed,
    });
    const audio = renderComposition(composition, { seconds: composition.seconds });
    const audioMeta = await this.storeMedia({
      buffer: audio.buffer,
      mime: "audio/wav",
      filename: "ocean-composition-" + Date.now() + ".wav",
      owner: ctx.record.id,
      purpose: "composition",
    });
    const midi = compositionToMidi(composition);
    const midiMeta = await this.storeMedia({
      buffer: midi,
      mime: "audio/midi",
      filename: "ocean-composition-" + Date.now() + ".mid",
      owner: ctx.record.id,
      purpose: "composition",
    });
    this.recordUsage({
      record: ctx.record, model: "ocean-music", upstream: "ocean-composer", provider: "ocean", usage: null,
      latencyMs: Date.now() - started, status: 201, stream: false, cached: false, requestId: ctx.requestId, body, text: "",
    });
    sendJson(ctx.res, 201, {
      object: "ocean.composition",
      composition,
      audio: {
        file_id: audioMeta.id,
        url: this.mediaUrl(audioMeta, publicBaseUrl(ctx.req)),
        mime: audio.mime,
        bytes: audioMeta.bytes,
        seconds: audio.seconds,
        bpm: audio.bpm,
        key: audio.key,
      },
      midi: {
        file_id: midiMeta.id,
        url: this.mediaUrl(midiMeta, publicBaseUrl(ctx.req)),
        mime: "audio/midi",
        bytes: midiMeta.bytes,
      },
      ocean: { request_id: ctx.requestId, provider: "ocean-composer", engine: "ocean-composer", offline: true },
    });
  }

  async musicStatus(ctx) {
    const geminiUsable = usable(this.providers.gemini);
    const catalog = Array.isArray(this.catalogs.gemini) ? this.catalogs.gemini : [];
    const lyriaListed = catalog.filter((model) => /lyria/i.test(String(model?.id || ""))).map((model) => model.id);
    const last = this.musicEngineStatus || {};
    let hostedReady = false;
    let reason = null;
    if (!geminiUsable) {
      reason = "No Gemini key is configured, so hosted Lyria music is off. Ocean's offline composer still renders full tracks.";
    } else if (last.last_engine === "gemini-lyria") {
      hostedReady = true;
    } else if (last.last_fallback_reason) {
      reason = last.last_fallback_reason;
    } else {
      reason = "Hosted Lyria has not been used yet. The free Gemini tier returns a limit of 0 for Lyria; if yours does, Ocean's offline composer renders instead and records the reason here.";
    }
    sendJson(ctx.res, 200, {
      object: "ocean.music.status",
      version: VERSION,
      composer: { engine: "ocean-composer", offline: true, max_seconds: 600, formats: ["audio/wav", "audio/midi"], always_available: true },
      hosted: {
        engine: "gemini-lyria",
        provider_ready: geminiUsable,
        listed_models: lyriaListed,
        ready: hostedReady,
        endpoint: "POST /v1/audio/music",
      },
      active_engine: hostedReady ? "gemini-lyria" : "ocean-composer",
      reason,
      last_fallback_at: last.last_fallback_at || null,
      last_success_at: last.last_success_at || null,
      ocean: { request_id: ctx.requestId },
    });
  }

  async musicAsk(ctx) {
    const body = ctx.body || {};
    const question = String(body.question || body.message || body.input || "").trim();
    if (!question) throw new HttpError(400, "question is required", { code: "missing_question", param: "question" });
    if (question.length > 6000) throw new HttpError(400, "A music question is limited to 6,000 characters.", { code: "question_too_long" });
    const history = [];
    for (const item of (Array.isArray(body.history) ? body.history : []).slice(-10)) {
      if (!item || typeof item !== "object") continue;
      const content = String(item.content || item.text || "").trim().slice(0, 6000);
      if (content) history.push({ role: item.role === "assistant" ? "assistant" : "user", content });
    }
    const requested = String(body.model || "ocean").slice(0, 200);
    const resolved = resolveAlias(this.config, requested);
    this.checkAllowed(ctx.record, requested, resolved);
    this.checkQuota(ctx.record);
    let userQuestion = question;
    if (body.file_id) {
      const expanded = await this.files.expandMessages([{
        role: "user",
        content: [{ type: "text", text: question }, { type: "file", file: { file_id: String(body.file_id) } }],
      }], ctx.record);
      userQuestion = expanded[0].content;
    }
    const messages = [
      { role: "system", content: MUSIC_SYSTEM },
      ...history,
      { role: "user", content: userQuestion },
    ];
    const plan = this.buildPlan(resolved, { messages });
    if (!plan.length) throw new HttpError(503, "No upstream provider is configured.", { type: "service_unavailable", code: "no_provider" });
    const result = await this.completeChat(ctx, { body: { model: requested, messages, temperature: 0.6, stream: false }, requested, plan });
    const answer = String(result.response?.choices?.[0]?.message?.content || "").trim();
    sendJson(ctx.res, 200, {
      object: "ocean.music.answer",
      answer,
      reasoning: extractReasoning(result.response),
      model: requested,
      upstream: result.upstream,
      ocean: { request_id: ctx.requestId, latency_ms: result.latencyMs },
    });
  }

  async musicTheory(ctx) {
    const body = ctx.body || {};
    const key = String(body.key || "C").slice(0, 4);
    const mode = String(body.mode || "major").slice(0, 30);
    const scale = buildScale(key, mode);
    const seventh = body.seventh === true;
    const majorFunctions = ["Tonic", "Predominant", "Mediant", "Subdominant", "Dominant", "Submediant", "Leading-tone"];
    const minorFunctions = ["Tonic", "Predominant", "Mediant", "Subdominant", "Dominant", "Submediant", "Subtonic"];
    const functions = scale.mode === "major" ? majorFunctions : minorFunctions;
    const chords = Array.from({ length: 7 }, (_, index) => {
      const chord = diatonicChord(scale, index, { seventh });
      return {
        degree: index + 1,
        roman: chord.roman,
        symbol: chord.symbol,
        notes: chord.notes,
        midi: chord.midi,
        intervals: chord.intervals,
        function: functions[index] || "",
      };
    });
    sendJson(ctx.res, 200, {
      object: "ocean.music.theory",
      key: scale.root,
      mode: scale.mode,
      label: scale.label,
      notes: scale.notes.map((note) => note.name),
      intervals: scale.steps,
      chords,
      relative: scale.mode === "major" ? buildScale(scale.notes[5].name, "minor").label : buildScale(scale.notes[2].name, "major").label,
      ocean: { request_id: ctx.requestId },
    });
  }

  async webSearchRoute(ctx) {
    const body = ctx.body || {};
    const query = String(body.query || body.q || "").trim();
    if (!query) throw new HttpError(400, "query is required", { code: "missing_query", param: "query" });
    this.checkQuota(ctx.record);
    try {
      const result = await webSearch(query, { limit: body.limit, provider: body.provider });
      sendJson(ctx.res, 200, { object: "ocean.web_search", ...result, ocean: { request_id: ctx.requestId } });
    } catch (error) {
      throw new HttpError(400, error?.message || "That search failed.", { code: "web_search_failed" });
    }
  }

  async webFetchRoute(ctx) {
    const body = ctx.body || {};
    const url = String(body.url || "").trim();
    if (!url) throw new HttpError(400, "url is required", { code: "missing_url", param: "url" });
    this.checkQuota(ctx.record);
    try {
      const page = await fetchWebPage(url, { maxChars: Math.max(500, Math.min(40000, Number(body.max_chars) || 14000)) });
      sendJson(ctx.res, 200, { object: "ocean.web_page", ...page, ocean: { request_id: ctx.requestId } });
    } catch (error) {
      throw new HttpError(400, error?.message || "That page could not be read.", { code: "web_fetch_failed" });
    }
  }

  async webLinksRoute(ctx) {
    const body = ctx.body || {};
    const query = String(body.query || body.q || "").trim();
    const url = String(body.url || "").trim();
    if (!query && !url) throw new HttpError(400, "query or url is required", { code: "missing_query", param: "query" });
    this.checkQuota(ctx.record);
    try {
      const result = await webLinks({ query, url, limit: body.limit, deep: body.deep === true });
      sendJson(ctx.res, 200, { ...result, ocean: { request_id: ctx.requestId } });
    } catch (error) {
      throw new HttpError(400, error?.message || "Could not pull up links.", { code: "web_links_failed" });
    }
  }

  async knowledgeRoute(ctx) {
    const query = String(ctx.url.searchParams.get("q") || ctx.url.searchParams.get("query") || "").trim();
    const limit = Number(ctx.url.searchParams.get("limit")) || 4;
    const cards = query ? searchKnowledge(query, limit) : [];
    sendJson(ctx.res, 200, {
      object: "ocean.knowledge",
      version: KNOWLEDGE_VERSION,
      query,
      count: cards.length,
      cards: cards.map((card) => ({ id: card.id, topic: card.topic, text: card.text, tags: card.tags, score: card.score })),
      ocean: { request_id: ctx.requestId },
    });
  }

  async knowledgeStatsRoute(ctx) {
    sendJson(ctx.res, 200, { object: "ocean.knowledge.stats", ...knowledgeStats(), ocean: { request_id: ctx.requestId } });
  }

  async agentRoute(ctx) {
    const body = ctx.body || {};
    this.checkQuota(ctx.record);
    const request = { ...body, model: body.model || this.config.defaultModel };
    if (body.stream === true) {
      this.startSse(ctx.res, { "x-ocean-stream": "agent" });
      try {
        const result = await runAgent({
          app: this,
          ctx,
          request,
          onStep: (step) => sseWrite(ctx.res, { object: "ocean.agent.step", step }),
        });
        sseWrite(ctx.res, { ...result, object: "ocean.agent.done" });
      } catch (error) {
        sseWrite(ctx.res, {
          error: {
            message: error?.message || "The agent could not run that task.",
            code: error?.code || "agent_failed",
            request_id: ctx.requestId,
          },
        });
      }
      sseWrite(ctx.res, "[DONE]");
      ctx.res.end();
      return;
    }
    try {
      const result = await runAgent({ app: this, ctx, request });
      sendJson(ctx.res, 200, result);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, error?.message || "The agent could not run that task.", { code: "agent_failed" });
    }
  }

  async agentFiles(ctx) {
    const workspace = String(ctx.url.searchParams.get("workspace") || "").trim();
    if (!workspace) throw new HttpError(400, "workspace is required.", { code: "missing_workspace" });
    const result = await workspaceFiles(workspace);
    sendJson(ctx.res, 200, { object: "ocean.agent.files", ...result, ocean: { request_id: ctx.requestId } });
  }

  async agentFileDelete(ctx) {
    const workspace = String(ctx.url.searchParams.get("workspace") || "").trim();
    const relative = String(ctx.url.searchParams.get("path") || "").trim();
    if (!workspace || !relative) throw new HttpError(400, "workspace and path are required.", { code: "missing_path" });
    let target;
    try {
      target = agentFilePath(workspace, relative);
    } catch (error) {
      throw new HttpError(400, error?.message || "That path is not in the workspace.", { code: "invalid_path" });
    }
    try {
      await deleteWorkspaceFile(workspace, relative);
    } catch (error) {
      if (error?.code === "ENOENT") throw new HttpError(404, "No such file in that workspace.", { code: "file_not_found" });
      throw error;
    }
    sendJson(ctx.res, 200, { object: "ocean.agent.file", path: relative, deleted: true, ocean: { request_id: ctx.requestId } });
  }

  async agentFile(ctx) {
    const workspace = ctx.url.searchParams.get("workspace") || "";
    const relative = ctx.url.searchParams.get("path") || "";
    if (!workspace || !relative) throw new HttpError(400, "workspace and path are required.", { code: "missing_path" });
    let target;
    try {
      target = agentFilePath(workspace, relative);
    } catch (error) {
      throw new HttpError(400, error?.message || "That path is not in the workspace.", { code: "invalid_path" });
    }
    const stat = await fsp.stat(target).catch(() => null);
    if (!stat || !stat.isFile()) throw new HttpError(404, "No such file in that workspace.", { code: "file_not_found" });
    const buffer = await fsp.readFile(target);
    ctx.res.writeHead(200, {
      "content-type": mimeFor(target) || "application/octet-stream",
      "content-length": buffer.length,
      "content-disposition": 'attachment; filename="' + path.basename(target).replace(/[^a-zA-Z0-9._-]/g, "_") + '"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    ctx.res.end(buffer);
  }

  async startVideo(ctx) {
    const body = ctx.body || {};
    const prompt = String(body.prompt || "").trim();
    if (!prompt) throw new HttpError(400, "prompt is required", { code: "missing_prompt", param: "prompt" });
    if (prompt.length > 4000) throw new HttpError(400, "prompt is limited to 4,000 characters.", { code: "prompt_too_long", param: "prompt" });
    const requested = String(body.model || "ocean-video").slice(0, 200);
    this.resolveMediaRequest(requested, "video");
    this.checkAllowed(ctx.record, requested, { targets: [requested] });
    this.checkQuota(ctx.record);
    if (!usable(this.providers.gemini)) {
      throw new HttpError(503, "Video generation needs a Gemini key. Add one in Settings.", { type: "service_unavailable", code: "media_not_configured" });
    }
    const images = await this.collectImageInputs(body, ctx.record);
    const job = this.createVideoJob(ctx, { ...body, prompt, model: requested, image: images[0] || null });
    sendJson(ctx.res, 202, this.publicVideoJob(job, publicBaseUrl(ctx.req)));
  }

  /** Create and start a video job. Shared by the route and chat video. */
  createVideoJob(ctx, body) {
    const prompt = String(body.prompt || "").trim().slice(0, 4000);
    const requested = String(body.model || "ocean-video").slice(0, 200);
    this.pruneVideoJobs();
    const job = {
      id: "vid_" + crypto.randomBytes(8).toString("hex"),
      status: "queued",
      model: requested,
      upstream: MEDIA_ALIASES[requested]?.upstream || requested,
      prompt,
      aspect_ratio: aspectFromSize(body.aspect_ratio || body.size, "16:9"),
      resolution: ["360p", "720p", "1080p", "4k", "8k"].includes(String(body.resolution)) ? String(body.resolution) : "720p",
      image: body.image || null,
      owner: ctx.record?.id || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      started: Date.now(),
      file: null,
      error: null,
    };
    this.videoJobs.set(job.id, job);
    this.runVideoJob(job).catch((error) => {
      log("warn", "video job failed", { id: job.id, error: error.message });
      job.status = "failed";
      job.error = { message: error.message || "The render failed.", code: error.code || "video_failed", retry_after_s: error.retryAfterS || null };
      job.updated_at = new Date().toISOString();
    });
    return job;
  }

  async runVideoJob(job) {
    job.status = "running";
    job.updated_at = new Date().toISOString();
    let result;
    let fallback = false;
    let fallbackReason = null;
    try {
      result = await generateVideo({
        provider: this.providers.gemini,
        model: job.upstream,
        prompt: job.prompt,
        image: job.image,
        aspectRatio: job.aspect_ratio,
        resolution: job.resolution === "8k" ? "1080p" : job.resolution,
        signal: null,
      });
    } catch (error) {
      const allowFallback = this.config.media?.videoFallback !== false && ffmpegAvailable();
      const retryable = !error?.status || [400, 404, 408, 425, 429, 500, 502, 503, 504].includes(error.status) || error?.code === "provider_quota_exceeded";
      if (!allowFallback || !retryable) throw error;
      let still = null;
      let frame = null;
      if (job.image?.buffer) {
        // When a reference image came in, it is already the first frame.
        // Reuse it instead of spending another image generation.
        frame = job.image.buffer;
        still = { mime: job.image.mime || "image/png" };
      } else {
        try {
          still = await generateImage({
            provider: this.providers.gemini,
            model: "gemini-3-pro-image",
            prompt: job.prompt + ". A cinematic film still, " + job.aspect_ratio + " framing, no text.",
            images: [],
            aspectRatio: job.aspect_ratio,
            signal: null,
          });
        } catch {
          try {
            still = await pollinationsImage({
              prompt: job.prompt + ", cinematic film still, no text",
              width: 1024,
              height: 1024,
              baseUrl: this.config.media?.fallbackBaseUrl,
              token: this.config.media?.fallbackToken,
            });
          } catch {
            throw error;
          }
        }
        frame = still.data;
        if (!frame && still.uri) {
          const response = await fetch(still.uri);
          if (!response.ok) throw error;
          frame = Buffer.from(await response.arrayBuffer());
        }
      }
      if (!frame?.length) throw error;
      const clip = await renderMotionStill({ image: frame, mime: still.mime || "image/png", aspect: job.aspect_ratio, seconds: 5 });
      result = { data: clip.buffer, mime: clip.mime, usage: null };
      fallback = true;
      fallbackReason = error.message || "Gemini video was unavailable.";
      job.upstream = "ocean-motion";
    }
    job.fallback = fallback;
    job.fallback_reason = fallbackReason;
    job.image = null;
    let buffer = result.data;
    if (!buffer && result.uri) {
      const response = await fetch(result.uri);
      if (!response.ok) throw new UpstreamError("The rendered video would not download.", { status: 502, code: "media_download_failed", provider: "gemini" });
      buffer = Buffer.from(await response.arrayBuffer());
    }
    if (!buffer?.length) throw new UpstreamError("The provider returned an empty video.", { status: 502, code: "empty_generation", provider: "gemini" });
    let mime = result.mime || "video/mp4";
    if (job.resolution === "8k") {
      const target = outputDimensionsFor("8k", job.aspect_ratio) || { width: 7680, height: 4320 };
      const exported = await upscaleVideo(buffer, mime, target);
      buffer = exported.buffer;
      mime = exported.mime;
      job.output = { width: exported.width, height: exported.height, eight_k: true };
    }
    const meta = await this.storeMedia({
      buffer,
      mime,
      filename: "ocean-video-" + Date.now() + "." + extensionForMime(mime, "mp4"),
      owner: job.owner,
      purpose: "generated-video",
      limit: 160 * 1024 * 1024,
    });
    job.file = meta;
    job.status = "completed";
    job.updated_at = new Date().toISOString();
    job.elapsed_s = Math.round((Date.now() - job.started) / 1000);
    this.markProvider("gemini", null);
    this.recordUsage({
      record: { id: job.owner }, model: job.model, upstream: job.upstream, provider: job.fallback ? "ocean" : "gemini", usage: result.usage || null,
      latencyMs: job.elapsed_s * 1000, status: 200, stream: false, cached: false, requestId: job.id, body: { prompt: job.prompt }, text: "",
    });
  }

  publicVideoJob(job, base) {
    const elapsed = Math.round(((job.status === "completed" ? job.started + (job.elapsed_s || 0) * 1000 : Date.now()) - job.started) / 1000);
    return {
      id: job.id,
      object: "video.generation",
      status: job.status,
      model: job.model,
      prompt: job.prompt,
      created_at: job.created_at,
      updated_at: job.updated_at,
      aspect_ratio: job.aspect_ratio,
      resolution: job.resolution,
      output: job.output || null,
      elapsed_s: Math.max(0, elapsed),
      file: job.file
        ? { ...publicFile(job.file), url: this.mediaUrl(job.file, base) }
        : null,
      error: job.error,
      ocean: { provider: job.fallback ? "ocean-motion" : "gemini", upstream: job.upstream, fallback: Boolean(job.fallback), fallback_reason: job.fallback_reason || null },
    };
  }

  async getVideo(ctx, params) {
    const job = this.videoJobs.get(String(params.id || ""));
    if (!job || (job.owner && job.owner !== ctx.record.id && ctx.record.role !== "admin")) {
      throw new HttpError(404, "No video job with that id. It may have expired.", { code: "video_not_found" });
    }
    sendJson(ctx.res, 200, this.publicVideoJob(job, publicBaseUrl(ctx.req)));
  }

  async listVideos(ctx) {
    this.pruneVideoJobs();
    const data = [...this.videoJobs.values()]
      .filter((job) => !job.owner || job.owner === ctx.record.id || ctx.record.role === "admin")
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, 24)
      .map((job) => this.publicVideoJob(job, publicBaseUrl(ctx.req)));
    sendJson(ctx.res, 200, { object: "list", data });
  }

  /* ---------------- files ---------------- */

  async generateFile(ctx) {
    const body = ctx.body || {};
    const format = normalizeFormat(body.format || body.kind || body.type || "pdf");
    if (!format) {
      throw new HttpError(400, "Unsupported format. Pick one of: " + Object.keys(DOCUMENT_FORMATS).join(", ") + ".", {
        code: "unsupported_format",
        param: "format",
      });
    }
    const base = publicBaseUrl(ctx.req);
    const started = Date.now();
    let spec = {
      format,
      title: body.title ? String(body.title).slice(0, 120) : null,
      subtitle: body.subtitle ? String(body.subtitle).slice(0, 240) : null,
      sections: Array.isArray(body.sections) ? body.sections : null,
      sheets: Array.isArray(body.sheets) ? body.sheets : null,
      rows: Array.isArray(body.rows) ? body.rows : null,
      text: typeof body.text === "string" ? body.text : typeof body.content === "string" ? body.content : null,
      files: Array.isArray(body.files) ? body.files : null,
      filename: body.filename ? String(body.filename).slice(0, 120) : null,
    };
    const hasStructure = Boolean(spec.sections || spec.sheets || spec.rows || spec.files || spec.text != null);
    if (!hasStructure) {
      const prompt = String(body.prompt || "").trim();
      if (!prompt) throw new HttpError(400, "prompt is required when no sections, rows or content are given", { code: "missing_prompt", param: "prompt" });
      if (prompt.length > 8000) throw new HttpError(400, "prompt is limited to 8,000 characters.", { code: "prompt_too_long", param: "prompt" });
      spec.title = spec.title || titleFromPrompt(prompt);
      const filled = await this.fileContentFor(format, prompt, ctx, body);
      spec = { ...spec, ...filled };
    }
    const doc = buildDocument(spec);
    const meta = await this.storeMedia({
      buffer: doc.buffer,
      mime: doc.mime,
      filename: spec.filename || doc.filename,
      owner: ctx.record.id,
      purpose: "generated-file",
      limit: 32 * 1024 * 1024,
    });
    this.recordUsage({
      record: ctx.record, model: String(body.model || this.config.defaultModel), upstream: "document", provider: "ocean", usage: null,
      latencyMs: Date.now() - started, status: 201, stream: false, cached: false, requestId: ctx.requestId, body, text: "",
    });
    sendJson(ctx.res, 201, {
      object: "ocean.file",
      format,
      label: DOCUMENT_FORMATS[format].label,
      file: { ...publicFile(meta), url: this.mediaUrl(meta, base), download_url: this.mediaUrl(meta, base) },
      ocean: { request_id: ctx.requestId },
    });
  }

  async muse(ctx) {
    const body = ctx.body || {};
    const message = String(body.message || body.input || "").trim();
    if (!message) throw new HttpError(400, "message is required", { code: "missing_message", param: "message" });
    if (message.length > 4000) throw new HttpError(400, "A Muse message is limited to 4,000 characters.", { code: "message_too_long", param: "message" });
    const requested = String(body.model || this.config.defaultModel).slice(0, 200);
    this.checkAllowed(ctx.record, requested, { targets: [requested] });
    this.checkQuota(ctx.record);
    const imageForce = body.image === true ? true : (body.image && typeof body.image === "object" ? body.image : null);
    const imageRequest = body.image === false ? null : detectImageRequest(message, { force: imageForce });
    const imagePromise = imageRequest ? this.createChatImage(ctx, imageRequest) : null;
    const videoForce = body.video === true ? true : (body.video && typeof body.video === "object" ? body.video : null);
    const videoRequest = body.video === false || imageRequest ? null : detectVideoRequest(message, { force: videoForce });
    const videoPromise = videoRequest && usable(this.providers.gemini) ? this.createChatVideo(ctx, videoRequest) : null;

    const history = [];
    for (const item of (Array.isArray(body.history) ? body.history : []).slice(-10)) {
      if (!item || typeof item !== "object") continue;
      const content = String(item.content || item.text || "").trim().slice(0, 2000);
      if (!content) continue;
      history.push({ role: item.role === "assistant" ? "assistant" : "user", content });
    }

    const device = sanitizeDevice(body.device);
    const messages = [{ role: "system", content: buildMuseSystem({ device }) }, ...history];
    let fileMeta = null;
    if (body.file_id) {
      fileMeta = this.files.require(String(body.file_id), ctx.record);
      const part = await this.files.partFor(fileMeta);
      messages.push({ role: "user", content: [{ type: "text", text: message }, part] });
    } else {
      messages.push({ role: "user", content: message });
    }
    if (imageRequest) {
      messages[0] = {
        ...messages[0],
        content: messages[0].content + "\n\nAUTO IMAGE: The Ocean server is generating the image the user asked for and will show it beside your reply. Never say you cannot create or render images. Put one short sentence describing the image in 'say'. Prompt: \"" + imageRequest.prompt + "\".",
      };
    }
    if (videoRequest) {
      messages[0] = {
        ...messages[0],
        content: messages[0].content + "\n\nAUTO VIDEO: The Ocean server is rendering the short video the user asked for and will show a player beside your reply. Never say you cannot create or send videos. Put one short sentence describing the clip in 'say'. Prompt: \"" + videoRequest.prompt + "\"." ,
      };
    }

    const webSetting = body.web;
    const webDisabled = webSetting === false || webSetting === 0 || (typeof webSetting === "string" && /^(false|off|no|none|0)$/i.test(webSetting.trim()));
    const webAuto = webSetting === true || (typeof webSetting === "string" && webSetting.trim().toLowerCase() === "auto") ||
      (this.config.web?.auto !== false && !/^(off|false|0|no)$/i.test(String(process.env.OCEAN_WEB_AUTO ?? "").trim()));
    if (!webDisabled && webAuto && (webSetting === true || needsWebLookup(message))) {
      try {
        const research = await autoWebLookup(message, { deadlineMs: this.config.web?.timeoutMs || 7000, limit: 4, maxChars: 2500 });
        if (research?.search?.results?.length) {
          messages.unshift({ role: "system", content: WEB_SYSTEM + "\n\n" + webEvidence(research, { maxChars: 2500 }) });
          ctx.res.setHeader("x-ocean-web", "auto:" + research.search.source + ":" + research.search.results.length);
        }
      } catch (error) {
        log("warn", "muse web lookup failed", { error: error?.message || String(error) });
        ctx.res.setHeader("x-ocean-web", "unavailable");
      }
    }

    let meta;
    try {
      meta = await this.completeTextMeta(ctx, {
        model: requested,
        temperature: 0.4,
        max_tokens: 1400,
        response_format: { type: "json_object" },
        messages,
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, "Muse's planner did not answer. " + (error.message || "Unknown error."), { code: "muse_failed" });
    }

    const plan = normalizeMusePlan(meta.text);
    const image = imagePromise ? await imagePromise : null;
    if (image) ctx.res.setHeader("x-ocean-image", image.ok ? (image.fallback ? "generated:fallback" : "generated:" + image.items.length) : "failed");
    const video = videoPromise ? await videoPromise : null;
    if (video) ctx.res.setHeader("x-ocean-video", video.items.length ? "generated:" + video.items.length : video.status);
    sendJson(ctx.res, 200, {
      object: "ocean.muse",
      ...publicMusePlan(plan),
      model: requested,
      reasoning: meta.reasoning || "",
      image: image?.ok ? this.chatImageSummary(image) : null,
      image_error: image && !image.ok ? image.error : null,
      video: video ? this.chatVideoSummary(video) : null,
      file: fileMeta ? publicFile(fileMeta) : null,
      request_id: ctx.requestId,
    });
  }

  async fileContentFor(format, prompt, ctx, body) {
    const model = body.model || this.config.defaultModel;
    const structured = ["pdf", "docx", "pptx"].includes(format);
    const tabular = ["xlsx"].includes(format);
    if (structured) {
      const text = await this.completeText(ctx, {
        model,
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "You write the content of a real document. Return one JSON object and nothing else, shaped as: {\"title\": string, \"subtitle\": string, \"sections\": [{\"heading\": string, \"body\": string, \"bullets\": [string]}]}. Write 3 to 8 sections with substantive, specific content. No markdown inside body. No commentary.",
          },
          { role: "user", content: prompt },
        ],
      });
      const parsed = parseJsonLoose(text);
      if (!parsed) return { sections: [{ heading: "Draft", body: text }] };
      return {
        title: String(parsed.title || "").slice(0, 120) || undefined,
        subtitle: String(parsed.subtitle || "").slice(0, 240) || undefined,
        sections: Array.isArray(parsed.sections) ? parsed.sections : [{ heading: "Draft", body: text }],
      };
    }
    if (tabular) {
      const text = await this.completeText(ctx, {
        model,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "You build spreadsheet data. Return one JSON object and nothing else, shaped as: {\"title\": string, \"sheets\": [{\"name\": string, \"rows\": [[cell, cell, ...], ...]}]}. The first row is the header. Use numbers for numeric cells. Make the data realistic and specific. No commentary.",
          },
          { role: "user", content: prompt },
        ],
      });
      const parsed = parseJsonLoose(text);
      if (!parsed || !Array.isArray(parsed.sheets)) {
        const rows = parseCsvLoose(text);
        return { sheets: [{ name: "Sheet1", rows: rows.length ? rows : [["Content"], [text]] }] };
      }
      return { title: String(parsed.title || "").slice(0, 120) || undefined, sheets: parsed.sheets };
    }
    if (format === "csv" || format === "tsv") {
      const text = await this.completeText(ctx, {
        model,
        temperature: 0.3,
        messages: [
          { role: "system", content: "You write tabular data. Return only the raw " + format.toUpperCase() + " rows, header first, no code fences, no commentary." },
          { role: "user", content: prompt },
        ],
      });
      return { text: stripFences(text) };
    }
    if (format === "json") {
      const text = await this.completeText(ctx, {
        model,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: 'You write JSON. Return one JSON object, valid and complete, with no commentary.' },
          { role: "user", content: prompt },
        ],
      });
      const parsed = parseJsonLoose(text);
      return { text: JSON.stringify(parsed ?? { text }, null, 2) + "\n" };
    }
    if (format === "svg") {
      const text = await this.completeText(ctx, {
        model,
        temperature: 0.5,
        messages: [
          { role: "system", content: "You are a vector designer. Return one complete, valid SVG document and nothing else. Use a viewBox, explicit shapes, and readable labels. No scripts, no external images, no commentary." },
          { role: "user", content: prompt },
        ],
      });
      return { text: stripFences(text).trim() };
    }
    if (format === "html") {
      const text = await this.completeText(ctx, {
        model,
        temperature: 0.5,
        messages: [
          { role: "system", content: "You write a complete, self-contained HTML page with embedded CSS. Return only the HTML document, starting with <!doctype html>. No scripts, no external assets, no commentary." },
          { role: "user", content: prompt },
        ],
      });
      return { text: stripFences(text).trim() };
    }
    const text = await this.completeText(ctx, {
      model,
      temperature: 0.5,
      messages: [
        { role: "system", content: "You write file contents. Return only the file contents, with no code fences and no commentary." },
        { role: "user", content: prompt },
      ],
    });
    return { text: stripFences(text) };
  }

  async completeTextMeta(ctx, { model, messages, response_format, temperature = 0.5, max_tokens = 4000 }) {
    const requested = String(model || this.config.defaultModel);
    const resolved = resolveAlias(this.config, requested);
    const body = { model: requested, messages, temperature, max_tokens, stream: false };
    if (response_format) body.response_format = response_format;
    const plan = this.buildPlan(resolved, body);
    if (!plan.length) throw new HttpError(503, "No upstream chat provider is configured to write the content.", { code: "no_provider" });
    const result = await this.completeChat({ ...ctx, body }, { body, requested, plan });
    return {
      text: extractText(result.response),
      reasoning: extractReasoning(result.response),
      upstream: result.upstream,
      provider: result.provider,
    };
  }

  async completeText(ctx, options) {
    return (await this.completeTextMeta(ctx, options)).text;
  }

  /* ---------------- saved chats ---------------- */
  async listChats(ctx) {
    const q = String(ctx.url.searchParams.get("q") || "").slice(0, 120);
    const surface = String(ctx.url.searchParams.get("surface") || "").slice(0, 24);
    const limitParam = ctx.url.searchParams.get("limit");
    // Number(null) is 0, so an absent limit must take the default, not clamp to 1.
    const limit = limitParam == null || limitParam === "" ? 60 : clampInt(limitParam, 1, 200, 60);
    const data = await this.chats.list(ctx.record.id, { q, limit, surface });
    sendJson(ctx.res, 200, { object: "list", data, has_more: false });
  }

  async createChat(ctx) {
    const chat = await this.chats.create(ctx.record.id, ctx.body || {});
    sendJson(ctx.res, 201, publicChat(chat));
  }

  async getChat(ctx, params) {
    const chat = await this.chats.get(ctx.record.id, String(params.id || ""));
    if (!chat) throw new HttpError(404, "No saved chat with that id.", { code: "chat_not_found", param: "id" });
    sendJson(ctx.res, 200, publicChat(chat));
  }

  async updateChat(ctx, params) {
    const body = ctx.body || {};
    const patch = {};
    if (body.title !== undefined) patch.title = body.title;
    if (body.pinned !== undefined) patch.pinned = Boolean(body.pinned);
    if (body.model !== undefined) patch.model = body.model;
    if (body.messages !== undefined) {
      if (!Array.isArray(body.messages)) {
        throw new HttpError(400, "messages must be an array of chat messages.", { code: "invalid_messages", param: "messages" });
      }
      patch.messages = body.messages;
    }
    const chat = await this.chats.update(ctx.record.id, String(params.id || ""), patch);
    if (!chat) throw new HttpError(404, "No saved chat with that id.", { code: "chat_not_found", param: "id" });
    sendJson(ctx.res, 200, publicChat(chat));
  }

  async deleteChat(ctx, params) {
    const removed = await this.chats.remove(ctx.record.id, String(params.id || ""));
    if (!removed) throw new HttpError(404, "No saved chat with that id.", { code: "chat_not_found", param: "id" });
    sendJson(ctx.res, 200, { id: String(params.id || ""), object: "ocean.chat.deleted", deleted: true });
  }

  async listCreations(ctx) {
    const limit = clampInt(ctx.url.searchParams.get("limit"), 1, 100, 24);
    const kind = ctx.url.searchParams.get("kind");
    const base = publicBaseUrl(ctx.req);
    const data = this.files
      .list(ctx.record)
      .filter((meta) => {
        const purpose = String(meta.purpose || "");
        return purpose.startsWith("generated") || purpose === "composition";
      })
      .filter((meta) => !kind || meta.kind === kind)
      .slice(0, limit)
      .map((meta) => ({
        ...publicFile(meta),
        url: this.mediaUrl(meta, base),
        download_url: this.mediaUrl(meta, base),
      }));
    sendJson(ctx.res, 200, { object: "list", data, has_more: false });
  }

  async publicMedia(ctx, params) {
    const meta = this.files.get(params.id);
    const token = String(ctx.url.searchParams.get("token") || "");
    const expected = meta ? this.signMedia(meta) : "";
    const ok = Boolean(meta) && token.length === expected.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
    if (!ok) throw new HttpError(404, "No media with that id.", { code: "media_not_found" });
    const buffer = await this.files.read(meta.id);
    const headers = {
      "content-type": meta.mime || "application/octet-stream",
      "content-length": buffer.length,
      "content-disposition": 'inline; filename="' + meta.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "") + '"',
      "cache-control": "private, max-age=3600",
      "accept-ranges": "none",
    };
    if (meta.mime === "image/svg+xml" || meta.mime === "text/html") {
      headers["content-security-policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";
    }
    ctx.res.writeHead(200, headers);
    ctx.res.end(buffer);
  }

  async listModels(ctx) {
    await this.ensureCatalogs();
    const models = [];
    const seen = new Set();
    for (const alias of Object.values(ALIASES)) {
      seen.add(alias.id);
      models.push({
        id: alias.id,
        object: "model",
        created: 1700000000,
        owned_by: "ocean",
        name: alias.display,
        description: alias.description,
        context_length: alias.context_length,
        max_output_tokens: alias.max_output_tokens,
        capabilities: alias.capabilities,
        tier: alias.tier,
        intellect: alias.intellect || "auto",
        max_intellect: alias.maxAuto || "max",
        ocean: { alias: true, targets: alias.targets, intellect: alias.intellect || "auto", maxAuto: alias.maxAuto || "max" },
      });
    }
    for (const model of mediaModelList()) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      models.push(model);
    }
    for (const [providerId, catalog] of Object.entries(this.catalogs)) {
      for (const model of catalog) {
        if (!model?.id || seen.has(model.id)) continue;
        seen.add(model.id);
        models.push({
          id: model.id,
          object: "model",
          created: 1700000000,
          owned_by: model.owned_by || providerId,
          context_length: model.context_length || null,
          max_output_tokens: model.max_output_tokens || null,
          capabilities: model.capabilities || null,
          ocean: { alias: false, provider: providerId },
        });
      }
    }
    sendJson(ctx.res, 200, { object: "list", data: models });
  }

  async getModel(ctx, params) {
    const id = String(params.id || "");
    if (MEDIA_ALIASES[id]) {
      const alias = MEDIA_ALIASES[id];
      sendJson(ctx.res, 200, {
        id: alias.id,
        object: "model",
        created: 1700000000,
        owned_by: "ocean",
        name: alias.display,
        description: alias.description,
        capabilities: [alias.kind],
        ocean: { alias: true, media: alias.kind, targets: [alias.upstream] },
      });
      return;
    }
    if (ALIASES[id]) {
      const alias = ALIASES[id];
      sendJson(ctx.res, 200, {
        id: alias.id,
        object: "model",
        created: 1700000000,
        owned_by: "ocean",
        name: alias.display,
        description: alias.description,
        context_length: alias.context_length,
        max_output_tokens: alias.max_output_tokens,
        capabilities: alias.capabilities,
        intellect: alias.intellect || "auto",
        max_intellect: alias.maxAuto || "max",
        ocean: { alias: true, targets: alias.targets, intellect: alias.intellect || "auto", maxAuto: alias.maxAuto || "max" },
      });
      return;
    }
    await this.ensureCatalogs();
    for (const [providerId, catalog] of Object.entries(this.catalogs)) {
      const found = catalog.find((model) => model.id === id);
      if (found) {
        sendJson(ctx.res, 200, {
          id,
          object: "model",
          created: 1700000000,
          owned_by: found.owned_by || providerId,
          context_length: found.context_length || null,
          max_output_tokens: found.max_output_tokens || null,
          ocean: { alias: false, provider: providerId },
        });
        return;
      }
    }
    throw new HttpError(404, "No model named " + id, { code: "model_not_found", param: "model" });
  }

  async uploadFile(ctx) {
    const type = String(ctx.req.headers["content-type"] || "");
    let buffer;
    let filename;
    let mime;
    let purpose = "assistant";
    if (type.toLowerCase().includes("multipart/form-data")) {
      const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(type);
      if (!match) throw new HttpError(400, "multipart/form-data needs a boundary.", { code: "invalid_multipart" });
      const raw = await readRaw(ctx.req, MAX_FILE_BYTES + 128 * 1024);
      const parts = parseMultipart(raw, (match[1] || match[2]).trim());
      const filePart = parts.find((part) => part.filename) || parts.find((part) => part.name === "file");
      if (!filePart) {
        throw new HttpError(400, 'Attach the file in a form field named "file".', { code: "missing_file", param: "file" });
      }
      buffer = Buffer.from(filePart.data);
      filename = filePart.filename || "upload";
      mime = filePart.contentType || "";
      const purposePart = parts.find((part) => part.name === "purpose");
      if (purposePart && purposePart.data.length < 200) purpose = purposePart.data.toString("utf8").trim() || purpose;
    } else {
      buffer = await readRaw(ctx.req, MAX_FILE_BYTES + 1024);
      filename = String(ctx.req.headers["x-filename"] || ctx.url.searchParams.get("name") || "upload");
      mime = type;
    }
    const meta = await this.files.put({ buffer, filename, mime, purpose, owner: ctx.record.id });
    sendJson(ctx.res, 201, { ...publicFile(meta), url: this.mediaUrl(meta, publicBaseUrl(ctx.req)) });
  }

  async listFiles(ctx) {
    const base = publicBaseUrl(ctx.req);
    const data = this.files.list(ctx.record).map((meta) => ({
      ...publicFile(meta),
      url: this.mediaUrl(meta, base),
      download_url: this.mediaUrl(meta, base),
    }));
    sendJson(ctx.res, 200, { object: "list", data, has_more: false });
  }

  async getFile(ctx, params) {
    const meta = this.files.require(params.id, ctx.record);
    sendJson(ctx.res, 200, { ...publicFile(meta), url: this.mediaUrl(meta, publicBaseUrl(ctx.req)) });
  }

  async fileContent(ctx, params) {
    const meta = this.files.require(params.id, ctx.record);
    const buffer = await this.files.read(meta.id);
    ctx.res.writeHead(200, {
      "content-type": meta.mime || "application/octet-stream",
      "content-length": buffer.length,
      "content-disposition": 'inline; filename="' + meta.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "") + '"',
      "cache-control": "private, max-age=300",
    });
    ctx.res.end(buffer);
  }

  async deleteFile(ctx, params) {
    const meta = this.files.require(params.id, ctx.record);
    await this.files.delete(meta.id);
    sendJson(ctx.res, 200, { id: meta.id, object: "file", deleted: true });
  }

  async me(ctx) {
    const role = normalizeRole(ctx.record.role);
    sendJson(ctx.res, 200, {
      object: "ocean.key",
      key: publicKey(ctx.record),
      role,
      role_label: roleLabel(role),
      admin: role === "admin",
      tester: role === "tester",
      access: { levels: ROLE_LEVELS[role], can: ROLE_PERMISSIONS[role] },
      session: ctx.record.sessionId
        ? { id: ctx.record.sessionId, name: ctx.record.sessionName, kind: "access_link" }
        : null,
      today: this.usage.todayFor(ctx.record.id),
      limits: ctx.record.limits,
    });
  }

  async myUsage(ctx) {
    const days = clampInt(ctx.url.searchParams.get("days"), 1, 90, 14);
    const series = this.usage.summary(days, ctx.record.id);
    const totals = series.reduce((acc, day) => {
      acc.requests += day.requests;
      acc.tokens += day.tokens;
      acc.costUsd += day.costUsd;
      return acc;
    }, { requests: 0, tokens: 0, costUsd: 0 });
    sendJson(ctx.res, 200, { object: "ocean.usage", days, series, totals });
  }

  async myRequests(ctx) {
    const limit = clampInt(ctx.url.searchParams.get("limit"), 1, 200, 50);
    const entries = this.usage
      .recentEntries(500)
      .filter((entry) => entry.keyId === ctx.record.id)
      .slice(0, limit);
    sendJson(ctx.res, 200, { object: "list", data: entries });
  }

  async capabilities(ctx) {
    sendJson(ctx.res, 200, {
      object: "ocean.capabilities",
      name: "OCEAN AI",
      version: VERSION,
      chat: true,
      streaming: true,
      tools: true,
      vision: true,
      json_object: true,
      json_schema: true,
      embeddings: usable(this.providers.gemini) || usable(this.providers.openai),
      images: usable(this.providers.gemini),
      audio_input: true,
      video_input: true,
      files: true,
      file_input: ["image", "audio", "video", "pdf", "text", "office"],
      max_file_mb: Math.round(MAX_FILE_BYTES / 1024 / 1024),
      max_media_minutes: Math.round(MAX_MEDIA_SECONDS / 60),
      file_endpoints: ["POST /v1/files", "GET /v1/files", "GET /v1/files/:id", "GET /v1/files/:id/content", "DELETE /v1/files/:id"],
      reasoning_effort: ["none", "minimal", "low", "medium", "high", "xhigh"],
      thought_process: {
        enabled: true,
        streaming_field: "reasoning_content",
        non_streaming_field: "reasoning_content",
        note: "Gemini thinking and deep/max planner steps are returned to clients; pass include_thoughts:false to skip.",
      },
      chat_images: {
        enabled: true,
        automatic: true,
        streaming_field: "delta.images",
        non_streaming_field: "choices[0].message.images",
        note: 'Ask for an image in any chat message, for example "Draw a sunset over Dublin", or send image:false to skip.',
      },
      chat_videos: {
        enabled: true,
        automatic: true,
        streaming_field: "delta.videos",
        non_streaming_field: "choices[0].message.videos",
        note: 'Ask for a clip in any chat message, for example "Make a 6 second video of a drone over a city, 16:9". Send video:false to skip. A render still running after the wait returns poll_url.',
      },
      web_links: {
        enabled: true,
        field: "ocean.web.links",
        header: "x-ocean-links",
        note: "Search results retrieved for a chat answer are returned as title/url/snippet objects and shown as blue links under the reply.",
      },
      device_privileges: {
        enabled: true,
        capabilities: CAPABILITIES.length,
        endpoints: ["GET /v1/device/capabilities", "GET /v1/device/grants", "POST /v1/device/grants", "DELETE /v1/device/grants"],
        note: "Approve or deny each phone privilege (camera, microphone, location, notifications, contacts, Bluetooth and more); decisions persist per key.",
      },
      mail: {
        enabled: true,
        page: "/mail",
        endpoints: ["GET /v1/mail/status", "GET /v1/mail/inbox", "GET /v1/mail/message?uid=", "POST /v1/mail/send", "GET /v1/mail/aliases", "POST /v1/mail/aliases", "DELETE /v1/mail/aliases/:id", "GET /admin/mail", "POST /admin/mail"],
        note: "Sign in to a real IMAP/SMTP mailbox and generate real deliverable aliases.",
      },
      chats: {
        enabled: true,
        endpoints: ["GET /v1/chats", "POST /v1/chats", "GET /v1/chats/:id", "PATCH /v1/chats/:id", "DELETE /v1/chats/:id"],
        search: true,
        pin: true,
        surfaces: ["playground", "talk"],
        max_chats_per_key: MAX_CHATS_PER_KEY,
        note: "Saved conversations per key: auto-titled, searchable, pinnable; reopen any chat in the console.",
      },
      library: {
        enabled: true,
        endpoints: ["GET /v1/creations", "GET /v1/files", "POST /v1/files"],
        note: "Pulls music, images, video, voice and files from Studio, Create or uploads into any chat as attachments.",
      },
      max_context: 1048576,
      muse: {
        enabled: true,
        endpoint: "POST /v1/muse",
        page: "/muse",
        actions: ["call", "text", "email", "map", "calendar", "reminder", "open", "share", "copy", "contact", "read", "goal", "search", "note"],
      },
      generation: {
        images: usable(this.providers.gemini) || usable(this.providers.openai),
        video: usable(this.providers.gemini),
        speech: usable(this.providers.gemini) || usable(this.providers.openai),
        eight_k: {
          enabled: true,
          image_size: "8k",
          image_pixels: "7680x4320 (16:9), 4320x7680 (9:16), 7680x7680 (1:1)",
          video_resolution: "8k",
          image_format: "image/webp",
          video_format: "video/mp4",
        },
        music: true,
        composition: true,
        midi: true,
        documents: Object.keys(DOCUMENT_FORMATS),
        voices: VOICES,
        image_endpoint: "POST /v1/images/generations",
        speech_endpoint: "POST /v1/audio/speech",
        voices_endpoint: "GET /v1/voices",
        transcription_endpoint: "POST /v1/audio/transcriptions",
        music_endpoint: "POST /v1/audio/music",
        video_endpoint: "POST /v1/videos/generations",
        file_endpoint: "POST /v1/files/generate",
        creations_endpoint: "GET /v1/creations",
        compose_endpoint: "POST /v1/music/compose",
        music_ask_endpoint: "POST /v1/music/ask",
      },
      voice: {
        neural_tts: usable(this.providers.gemini) || usable(this.providers.openai) || Boolean(elevenLabsKey()),
        voices: VOICE_PROFILES.length,
        presets: VOICE_PRESETS.map((preset) => preset.id),
        presets_endpoint: "GET /v1/voices",
        speech_endpoint: "POST /v1/audio/speech",
        transcription_endpoint: "POST /v1/audio/transcriptions",
        engines: [
          { id: "ocean", label: "Ocean Neural (Gemini 3.8 Flash TTS)", available: usable(this.providers.gemini) },
          { id: "openai", label: "OpenAI gpt-4o-mini-tts", available: usable(this.providers.openai) },
          { id: "elevenlabs", label: "ElevenLabs v3 (lifelike tier)", available: Boolean(elevenLabsKey()) },
        ],
        emotions: EMOTIONS.map((item) => item.id),
        accents: ACCENTS.map((item) => item.id),
        controls: VOICE_CONTROLS.map((item) => item.id),
        humanize: true,
        elevenlabs_voices: elevenLabsKey() ? ELEVEN_VOICES.length : 0,
        crisp_capture: {
          constraints: ["echoCancellation", "noiseSuppression", "autoGainControl", "channelCount:1", "sampleRate:48000"],
          live_meter: true,
          input_gain: true,
          device_picker: true,
          server_fallback: "POST /v1/audio/transcriptions",
        },
        note: "Neural voices with prosody presets, a WAV humanizer and Gemini-backed crisp transcription. Set ELEVENLABS_API_KEY to unlock the most lifelike tier.",
      },
      web: {
        search: true,
        fetch: true,
        links: true,
        search_endpoint: "POST /v1/web/search",
        fetch_endpoint: "POST /v1/web/fetch",
        links_endpoint: "POST /v1/web/links",
        chat_grounding: 'Send "web": true on /v1/chat/completions',
        chat_music_mode: 'Send "music": true on /v1/chat/completions',
      },
      knowledge: {
        cards: knowledgeStats().cards,
        version: KNOWLEDGE_VERSION,
        endpoint: "GET /v1/knowledge?q=",
        stats_endpoint: "GET /v1/knowledge/stats",
        chat_grounding: "Relevant cards are added automatically; send \"knowledge\": false to skip.",
      },
      music_status_endpoint: "GET /v1/music/status",
      api_versions: ["v1", "v2"],
      next_version: "2.0",
      version_aliases: { v1: "/v1", v2: "/v2" },
      agent: {
        enabled: true,
        endpoint: "POST /v1/agent",
        tools: ["web_search", "fetch_url", "write_file", "read_file", "list_files", "run_code"],
        workspace: "data/agents/<workspace>",
        code_languages: ["node", "python", "bash"],
      },
      models: [...Object.values(ALIASES).map((alias) => alias.id), ...Object.keys(MEDIA_ALIASES)],
    });
  }

  async healthz(ctx) {
    sendJson(ctx.res, 200, {
      ok: true,
      name: "OCEAN AI",
      version: VERSION,
      uptime_s: Math.round(process.uptime()),
      now: nowIso(),
    });
  }

  async readyz(ctx) {
    const providers = publicProviders(this.config);
    const configured = Object.values(providers).filter((p) => p.configured && p.enabled);
    const ready = configured.length > 0;
    sendJson(ctx.res, ready ? 200 : 503, {
      ready,
      providers: Object.fromEntries(Object.entries(providers).map(([id, p]) => [id, { configured: p.configured, enabled: p.enabled }])),
    });
  }

  async publicStatus(ctx) {
    sendJson(ctx.res, 200, {
      ok: true,
      name: "OCEAN AI",
      version: VERSION,
      tagline: "Your own Gemini 4-class endpoint.",
      models: [
        ...Object.values(ALIASES).map((alias) => ({
          id: alias.id,
          name: alias.display,
          description: alias.description,
          tier: alias.tier,
          capabilities: alias.capabilities,
        })),
        ...Object.values(MEDIA_ALIASES).map((alias) => ({
          id: alias.id,
          name: alias.display,
          description: alias.description,
          tier: alias.tier,
          capabilities: [alias.kind],
          media: alias.kind,
        })),
      ],
      providers: Object.fromEntries(
        Object.entries(publicProviders(this.config)).map(([id, p]) => [id, { configured: p.configured, enabled: p.enabled }])
      ),
      brain: (() => {
        const brain = publicBrain(this.config);
        return { configured: brain.configured, provider: brain.provider, model: brain.model };
      })(),
      capabilities: {
        streaming: true,
        tools: true,
        vision: true,
        json_schema: true,
        embeddings: usable(this.providers.gemini) || usable(this.providers.openai),
        images: usable(this.providers.gemini) || usable(this.providers.openai),
        video: usable(this.providers.gemini),
        speech: usable(this.providers.gemini) || usable(this.providers.openai),
        music: usable(this.providers.gemini),
        files: true,
      },
    });
  }

  async openapi(ctx) {
    sendJson(ctx.res, 200, openApiSpec({ baseUrl: canonicalBaseUrl(ctx.req) }));
  }

  async ensureCatalogs() {
    if (!this.catalogAt || Date.now() - this.catalogAt > 300000) {
      await this.refreshCatalogs();
    }
  }

  async refreshCatalogs() {
    const jobs = [];
    for (const [id, provider] of Object.entries(this.providers)) {
      if (!usable(provider)) continue;
      jobs.push(
        provider
          .listModels()
          .then((list) => {
            this.catalogs[id] = list;
            this.markProvider(id, null);
          })
          .catch((error) => {
            this.catalogs[id] = this.catalogs[id] || [];
            this.markProvider(id, error);
          })
      );
    }
    await Promise.allSettled(jobs);
    this.catalogAt = Date.now();
  }

  markProvider(id, error) {
    // "Not in this key's tier" is about one model, not the provider: Gemini is
    // still healthy for every model the key does include.
    if (error?.code === "model_unavailable") return;
    const current = this.health.get(id) || {};
    this.health.set(id, {
      ...current,
      ok: !error,
      last_checked: nowIso(),
      last_error: error ? String(error.message || error).slice(0, 300) : null,
    });
  }

  recordUsage(input) {
    try {
      const usage = normalizeUsage(input.usage);
      const promptTokens = usage?.prompt_tokens ?? (input.body ? estimateRequestTokens(input.body) : 0);
      const completionTokens = usage?.completion_tokens ?? (input.text ? estimateTokens(input.text) : 0);
      const totalTokens = usage?.total_tokens ?? promptTokens + completionTokens;
      const cost = costFor(this.config, input.upstream, { ...usage, prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens }, input.provider);
      const entry = {
        ts: new Date().toISOString(),
        keyId: input.record?.id || null,
        model: input.model,
        upstream: input.upstream,
        provider: input.provider,
        promptTokens,
        completionTokens,
        totalTokens,
        reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens || 0,
        cachedTokens: usage?.prompt_tokens_details?.cached_tokens || 0,
        latencyMs: input.latencyMs || 0,
        status: input.status || 200,
        stream: Boolean(input.stream),
        cached: Boolean(input.cached),
        costUsd: cost.costUsd,
        listCostUsd: cost.listCostUsd,
        priced: cost.priced,
        requestId: input.requestId,
        error: input.error ? String(input.error.message || input.error).slice(0, 300) : null,
      };
      if (this.config.logPrompts && input.body) {
        entry.promptPreview = previewMessages(input.body.messages);
        entry.responsePreview = input.text ? String(input.text).slice(0, 300) : null;
      }
      this.usage.record(entry);
    } catch (error) {
      log("warn", "could not record usage", { error: error.message });
    }
  }

  startSse(res, headers = {}) {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      ...headers,
    });
    res.flushHeaders?.();
    this.heartbeat(res);
  }

  heartbeat(res) {
    const timer = setInterval(() => {
      if (res.writableEnded) return;
      sseComment(res, "ping");
    }, 15000);
    if (timer.unref) timer.unref();
    res.on("close", () => clearInterval(timer));
  }

  handleError(error, ctx) {
    const res = ctx.res;
    if (res.headersSent) {
      try {
        sseWrite(res, {
          error: {
            message: error?.message || "The stream failed.",
            type: error?.type || "server_error",
            code: error?.code || "stream_error",
            request_id: ctx.requestId,
          },
        });
        sseWrite(res, "[DONE]");
      } catch {}
      res.end();
      return;
    }
    if (!(error instanceof HttpError) && !(error instanceof UpstreamError)) {
      log("error", "unhandled request error", { request_id: ctx.requestId, error: error?.stack || error?.message });
    } else if (error instanceof UpstreamError) {
      log("warn", "upstream error", { request_id: ctx.requestId, provider: error.provider, code: error.code, status: error.status });
    }
    sendError(res, error, ctx.requestId);
  }

  async serveStatic(ctx) {
    let pathname = ctx.pathname;
    if (pathname === "/") pathname = "/index.html";
    if (pathname === "/talk") pathname = "/talk.html";
    if (pathname === "/muse") pathname = "/muse.html";
    if (pathname === "/install") pathname = "/install.html";
    if (pathname === "/studio") pathname = "/studio.html";
    if (pathname === "/pricing") pathname = "/pricing.html";
    if (pathname === "/mail") pathname = "/mail.html";
    if (pathname === "/favicon.ico") pathname = "/favicon.svg";
    const relative = pathname.replace(/^\/+/, "");
    if (relative.includes("..")) return false;
    const filePath = path.join(PUBLIC_DIR, relative);
    if (!filePath.startsWith(PUBLIC_DIR)) return false;
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) return false;
      const etag = '"' + stat.size.toString(16) + "-" + Math.floor(stat.mtimeMs).toString(16) + '"';
      if (ctx.req.headers["if-none-match"] === etag) {
        ctx.res.writeHead(304);
        ctx.res.end();
        return true;
      }
      const ext = path.extname(filePath);
      const contentType = mimeFor(filePath);
      const versioned = Boolean(ctx.url.searchParams.get("v"));
      const headers = {
        "content-type": contentType,
        etag,
        "cache-control": ext === ".html"
          ? "no-cache"
          : versioned
            ? "public, max-age=31536000, immutable"
            : "public, max-age=300, stale-while-revalidate=86400",
      };
      if (ext === ".html") {
        headers["content-security-policy"] = CONTENT_SECURITY_POLICY;
        headers.link = "</ocean.css>; rel=preload; as=style, </theme.js>; rel=preload; as=script";
      }
      if (isCompressible(contentType)) {
        const encoding = acceptedEncoding(ctx.req);
        if (encoding) {
          const body = await fsp.readFile(filePath);
          const packed = compressed(body, encoding);
          if (packed) {
            headers["content-encoding"] = encoding;
            headers["content-length"] = packed.length;
            headers.vary = "Accept-Encoding";
            ctx.res.writeHead(200, headers);
            if (ctx.req.method === "HEAD") ctx.res.end();
            else ctx.res.end(packed);
            return true;
          }
        }
      }
      ctx.res.writeHead(200, headers);
      if (ctx.req.method === "HEAD") {
        ctx.res.end();
      } else {
        fs.createReadStream(filePath).pipe(ctx.res);
      }
      return true;
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") {
        if (!path.extname(pathname) && !pathname.startsWith("/v1/") && !pathname.startsWith("/admin/")) {
          return this.serveIndex(ctx);
        }
        return false;
      }
      throw error;
    }
  }

  async serveIndex(ctx) {
    const filePath = path.join(PUBLIC_DIR, "index.html");
    try {
      const html = await fsp.readFile(filePath);
      const stat = await fsp.stat(filePath);
      const etag = '"' + stat.size.toString(16) + "-" + Math.floor(stat.mtimeMs).toString(16) + '"';
      if (ctx.req.headers["if-none-match"] === etag) {
        ctx.res.writeHead(304, { etag, "cache-control": "no-cache" });
        ctx.res.end();
        return true;
      }
      const headers = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
        etag,
        link: "</ocean.css>; rel=preload; as=style, </theme.js>; rel=preload; as=script",
        "content-security-policy": CONTENT_SECURITY_POLICY,
      };
      const encoding = acceptedEncoding(ctx.req);
      const packed = encoding ? compressed(html, encoding) : null;
      if (packed) {
        headers["content-encoding"] = encoding;
        headers["content-length"] = packed.length;
        headers.vary = "Accept-Encoding";
        ctx.res.writeHead(200, headers);
        ctx.res.end(packed);
      } else {
        ctx.res.writeHead(200, headers);
        ctx.res.end(html);
      }
      return true;
    } catch {
      return false;
    }
  }

  plans(ctx) {
    sendJson(ctx.res, 200, { object: "ocean.plans", ...publicPlans() });
  }

  async waitlistJoin(ctx) {
    const body = ctx.body || {};
    try {
      const { entry, duplicate } = this.waitlist.join({ email: body.email, plan: body.plan || "plus", source: body.source || "pricing" });
      sendJson(ctx.res, duplicate ? 200 : 201, { object: "ocean.waitlist", entry: { id: entry.id, plan: entry.plan }, duplicate });
    } catch (error) {
      throw new HttpError(400, error.message || "Enter a valid email address.", { code: "invalid_email", param: "email" });
    }
  }

  async checkout(ctx) {
    const body = ctx.body || {};
    const plan = normalizePlan(body.plan);
    if (!plan || plan === "free") {
      throw new HttpError(400, "plan must be plus or pro.", { code: "invalid_plan", param: "plan" });
    }
    const origin = String(ctx.req.headers.origin || "").replace(/\/+$/, "");
    try {
      const session = await createCheckoutSession({ plan, email: body.email || "", origin });
      sendJson(ctx.res, 200, { object: "ocean.checkout", ...session });
    } catch (error) {
      throw new HttpError(502, error.message || "Checkout could not be created.", { code: "checkout_failed" });
    }
  }

  async feedback(ctx) {
    const body = ctx.body || {};
    const tags = Array.isArray(body.tags) ? body.tags : body.tag ? [body.tag] : [];
    let result;
    try {
      result = this.rewards.feedback({
        requestId: body.request_id || body.requestId || null,
        keyId: ctx.record?.id || null,
        model: body.model || null,
        prompt: body.prompt || "",
        reply: body.reply || "",
        rating: body.rating ?? body.score,
        tags,
        note: body.note || "",
        correction: body.correction || "",
      });
    } catch (error) {
      throw new HttpError(400, error.message, { code: "invalid_feedback", param: "rating" });
    }
    sendJson(ctx.res, 201, {
      object: "ocean.feedback",
      id: result.record.id,
      reward: result.record.combined,
      lesson: result.lesson || null,
      trained_at: result.trained?.trained_at || null,
      stats: this.rewards.stats(),
    }, { "x-ocean-reward": String(result.record.combined) });
  }

  rewardStats(ctx) {
    sendJson(ctx.res, 200, {
      object: "ocean.rewards",
      stats: this.rewards.stats(),
      policy: this.rewards.policy(),
      lessons: this.rewards.listLessons(),
      recent: this.rewards.recent(24),
      dataset: { count: this.rewards.dataset().length, endpoint: "/v1/rewards/dataset" },
      routing: this.router.snapshot(),
    });
  }

  rewardDataset(ctx) {
    const rows = this.rewards.dataset(Number(ctx.url.searchParams.get("limit")) || 500);
    if (String(ctx.url.searchParams.get("format") || "").toLowerCase() === "jsonl") {
      const body = datasetJsonl(rows);
      ctx.res.writeHead(200, {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
        "content-length": Buffer.byteLength(body),
      });
      ctx.res.end(body);
      return;
    }
    sendJson(ctx.res, 200, {
      object: "ocean.training_dataset",
      format: "openai-chat-jsonl",
      count: rows.length,
      updated_at: new Date().toISOString(),
      jsonl: datasetJsonl(rows),
    });
  }

  rewardTrain(ctx) {
    const summary = this.rewards.train();
    sendJson(ctx.res, 200, { object: "ocean.reward_training", ...summary, stats: this.rewards.stats() });
  }

  listTeaching(ctx) {
    sendJson(ctx.res, 200, { object: "ocean.teaching", lessons: this.rewards.listLessons(), prompt_text: this.rewards.promptText(), stats: this.rewards.stats() });
  }

  addTeaching(ctx) {
    const body = ctx.body || {};
    try {
      const lesson = this.rewards.teach({ instruction: body.instruction, kind: body.kind || "preference", source: "manual" });
      sendJson(ctx.res, 201, { object: "ocean.lesson", lesson, stats: this.rewards.stats() });
    } catch (error) {
      throw new HttpError(400, error.message || "Could not save that lesson.", { code: "invalid_lesson", param: "instruction" });
    }
  }

  deleteTeaching(ctx, params) {
    const removed = this.rewards.removeLesson(params.id);
    if (!removed) throw new HttpError(404, "No lesson with that id.", { code: "lesson_not_found" });
    sendJson(ctx.res, 200, { object: "ocean.lesson.deleted", id: params.id, stats: this.rewards.stats() });
  }

  async adminOverview(ctx) {
    const providers = Object.entries(this.providers).map(([id, provider]) => ({
      id,
      label: this.config.providers[id].label || id,
      kind: provider.kind,
      configured: provider.configured,
      enabled: this.config.providers[id].enabled !== false,
      base_url: provider.baseUrl,
      models: this.catalogs[id]?.length || 0,
      health: this.health.get(id) || { ok: null, last_checked: null, last_error: null },
    }));
    const keys = this.keys.list();
    const today = this.usage.todayFor();
    sendJson(ctx.res, 200, {
      object: "ocean.overview",
      server: {
        name: "OCEAN AI",
        version: VERSION,
        node: process.version,
        pid: process.pid,
        started_at: this.startedAt,
        uptime_s: Math.round(process.uptime()),
        now: nowIso(),
      },
      providers,
      brain: publicBrain(this.config),
      models: {
        aliases: Object.values(ALIASES).map((alias) => ({
          id: alias.id,
          name: alias.display,
          tier: alias.tier,
          targets: alias.targets,
        })),
        catalog_count: Object.values(this.catalogs).reduce((sum, list) => sum + list.length, 0),
      },
      keys: {
        total: keys.length,
        active: keys.filter((key) => key.status === "active").length,
        admins: keys.filter((key) => key.role === "admin" && key.status === "active").length,
        testers: keys.filter((key) => key.role === "tester" && key.status === "active").length,
        members: keys.filter((key) => key.role === "member" && key.status === "active").length,
      },
      today,
      usage: {
        series: this.usage.summary(14),
        totals: this.usage.totals(14),
        model_mix: this.usage.modelMix(14),
      },
      recent: this.usage.recentEntries(40),
      cache: this.cache.stats(),
      routing: this.router.snapshot(),
      config: publicConfig(this.config),
    });
  }

  async adminKeys(ctx) {
    sendJson(ctx.res, 200, { object: "list", data: this.keys.list() });
  }

  async adminKeyCreate(ctx) {
    const body = ctx.body || {};
    const role = normalizeRole(body.role);
    const { plaintext, record } = this.keys.create({
      name: body.name || "Untitled key",
      role,
      limits: body.limits || {},
      plan: normalizePlan(body.plan),
    });
    sendJson(ctx.res, 201, { object: "ocean.key.created", key: plaintext, record });
  }

  async adminKeyUpdate(ctx, params) {
    const target = this.keys.get(params.id);
    if (!target) throw new HttpError(404, "No key with that id.", { code: "key_not_found" });
    const body = { ...(ctx.body || {}) };
    if (body.role != null) {
      const next = normalizeRole(body.role);
      if (target.role === "admin" && next !== "admin") {
        const activeAdmins = this.keys.list().filter((key) => key.role === "admin" && key.status === "active");
        if (activeAdmins.length <= 1) {
          throw new HttpError(400, "Refusing to demote the last active admin key.", { code: "last_admin_key" });
        }
      }
      body.role = next;
    }
    if (body.plan !== undefined) {
      const plan = normalizePlan(body.plan);
      if (body.plan !== null && body.plan !== "" && !plan) {
        throw new HttpError(400, "plan must be free, plus or pro.", { code: "invalid_plan", param: "plan" });
      }
      body.plan = plan;
    }
    const record = this.keys.update(params.id, body);
    sendJson(ctx.res, 200, { object: "ocean.key", record });
  }

  async adminKeyRevoke(ctx, params) {
    const target = this.keys.get(params.id);
    if (!target) throw new HttpError(404, "No key with that id.", { code: "key_not_found" });
    if (target.role === "admin") {
      const activeAdmins = this.keys.list().filter((key) => key.role === "admin" && key.status === "active");
      if (activeAdmins.length <= 1) {
        throw new HttpError(400, "Refusing to revoke the last active admin key.", { code: "last_admin_key" });
      }
    }
    const record = this.keys.revoke(params.id);
    sendJson(ctx.res, 200, { object: "ocean.key", record });
  }

  async adminKeyRotate(ctx, params) {
    const target = this.keys.get(params.id);
    if (!target) throw new HttpError(404, "No key with that id.", { code: "key_not_found" });
    const { plaintext, record } = this.keys.create({
      name: target.name,
      role: target.role,
      limits: target.limits,
    });
    this.keys.revoke(target.id);
    sendJson(ctx.res, 200, { object: "ocean.key.rotated", key: plaintext, record, revoked: target.id });
  }

  async adminKeyReveal(ctx, params) {
    const target = this.keys.get(params.id);
    if (!target) throw new HttpError(404, "No key with that id.", { code: "key_not_found" });
    throw new HttpError(410, "API keys are stored as hashes and cannot be revealed. Rotate the key to issue a new one.", {
      code: "key_not_revealable",
    });
  }

  async adminSessions(ctx) {
    const now = Date.now();
    const data = this.sessions
      .list()
      .map((session) => {
        const key = this.keys.get(session.keyId);
        const alive = Boolean(key) && !key.revokedAt && !(key.expiresAt && Date.parse(key.expiresAt) <= now);
        return {
          ...session,
          status: session.status === "active" && !alive ? "inactive" : session.status,
          key: key
            ? { id: key.id, name: key.name, role: normalizeRole(key.role), status: alive ? "active" : "inactive" }
            : null,
        };
      })
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    sendJson(ctx.res, 200, { object: "list", data });
  }

  async adminSessionCreate(ctx) {
    const body = ctx.body || {};
    let target = ctx.record;
    if (body.keyId) {
      const found = this.keys.get(String(body.keyId));
      if (!found) throw new HttpError(404, "No key with that id.", { code: "key_not_found" });
      if (found.revokedAt) throw new HttpError(400, "That key is revoked.", { code: "key_revoked" });
      target = found;
    }
    const days = clampInt(body.days, 1, 365, 30);
    const name = String(body.name || target.name + " link").slice(0, 60);
    const { plaintext, record } = this.sessions.create({ keyId: target.id, name, days });
    const url = publicBaseUrl(ctx.req) + "/?session=" + encodeURIComponent(plaintext);
    sendJson(ctx.res, 201, {
      object: "ocean.session",
      session: {
        ...record,
        key: { id: target.id, name: target.name, role: normalizeRole(target.role) },
      },
      role: normalizeRole(target.role),
      token: plaintext,
      url,
    });
  }

  async adminSessionRevoke(ctx, params) {
    const record = this.sessions.revoke(params.id);
    if (!record) throw new HttpError(404, "No access link with that id.", { code: "session_not_found" });
    sendJson(ctx.res, 200, { object: "ocean.session", session: record, revoked: true });
  }

  async adminConfig(ctx) {
    sendJson(ctx.res, 200, { object: "ocean.config", config: publicConfig(this.config) });
  }

  async adminConfigPatch(ctx) {
    const body = ctx.body || {};
    const patch = {};
    if (body.defaultModel != null) {
      if (typeof body.defaultModel !== "string" || !body.defaultModel.trim()) {
        throw new HttpError(400, "defaultModel must be a non-empty string.", { param: "defaultModel" });
      }
      patch.defaultModel = body.defaultModel.trim().slice(0, 200);
    }
    if (body.brainModel !== undefined) {
      patch.brainModel = String(body.brainModel == null ? "" : body.brainModel).trim().slice(0, 200) || null;
    }
    if (body.fallbacks != null) {
      if (!Array.isArray(body.fallbacks) || body.fallbacks.some((id) => typeof id !== "string")) {
        throw new HttpError(400, "fallbacks must be an array of model ids.", { param: "fallbacks" });
      }
      patch.fallbacks = body.fallbacks.map((id) => id.trim()).filter(Boolean).slice(0, 8);
    }
    if (body.cache != null) {
      if (typeof body.cache !== "object" || Array.isArray(body.cache)) {
        throw new HttpError(400, "cache must be an object.", { param: "cache" });
      }
      patch.cache = {
        enabled: body.cache.enabled !== false,
        ttlSeconds: clampInt(body.cache.ttlSeconds, 0, 86400, this.config.cache.ttlSeconds),
        maxEntries: clampInt(body.cache.maxEntries, 1, 5000, this.config.cache.maxEntries),
      };
    }
    if (body.media != null) {
      if (typeof body.media !== "object" || Array.isArray(body.media)) {
        throw new HttpError(400, "media must be an object.", { param: "media" });
      }
      patch.media = {
        imageFallback: body.media.imageFallback !== false,
        musicFallback: body.media.musicFallback !== false,
        videoFallback: body.media.videoFallback !== false,
        fallbackToken: body.media.fallbackToken != null
          ? String(body.media.fallbackToken).trim().slice(0, 300) || null
          : (this.config.media?.fallbackToken || null),
      };
    }
    if (body.logPrompts != null) patch.logPrompts = Boolean(body.logPrompts);
    if (body.safety != null) {
      const safety = String(body.safety);
      if (!["default", "BLOCK_NONE", "OFF"].includes(safety)) {
        throw new HttpError(400, "safety must be default, BLOCK_NONE or OFF.", { param: "safety" });
      }
      patch.safety = safety;
    }
    if (body.route != null) {
      if (!["auto", "relay"].includes(body.route)) {
        throw new HttpError(400, "route must be auto or relay.", { param: "route" });
      }
      patch.route = body.route;
    }
    this.config = deepMerge(this.config, patch);
    this.config._secrets = this.config._secrets || {};
    saveConfig(this.config);
    this.providers = createProviders(this.config);
    this.cache = new ResponseCache(this.config.cache);
    sendJson(ctx.res, 200, { object: "ocean.config", config: publicConfig(this.config) });
  }

  async adminProviderUpdate(ctx, params) {
    const id = params.id;
    if (!this.config.providers[id]) throw new HttpError(404, "No provider named " + id, { code: "provider_not_found" });
    const body = ctx.body || {};
    if (Object.prototype.hasOwnProperty.call(body, "apiKey")) {
      setProviderKey(this.config, id, String(body.apiKey || "").trim());
    }
    if (Object.prototype.hasOwnProperty.call(body, "baseUrl")) {
      const value = String(body.baseUrl || "").trim();
      if (value && !/^https?:\/\//.test(value)) {
        throw new HttpError(400, "baseUrl must start with http:// or https://", { param: "baseUrl" });
      }
      this.config.providers[id].baseUrl = value || this.config.providers[id].baseUrl;
    }
    if (Object.prototype.hasOwnProperty.call(body, "enabled")) {
      this.config.providers[id].enabled = Boolean(body.enabled);
    }
    saveConfig(this.config);
    this.providers = createProviders(this.config);
    this.catalogs[id] = [];
    this.catalogAt = 0;
    sendJson(ctx.res, 200, {
      object: "ocean.provider",
      provider: publicProviders(this.config)[id],
    });
  }

  async adminProviderTest(ctx, params) {
    const id = params.id;
    const provider = this.providers[id];
    if (!provider) throw new HttpError(404, "No provider named " + id, { code: "provider_not_found" });
    if (!provider.configured) throw new HttpError(400, "That provider has no key yet.", { code: "provider_not_configured" });
    const started = Date.now();
    try {
      const models = await provider.listModels();
      this.markProvider(id, null);
      sendJson(ctx.res, 200, {
        ok: true,
        provider: id,
        models: models.length,
        latency_ms: Date.now() - started,
      });
    } catch (error) {
      this.markProvider(id, error);
      sendJson(ctx.res, 200, {
        ok: false,
        provider: id,
        latency_ms: Date.now() - started,
        error: error?.message || String(error),
        code: error?.code || "provider_test_failed",
      });
    }
  }

  async adminBrain(ctx) {
    sendJson(ctx.res, 200, { object: "ocean.brain", brain: publicBrain(this.config) });
  }

  async adminBrainUpdate(ctx) {
    const body = ctx.body || {};
    const apiKey = body.apiKey != null ? String(body.apiKey).trim() : null;
    const hasBase = Object.prototype.hasOwnProperty.call(body, "baseUrl");
    const baseUrl = String(body.baseUrl || "").trim().replace(/\/+$/, "");
    const model = body.model != null ? String(body.model).trim() : null;
    if (hasBase && baseUrl && !/^https?:\/\//i.test(baseUrl)) {
      throw new HttpError(400, "baseUrl must start with http:// or https://", { param: "baseUrl" });
    }

    if (hasBase && baseUrl) {
      // A custom OpenAI-compatible brain. Keeping the existing key when the
      // field is left blank is deliberate: it lets the owner change the URL
      // or model without retyping the secret.
      this.config.providers.brain.baseUrl = baseUrl;
      if (apiKey) setProviderKey(this.config, "brain", apiKey);
      else this.config.providers.brain.enabled = brainReady(this.config);
    } else if (hasBase) {
      // Blank base URL means native Gemini. Clearing the custom brain's key
      // too stops a stale key from reappearing if a URL is set later.
      this.config.providers.brain.baseUrl = "";
      setProviderKey(this.config, "brain", "");
      if (apiKey) setProviderKey(this.config, "gemini", apiKey);
    } else if (apiKey) {
      if (brainReady(this.config)) setProviderKey(this.config, "brain", apiKey);
      else setProviderKey(this.config, "gemini", apiKey);
    }

    if (model !== null) this.config.brainModel = model.slice(0, 200) || null;

    saveConfig(this.config);
    this.providers = createProviders(this.config);
    this.catalogs.brain = [];
    sendJson(ctx.res, 200, { object: "ocean.brain", brain: publicBrain(this.config) });
  }

  async adminBrainTest(ctx) {
    const brain = publicBrain(this.config);
    if (!brain.configured) {
      throw new HttpError(400, "No brain key yet. Paste one first.", { code: "brain_not_configured" });
    }
    const provider = this.providers[brain.provider];
    if (!usable(provider)) {
      throw new HttpError(400, "The brain has no key yet.", { code: "brain_not_configured" });
    }
    const started = Date.now();
    try {
      const models = await provider.listModels();
      if (brain.model) {
        const match = models.find((model) => String(model.id || model).includes(brain.model));
        this.catalogs[brain.provider] = models;
        this.markProvider(brain.provider, null);
        sendJson(ctx.res, 200, {
          ok: true,
          provider: brain.provider,
          models: models.length,
          model: brain.model,
          model_found: Boolean(match),
          latency_ms: Date.now() - started,
        });
        return;
      }
      this.markProvider(brain.provider, null);
      sendJson(ctx.res, 200, { ok: true, provider: brain.provider, models: models.length, latency_ms: Date.now() - started });
    } catch (error) {
      this.markProvider(brain.provider, error);
      sendJson(ctx.res, 200, {
        ok: false,
        provider: brain.provider,
        latency_ms: Date.now() - started,
        error: error?.message || String(error),
        code: error?.code || "brain_test_failed",
      });
    }
  }

  async adminRequests(ctx) {
    const limit = clampInt(ctx.url.searchParams.get("limit"), 1, 500, 100);
    const status = ctx.url.searchParams.get("status");
    let entries = this.usage.recentEntries(limit);
    if (status) entries = entries.filter((entry) => String(entry.status) === status);
    sendJson(ctx.res, 200, { object: "list", data: entries });
  }

  async adminUsage(ctx) {
    const days = clampInt(ctx.url.searchParams.get("days"), 1, 90, 14);
    sendJson(ctx.res, 200, {
      object: "ocean.usage.admin",
      days,
      series: this.usage.summary(days),
      totals: this.usage.totals(days),
      model_mix: this.usage.modelMix(days),
      keys: this.keys.list().map((key) => ({
        id: key.id,
        name: key.name,
        role: key.role,
        status: key.status,
        today: this.usage.todayFor(key.id),
      })),
    });
  }

  async adminUsageExport(ctx) {
    const entries = this.usage.exportRaw(5000);
    const body = entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
    ctx.res.writeHead(200, {
      "content-type": "application/x-ndjson; charset=utf-8",
      "content-disposition": 'attachment; filename="ocean-usage-' + new Date().toISOString().slice(0, 10) + '.ndjson"',
      "cache-control": "no-store",
    });
    ctx.res.end(body);
  }

  async adminCacheClear(ctx) {
    this.cache.clear();
    sendJson(ctx.res, 200, { ok: true, cache: this.cache.stats() });
  }

  async adminCatalogRefresh(ctx) {
    await this.refreshCatalogs();
    sendJson(ctx.res, 200, {
      ok: true,
      catalogs: Object.fromEntries(Object.entries(this.catalogs).map(([id, list]) => [id, list.length])),
    });
  }
}

// ---------------- helpers ----------------

function matchPath(pattern, pathname) {
  const patternParts = pattern.split("/").filter(Boolean);
  const pathParts = pathname.split("/").filter(Boolean);
  if (patternParts.length !== pathParts.length) return null;
  const params = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const part = patternParts[i];
    if (part.startsWith(":")) {
      params[part.slice(1)] = decodeURIComponent(pathParts[i]);
    } else if (part !== pathParts[i]) {
      return null;
    }
  }
  return params;
}

async function readRaw(req, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw new HttpError(413, "The body is larger than " + Math.round(limit / 1024 / 1024) + " MB.", { code: "body_too_large" });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const type = String(req.headers["content-type"] || "");
  if (!type.includes("application/json")) {
    throw new HttpError(415, "Send a JSON body with content-type: application/json.", {
      type: "invalid_request_error",
      code: "unsupported_media_type",
    });
  }
  const raw = await readRaw(req, MAX_BODY_BYTES);
  if (!raw.length) return {};
  try {
    const parsed = JSON.parse(raw.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed;
  } catch {
    throw new HttpError(400, "The body is not valid JSON.", { code: "invalid_json" });
  }
}

function webSourceList(research, max = 6) {
  const seen = new Set();
  const links = [];
  const add = (item) => {
    const url = String(item?.url || "").trim();
    if (!url || seen.has(url) || !/^https?:\/\//i.test(url)) return;
    seen.add(url);
    links.push({ title: String(item.title || url).slice(0, 160), url, snippet: String(item.snippet || "").slice(0, 240) });
  };
  for (const item of research?.search?.results || []) add(item);
  for (const page of research?.pages || []) add({ title: page.title, url: page.url, snippet: page.description || "" });
  return links.slice(0, max);
}

function lastUserMessageText(messages, max = 4000) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user") continue;
    if (typeof message.content === "string" && message.content.trim()) return message.content.slice(0, max);
    if (Array.isArray(message.content)) {
      const text = message.content
        .map((part) => (typeof part === "string" ? part : part?.type === "text" ? part.text : ""))
        .join(" ")
        .trim();
      if (text) return text.slice(0, max);
    }
  }
  return "";
}

function lastUserText(messages) {
  return lastUserMessageText(messages, 500);
}

function validateChatBody(body) {
  if (!body || typeof body !== "object") throw new HttpError(400, "A JSON body is required.", { code: "missing_body" });
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new HttpError(400, "messages must be a non-empty array.", { code: "missing_messages", param: "messages" });
  }
  if (body.messages.length > 200) {
    throw new HttpError(400, "At most 200 messages per request.", { code: "too_many_messages", param: "messages" });
  }
  for (const message of body.messages) {
    if (!message || typeof message !== "object" || typeof message.role !== "string") {
      throw new HttpError(400, "Each message needs a role.", { code: "invalid_message", param: "messages" });
    }
    if (message.content == null && !message.tool_calls) {
      throw new HttpError(400, "A message has no content.", { code: "invalid_message", param: "messages" });
    }
  }
  if (body.model != null && typeof body.model !== "string") {
    throw new HttpError(400, "model must be a string.", { code: "invalid_model", param: "model" });
  }
  if (body.temperature != null) {
    const value = Number(body.temperature);
    if (!Number.isFinite(value) || value < 0 || value > 2) {
      throw new HttpError(400, "temperature must be between 0 and 2.", { code: "invalid_temperature", param: "temperature" });
    }
  }
  if (body.top_p != null) {
    const value = Number(body.top_p);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new HttpError(400, "top_p must be between 0 and 1.", { code: "invalid_top_p", param: "top_p" });
    }
  }
  const maxTokens = body.max_tokens ?? body.max_completion_tokens;
  if (maxTokens != null) {
    const value = Number(maxTokens);
    if (!Number.isInteger(value) || value < 1 || value > 1000000) {
      throw new HttpError(400, "max_tokens must be an integer between 1 and 1,000,000.", { code: "invalid_max_tokens", param: "max_tokens" });
    }
  }
  if (body.tools != null && !Array.isArray(body.tools)) {
    throw new HttpError(400, "tools must be an array.", { code: "invalid_tools", param: "tools" });
  }
  if (Array.isArray(body.tools) && body.tools.length > 128) {
    throw new HttpError(400, "At most 128 tools per request.", { code: "too_many_tools", param: "tools" });
  }
  if (body.n != null) {
    const value = Number(body.n);
    if (!Number.isInteger(value) || value < 1 || value > 8) {
      throw new HttpError(400, "n must be an integer between 1 and 8.", { code: "invalid_n", param: "n" });
    }
  }
}

function stripInternal(body) {
  const clean = { ...body };
  delete clean.ocean;
  delete clean.fallbacks;
  delete clean.cache;
  delete clean.thinking_budget;
  delete clean.include_thoughts;
  delete clean.intellect;
  delete clean.intelligence;
  delete clean.mode;
  delete clean.web;
  delete clean.music;
  return clean;
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  return {
    prompt_tokens: number(usage.prompt_tokens),
    completion_tokens: number(usage.completion_tokens),
    total_tokens: number(usage.total_tokens) || number(usage.prompt_tokens) + number(usage.completion_tokens),
    completion_tokens_details: usage.completion_tokens_details || undefined,
    prompt_tokens_details: usage.prompt_tokens_details || undefined,
  };
}

function costFor(config, upstream, usage, provider) {
  const price = pricingFor(config, upstream);
  if (!price) return { costUsd: 0, listCostUsd: 0, priced: false };
  const prompt = number(usage?.prompt_tokens);
  const cached = number(usage?.prompt_tokens_details?.cached_tokens);
  const completion = number(usage?.completion_tokens);
  const inputRate = number(price.input);
  const cachedRate = price.cache != null ? number(price.cache) : inputRate;
  const outputRate = number(price.output);
  const list = (Math.max(0, prompt - cached) * inputRate + cached * cachedRate + completion * outputRate) / 1e6;
  return {
    costUsd: provider === "gemini" ? round6(list) : 0,
    listCostUsd: round6(list),
    priced: true,
  };
}

function coerceJsonContent(response, body) {
  const format = body?.response_format;
  if (!format || (format.type !== "json_object" && format.type !== "json_schema")) return;
  const message = response?.choices?.[0]?.message;
  if (!message || typeof message.content !== "string" || !message.content.trim()) return;
  const raw = message.content.trim();
  let candidate = raw;
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  if (fenced) {
    candidate = fenced[1].trim();
  } else {
    const objectStart = raw.indexOf("{");
    const objectEnd = raw.lastIndexOf("}");
    const arrayStart = raw.indexOf("[");
    const arrayEnd = raw.lastIndexOf("]");
    if (objectStart !== -1 && objectEnd > objectStart) candidate = raw.slice(objectStart, objectEnd + 1);
    else if (arrayStart !== -1 && arrayEnd > arrayStart) candidate = raw.slice(arrayStart, arrayEnd + 1);
  }
  try {
    JSON.parse(candidate);
    if (candidate !== message.content) {
      message.content = candidate;
      response.ocean = { ...(response.ocean || {}), json_repaired: true };
    }
  } catch {}
}

function extractText(response) {
  const content = response?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("");
  }
  return "";
}

function extractReasoning(response) {
  const message = response?.choices?.[0]?.message || {};
  const value = message.reasoning_content || message.reasoning || "";
  return typeof value === "string" ? value.trim() : "";
}

function previewMessages(messages) {
  if (!Array.isArray(messages)) return null;
  return messages
    .slice(-6)
    .map((message) => {
      let text = "";
      if (typeof message.content === "string") text = message.content;
      else if (Array.isArray(message.content)) {
        text = message.content.map((part) => (part?.type === "text" || part?.text ? String(part.text || "") : "[media]")).join(" ");
      }
      return String(message.role || "?") + ": " + text.slice(0, 300);
    })
    .join("\n")
    .slice(0, 1500);
}

function attempt(model, provider, error, started) {
  return {
    model,
    provider,
    status: error?.status || 500,
    code: error?.code || "error",
    ms: Date.now() - started,
  };
}

function isRetryable(error) {
  if (error instanceof HttpError) return false;
  return error instanceof UpstreamError || Boolean(error?.retryable);
}

function withAttempts(error, attempts) {
  const status = error?.status || 502;
  const wrapped = new HttpError(status, error?.message || "All upstream attempts failed.", {
    type: error?.type || "upstream_error",
    code: error?.code || "all_attempts_failed",
  });
  wrapped.attempts = attempts;
  if (error?.retryAfterS) wrapped.retryAfterS = error.retryAfterS;
  return wrapped;
}

const ATTEMPT_TIMEOUTS = { instant: 15000, standard: 30000, deep: 60000, max: 60000 };
const FAST_LANE = /(flash-lite|flash-preview)/i;

// Instant-lane alias requests try a flash-lite model before the heavier Gemini
// 4 tiers, which can sit for 15 seconds on a busy free tier. A relay or custom
// brain candidate keeps its lead; only Gemini models are reordered.
function preferFastPlan(plan) {
  const isGeminiOnly = (candidate) => candidate.providers.every((id) => id === "gemini");
  const fast = plan.filter((candidate) => FAST_LANE.test(candidate.model) && isGeminiOnly(candidate));
  if (!fast.length || fast.length === plan.length) return plan;
  const head = plan.filter((candidate) => !isGeminiOnly(candidate));
  const rest = plan.filter((candidate) => isGeminiOnly(candidate) && !FAST_LANE.test(candidate.model));
  return [...head, ...fast, ...rest];
}

// One slow or hanging free-tier model must not spend the whole request. Each
// upstream attempt gets its own budget; when it runs out the next model in the
// chain is tried. config.attemptTimeoutMs (or OCEAN_ATTEMPT_TIMEOUT_MS) wins.
function attemptTimeoutFor(config, mode = "standard") {
  const override = Number(config?.attemptTimeoutMs);
  if (Number.isFinite(override) && override > 0) {
    return Math.max(2000, Math.min(override, Number(config.requestTimeoutMs) || 180000));
  }
  return ATTEMPT_TIMEOUTS[mode] || ATTEMPT_TIMEOUTS.standard;
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new UpstreamError(message, { status: 504, code: "upstream_timeout", retryable: true }));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function estimateRequestTokens(body) {
  let total = 0;
  for (const message of body?.messages || []) {
    if (typeof message.content === "string") total += estimateTokens(message.content);
    else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part?.text) total += estimateTokens(part.text);
        else total += 50;
      }
    }
    if (message.tool_calls) total += estimateTokens(JSON.stringify(message.tool_calls));
  }
  if (body?.tools) total += estimateTokens(JSON.stringify(body.tools));
  return total;
}


function mediaHttpError(error) {
  if (error instanceof HttpError) return error;
  const wrapped = new HttpError(error?.status || 502, error?.message || "The generation failed.", {
    type: error?.type || "upstream_error",
    code: error?.code || "media_generation_failed",
  });
  if (error?.retryAfterS) wrapped.retryAfterS = error.retryAfterS;
  return wrapped;
}

function normalizeVoice(value) {
  const name = String(value || "Kore").trim();
  const found = VOICES.find((voice) => voice.toLowerCase() === name.toLowerCase());
  if (found) return found;
  const mapped = {
    alloy: "Kore", echo: "Puck", fable: "Charon", onyx: "Fenrir", nova: "Aoede", shimmer: "Leda",
    coral: "Aoede", sage: "Leda", verse: "Puck", ash: "Charon", ballad: "Aoede", marin: "Kore", cedar: "Fenrir",
  };
  return mapped[name.toLowerCase()] || "Kore";
}

function openaiVoice(value) {
  const name = String(value || "").toLowerCase();
  const known = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"];
  if (known.includes(name)) return name;
  return "alloy";
}

function sizeForAspect(aspect) {
  if (aspect === "16:9" || aspect === "3:2" || aspect === "4:3" || aspect === "5:4" || aspect === "21:9") return "1536x1024";
  if (aspect === "9:16" || aspect === "2:3" || aspect === "3:4" || aspect === "4:5") return "1024x1536";
  return "1024x1024";
}

function titleFromPrompt(prompt) {
  const clean = String(prompt || "")
    .replace(/^\s*(make|create|write|generate|build|draw|produce)\s+(me\s+)?(a|an|the)?\s*/i, "")
    .replace(/[\\/:*?"<>|\n\r]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cut = clean.slice(0, 52).replace(/[.,;:\s]+$/, "");
  return cut || "Ocean file";
}

function stripFences(text) {
  let raw = String(text || "").trim();
  const fence = String.fromCharCode(96, 96, 96);
  if (raw.startsWith(fence)) {
    raw = raw.slice(3).replace(/^[a-zA-Z0-9_-]*[ \t]*\r?\n/, "");
    if (raw.endsWith(fence)) raw = raw.slice(0, -3);
  }
  return raw.trim();
}

function parseJsonLoose(text) {
  const raw = stripFences(text);
  const candidates = [raw];
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start !== -1 && end > start) candidates.push(raw.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {}
  }
  return null;
}

function parseCsvLoose(text) {
  const raw = stripFences(text).trim();
  if (!raw) return [];
  return raw.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const cells = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if (quoted) {
        if (char === '"' && line[i + 1] === '"') { cell += '"'; i += 1; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === ",") { cells.push(cell); cell = ""; }
      else cell += char;
    }
    cells.push(cell);
    return cells;
  });
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

// Every public address Ocean hands out. Two rules:
// - requestBaseUrl() is the origin the caller actually reached, so signed media
//   links, downloads and audio players work on Render, a tunnel or a custom
//   domain alike (a root-only domain forward does not carry /public/media).
// - canonicalBaseUrl() is the production domain, used for OpenAPI servers and
//   any link meant to advertise the brand.
const CANONICAL_BASE_URL = "https://oceangm.shop";

function requestHost(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim() || "http";
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return host ? proto + "://" + host : "";
}

function publicBaseUrl(req) {
  const origin = requestHost(req);
  if (origin) return origin;
  const configured = String(process.env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
  return configured || CANONICAL_BASE_URL;
}

function canonicalBaseUrl(req) {
  const origin = requestHost(req);
  if (origin && /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i.test(new URL(origin).host)) return origin;
  const configured = String(process.env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  return CANONICAL_BASE_URL;
}

