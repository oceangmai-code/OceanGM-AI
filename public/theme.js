/*
 * Ocean's theme engine, shared by every page.
 * Runs before the stylesheets paint so there is no flash of the wrong theme.
 * Modes: "auto" (follow the system), "light", "dark".
 */
(() => {
  "use strict";

  const KEY = "ocean.theme";
  const root = document.documentElement;
  const media = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
  let mode = "auto";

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

  const queryTheme = new URLSearchParams(location.search).get("theme");
  mode = queryTheme === "light" || queryTheme === "dark" ? queryTheme : read();
  paint();

  if (media?.addEventListener) media.addEventListener("change", () => {
    if (mode === "auto") paint();
  });
  else if (media?.addListener) media.addListener(() => {
    if (mode === "auto") paint();
  });

  document.addEventListener("DOMContentLoaded", () => {
    paint();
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
})();
