import { spawn } from "node:child_process";

const port = process.env.PORT || "3000";
const bin = process.env.CLOUDFLARED_BIN || "cloudflared";

console.log("Starting a Cloudflare quick tunnel to http://127.0.0.1:" + port);
console.log("The URL appears below. Keep this process running; the tunnel dies with it.");
console.log("");

const child = spawn(bin, ["tunnel", "--url", "http://127.0.0.1:" + port, "--no-autoupdate"], {
  stdio: ["ignore", "pipe", "pipe"],
});

let printed = false;
function scan(text) {
  const match = String(text).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  if (match && !printed) {
    printed = true;
    console.log("");
    console.log("  Public URL: " + match[0]);
    console.log("  Console:    " + match[0] + "/");
    console.log("");
  }
}

child.stdout.on("data", (chunk) => {
  const text = chunk.toString();
  process.stdout.write(text);
  scan(text);
});
child.stderr.on("data", (chunk) => {
  const text = chunk.toString();
  process.stderr.write(text);
  scan(text);
});
child.on("error", (error) => {
  if (error.code === "ENOENT") {
    console.error("cloudflared is not installed. Download it from https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/");
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 0;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
