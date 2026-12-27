/* Ocean Shell — aurora backdrop, glass dock, page transitions, command
   palette and the phone privilege approvals sheet. Shared by every page. */
(function () {
  "use strict";
  if (window.__oceanShell) return;
  window.__oceanShell = true;

  var KEY_STORAGE = "ocean.api.key";
  var LEGACY_KEY = "friday.api.key";
  var GRANT_CACHE = "ocean.device.grants";
  var FALLBACK_CAPS = [
    ["camera", "Camera", "Sensors", "getUserMedia({video})", "Take photos and scan from inside Ocean."],
    ["microphone", "Microphone", "Sensors", "getUserMedia({audio})", "Voice chat, dictation and recordings."],
    ["location", "Location", "Sensors", "geolocation", "Share your position for directions."],
    ["motion", "Motion & orientation", "Sensors", "DeviceOrientation", "Tilt and shake signals."],
    ["notifications", "Notifications", "Alerts", "Notification", "Reminders and job-finished pings."],
    ["clipboard-write", "Copy to clipboard", "Data", "clipboard.writeText", "Copy answers and links."],
    ["clipboard-read", "Read clipboard", "Data", "clipboard.readText", "Pick up what you just copied."],
    ["photos", "Photos & files", "Data", "file input", "Pick photos, PDFs and files."],
    ["share", "Share sheet", "Handoff", "navigator.share", "Send text, links and files to any app."],
    ["contacts", "Contacts", "Data", "contacts.select", "Pick a contact to call or text."],
    ["calendar", "Calendar", "Handoff", ".ics", "Create real calendar entries."],
    ["phone", "Phone, SMS & Maps", "Handoff", "tel: / sms: / maps:", "Open dialler, Messages and Maps filled in."],
    ["speech", "On-device speech", "Sensors", "SpeechRecognition", "Hands-free listening."],
    ["vibrate", "Haptics", "Alerts", "navigator.vibrate", "Short tactile taps."],
    ["wake-lock", "Keep screen awake", "Alerts", "wakeLock", "Stay awake during long runs."],
    ["bluetooth", "Bluetooth", "Sensors", "bluetooth.requestDevice", "Pair nearby devices."],
    ["usb", "USB devices", "Sensors", "usb.requestDevice", "Connect USB hardware."],
    ["install", "Install as app", "App", "beforeinstallprompt", "Add Ocean to the home screen."]
  ];

  function el(tag, attrs, html) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (key) {
      if (key === "class") node.className = attrs[key];
      else if (key === "text") node.textContent = attrs[key];
      else if (attrs[key] !== false && attrs[key] != null) node.setAttribute(key, attrs[key]);
    });
    if (html != null) node.innerHTML = html;
    return node;
  }
  function key() {
    try { return localStorage.getItem(KEY_STORAGE) || localStorage.getItem(LEGACY_KEY) || ""; } catch (e) { return ""; }
  }
  function toast(message) {
    var node = document.querySelector(".shell-toast");
    if (!node) {
      node = el("div", { class: "mail-toast shell-toast", role: "status" });
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add("on");
    clearTimeout(node._t);
    node._t = setTimeout(function () { node.classList.remove("on"); }, 2600);
  }
  function haptic(ms) {
    try { if (navigator.vibrate && !matchMedia("(prefers-reduced-motion: reduce)").matches) navigator.vibrate(ms || 8); } catch (e) {}
  }

  /* ------------------------------ destinations --------------------------- */
  var here = location.pathname.replace(/\/index\.html$/, "/") || "/";
  var DESTINATIONS = [
    { id: "home", label: "Console", href: "/", paths: ["/"], icon: '<rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><rect x="14" y="14" width="7" height="7" rx="1.8"/>' },
    { id: "talk", label: "Talk", href: "/talk", paths: ["/talk"], icon: '<rect x="9" y="3" width="6" height="10" rx="3"/><path d="M6 11a6 6 0 0 0 12 0"/><path d="M12 17v4"/>' },
    { id: "muse", label: "Muse", href: "/muse", paths: ["/muse"], icon: '<path d="M4 5h16v11H9l-4 3v-3H4z"/><path d="M8 9h8M8 12h5"/>' },
    { id: "studio", label: "Studio", href: "/studio", paths: ["/studio"], icon: '<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>' },
    { id: "mail", label: "Mail", href: "/mail", paths: ["/mail"], icon: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 7l8 6 8-6"/>' },
    { id: "install", label: "Install", href: "/install", paths: ["/install", "/install.html"], icon: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 18v2h16v-2"/>' }
  ];
  function icon(name, size) {
    var found = DESTINATIONS.find(function (d) { return d.id === name; });
    var body = found ? found.icon : '<circle cx="12" cy="12" r="8"/>';
    return '<svg viewBox="0 0 24 24" width="' + (size || 21) + '" height="' + (size || 21) + '" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }

  /* -------------------------------- aurora ------------------------------- */
  if (!document.querySelector(".shell-aurora")) {
    document.body.insertBefore(el("div", { class: "shell-aurora", "aria-hidden": "true" }), document.body.firstChild);
  }
  document.body.classList.add("ocean-shell-on");

  /* ------------------------------- dock ---------------------------------- */
  function buildDock() {
    if (document.querySelector(".shell-dock")) return;
    var dock = el("nav", { class: "shell-dock", "aria-label": "Quick navigation" });
    if (matchMedia("(max-width: 899px)").matches) dock.classList.add("mini");
    DESTINATIONS.forEach(function (item) {
      var a = el("a", { class: "shell-dock-btn", href: item.href, "aria-label": item.label, "data-nav": item.id }, icon(item.id) + '<span class="tip">' + item.label + "</span>");
      if (here === item.href || item.paths.indexOf(here) !== -1) a.setAttribute("aria-current", "page");
      dock.appendChild(a);
    });
    var sep = el("span", { class: "shell-dock-sep", "aria-hidden": "true" });
    dock.appendChild(sep);
    var priv = el("button", { type: "button", class: "shell-dock-btn keep", "aria-label": "Phone privileges", title: "Phone privileges" },
      '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.4-2.9 8.4-7 10-4.1-1.6-7-5.6-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg><span class="tip">Privileges</span>');
    priv.addEventListener("click", function () { haptic(8); openPrivileges(); });
    dock.appendChild(priv);
    var toggle = el("button", { type: "button", class: "shell-dock-btn", "aria-label": "More tools", title: "More tools" },
      '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>');
    toggle.addEventListener("click", function () {
      if (dock.classList.contains("mini")) {
        dock.classList.toggle("mini-open");
        openCommandPalette();
      } else {
        openCommandPalette();
      }
    });
    dock.appendChild(toggle);
    document.body.appendChild(dock);
    syncDockVisibility(dock);
  }
  function syncDockVisibility(dock) {
    var tabbar = document.getElementById("tabbar");
    var visible = tabbar && getComputedStyle(tabbar).display !== "none";
    document.body.classList.toggle("shell-has-tabbar", Boolean(visible));
    // The console already has its rail on wide screens; keep its composer clear.
    var rail = document.getElementById("rail-nav");
    var railVisible = rail && getComputedStyle(rail).display !== "none" && matchMedia("(min-width: 900px)").matches;
    document.body.classList.toggle("shell-has-rail", Boolean(railVisible));
    if (dock) dock.classList.toggle("mini", matchMedia("(max-width: 899px)").matches);
  }

  /* ---------------------------- page transitions ------------------------- */
  var warp = el("div", { class: "shell-warp", "aria-hidden": "true" });
  document.body.appendChild(warp);
  var supportsVT = typeof document.startViewTransition === "function";
  document.addEventListener("click", function (event) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    var link = event.target.closest && event.target.closest("a[href]");
    if (!link || link.target || link.hasAttribute("download")) return;
    var url;
    try { url = new URL(link.href, location.href); } catch (e) { return; }
    if (url.origin !== location.origin) return;
    var samePage = url.pathname === location.pathname && url.search === location.search;
    if (samePage) return; // hash views handle themselves
    haptic(6);
    if (supportsVT) return; // cross-document view transitions animate it
    event.preventDefault();
    warp.classList.add("on");
    setTimeout(function () { location.href = url.href; }, 130);
  }, true);
  // Safari bfcache: drop the curtain when coming back.
  window.addEventListener("pageshow", function () { warp.classList.remove("on"); });

  // Prefetch on intent so the next page is instant.
  var prefetched = {};
  function prefetch(href) {
    try {
      var url = new URL(href, location.href);
      if (url.origin !== location.origin || prefetched[url.pathname] || url.pathname === location.pathname) return;
      prefetched[url.pathname] = true;
      var link = el("link", { rel: "prefetch", href: url.pathname });
      document.head.appendChild(link);
    } catch (e) {}
  }
  document.addEventListener("pointerenter", function (event) {
    var link = event.target.closest && event.target.closest("a[href]");
    if (link) prefetch(link.getAttribute("href"));
  }, true);
  document.addEventListener("touchstart", function (event) {
    var link = event.target.closest && event.target.closest("a[href]");
    if (link) prefetch(link.getAttribute("href"));
  }, { capture: true, passive: true });

  /* ---------------------------- command palette -------------------------- */
  var cmdk = null;
  var cmdkItems = [];
  var cmdkIndex = 0;
  function paletteItems() {
    var items = DESTINATIONS.map(function (d) {
      return { label: d.label, hint: d.href, run: function () { navigate(d.href); }, glyph: icon(d.id, 18) };
    });
    items.push({ label: "Phone privileges", hint: "Approve or deny camera, mic, location…", run: function () { openPrivileges(); }, glyph: "🛡" });
    items.push({ label: "Switch theme", hint: "Light / dark", run: function () { if (window.OceanTheme && window.OceanTheme.cycle) window.OceanTheme.cycle(); else document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; }, glyph: "◐" });
    items.push({ label: "Copy API base URL", hint: "https://oceangm.shop/v1", run: function () { copy("https://oceangm.shop/v1"); }, glyph: "⌘" });
    return items;
  }
  function navigate(href) {
    if (href === location.pathname) { openCommandPalette(false); return; }
    location.href = href;
  }
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast("Copied"); }, function () { toast(text); });
    else toast(text);
  }
  function renderCmdk() {
    if (!cmdk) return;
    var input = cmdk.querySelector("input");
    var list = cmdk.querySelector(".shell-cmdk-list");
    var query = (input.value || "").trim().toLowerCase();
    var all = paletteItems();
    cmdkItems = all.filter(function (item) { return !query || (item.label + " " + item.hint).toLowerCase().includes(query); });
    if (cmdkIndex >= cmdkItems.length) cmdkIndex = 0;
    list.innerHTML = "";
    cmdkItems.forEach(function (item, index) {
      var b = el("button", { type: "button", class: "shell-cmdk-item", role: "option", "aria-selected": index === cmdkIndex ? "true" : "false" });
      b.innerHTML = '<span class="glyph">' + item.glyph + '</span><span><span>' + escape(item.label) + "</span><small>" + escape(item.hint) + "</small></span>";
      b.addEventListener("pointermove", function () { if (cmdkIndex !== index) { cmdkIndex = index; paintSelection(); } });
      b.addEventListener("click", function () { cmdk.hidden = true; item.run(); });
      list.appendChild(b);
    });
    if (!cmdkItems.length) list.innerHTML = '<div style="padding:18px;color:var(--muted);text-align:center">No matches</div>';
  }
  function paintSelection() {
    if (!cmdk) return;
    Array.prototype.forEach.call(cmdk.querySelectorAll(".shell-cmdk-item"), function (node, index) {
      node.setAttribute("aria-selected", index === cmdkIndex ? "true" : "false");
    });
  }
  function openCommandPalette(show) {
    if (show === false) { if (cmdk) cmdk.hidden = true; return; }
    if (document.getElementById("cmdk")) {
      // Console has its own palette: hand off.
      var open = document.getElementById("cmdk-open");
      if (open) { open.click(); return; }
    }
    if (!cmdk) {
      cmdk = el("div", { class: "shell-cmdk", role: "dialog", "aria-modal": "true", "aria-label": "Command palette" });
      cmdk.innerHTML = '<div class="shell-cmdk-panel"><input type="search" placeholder="Jump to a page or run an action…" autocomplete="off" spellcheck="false" aria-label="Search"><div class="shell-cmdk-list" role="listbox"></div><div class="shell-cmdk-foot"><span>↑↓ move · Enter run · Esc close</span><span>⌘K</span></div></div>';
      document.body.appendChild(cmdk);
      var input = cmdk.querySelector("input");
      input.addEventListener("input", function () { cmdkIndex = 0; renderCmdk(); });
      cmdk.addEventListener("click", function (event) { if (event.target === cmdk) cmdk.hidden = true; });
      cmdk.addEventListener("keydown", function (event) {
        if (event.key === "Escape") { cmdk.hidden = true; input.blur(); }
        else if (event.key === "ArrowDown") { event.preventDefault(); cmdkIndex = Math.min(cmdkItems.length - 1, cmdkIndex + 1); paintSelection(); }
        else if (event.key === "ArrowUp") { event.preventDefault(); cmdkIndex = Math.max(0, cmdkIndex - 1); paintSelection(); }
        else if (event.key === "Enter") { event.preventDefault(); var item = cmdkItems[cmdkIndex]; if (item) { cmdk.hidden = true; item.run(); } }
      });
    }
    cmdk.hidden = false;
    var field = cmdk.querySelector("input");
    field.value = "";
    cmdkIndex = 0;
    renderCmdk();
    setTimeout(function () { field.focus(); }, 30);
  }
  document.addEventListener("keydown", function (event) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !document.getElementById("cmdk")) {
      event.preventDefault();
      if (cmdk && !cmdk.hidden) cmdk.hidden = true; else openCommandPalette();
    }
  });

  /* --------------------------- privileges engine ------------------------- */
  var caps = FALLBACK_CAPS.map(function (row) {
    return { id: row[0], label: row[1], group: row[2], api: row[3], description: row[4], state: "ask" };
  });
  var grants = {};
  try { grants = JSON.parse(localStorage.getItem(GRANT_CACHE) || "{}") || {}; } catch (e) { grants = {}; }
  function authHeaders(extra) {
    var headers = Object.assign({}, extra || {});
    var token = key();
    if (token) headers.authorization = "Bearer " + token;
    return headers;
  }
  function applyGrants() {
    caps.forEach(function (cap) { cap.state = grants[cap.id] || "ask"; });
  }
  applyGrants();
  function cacheGrants() {
    try { localStorage.setItem(GRANT_CACHE, JSON.stringify(grants)); } catch (e) {}
  }
  async function loadPrivileges() {
    applyGrants();
    try {
      var response = await fetch("/v1/device/capabilities", { headers: authHeaders() });
      if (response.ok) {
        var payload = await response.json();
        if (Array.isArray(payload.capabilities) && payload.capabilities.length) caps = payload.capabilities;
      }
    } catch (e) {}
    applyGrants();
    return caps;
  }
  async function saveGrant(id, state) {
    grants[id] = state;
    if (state === "ask") delete grants[id];
    cacheGrants();
    applyGrants();
    try {
      await fetch("/v1/device/grants", {
        method: "POST",
        headers: authHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({ capability: id, state: state })
      });
    } catch (e) {}
  }
  async function resetGrants() {
    grants = {};
    cacheGrants();
    applyGrants();
    try { await fetch("/v1/device/grants", { method: "DELETE", headers: authHeaders() }); } catch (e) {}
  }
  async function approveAll() {
    caps.forEach(function (cap) { grants[cap.id] = "approved"; });
    cacheGrants();
    applyGrants();
    try {
      await fetch("/v1/device/grants/approve-all", { method: "POST", headers: authHeaders({ "content-type": "application/json" }), body: "{}" });
    } catch (e) {}
  }

  /* Trigger the real browser prompt for a privilege. Resolves true if the OS allows it. */
  async function invoke(cap) {
    var id = cap.id;
    try {
      if (id === "camera" || id === "microphone") {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return { ok: false, note: "Not available here" };
        var stream = await navigator.mediaDevices.getUserMedia(id === "camera" ? { video: true } : { audio: true });
        stream.getTracks().forEach(function (track) { track.stop(); });
        return { ok: true };
      }
      if (id === "location") {
        if (!navigator.geolocation) return { ok: false, note: "No geolocation" };
        await new Promise(function (resolve, reject) {
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 8000, maximumAge: 60000 });
        });
        return { ok: true };
      }
      if (id === "notifications") {
        if (!("Notification" in window)) return { ok: false, note: "No notifications" };
        var perm = await Notification.requestPermission();
        return { ok: perm === "granted", note: perm === "granted" ? "" : "Blocked in browser settings" };
      }
      if (id === "clipboard-write") { await navigator.clipboard.writeText("Ocean"); return { ok: true }; }
      if (id === "clipboard-read") { await navigator.clipboard.readText(); return { ok: true }; }
      if (id === "photos") {
        var input = el("input", { type: "file", accept: "image/*,video/*,audio/*,application/pdf,.txt,.md,.csv,.json,.docx,.pptx,.xlsx", multiple: "multiple" });
        input.style.display = "none";
        document.body.appendChild(input);
        input.click();
        setTimeout(function () { input.remove(); }, 1000);
        return { ok: true };
      }
      if (id === "share") {
        if (!navigator.share) return { ok: false, note: "Share sheet not supported here" };
        try { await navigator.share({ title: "Ocean AI", text: "Ocean AI", url: location.origin }); } catch (error) { if (error && error.name !== "AbortError") throw error; }
        return { ok: true };
      }
      if (id === "contacts") {
        if (!navigator.contacts || !navigator.contacts.select) return { ok: false, note: "Contact picker is Android Chrome only" };
        await navigator.contacts.select(["name", "tel"], { multiple: false });
        return { ok: true };
      }
      if (id === "calendar") {
        var ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Ocean AI//EN\r\nBEGIN:VEVENT\r\nUID:" + Date.now() + "@oceangm.shop\r\nDTSTAMP:20261227T000000Z\r\nSUMMARY:Ocean check-in\r\nDESCRIPTION:Created from Ocean privileges.\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        var blob = new Blob([ics], { type: "text/calendar" });
        var url = URL.createObjectURL(blob);
        var a = el("a", { href: url, download: "ocean-event.ics" });
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
        return { ok: true };
      }
      if (id === "phone") { haptic(12); return { ok: true }; }
      if (id === "speech") {
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) return { ok: false, note: "Speech recognition unavailable in this browser" };
        return { ok: true };
      }
      if (id === "vibrate") { if (navigator.vibrate) navigator.vibrate(12); return { ok: true }; }
      if (id === "wake-lock") {
        if (!navigator.wakeLock) return { ok: false, note: "Wake Lock unsupported here" };
        var sentinel = await navigator.wakeLock.request("screen");
        setTimeout(function () { try { sentinel.release(); } catch (e) {} }, 2500);
        return { ok: true };
      }
      if (id === "motion") {
        if (typeof DeviceOrientationEvent !== "undefined" && DeviceOrientationEvent.requestPermission) {
          var answer = await DeviceOrientationEvent.requestPermission();
          return { ok: answer === "granted" };
        }
        if (typeof DeviceOrientationEvent === "undefined") return { ok: false, note: "No motion sensors" };
        return { ok: true };
      }
      if (id === "bluetooth") {
        if (!navigator.bluetooth) return { ok: false, note: "Web Bluetooth unsupported here" };
        try { await navigator.bluetooth.requestDevice({ acceptAllDevices: true }); } catch (error) { if (error && error.name !== "NotFoundError") return { ok: false, note: error.message }; }
        return { ok: true };
      }
      if (id === "usb") {
        if (!navigator.usb) return { ok: false, note: "WebUSB unsupported here" };
        try { await navigator.usb.requestDevice({ filters: [] }); } catch (error) { if (error && error.name !== "NotFoundError") return { ok: false, note: error.message }; }
        return { ok: true };
      }
      if (id === "install") {
        if (window.__oceanInstallPrompt) { window.__oceanInstallPrompt.prompt(); return { ok: true }; }
        return { ok: true, note: "Use Add to Home Screen or the browser install button" };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, note: (error && error.message) || "The browser refused" };
    }
  }

  var sheet = null;
  function renderSheet() {
    if (!sheet) return;
    var body = sheet.querySelector(".shell-sheet-body");
    if (!body) return;
    var approved = caps.filter(function (c) { return c.state === "approved"; }).length;
    var denied = caps.filter(function (c) { return c.state === "denied"; }).length;
    var html = '<div class="shell-priv-summary"><span class="shell-chip ok">' + approved + " approved</span><span class=\"shell-chip no\">" + denied + ' denied</span><span class="shell-chip">' + caps.length + " privileges</span></div>";
    var groups = {};
    caps.forEach(function (cap) { (groups[cap.group] = groups[cap.group] || []).push(cap); });
    Object.keys(groups).forEach(function (group) {
      html += '<div class="shell-priv-group">' + escape(group) + "</div>";
      groups[group].forEach(function (cap) {
        var state = cap.state || "ask";
        html += '<div class="shell-priv" data-cap="' + escape(cap.id) + '">' +
          '<span class="shell-priv-icon" aria-hidden="true">' + iconFor(cap.id) + "</span>" +
          '<div class="shell-priv-text"><strong>' + escape(cap.label) + '</strong><span>' + escape(cap.description || "") + ' <code>' + escape(cap.api || "") + "</code></span></div>" +
          '<span class="shell-priv-state ' + state + '">' + (state === "approved" ? "Allowed" : state === "denied" ? "Denied" : "Ask") + "</span>" +
          '<div class="shell-priv-actions">' +
          '<button type="button" class="shell-pill-btn yes" data-grant="approved" data-id="' + escape(cap.id) + '" aria-label="Approve ' + escape(cap.label) + '">Approve</button>' +
          '<button type="button" class="shell-pill-btn no" data-grant="denied" data-id="' + escape(cap.id) + '" aria-label="Deny ' + escape(cap.label) + '">Deny</button>' +
          "</div></div>";
      });
    });
    html += '<div class="shell-sheet-actions">' +
      '<button type="button" class="shell-pill-btn primary" data-priv="approve-all">Approve all</button>' +
      '<button type="button" class="shell-pill-btn" data-priv="reset">Reset to ask</button>' +
      "</div>" +
      '<p class="shell-note">Approving fires the real browser prompt the first time (camera, mic, location, notifications and so on). The phone\'s own settings always have the final say, and Deny keeps Ocean from asking again. Decisions stay with your Ocean key' + (key() ? "" : " — sign in to save them to your account") + ".</p>";
    body.innerHTML = html;
  }
  function iconFor(id) {
    var map = {
      camera: "◉", microphone: "🎙", location: "◎", motion: "↯", notifications: "◔", "clipboard-write": "⧉", "clipboard-read": "⎘",
      photos: "▣", share: "↗", contacts: "☺", calendar: "▦", phone: "✆", speech: "♬", vibrate: "≈", "wake-lock": "◐",
      bluetooth: "ᛒ", usb: "⌁", install: "↓"
    };
    return map[id] || "•";
  }
  async function openPrivileges() {
    if (!sheet) {
      sheet = el("div", { class: "shell-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "shell-priv-title" });
      sheet.innerHTML = '<div class="shell-sheet-backdrop" data-shell-close></div>' +
        '<div class="shell-sheet-panel"><header class="shell-sheet-head"><div><h2 id="shell-priv-title">Phone privileges</h2><p>Let Ocean use the sensors and apps you approve — nothing runs without your tap.</p></div>' +
        '<button type="button" class="shell-sheet-close" data-shell-close aria-label="Close">✕</button></header>' +
        '<div class="shell-sheet-body"></div></div>';
      document.body.appendChild(sheet);
      sheet.addEventListener("click", async function (event) {
        if (event.target.closest("[data-shell-close]")) { sheet.hidden = true; return; }
        var grantBtn = event.target.closest("[data-grant]");
        if (grantBtn) {
          var id = grantBtn.dataset.id;
          var cap = caps.find(function (item) { return item.id === id; });
          if (grantBtn.dataset.grant === "denied") {
            await saveGrant(id, "denied");
            renderSheet();
            toast((cap ? cap.label : id) + " denied");
            haptic(6);
            return;
          }
          grantBtn.disabled = true;
          grantBtn.textContent = "Asking…";
          var outcome = await invoke(cap || { id: id });
          if (outcome.ok) {
            await saveGrant(id, "approved");
            toast((cap ? cap.label : id) + " approved" + (outcome.note ? " — " + outcome.note : ""));
          } else {
            await saveGrant(id, "denied");
            toast((cap ? cap.label : id) + ": " + (outcome.note || "not available on this device"));
          }
          haptic(10);
          renderSheet();
          return;
        }
        var action = event.target.closest("[data-priv]");
        if (action) {
          if (action.dataset.priv === "approve-all") { await approveAll(); toast("All privileges approved"); }
          if (action.dataset.priv === "reset") { await resetGrants(); toast("Privileges back to ask"); }
          renderSheet();
        }
      });
    }
    sheet.hidden = false;
    renderSheet();
    await loadPrivileges();
    renderSheet();
  }

  function escape(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }

  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    window.__oceanInstallPrompt = event;
  });

  window.OceanShell = {
    destinations: DESTINATIONS,
    openCommandPalette: openCommandPalette,
    openPrivileges: openPrivileges,
    privileges: async function () { return loadPrivileges(); },
    has: function (id) { return grants[id] === "approved"; },
    request: invoke,
    toast: toast,
    closeAll: function () { if (sheet) sheet.hidden = true; if (cmdk) cmdk.hidden = true; }
  };

  function start() {
    buildDock();
    window.addEventListener("resize", function () { syncDockVisibility(document.querySelector(".shell-dock")); });
    // Expose the dock pages for things like Muse's server status.
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); 
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
