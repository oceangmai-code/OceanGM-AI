import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { ROOT, resolveAlias } from "./config.mjs";
import { fetchWebPage, webSearch } from "./web.mjs";

/**
 * OCEAN Agent: the part that does the work instead of describing it.
 *
 * A model call is given real tools (search, read a page, write a file, run
 * code, inspect the workspace) and loops until it has an answer. Code runs in
 * a per-session directory under data/agents with a timeout and an output cap.
 */

const AGENT_ROOT = path.join(ROOT, "data", "agents");
const MAX_STEPS = 10;
const MAX_OUTPUT = 24000;
const MAX_FILE_BYTES = 256 * 1024;
const RUN_TIMEOUT_MS = 20000;

export const AGENT_SYSTEM = [
  "You are OCEAN Agent, the hands-on half of OCEAN. You can search the live web, read pages, write files and run code.",
  "Work in steps. When a task needs a fact you do not have, search or read the page instead of guessing. When it needs a calculation, a file or a program, write it and run it, then read the output and fix what failed.",
  "Never claim you ran something you did not run. Report the real exit code and the real output.",
  "Code you write must run as given: real documented endpoints (never a placeholder host like api.searchprovider.com), a timeout on every network call, explicit handling of non-2xx responses and invalid JSON, and a clear error instead of an empty success.",
  "Keep the final answer short and concrete: what you did, what you found, where the file is. Put the working detail in the steps, not the summary.",
  "Today is " + new Date().toISOString().slice(0, 10) + ". You are running on the owner's own server. Use the workspace for every file you create; never write outside it.",
].join("\n");

export const AGENT_TOOLS = [
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Search the live web. Returns ranked titles, URLs and snippets. Use it for anything current, factual or outside your training data.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "The search query." }, limit: { type: "integer", minimum: 1, maximum: 10 } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description: "Read one public web page as plain text, with its title and links. Use it after a search, or when the user gives a URL.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "An absolute http or https URL." } },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a text file in the agent workspace. Parent folders are created automatically.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "A relative path inside the workspace, such as notes.md or src/app.js." }, content: { type: "string" } },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a text file from the agent workspace. Returns its contents, or an error if it does not exist.",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    },
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List every file in the agent workspace with its size, newest first.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "run_code",
      description: "Run a program in the workspace and return its exit code, stdout and stderr. Node, Python 3 or Bash. Use it to compute, test, parse, build or verify something. The timeout is 20 seconds.",
      parameters: {
        type: "object",
        properties: {
          language: { type: "string", enum: ["node", "python", "bash"] },
          code: { type: "string", description: "The complete program. It runs from the workspace directory." },
        },
        required: ["language", "code"],
      },
    },
  },
];

function workspaceId(value) {
  const clean = String(value || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
  return clean || "ws_" + crypto.randomBytes(5).toString("hex");
}

function inside(base, relative) {
  const target = path.resolve(base, String(relative || "."));
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error("That path leaves the workspace. Use a relative path inside it.");
  }
  return target;
}

async function listWorkspace(base) {
  const out = [];
  async function walk(dir, prefix) {
    if (out.length >= 300) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      const rel = prefix ? prefix + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else {
        const stat = await fsp.stat(full).catch(() => null);
        out.push({ path: rel, bytes: stat?.size || 0, modified: stat?.mtime?.toISOString() || null });
      }
      if (out.length >= 300) return;
    }
  }
  await walk(base, "");
  return out.sort((a, b) => String(b.modified).localeCompare(String(a.modified))).slice(0, 200);
}

function runProcess(command, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", HOME: cwd, LANG: "en_US.UTF-8" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, RUN_TIMEOUT_MS);
    child.stdout.on("data", (chunk) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ exit_code: null, stdout, stderr: stderr + "\n" + error.message, timed_out: false });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exit_code: timedOut ? null : code,
        stdout: stdout.slice(0, MAX_OUTPUT),
        stderr: stderr.slice(0, MAX_OUTPUT),
        timed_out: timedOut,
        truncated: stdout.length >= MAX_OUTPUT || stderr.length >= MAX_OUTPUT,
      });
    });
  });
}

async function executeTool(name, args, workspaceDir, { search = webSearch, readPage = fetchWebPage } = {}) {
  switch (name) {
    case "web_search": {
      const query = String(args.query || "").trim();
      if (!query) throw new Error("query is required");
      const result = await search(query, { limit: Math.min(10, Number(args.limit) || 6) });
      return JSON.stringify({ source: result.source, results: result.results });
    }
    case "fetch_url": {
      const page = await readPage(String(args.url || ""), { maxChars: 9000 });
      return JSON.stringify({
        url: page.url,
        title: page.title,
        description: page.description,
        text: page.text,
        links: page.links.slice(0, 20),
        truncated: page.truncated,
      });
    }
    case "write_file": {
      const target = inside(workspaceDir, args.path || "");
      const content = String(args.content ?? "");
      if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) throw new Error("The file is larger than 256 KB.");
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, content, "utf8");
      return JSON.stringify({ ok: true, path: path.relative(workspaceDir, target), bytes: Buffer.byteLength(content, "utf8") });
    }
    case "read_file": {
      const target = inside(workspaceDir, args.path || "");
      const stat = await fsp.stat(target);
      if (stat.size > MAX_FILE_BYTES) throw new Error("That file is larger than 256 KB.");
      return await fsp.readFile(target, "utf8");
    }
    case "list_files": {
      return JSON.stringify({ workspace: path.basename(workspaceDir), files: await listWorkspace(workspaceDir) });
    }
    case "run_code": {
      const language = String(args.language || "node").toLowerCase();
      const code = String(args.code || "");
      if (!code.trim()) throw new Error("code is required");
      if (!["node", "python", "bash"].includes(language)) throw new Error("language must be node, python or bash");
      const runDir = path.join(workspaceDir, ".run");
      await fsp.mkdir(runDir, { recursive: true });
      const extension = language === "python" ? "py" : language === "bash" ? "sh" : "mjs";
      const file = path.join(runDir, "run-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex") + "." + extension);
      await fsp.writeFile(file, code, "utf8");
      const command = language === "python" ? "python3" : language === "bash" ? "bash" : process.execPath;
      const argv = language === "python" ? ["-I", file] : [file];
      const result = await runProcess(command, argv, workspaceDir);
      return JSON.stringify({ language, ...result });
    }
    default:
      throw new Error("Unknown tool: " + name);
  }
}

function safeJson(value) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function contentText(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("\n");
  }
  return "";
}

/**
 * Run one agent task. Returns the final reply plus every tool step, so the
 * caller can show the work and not just the answer.
 */
export async function runAgent({ app, ctx, request = {}, onStep = null }) {
  const message = String(request.message || request.input || "").trim();
  if (!message) throw new Error("message is required");
  if (message.length > 12000) throw new Error("message is limited to 12,000 characters.");
  const workspace = workspaceId(request.workspace);
  const workspaceDir = path.join(AGENT_ROOT, workspace);
  await fsp.mkdir(workspaceDir, { recursive: true });
  const maxSteps = Math.max(1, Math.min(MAX_STEPS, Number(request.max_steps) || 6));
  const history = Array.isArray(request.history)
    ? request.history
        .filter((item) => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string")
        .slice(-12)
        .map((item) => ({ role: item.role, content: item.content.slice(0, 12000) }))
    : [];

  // Uploaded files travel two ways: the model receives them as native parts,
  // and a copy lands in uploads/ so run_code can inspect them with ffprobe,
  // Python or anything else installed on the server.
  const uploadIds = [];
  const addUploadId = (value) => {
    const id = typeof value === "string" ? value : value?.file_id || value?.id;
    if (id && !uploadIds.includes(id) && uploadIds.length < 6) uploadIds.push(String(id));
  };
  if (Array.isArray(request.files)) request.files.forEach(addUploadId);
  if (Array.isArray(request.file_ids)) request.file_ids.forEach(addUploadId);
  if (request.file_id) addUploadId(request.file_id);
  const uploadParts = [];
  const uploadPaths = [];
  if (uploadIds.length && app?.files) {
    const uploadDir = path.join(workspaceDir, "uploads");
    await fsp.mkdir(uploadDir, { recursive: true });
    for (const id of uploadIds) {
      const meta = app.files.require(id, ctx.record);
      uploadParts.push(await app.files.partFor(meta));
      const safeName = path.basename(meta.filename || "upload").replace(/[^a-zA-Z0-9._-]/g, "_") || "upload";
      await fsp.writeFile(path.join(uploadDir, safeName), await app.files.read(meta.id));
      uploadPaths.push("uploads/" + safeName);
    }
  }
  let userContent = message;
  if (uploadParts.length) {
    const note = message + "\n\nUploaded files are also in the workspace at: " + uploadPaths.join(", ") + ". You can inspect them with run_code or read_file.";
    userContent = [{ type: "text", text: note }, ...uploadParts];
  }
  const messages = [
    { role: "system", content: AGENT_SYSTEM + "\nWorkspace: " + workspace + ". Its directory is your current working directory for run_code." },
    ...history,
    { role: "user", content: userContent },
  ];
  const requested = String(request.model || "ocean").slice(0, 200);
  const steps = [];
  let reply = "";
  let finishReason = "max_steps";
  let totalToolCalls = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    const body = {
      model: requested,
      messages,
      tools: AGENT_TOOLS,
      tool_choice: "auto",
      temperature: 0.3,
      stream: false,
    };
    const resolved = resolveAlias(app.config, requested);
    const plan = app.buildPlan(resolved, body);
    if (!plan.length) throw new Error("No upstream provider is configured for the agent.");
    const result = await app.completeChat(ctx, { body, requested, plan });
    const choice = result.response?.choices?.[0];
    const assistant = choice?.message || { role: "assistant", content: "" };
    const calls = Array.isArray(assistant.tool_calls) ? assistant.tool_calls : [];
    if (!calls.length) {
      reply = contentText(assistant);
      finishReason = "finished";
      break;
    }
    messages.push({
      role: "assistant",
      content: contentText(assistant) || null,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.function?.name || "tool", arguments: call.function?.arguments || "{}" },
      })),
    });
    for (const call of calls) {
      totalToolCalls += 1;
      const name = call.function?.name || "tool";
      const args = safeJson(call.function?.arguments);
      const started = Date.now();
      let output;
      let ok = true;
      try {
        output = await executeTool(name, args, workspaceDir);
      } catch (error) {
        ok = false;
        output = "Error: " + (error?.message || String(error));
      }
      const step = {
        step: steps.length + 1,
        tool: name,
        args,
        ok,
        output: String(output).slice(0, MAX_OUTPUT),
        duration_ms: Date.now() - started,
      };
      steps.push(step);
      if (typeof onStep === "function") {
        try {
          await onStep(step);
        } catch {
          /* A closed stream must never abort the run. */
        }
      }
      messages.push({ role: "tool", tool_call_id: call.id, name, content: String(output).slice(0, MAX_OUTPUT) });
    }
  }

  if (!reply && steps.length) {
    reply = "I reached the step limit before writing a final answer. The work so far is in the steps; ask me to continue and I will pick it up.";
  }
  if (!reply) reply = "I did not produce an answer. Try rephrasing the task.";

  return {
    object: "ocean.agent",
    id: "agent_" + crypto.randomBytes(6).toString("hex"),
    workspace,
    reply,
    steps,
    tool_calls: totalToolCalls,
    finish_reason: finishReason,
    files: await listWorkspace(workspaceDir),
  };
}

export function agentFilePath(workspace, relative) {
  const base = path.join(AGENT_ROOT, workspaceId(workspace));
  return inside(base, relative);
}

export async function workspaceFiles(workspace) {
  const id = workspaceId(workspace);
  return { workspace: id, files: await listWorkspace(path.join(AGENT_ROOT, id)) };
}

export async function deleteWorkspaceFile(workspace, relative) {
  const target = agentFilePath(workspace, relative);
  await fsp.unlink(target);
  return { workspace: workspaceId(workspace), path: relative, deleted: true };
}

export { executeTool, listWorkspace, workspaceId };
