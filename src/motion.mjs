import { spawn, spawnSync } from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Local video fallback: turn one still into a short, smooth push-in with
 * ffmpeg. It is not a generated scene, and the API labels it as the local
 * motion renderer, but it produces a real MP4 when the hosted video model is
 * unavailable.
 */

let available = null;

export function ffmpegAvailable() {
  if (available != null) return available;
  try {
    available = spawnSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 5000 }).status === 0;
  } catch {
    available = false;
  }
  return available;
}

function run(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("ffmpeg timed out"));
    }, timeoutMs);
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); if (stderr.length > 4000) stderr = stderr.slice(-4000); });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("ffmpeg exited " + code + ": " + stderr.split("\n").slice(-3).join(" ")));
    });
  });
}

export async function renderMotionStill({ image, mime = "image/jpeg", aspect = "16:9", seconds = 5 }) {
  if (!ffmpegAvailable()) throw new Error("ffmpeg is not installed on this server");
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ocean-motion-"));
  const input = path.join(dir, "frame." + (String(mime).includes("png") ? "png" : "jpg"));
  const output = path.join(dir, "out.mp4");
  try {
    await fsp.writeFile(input, image);
    const size = aspect === "9:16" ? "720x1280" : "1280x720";
    const frames = Math.max(25, Math.round(seconds * 25));
    const filter = [
      "scale=1920:-2",
      "zoompan=z='1.03+0.0009*on':x='iw/2-(iw/zoom/2)+sin(on/70)*18':y='ih/2-(ih/zoom/2)+cos(on/90)*12':d=" + frames + ":s=" + size + ":fps=25",
      "eq=contrast=1.04:saturation=1.04",
      "noise=alls=5:allf=t+u",
      "vignette=PI/4.4",
      "fade=t=in:st=0:d=0.5",
      "fade=t=out:st=" + Math.max(0.1, seconds - 0.8) + ":d=0.8",
      "format=yuv420p",
    ].join(",");
    const tone = "aevalsrc=0.012*sin(2*PI*110*t)+0.006*sin(2*PI*164.81*t):s=48000:d=" + seconds;
    const common = [
      "-y", "-loop", "1", "-i", input,
      "-f", "lavfi", "-i", tone,
      "-vf", filter,
      "-t", String(seconds), "-r", "25",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
      "-c:a", "aac", "-b:a", "96k",
      "-movflags", "+faststart", "-shortest",
      output,
    ];
    try {
      await run(common, 90000);
    } catch {
      // Some ffmpeg builds lack aevalsrc or AAC. A silent clip still beats no clip.
      await run([
        "-y", "-loop", "1", "-i", input,
        "-vf", filter,
        "-t", String(seconds), "-r", "25",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
        "-movflags", "+faststart",
        output,
      ], 90000);
    }
    const buffer = await fsp.readFile(output);
    if (!buffer.length) throw new Error("ffmpeg produced an empty file");
    return { buffer, mime: "video/mp4", seconds };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
