import { spawn } from "node:child_process";
import process from "node:process";

const port = process.env.PORT || "55210";
const bin = process.env.CLOUDFLARED_BIN || "./bin/cloudflared";
const child = spawn(bin, ["tunnel", "--url", "http://127.0.0.1:" + port, "--no-autoupdate"], { stdio: ["ignore", "pipe", "pipe"] });
let printed = false;
function scan(t) {
  const m = String(t).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  if (m && !printed) { printed = true; console.log("PUBLIC_URL=" + m[0]); }
}
child.stdout.on("data", (c) => { const s = c.toString(); process.stdout.write(s); scan(s); });
child.stderr.on("data", (c) => { const s = c.toString(); process.stderr.write(s); scan(s); });
child.on("exit", (c) => process.exit(c ?? 0));
