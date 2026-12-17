import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Subscription scaffolding for Ocean's launch.
 *
 * Plans describe what an Ocean key is entitled to (rate, daily caps and which
 * models it may call). A key created with a plan inherits those limits. Billing
 * itself stays off until STRIPE_SECRET_KEY plus a price id are set, so the
 * pricing page and the waitlist work today and checkout turns on without a
 * code change.
 */

export const PLAN_IDS = ["free", "plus", "pro"];

export const PLANS = {
  free: {
    id: "free",
    name: "Free",
    price: 0,
    tagline: "Try Ocean on the fast lane.",
    limits: { rpm: 20, dailyRequests: 50, dailyTokens: 100000 },
    models: ["ocean-hydrogen", "ocean-flash"],
    features: [
      "Gemini 4 Hydrogen and Flash",
      "Chat with files and vision",
      "One personal API key",
      "Community support",
    ],
  },
  plus: {
    id: "plus",
    name: "Plus",
    price: 9,
    priceEnv: "OCEAN_PRICE_PLUS",
    tagline: "Everyday Ocean, every model you need.",
    limits: { rpm: 120, dailyRequests: 500, dailyTokens: 2000000 },
    models: ["ocean", "ocean-pro", "ocean-neon", "ocean-hydrogen", "ocean-flash", "ocean-fast"],
    features: [
      "Every Ocean chat model",
      "Images, voice, music and files",
      "Talk, Muse and Studio",
      "Priority routing",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    price: 29,
    priceEnv: "OCEAN_PRICE_PRO",
    tagline: "Maximum reasoning for serious work.",
    limits: { rpm: 240, dailyRequests: 2500, dailyTokens: 10000000 },
    models: ["*"],
    features: [
      "Everything in Plus",
      "Ocean Ultra and Deep reasoning",
      "8K images and video jobs",
      "Live web and the code agent",
      "Early features first",
    ],
  },
};

export function normalizePlan(value) {
  const id = String(value || "").trim().toLowerCase();
  return PLAN_IDS.includes(id) ? id : null;
}

export function planLimits(planId) {
  const plan = PLANS[normalizePlan(planId)];
  if (!plan) return null;
  const models = plan.models.includes("*") ? null : plan.models.slice();
  return {
    rpm: plan.limits.rpm,
    dailyRequests: plan.limits.dailyRequests,
    dailyTokens: plan.limits.dailyTokens,
    allowedModels: models,
  };
}

export function planPrice(plan) {
  if (!plan) return 0;
  const override = plan.priceEnv ? Number(process.env[plan.priceEnv]) : NaN;
  return Number.isFinite(override) && override > 0 ? override : plan.price;
}

export function publicPlans() {
  return {
    currency: "USD",
    billing: "monthly",
    checkout_configured: Boolean(process.env.STRIPE_SECRET_KEY),
    plans: PLAN_IDS.map((id) => {
      const plan = PLANS[id];
      return {
        id: plan.id,
        name: plan.name,
        tagline: plan.tagline,
        price: planPrice(plan),
        currency: "USD",
        period: "month",
        limits: plan.limits,
        models: plan.models,
        features: plan.features,
        recommended: id === "plus",
        checkout_ready: Boolean(process.env.STRIPE_SECRET_KEY) && (id === "free" || Boolean(process.env[plan.priceEnv])),
      };
    }),
  };
}

export function checkoutPriceId(planId) {
  const plan = PLANS[normalizePlan(planId)];
  return plan?.priceEnv ? process.env[plan.priceEnv] || "" : "";
}

export async function createCheckoutSession({ plan: planId, email = "", origin = "" } = {}) {
  const id = normalizePlan(planId);
  const plan = PLANS[id];
  const secret = process.env.STRIPE_SECRET_KEY || "";
  const price = checkoutPriceId(id);
  if (!plan || !secret || !price) return { configured: false, plan: id || null };
  const base = (origin || process.env.PUBLIC_BASE_URL || "https://oceangm.shop").replace(/\/+$/, "");
  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("line_items[0][price]", price);
  form.set("line_items[0][quantity]", "1");
  form.set("success_url", base + "/?welcome=1");
  form.set("cancel_url", base + "/pricing?canceled=1");
  form.set("allow_promotion_codes", "true");
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) form.set("customer_email", email);
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      authorization: "Bearer " + secret,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.url) {
    throw new Error(payload?.error?.message || "Stripe checkout could not be created (HTTP " + response.status + ").");
  }
  return { configured: true, plan: id, url: payload.url, id: payload.id || null };
}

/** Emails left on the pricing page before billing opens. */
export class WaitlistStore {
  constructor(file) {
    this.file = file;
    this.entries = [];
  }

  async init() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    try {
      const raw = fs.readFileSync(this.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const entry = JSON.parse(line);
          if (entry?.email) this.entries.push(entry);
        } catch {}
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  join({ email, plan = "plus", source = "pricing" } = {}) {
    const clean = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) || clean.length > 254) {
      throw new Error("Enter a valid email address.");
    }
    const wanted = normalizePlan(plan) || "plus";
    const existing = this.entries.find((entry) => entry.email === clean);
    if (existing) return { entry: existing, duplicate: true };
    const entry = {
      id: "wl_" + crypto.randomBytes(4).toString("hex"),
      email: clean,
      plan: wanted,
      source: String(source || "pricing").slice(0, 40),
      ts: new Date().toISOString(),
    };
    this.entries.push(entry);
    fs.appendFileSync(this.file, JSON.stringify(entry) + "\n", { mode: 0o600 });
    return { entry, duplicate: false };
  }

  list() {
    return this.entries.map((entry) => ({ ...entry }));
  }

  count() {
    return this.entries.length;
  }
}
