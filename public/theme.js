/*
 * Ocean's theme and platform engine, shared by every page.
 * Runs before the stylesheets paint so there is no flash of the wrong theme
 * or the wrong platform layout.
 *
 * Theme modes: "auto" (follow the system), "light", "dark".
 * Platforms: "ios", "android" or "web". The first-run window lets the person
 * choose; until then the device is detected so the right CSS applies at once.
 */
(() => {
  "use strict";

  const KEY = "ocean.theme";
  const PLATFORM_KEY = "ocean.platform";
  const root = document.documentElement;
  const media = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
  let mode = "auto";
  let installEvent = null;

  function read() {
    try {
      const value = localStorage.getItem(KEY);
      return value === "light" || value === "dark" ? value : "auto";
    } catch {
      return "auto";
    }
  }

  function write(next) {
    try {
      if (next === "auto") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      /* Private mode or storage disabled: the theme still applies for this page. */
    }
  }

  function effective(value = mode) {
    if (value === "light" || value === "dark") return value;
    return media?.matches ? "dark" : "light";
  }

  /* ---------------- platform ---------------- */

  function detectPlatform() {
    const ua = navigator.userAgent || "";
    const touchMac = /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
    if (/iPhone|iPad|iPod/.test(ua) || touchMac) return "ios";
    if (/Android/i.test(ua)) return "android";
    return "web";
  }

  function readPlatform() {
    try {
      const stored = localStorage.getItem(PLATFORM_KEY);
      return stored === "ios" || stored === "android" || stored === "web" ? stored : "";
    } catch {
      return "";
    }
  }

  const detected = detectPlatform();
  let platform = readPlatform() || detected;

  function paintPlatform() {
    root.dataset.platform = platform;
    root.dataset.platformChosen = readPlatform() ? "1" : "0";
    root.dataset.touch = platform === "web" ? "0" : "1";
    const standalone = window.matchMedia?.("(display-mode: standalone)")?.matches || navigator.standalone === true;
    root.dataset.standalone = standalone ? "1" : "0";
    const coarse = window.matchMedia?.("(pointer: coarse)")?.matches;
    root.dataset.pointer = coarse ? "coarse" : "fine";
    if (navigator.connection?.saveData) root.dataset.saveData = "1";
  }

  function setPlatform(next) {
    const clean = next === "ios" || next === "android" || next === "web" ? next : detected;
    platform = clean;
    try {
      localStorage.setItem(PLATFORM_KEY, clean);
    } catch {
      /* storage disabled: still apply for this page */
    }
    paintPlatform();
    document.dispatchEvent(new CustomEvent("ocean:platformchange", { detail: { platform: clean } }));
    return clean;
  }

  function clearPlatform() {
    try {
      localStorage.removeItem(PLATFORM_KEY);
    } catch {}
    platform = detected;
    paintPlatform();
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installEvent = event;
    root.dataset.installable = "1";
    document.dispatchEvent(new CustomEvent("ocean:installable"));
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    root.dataset.standalone = "1";
    delete root.dataset.installable;
  });

  async function promptInstall() {
    if (!installEvent) return false;
    try {
      installEvent.prompt();
      await installEvent.userChoice;
    } catch {
      return false;
    }
    installEvent = null;
    delete root.dataset.installable;
    return true;
  }

  /* ---------------- theme ---------------- */

  function paint() {
    const current = effective();
    if (mode === "auto") root.removeAttribute("data-theme");
    else root.dataset.theme = mode;
    root.dataset.themeMode = mode;
    root.dataset.effectiveTheme = current;

    const color = current === "dark" ? "#050608" : "#F3F5F9";
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute("content", color);
    });

    const next = current === "dark" ? "light" : "dark";
    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      button.setAttribute("aria-label", "Switch to " + next + " theme");
      button.setAttribute("title", "Switch to " + next + " theme (right click: follow system)");
      button.dataset.themeMode = mode;
    });
  }

  function set(next) {
    mode = next === "light" || next === "dark" ? next : "auto";
    write(mode);
    paint();
    document.dispatchEvent(new CustomEvent("ocean:themechange", {
      detail: { mode, effective: effective() },
    }));
  }

  function toggle() {
    set(effective() === "dark" ? "light" : "dark");
  }

  function cycle() {
    set(mode === "auto" ? "light" : mode === "light" ? "dark" : "auto");
  }

  const query = new URLSearchParams(location.search);
  const queryTheme = query.get("theme");
  mode = queryTheme === "light" || queryTheme === "dark" ? queryTheme : read();
  const queryPlatform = query.get("platform");
  if (queryPlatform === "ios" || queryPlatform === "android" || queryPlatform === "web") setPlatform(queryPlatform);
  paintPlatform();
  paint();

  if (media?.addEventListener) media.addEventListener("change", () => {
    if (mode === "auto") paint();
  });
  else if (media?.addListener) media.addListener(() => {
    if (mode === "auto") paint();
  });

  document.addEventListener("DOMContentLoaded", () => {
    paint();
    paintPlatform();
    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
      button.addEventListener("click", (event) => {
        if (event.shiftKey) cycle();
        else toggle();
      });
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        cycle();
      });
    });
  });

  window.OceanTheme = {
    get: () => mode,
    effective: () => effective(),
    set,
    toggle,
    cycle,
  };

  window.OceanPlatform = {
    get: () => platform,
    detected: () => detected,
    chosen: () => Boolean(readPlatform()),
    set: setPlatform,
    clear: clearPlatform,
    installable: () => Boolean(installEvent),
    promptInstall,
  };
})();
