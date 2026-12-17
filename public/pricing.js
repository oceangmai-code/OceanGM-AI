const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

let plans = null;
let toastTimer = null;

function toast(message) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 3400);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character]));
}

function numberLabel(value) {
  const n = Number(value) || 0;
  if (n >= 1000000) return (n / 1000000) + "M";
  if (n >= 1000) return (n / 1000) + "K";
  return String(n);
}

async function loadPlans() {
  try {
    const response = await fetch("/v1/plans");
    if (!response.ok) return;
    plans = await response.json();
  } catch {
    return;
  }
  for (const plan of plans.plans || []) {
    const card = document.querySelector(`.price-card[data-plan="${plan.id}"]`);
    if (!card) continue;
    const amount = $(".price-amount", card);
    if (amount) amount.innerHTML = "$" + escapeHtml(plan.price) + " <small>/ month</small>";
    const name = $(".price-name", card);
    if (name && plan.recommended && !$(".badge", name)) {
      name.insertAdjacentHTML("beforeend", ' <span class="badge neutral">Most popular</span>');
    }
    const tagline = $(".price-tagline", card);
    if (tagline) tagline.textContent = plan.tagline;
    const features = $(".price-features", card);
    if (features && Array.isArray(plan.features)) {
      features.innerHTML = plan.features.map((feature) => "<li>" + escapeHtml(feature) + "</li>").join("");
    }
    const limits = $(".price-limits", card);
    if (limits && plan.limits) {
      limits.textContent = numberLabel(plan.limits.rpm) + " req/min · " + numberLabel(plan.limits.dailyRequests) + " req/day · " + numberLabel(plan.limits.dailyTokens) + " tokens/day";
    }
    const button = $("[data-choose]", card);
    if (button) {
      const ready = plan.id !== "free" && plan.checkout_ready;
      button.textContent = plan.id === "free" ? "Start free" : ready ? "Subscribe to " + plan.name : "Get " + plan.name + " at launch";
    }
  }
  if (plans.checkout_configured) {
    const copy = $("#waitlist-copy");
    if (copy) copy.textContent = "Checkout is open for paid plans. Leave your email for the free plan or if you would rather be contacted at launch.";
  }
}

function choosePlan(planId) {
  if (planId === "free") {
    window.location.href = "/";
    return;
  }
  const planSelect = $("#waitlist-plan");
  if (planSelect) planSelect.value = planId;
  startCheckout(planId);
}

async function startCheckout(planId) {
  const email = $("#waitlist-email")?.value.trim() || "";
  try {
    const response = await fetch("/v1/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: planId, email }),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload.url) {
      window.location.href = payload.url;
      return;
    }
    if (response.ok && payload.configured === false) {
      toast("Billing opens soon. Join the waitlist and you will be first in line.");
      $("#waitlist")?.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => $("#waitlist-email")?.focus({ preventScroll: true }), 350);
      return;
    }
    throw new Error(payload?.error?.message || "Checkout is not available yet.");
  } catch (error) {
    toast(error.message || "Checkout is not available yet.");
    $("#waitlist")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

async function joinWaitlist(event) {
  event.preventDefault();
  const email = $("#waitlist-email")?.value.trim() || "";
  const plan = $("#waitlist-plan")?.value || "plus";
  const status = $("#waitlist-status");
  const button = $("#waitlist-submit");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    if (status) status.textContent = "Enter a valid email address.";
    $("#waitlist-email")?.focus();
    return;
  }
  if (button) button.disabled = true;
  try {
    const response = await fetch("/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, plan, source: "pricing" }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error?.message || "Could not save that email.");
    if (status) status.textContent = payload.duplicate ? "You are already on the list for " + plan + "." : "You are on the list for " + plan + ". Keep an eye on your inbox.";
    if (button) button.textContent = "On the list";
    toast(payload.duplicate ? "Already on the list" : "Added to the waitlist");
  } catch (error) {
    if (status) status.textContent = error.message || "Could not save that email.";
    if (button) button.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $$("[data-choose]").forEach((button) => button.addEventListener("click", () => choosePlan(button.dataset.choose)));
  $("#waitlist-form")?.addEventListener("submit", joinWaitlist);
  loadPlans();
});
