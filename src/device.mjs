/**
 * Phone & browser privileges.
 *
 * Every privilege Ocean can use on the phone is listed here with the real Web
 * API behind it. The phone approves or denies each one; the decision is stored
 * on the server per API key (data/device-grants.json) and mirrored in the
 * browser, so the UI can show what is allowed before it triggers a real OS
 * prompt (camera, location, notifications, contacts, Bluetooth and so on).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CAPABILITIES = [
  { id: "camera", label: "Camera", group: "Sensors", api: "getUserMedia({video})", description: "Take photos and scan documents from inside Ocean.", prompt: "camera" },
  { id: "microphone", label: "Microphone", group: "Sensors", api: "getUserMedia({audio})", description: "Voice chat, dictation and recording clips.", prompt: "microphone" },
  { id: "location", label: "Location", group: "Sensors", api: "geolocation.watchPosition", description: "Share your position for directions and local answers.", prompt: "geolocation" },
  { id: "motion", label: "Motion & orientation", group: "Sensors", api: "DeviceOrientationEvent.requestPermission", description: "Tilt, shake and posture signals on iPhone and Android.", prompt: null },
  { id: "notifications", label: "Notifications", group: "Alerts", api: "Notification.requestPermission", description: "Push reminders, timer alerts and job-finished pings.", prompt: "notifications" },
  { id: "clipboard-write", label: "Copy to clipboard", group: "Data", api: "navigator.clipboard.writeText", description: "Put answers, keys and links on your clipboard.", prompt: "clipboard-write" },
  { id: "clipboard-read", label: "Read clipboard", group: "Data", api: "navigator.clipboard.readText", description: "Let Ocean pick up whatever you just copied.", prompt: "clipboard-read" },
  { id: "photos", label: "Photos & files", group: "Data", api: "file input / showOpenFilePicker", description: "Pick photos, PDFs, video and files from the device.", prompt: null },
  { id: "share", label: "Share sheet", group: "Handoff", api: "navigator.share", description: "Send text, links and files into any installed app.", prompt: null },
  { id: "contacts", label: "Contacts", group: "Data", api: "navigator.contacts.select", description: "Pick a contact to call, text or save as a card.", prompt: "contacts" },
  { id: "calendar", label: "Calendar", group: "Handoff", api: "text/calendar download", description: "Create real calendar entries as .ics files.", prompt: null },
  { id: "phone", label: "Phone, SMS & Maps", group: "Handoff", api: "tel: / sms: / maps:", description: "Open the dialler, Messages, Mail and Maps with details filled in.", prompt: null },
  { id: "speech", label: "On-device speech", group: "Sensors", api: "SpeechRecognition", description: "Hands-free listening with your phone's speech engine.", prompt: "microphone" },
  { id: "vibrate", label: "Haptics", group: "Alerts", api: "navigator.vibrate", description: "Short tactile taps for approvals and alerts.", prompt: null },
  { id: "wake-lock", label: "Keep screen awake", group: "Alerts", api: "navigator.wakeLock.request", description: "Stop the screen sleeping during a long run or call.", prompt: null },
  { id: "bluetooth", label: "Bluetooth", group: "Sensors", api: "navigator.bluetooth.requestDevice", description: "Pair nearby devices from Ocean.", prompt: "bluetooth" },
  { id: "usb", label: "USB devices", group: "Sensors", api: "navigator.usb.requestDevice", description: "Connect USB hardware on desktop and Android.", prompt: "usb" },
  { id: "install", label: "Install as app", group: "App", api: "beforeinstallprompt", description: "Add Ocean to the home screen as a standalone app.", prompt: null },
];

const INDEX = new Map(CAPABILITIES.map((item) => [item.id, item]));
const STATES = new Set(["approved", "denied", "ask"]);

export function capability(id) {
  return INDEX.get(String(id || "")) || null;
}

export function publicCapabilities(grants = {}) {
  return CAPABILITIES.map((item) => ({
    ...item,
    state: STATES.has(grants[item.id]) ? grants[item.id] : "ask",
  }));
}

export class GrantStore {
  constructor(file) {
    this.file = file;
    this.data = { version: 1, byKey: {} };
  }

  async init() {
    try {
      const raw = await fs.promises.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        this.data = { version: 1, byKey: parsed.byKey && typeof parsed.byKey === "object" ? parsed.byKey : {} };
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  grantsFor(keyId) {
    const record = this.data.byKey[keyId];
    return record && typeof record === "object" ? { ...record } : {};
  }

  async set(keyId, id, state) {
    const cap = capability(id);
    if (!cap) return null;
    const next = STATES.has(state) ? state : "ask";
    const current = this.grantsFor(keyId);
    if (next === "ask") delete current[id];
    else current[id] = next;
    this.data.byKey[keyId] = current;
    await this.save();
    return next;
  }

  async approveAll(keyId, ids) {
    const current = this.grantsFor(keyId);
    for (const id of Array.isArray(ids) ? ids : []) {
      if (capability(id)) current[id] = "approved";
    }
    this.data.byKey[keyId] = current;
    await this.save();
    return current;
  }

  async revokeAll(keyId) {
    this.data.byKey[keyId] = {};
    await this.save();
    return {};
  }

  async save() {
    const dir = path.dirname(this.file);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = this.file + "." + crypto.randomBytes(4).toString("hex") + ".tmp";
    await fs.promises.writeFile(tmp, JSON.stringify(this.data, null, 2) + "\n", { mode: 0o600 });
    await fs.promises.rename(tmp, this.file);
  }
}
