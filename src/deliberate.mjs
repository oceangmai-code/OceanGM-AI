/**
 * The multi-pass engine. app.mjs supplies a run() callback that knows how to
 * reach a provider; this module decides what to ask it and in what order.
 */

import {
  cleanReply,
  CRITIQUE_INSTRUCTIONS,
  judgeInstructions,
  parseCritique,
  parseJudge,
  PLAN_INSTRUCTIONS,
  reviseInstructions,
  synthesisInstructions,
  VERIFY_INSTRUCTIONS,
} from "./intellect.mjs";

function textOf(response) {
  const content = response && response.choices && response.choices[0] && response.choices[0].message
    ? response.choices[0].message.content
    : "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === "string" ? part : part && part.text ? part.text : "")).join("");
  }
  return "";
}

function emptyUsage() {
  return {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    completion_tokens_details: { reasoning_tokens: 0 },
  };
}

function addUsage(total, usage) {
  if (!usage || typeof usage !== "object") return;
  total.prompt_tokens += Number(usage.prompt_tokens) || 0;
  total.completion_tokens += Number(usage.completion_tokens) || 0;
  total.total_tokens += Number(usage.total_tokens) || 0;
  total.completion_tokens_details.reasoning_tokens += Number(usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens) || 0;
}

function internalNote(text) {
  return "[internal note, not a user request]\n" + text;
}

function isUsefulRevision(text, draft) {
  if (!text || text.length < 2) return false;
  if (/\b(no draft|nothing to rewrite|no original request|paste the draft|did not receive|didn't receive|no answer text|nothing to revise|no text to revise)\b/i.test(text)) return false;
  if (draft && draft.length <= 4 && !text.includes(draft.trim())) return false;
  return true;
}

function withSystemNote(messages, note) {
  if (!note) return messages;
  const system = [];
  const rest = [];
  for (const message of messages) {
    if (message && (message.role === "system" || message.role === "developer")) system.push(message);
    else rest.push(message);
  }
  return [...system, { role: "system", content: note }, ...rest];
}

const ANGLES = [
  {
    label: "A",
    note: "Answer the request directly. Prioritise correctness and completeness over speed.",
  },
  {
    label: "B",
    note: "Answer from first principles. Question the obvious answer, consider edge cases and alternative interpretations, then give the correct answer.",
  },
  {
    label: "C",
    note: "Act as a domain expert reviewing a colleague's work. Find the flaw in the obvious approach, then give the answer that survives scrutiny.",
  },
];

export async function deliberate({
  run,
  body,
  mode,
  planTarget,
  primaryTarget,
  criticTarget,
  maxRounds = 1,
  score = 0,
  onStep = null,
  deadlineMs = 90000,
}) {
  const base = Array.isArray(body.messages) ? body.messages : [];
  const started = Date.now();
  const deadline = started + Math.max(5000, Number(deadlineMs) || 90000);
  const steps = [];
  const usage = emptyUsage();

  async function step(name, target, messages, options = {}) {
    const at = Date.now();
    const { meta, ...overrides } = options;
    const left = deadline - at;
    if (left <= 1500) {
      const error = new Error("Deliberation deadline reached before " + name);
      error.code = "deliberation_deadline";
      steps.push({ name, skipped: true, ms: 0, error: error.message });
      throw error;
    }
    let timer = null;
    try {
      const result = await Promise.race([
        run(target, messages, overrides),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = new Error("Deliberation deadline reached during " + name);
            error.code = "deliberation_deadline";
            reject(error);
          }, left);
        }),
      ]);
      addUsage(usage, result.response && result.response.usage);
      const entry = {
        name,
        model: result.upstream || (target && target.model) || null,
        provider: result.provider || null,
        ms: Date.now() - at,
        tokens: (result.response && result.response.usage && result.response.usage.total_tokens) || 0,
        ...(meta || {}),
      };
      steps.push(entry);
      if (typeof onStep === "function") {
        try { onStep(entry); } catch {}
      }
      return result;
    } catch (error) {
      steps.push({
        name,
        model: (target && target.model) || null,
        ms: Date.now() - at,
        error: String((error && error.message) || error).slice(0, 240),
      });
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // 1. Plan. A failed planner is not fatal; the draft can stand on its own.
  let planText = "";
  try {
    const planned = await step("plan", planTarget || primaryTarget, [
      ...base,
      { role: "user", content: PLAN_INSTRUCTIONS },
    ], { reasoning_effort: "low", temperature: 0.2, max_tokens: 800, meta: { phase: "plan" } });
    planText = textOf(planned.response).trim().slice(0, 6000);
  } catch {}

  // 2. Draft. Deep mode writes one; max mode writes three from different angles.
  const planNote = planText
    ? internalNote("A planner produced this approach for the answer. Follow it if it is sound; deviate if you find a flaw.\n\n" + planText)
    : "";

  let drafts = [];
  if (mode === "max") {
    const angles = Number(score) >= 7 ? ANGLES : ANGLES.slice(0, 2);
    const settled = await Promise.allSettled(angles.map((angle) => step(
      "draft_" + angle.label,
      primaryTarget,
      withSystemNote(base, [planNote, internalNote(angle.note)].filter(Boolean).join("\n\n")),
      { reasoning_effort: "high", temperature: 0.7, max_tokens: body.max_tokens || 2400, meta: { angle: angle.label } }
    )));
    drafts = settled
      .map((result, index) => result.status === "fulfilled"
        ? { label: angles[index].label, text: textOf(result.value.response).trim() }
        : null)
      .filter((draft) => draft && draft.text.length > 0);
    if (!drafts.length) {
      const error = settled.find((result) => result.status === "rejected");
      throw (error && error.reason) || new Error("Every draft failed.");
    }
  } else {
    const drafted = await step("draft", primaryTarget, withSystemNote(base, planNote), {
      reasoning_effort: "high",
      temperature: body.temperature == null ? 0.7 : body.temperature,
      max_tokens: body.max_tokens || 2400,
      meta: { phase: "draft" },
    });
    const text = textOf(drafted.response).trim();
    if (!text) throw new Error("The upstream returned an empty draft.");
    drafts = [{ label: "A", text }];
  }

  let answer = drafts[0].text;
  let revised = false;
  let critiqueRan = false;
  const critiqueReports = [];

  // 3. Judge and synthesis, only when there is more than one draft.
  if (drafts.length > 1) {
    let verdict = { best: "merge", reason: "No judge was available.", keep: [], drop: [], instructions: "" };
    try {
      const judged = await step("judge", criticTarget, [
        ...base,
        { role: "user", content: judgeInstructions(drafts) },
      ], { reasoning_effort: "low", temperature: 0, max_tokens: 900, meta: { phase: "judge" } });
      verdict = parseJudge(textOf(judged.response), drafts.map((draft) => draft.label));
    } catch {}
    const chosen = drafts.find((draft) => draft.label === verdict.best);
    const needsWriter = verdict.best === "merge" || !chosen || verdict.keep.length > 0 || verdict.drop.length > 0 || Boolean(verdict.instructions);
    if (!needsWriter && chosen) {
      answer = chosen.text;
      steps.push({ name: "synthesize", skipped: true, reason: "the judge picked a complete draft" });
    } else {
      try {
        const synthesized = await step("synthesize", primaryTarget, [
          ...base,
          { role: "user", content: synthesisInstructions(drafts, verdict) },
        ], { reasoning_effort: "medium", temperature: 0.3, max_tokens: body.max_tokens || 2400, meta: { phase: "synthesize" } });
        const text = textOf(synthesized.response).trim();
        if (text) answer = text;
      } catch {
        answer = chosen ? chosen.text : drafts[0].text;
      }
    }
  }

  // 4. Critique and revise. Deep mode gets one round; max mode gets maxRounds.
  const rounds = mode === "max" ? Math.max(1, Math.min(3, Number(maxRounds) || 2)) : 1;
  for (let round = 1; round <= rounds; round += 1) {
    let critique;
    try {
      const reviewed = await step("critique" + (round > 1 ? "_" + round : ""), criticTarget, [
        ...base,
        { role: "assistant", content: answer },
        { role: "user", content: CRITIQUE_INSTRUCTIONS },
      ], { reasoning_effort: "low", temperature: 0, max_tokens: 700, meta: { round } });
      critique = parseCritique(textOf(reviewed.response));
      critiqueReports.push({ round, ...critique });
      critiqueRan = true;
    } catch (error) {
      steps.push({ name: "critique" + (round > 1 ? "_" + round : ""), skipped: true, error: String(error.message || error).slice(0, 200) });
      break;
    }
    steps[steps.length - 1].verdict = critique.verdict;
    steps[steps.length - 1].issues = critique.issues.length;
    if (critique.pass) break;
    try {
      const fixed = await step("revise" + (round > 1 ? "_" + round : ""), primaryTarget, [
        ...base,
        { role: "assistant", content: answer },
        { role: "user", content: reviseInstructions(critique) },
      ], { reasoning_effort: "medium", temperature: 0.4, max_tokens: body.max_tokens || 2400, meta: { round } });
      const text = textOf(fixed.response).trim();
      if (isUsefulRevision(text, answer)) {
        answer = text;
        revised = true;
      } else if (text) {
        steps[steps.length - 1].keptDraft = true;
      }
    } catch (error) {
      steps.push({ name: "revise" + (round > 1 ? "_" + round : ""), skipped: true, error: String(error.message || error).slice(0, 200) });
      break;
    }
  }

  // 5. Final verification. Only when the reviewer never ran; otherwise the
  // critique above already checked the answer that will be sent.
  if (mode === "max" && !critiqueRan) {
    try {
      const checked = await step("verify", criticTarget, [
        ...base,
        { role: "assistant", content: answer },
        { role: "user", content: VERIFY_INSTRUCTIONS },
      ], { reasoning_effort: "high", temperature: 0, max_tokens: 900, meta: { phase: "verify" } });
      const verdict = parseCritique(textOf(checked.response));
      steps[steps.length - 1].verdict = verdict.verdict;
      if (!verdict.pass) {
        const fixed = await step("verify_revise", primaryTarget, [
          ...base,
          { role: "assistant", content: answer },
          { role: "user", content: reviseInstructions(verdict) },
        ], { reasoning_effort: "high", temperature: 0.4, max_tokens: body.max_tokens || 2400, meta: { phase: "verify_revise" } });
        const text = textOf(fixed.response).trim();
        if (isUsefulRevision(text, answer)) {
          answer = text;
          revised = true;
        } else if (text) {
          steps[steps.length - 1].keptDraft = true;
        }
      }
    } catch (error) {
      steps.push({ name: "verify", skipped: true, error: String(error.message || error).slice(0, 200) });
    }
  }

  return {
    content: cleanReply(answer),
    usage,
    steps,
    drafts: drafts.length,
    revised,
    elapsedMs: Date.now() - started,
    trace: {
      plan: planText.slice(0, 600),
      drafts: drafts.map((draft) => ({ label: draft.label, text: draft.text.slice(0, 600) })),
      critiques: critiqueReports,
      answer: answer.slice(0, 600),
    },
  };
}
