(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };

  var KEY_STORAGE = "ocean.api.key";
  var LEGACY_KEY_STORAGE = "friday.api.key";
  var THREAD_KEY = "ocean.muse.thread.v1";
  var GOALS_KEY = "ocean.muse.goals.v1";
  var ACTIVITY_KEY = "ocean.muse.activity.v1";
  var SETTINGS_KEY = "ocean.muse.settings.v1";

  var DEFAULT_SETTINGS = {
    voiceURI: "",
    rate: 1.02,
    pitch: 1.08,
    speak: true,
    handsFree: false,
    contrast: false,
    textScale: 1,
    maps: "auto",
    name: "",
    home: "",
    work: "",
  };

  var ICONS = {
    call: "phone", text: "text", email: "mail", map: "map", calendar: "calendar",
    reminder: "calendar", open: "link", share: "share", copy: "copy", contact: "contact",
    read: "read", goal: "goal", search: "search", note: "note",
  };

  var KIND_LABEL = {
    call: "Call", text: "Message", email: "Email", map: "Directions", calendar: "Calendar",
    reminder: "Reminder", open: "Link", share: "Share", copy: "Copy", contact: "Contact",
    read: "Read aloud", goal: "Goal", search: "Search", note: "Note",
  };

  var IDEAS = [
    {
      group: "Out and about",
      blurb: "For when you are moving and your hands are full.",
      items: [
        { title: "Get me to the nearest pharmacy", note: "Directions, opening hours or a call ahead", prompt: "Get me to the nearest pharmacy. Give me directions and, if it is closed, a number to call." },
        { title: "Text someone I am running late", note: "Muse asks for the number, then drafts it", prompt: "Text someone that I am running ten minutes late. Ask me for the number first." },
        { title: "Call ahead and check", note: "A short script before you dial", prompt: "I need to call a restaurant to check if they have a table for two tonight. Write me a short script and give me the number if you have it." },
      ],
    },
    {
      group: "Hands full",
      blurb: "Read, listen and dictate instead of typing.",
      items: [
        { title: "Read this letter to me", note: "Snap a photo, Muse reads it aloud", prompt: "Read this letter to me and tell me what, if anything, I need to do." },
        { title: "Turn my words into a message", note: "Talk, then send it as a text", prompt: "Help me write a short message to my landlord about the broken heating. Keep it polite and firm." },
        { title: "Remind me at the right time", note: "A calendar alert on this phone", prompt: "Remind me to take my pills at 8pm tonight." },
      ],
    },
    {
      group: "Stuck",
      blurb: "When a form, a sign or a screen makes no sense.",
      items: [
        { title: "Explain this bill", note: "Photo in, plain English out", prompt: "Explain this bill in plain English. Tell me what I am being charged for and what looks wrong." },
        { title: "Translate a sign", note: "Photo in, translation out", prompt: "Translate the text in this photo and tell me what it means." },
        { title: "Read a menu for me", note: "Photo in, a shortlist out", prompt: "Read this menu and tell me the three dishes I am most likely to want, and anything I should avoid." },
      ],
    },
    {
      group: "Admin",
      blurb: "The small jobs that eat an afternoon.",
      items: [
        { title: "Email the landlord", note: "A clear draft you can edit", prompt: "Draft a short email to my landlord about the broken heating. Ask for a repair date this week." },
        { title: "Save a new contact", note: "A vCard you can add in one tap", prompt: "Save this contact: name, phone and email. I will give you the details." },
        { title: "Put a renewal on my calendar", note: "So it does not sneak up", prompt: "Add my passport renewal to my calendar next month, with a reminder two weeks before." },
      ],
    },
  ];

  var state = {
    key: "",
    me: null,
    thread: [],
    goals: [],
    activity: [],
    settings: Object.assign({}, DEFAULT_SETTINGS),
    location: null,
    attachment: null,
    busy: false,
    listening: false,
    currentView: "agent",
    recognition: null,
    synth: window.speechSynthesis || null,
    voices: [],
    reviewAction: null,
    installPrompt: null,
    shared: "",
  };

  var els = {};

  /* ---------------- storage ---------------- */

  function readStore(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (error) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {}
  }

  function loadState() {
    var savedSettings = readStore(SETTINGS_KEY, {});
    state.settings = Object.assign({}, DEFAULT_SETTINGS, savedSettings || {});
    state.settings.speak = state.settings.speak !== false;
    state.settings.handsFree = Boolean(state.settings.handsFree);
    state.settings.contrast = Boolean(state.settings.contrast);
    state.settings.textScale = Number(state.settings.textScale) || 1;
    if (!["auto", "apple", "google"].includes(state.settings.maps)) state.settings.maps = "auto";

    var thread = readStore(THREAD_KEY, []);
    state.thread = Array.isArray(thread) ? thread.slice(-80) : [];
    var goals = readStore(GOALS_KEY, []);
    state.goals = Array.isArray(goals) ? goals.slice(0, 40) : [];
    var activity = readStore(ACTIVITY_KEY, []);
    state.activity = Array.isArray(activity) ? activity.slice(0, 100) : [];
  }

  function saveSettings() {
    writeStore(SETTINGS_KEY, state.settings);
  }

  function saveThread() {
    writeStore(THREAD_KEY, state.thread.slice(-80));
  }

  function saveGoals() {
    writeStore(GOALS_KEY, state.goals.slice(0, 40));
  }

  function saveActivity() {
    writeStore(ACTIVITY_KEY, state.activity.slice(0, 100));
  }

  /* ---------------- api ---------------- */

  function api(path, options) {
    options = options || {};
    var headers = { authorization: "Bearer " + state.key };
    var body = options.body;
    if (body && !(body instanceof FormData)) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(body);
    }
    return fetch(path, {
      method: options.method || "GET",
      headers: headers,
      body: body,
    }).then(function (response) {
      return response.text().then(function (text) {
        var payload = null;
        try { payload = text ? JSON.parse(text) : null; } catch (error) {}
        if (!response.ok) {
          var message = payload && payload.error && payload.error.message
            ? payload.error.message
            : "HTTP " + response.status;
          var failure = new Error(message);
          failure.status = response.status;
          failure.payload = payload;
          throw failure;
        }
        return payload;
      });
    });
  }

  /* ---------------- helpers ---------------- */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function svgIcon(name) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    var use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#i-" + name);
    svg.appendChild(use);
    return svg;
  }

  function toast(message) {
    var node = $("toast");
    node.textContent = message;
    node.classList.add("on");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { node.classList.remove("on"); }, 3200);
  }

  function setStatus(text, mood) {
    var label = $("status-text");
    var dot = $("status-dot");
    if (label) label.textContent = text;
    if (dot) {
      dot.className = "status-dot" + (mood ? " " + mood : "");
    }
  }

  function truncate(text, max) {
    var value = String(text == null ? "" : text);
    return value.length > max ? value.slice(0, max - 1) + "…" : value;
  }

  function timeAgo(timestamp) {
    var diff = Date.now() - Number(timestamp || 0);
    if (diff < 45000) return "just now";
    var minutes = Math.round(diff / 60000);
    if (minutes < 60) return minutes + " min ago";
    var hours = Math.round(minutes / 60);
    if (hours < 24) return hours + (hours === 1 ? " hour ago" : " hours ago");
    var days = Math.round(hours / 24);
    return days + (days === 1 ? " day ago" : " days ago");
  }

  function formatDateTime(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  }

  function formatDate(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  }

  function isMobile() {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  }

  function platformName() {
    var ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return "iPhone";
    if (/iPad/.test(ua)) return "iPad";
    if (/Android/.test(ua)) return "Android phone";
    if (/Macintosh/.test(ua)) return "Mac";
    if (/Windows/.test(ua)) return "Windows PC";
    if (/Linux/.test(ua)) return "Linux computer";
    return "a browser";
  }

  function devicePayload() {
    return {
      platform: platformName(),
      locale: navigator.language || "en",
      timezone: (function () {
        try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (error) { return "UTC"; }
      })(),
      location: state.location,
      profile: {
        name: String(state.settings.name || "").trim(),
        home: String(state.settings.home || "").trim(),
        work: String(state.settings.work || "").trim(),
      },
    };
  }

  /* ---------------- speech ---------------- */

  var FEMALE = /(female|woman|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|susan|zira|aria|jenny|michelle|sonia|natasha|hazel|libby|emma|olivia|amy|joanna|salli|kendra|ivy|ruth|danielle|nicky|kate|maya|nicole|paige|isabella|amelie|google uk english female)/i;
  var MALE = /(david|mark|george|daniel|alex|fred|tom|james|ryan|guy|arthur|oliver|male|matthew|brian|christopher|eric|steffan|liam|rishi|aaron|gordon|diego|jorge)/i;

  function scoreVoice(voice) {
    var name = (voice.name + " " + voice.voiceURI).toLowerCase();
    var score = 0;
    if (FEMALE.test(name)) score += 7;
    if (MALE.test(name)) score -= 6;
    if (/^en(-|_)/i.test(voice.lang || "")) score += 3;
    if (/en-gb/i.test(voice.lang || "")) score += 1.5;
    if (/google|natural|neural|premium|enhanced/i.test(name)) score += 2;
    if (voice.localService) score += 1;
    return score;
  }

  function loadVoices() {
    if (!state.synth) return;
    var list = state.synth.getVoices();
    if (list && list.length) {
      state.voices = list;
      fillVoiceSelect();
    }
  }

  function pickVoice() {
    if (state.settings.voiceURI) {
      for (var i = 0; i < state.voices.length; i += 1) {
        if (state.voices[i].voiceURI === state.settings.voiceURI) return state.voices[i];
      }
    }
    var best = null;
    var bestScore = -99;
    for (var j = 0; j < state.voices.length; j += 1) {
      var score = scoreVoice(state.voices[j]);
      if (score > bestScore) { bestScore = score; best = state.voices[j]; }
    }
    return best;
  }

  function speak(text, options) {
    options = options || {};
    if (!state.synth || !state.settings.speak && !options.force) return;
    var clean = String(text || "")
      .replace(/[*_#>]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return;
    try { state.synth.cancel(); } catch (error) {}
    var utterance = new SpeechSynthesisUtterance(clean.slice(0, 2600));
    var voice = pickVoice();
    if (voice) utterance.voice = voice;
    utterance.rate = Math.max(0.6, Math.min(1.5, Number(state.settings.rate) || 1.02));
    utterance.pitch = Math.max(0.6, Math.min(1.5, Number(state.settings.pitch) || 1.08));
    utterance.onstart = function () { setStatus("Speaking", "busy"); };
    utterance.onend = function () {
      setStatus("Ready", "live");
      if (state.settings.handsFree && !state.busy && state.currentView === "agent") {
        setTimeout(function () { startListening(); }, 420);
      }
    };
    utterance.onerror = function () { setStatus("Ready", "live"); };
    state.synth.speak(utterance);
  }

  function stopSpeaking() {
    if (state.synth) { try { state.synth.cancel(); } catch (error) {} }
    if (!state.busy) setStatus("Ready", "live");
  }

  /* ---------------- speech recognition ---------------- */

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  function startListening() {
    if (!SR) {
      toast("This browser has no speech recognition. Chrome, Edge and Safari do.");
      return;
    }
    if (state.listening) {
      try { state.recognition.stop(); } catch (error) {}
      return;
    }
    stopSpeaking();
    try {
      state.recognition = new SR();
    } catch (error) {
      toast("Could not open the microphone.");
      return;
    }
    var recognition = state.recognition;
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    state.listening = true;
    $("mic").classList.add("recording");
    setStatus("Listening", "busy");
    var finalText = "";
    recognition.onresult = function (event) {
      var interim = "";
      for (var i = event.resultIndex; i < event.results.length; i += 1) {
        if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
        else interim += event.results[i][0].transcript;
      }
      var value = (finalText + " " + interim).replace(/\s+/g, " ").trim();
      $("input").value = value;
      autoGrow();
    };
    recognition.onerror = function (event) {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        toast("Microphone permission was denied. You can type instead.");
      } else if (event.error === "no-speech") {
        toast("I heard nothing. Tap Talk and try again.");
      } else if (event.error !== "aborted") {
        toast("Microphone error: " + event.error);
      }
    };
    recognition.onend = function () {
      state.listening = false;
      $("mic").classList.remove("recording");
      setStatus("Ready", "live");
      var value = $("input").value.trim();
      if (value && !state.busy) send(value);
    };
    try { recognition.start(); } catch (error) {
      state.listening = false;
      $("mic").classList.remove("recording");
      setStatus("Ready", "live");
    }
  }

  /* ---------------- thread ---------------- */

  function threadMessage(role, text, extra) {
    var message = Object.assign({ role: role, text: String(text || ""), at: Date.now() }, extra || {});
    state.thread.push(message);
    if (state.thread.length > 80) state.thread = state.thread.slice(-80);
    saveThread();
    renderThread();
    return message;
  }

  function mdRender(text) {
    if (window.OceanMarkdown && typeof window.OceanMarkdown.render === "function") {
      return window.OceanMarkdown.render(text || "");
    }
    var node = document.createElement("div");
    node.textContent = text || "";
    return node.innerHTML.replace(/\n/g, "<br>");
  }

  function thoughtsBlock(reasoning) {
    if (!String(reasoning || "").trim()) return null;
    var details = el("details", "thoughts");
    details.open = true;
    var summary = el("summary");
    summary.innerHTML = "<span>Thought process</span>";
    details.appendChild(summary);
    var body = el("div", "thoughts-body");
    body.appendChild(el("div", "thought-reasoning", reasoning));
    details.appendChild(body);
    return details;
  }

  function renderThread() {
    var host = $("thread");
    if (!host) return;
    host.innerHTML = "";
    state.thread.forEach(function (message) {
      if (!message || !message.role) return;
      if (message.role === "user") {
        var wrap = el("div", "msg msg-user");
        var bubble = el("div", "bubble", message.text);
        if (message.file) {
          var fileNote = el("div", "attach", "Photo · " + message.file);
          bubble.appendChild(fileNote);
        }
        wrap.appendChild(bubble);
        host.appendChild(wrap);
        return;
      }
      if (message.role === "muse") {
        var item = el("div", "msg msg-muse");
        var head = el("div", "muse-head");
        head.appendChild(svgIcon("mark"));
        head.appendChild(el("span", null, "Muse · " + timeAgo(message.at)));
        item.appendChild(head);
        var thoughts = thoughtsBlock(message.reasoning);
        if (thoughts) item.appendChild(thoughts);
        var say = el("div", "muse-say ocean-md");
        say.innerHTML = mdRender(message.text);
        item.appendChild(say);
        if (message.image && Array.isArray(message.image.items) && message.image.items.length) {
          var media = el("div", "muse-images ocean-md");
          media.innerHTML = mdRender(message.image.items.map(function (entry) {
            return entry && entry.url ? "![Generated image](" + entry.url + ")" : "";
          }).filter(Boolean).join("\n\n"));
          item.appendChild(media);
        }
        if (message.imageError) item.appendChild(el("div", "muse-image-error", "Image could not be generated: " + message.imageError));
        if (message.followUp) item.appendChild(el("div", "muse-ask", message.followUp));
        if (Array.isArray(message.actions) && message.actions.length) {
          var actions = el("div", "actions");
          message.actions.forEach(function (action) {
            actions.appendChild(renderActionCard(action, message));
          });
          item.appendChild(actions);
        }
        var meta = el("div", "muse-meta");
        var copy = el("button", null, "Copy");
        copy.type = "button";
        copy.addEventListener("click", function () {
          copyText(message.text).then(function () { toast("Copied"); }, function () { toast("Copy blocked here"); });
        });
        var again = el("button", null, "Say again");
        again.type = "button";
        again.addEventListener("click", function () { speak(message.text, { force: true }); });
        meta.appendChild(copy);
        meta.appendChild(again);
        item.appendChild(meta);
        host.appendChild(item);
      }
    });
    host.scrollTop = host.scrollHeight;
  }

  function renderPending() {
    var host = $("thread");
    var item = el("div", "msg msg-muse");
    var head = el("div", "muse-head");
    head.appendChild(svgIcon("mark"));
    head.appendChild(el("span", null, "Muse · working"));
    item.appendChild(head);
    item.appendChild(el("div", "muse-say pending", "Working on it…"));
    host.appendChild(item);
    host.scrollTop = host.scrollHeight;
    return item;
  }

  /* ---------------- actions ---------------- */

  function actionDetail(action) {
    switch (action.type) {
      case "call":
        return (action.name ? action.name + " · " : "") + action.number;
      case "text":
        return (action.name ? action.name + " · " : "") + action.number;
      case "email":
        return action.to;
      case "map":
        return action.destination + " · " + action.mode;
      case "calendar":
        return formatDateTime(action.start) + (action.location ? " · " + action.location : "");
      case "reminder":
        return formatDateTime(action.at);
      case "open":
        return action.url;
      case "share":
      case "copy":
        return truncate(action.text, 180);
      case "contact":
        return [action.phone, action.email].filter(Boolean).join(" · ");
      case "read":
        return "Muse reads it out loud";
      case "goal":
        return action.title || "Saves to your goals";
      case "search":
        return action.query;
      case "note":
        return action.title;
      default:
        return "";
    }
  }

  function actionBody(action) {
    if (action.type === "text" || action.type === "copy" || action.type === "read" || action.type === "share") return action.body || action.text || "";
    if (action.type === "email") return (action.subject ? "Subject: " + action.subject + "\n\n" : "") + (action.body || "");
    if (action.type === "note") return truncate(action.text || "", 320);
    if (action.type === "goal") return action.detail || "";
    return "";
  }

  function renderActionCard(action, message) {
    var card = el("article", "action");
    card.dataset.kind = action.type;
    card.dataset.id = action.id;

    var top = el("div", "action-top");
    var kind = el("span", "action-kind");
    kind.appendChild(svgIcon(ICONS[action.type] || "link"));
    kind.appendChild(document.createTextNode(KIND_LABEL[action.type] || "Action"));
    var stateEl = el("span", "action-state", "Ready");
    top.appendChild(kind);
    top.appendChild(stateEl);
    card.appendChild(top);

    card.appendChild(el("h3", null, action.label || KIND_LABEL[action.type] || "Action"));
    var detail = actionDetail(action);
    if (detail) card.appendChild(el("p", "action-detail", detail));

    var body = actionBody(action);
    if (body) card.appendChild(el("div", "action-draft", body));

    if (action.type === "goal" && Array.isArray(action.steps) && action.steps.length) {
      var stepList = el("ol", "action-list");
      action.steps.forEach(function (step) {
        stepList.appendChild(el("li", null, step));
      });
      card.appendChild(stepList);
    }

    if (action.type === "calendar" || action.type === "reminder") {
      var time = el("div", "action-time");
      time.appendChild(svgIcon("calendar"));
      time.appendChild(el("span", null, action.type === "reminder" ? "Alerts at " + formatDateTime(action.at) : "Starts " + formatDateTime(action.start)));
      card.appendChild(time);
    }

    var buttons = el("div", "action-buttons");
    var primary = el("button", "btn primary", primaryLabel(action));
    primary.type = "button";
    primary.addEventListener("click", function () { runAction(action, card); });
    buttons.appendChild(primary);

    if (action.type === "text" || action.type === "email") {
      var edit = el("button", "btn ghost", "Edit");
      edit.type = "button";
      edit.addEventListener("click", function () { openReview(action); });
      buttons.appendChild(edit);
    } else if (action.type === "call" || action.type === "map" || action.type === "contact") {
      var copyDetail = el("button", "btn ghost", "Copy details");
      copyDetail.type = "button";
      copyDetail.addEventListener("click", function () {
        copyText(actionDetail(action)).then(function () { toast("Copied"); }, function () { toast("Copy blocked here"); });
      });
      buttons.appendChild(copyDetail);
    } else if (action.type === "open") {
      var copyLink = el("button", "btn ghost", "Copy link");
      copyLink.type = "button";
      copyLink.addEventListener("click", function () {
        copyText(action.url).then(function () { toast("Link copied"); }, function () { toast("Copy blocked here"); });
      });
      buttons.appendChild(copyLink);
    } else if (action.type === "read") {
      var stop = el("button", "btn ghost", "Stop");
      stop.type = "button";
      stop.addEventListener("click", stopSpeaking);
      buttons.appendChild(stop);
    }

    card.appendChild(buttons);
    return card;
  }

  function primaryLabel(action) {
    switch (action.type) {
      case "call": return "Call";
      case "text": return "Open Messages";
      case "email": return "Open Mail";
      case "map": return "Directions";
      case "calendar": return "Add to calendar";
      case "reminder": return "Add reminder";
      case "open": return "Open link";
      case "share": return "Share";
      case "copy": return "Copy";
      case "contact": return "Save contact";
      case "read": return "Read aloud";
      case "goal": return "Save goal";
      case "search": return "Search";
      case "note": return "Download note";
      default: return "Do it";
    }
  }

  function markAction(card, text) {
    if (!card) return;
    var stateEl = card.querySelector(".action-state");
    if (stateEl) {
      stateEl.textContent = text;
      if (/opened|copied|added|saved|read|shared/i.test(text)) stateEl.classList.add("done");
    }
    var primary = card.querySelector(".btn.primary");
    if (primary) primary.disabled = true;
  }

  function logActivity(action, status) {
    var stored = Object.assign({}, action);
    ["body", "text", "notes"].forEach(function (key) {
      if (typeof stored[key] === "string") stored[key] = stored[key].slice(0, 4000);
    });
    state.activity.unshift({
      id: "log_" + Math.random().toString(36).slice(2, 9),
      type: action.type,
      label: action.label || KIND_LABEL[action.type] || "Action",
      detail: actionDetail(action),
      at: Date.now(),
      status: status || "Done",
      action: stored,
    });
    state.activity = state.activity.slice(0, 100);
    saveActivity();
    if (state.currentView === "activity") renderActivity();
  }

  async function runAction(action, card, overrides) {
    var value = Object.assign({}, action, overrides || {});
    try {
      if (value.type === "call") {
        window.location.href = "tel:" + String(value.number).replace(/[^\d+]/g, "");
        markAction(card, "Opened phone");
        logActivity(value, "Opened phone");
      } else if (value.type === "text") {
        window.location.href = "sms:" + String(value.number).replace(/[^\d+]/g, "") + "?&body=" + encodeURIComponent(value.body || "");
        markAction(card, "Opened Messages");
        logActivity(value, "Opened Messages");
      } else if (value.type === "email") {
        window.location.href = "mailto:" + String(value.to || "") +
          "?subject=" + encodeURIComponent(value.subject || "") +
          "&body=" + encodeURIComponent(value.body || "");
        markAction(card, "Opened Mail");
        logActivity(value, "Opened Mail");
      } else if (value.type === "map") {
        window.open(mapsUrl(value), "_blank", "noopener");
        markAction(card, "Opened maps");
        logActivity(value, "Opened maps");
      } else if (value.type === "calendar" || value.type === "reminder") {
        downloadFile(value.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 50) + ".ics", calendarFile(value), "text/calendar");
        markAction(card, "Added");
        logActivity(value, "Calendar file downloaded");
        toast("Open the downloaded .ics to add it to your calendar");
      } else if (value.type === "open") {
        var opened = window.open(value.url, "_blank", "noopener");
        if (!opened) window.location.href = value.url;
        markAction(card, "Opened");
        logActivity(value, "Opened link");
      } else if (value.type === "share") {
        if (navigator.share) {
          await navigator.share({ title: value.label || "Ocean Muse", text: value.text, url: value.url || undefined });
          markAction(card, "Shared");
          logActivity(value, "Shared");
        } else {
          await copyText(value.text + (value.url ? "\n" + value.url : ""));
          markAction(card, "Copied");
          logActivity(value, "Copied");
          toast("Copied to the clipboard");
        }
      } else if (value.type === "copy") {
        await copyText(value.text);
        markAction(card, "Copied");
        logActivity(value, "Copied");
        toast("Copied");
      } else if (value.type === "contact") {
        downloadFile(value.name.replace(/[^\w\- ]+/g, "").trim().slice(0, 50) + ".vcf", contactFile(value), "text/vcard");
        markAction(card, "Saved");
        logActivity(value, "Contact downloaded");
        toast("Open the .vcf to add the contact");
      } else if (value.type === "read") {
        speak(value.text, { force: true });
        markAction(card, "Reading");
        logActivity(value, "Read aloud");
      } else if (value.type === "goal") {
        saveGoal(value);
        markAction(card, "Saved");
        logActivity(value, "Goal saved");
      } else if (value.type === "search") {
        window.open("https://www.google.com/search?q=" + encodeURIComponent(value.query), "_blank", "noopener");
        markAction(card, "Opened search");
        logActivity(value, "Opened search");
      } else if (value.type === "note") {
        downloadFile((value.title || "ocean-muse-note").replace(/[^\w\- ]+/g, "").trim().slice(0, 50) + ".md", value.text, "text/markdown");
        markAction(card, "Downloaded");
        logActivity(value, "Note downloaded");
      }
      if (navigator.vibrate) navigator.vibrate(8);
    } catch (error) {
      if (error && error.name === "AbortError") return;
      toast(error.message || "That action did not open.");
    }
  }

  /* ---------------- action file formats ---------------- */

  function mapsUrl(action) {
    var destination = encodeURIComponent(action.destination);
    var origin = state.location ? state.location.lat + "," + state.location.lon : "";
    var apple = state.settings.maps === "apple" ||
      (state.settings.maps === "auto" && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent));
    if (apple) {
      var flags = { drive: "d", walk: "w", transit: "r", bike: "b" };
      return "https://maps.apple.com/?daddr=" + destination +
        (origin ? "&saddr=" + encodeURIComponent(origin) : "") +
        "&dirflg=" + (flags[action.mode] || "d");
    }
    return "https://www.google.com/maps/dir/?api=1&destination=" + destination +
      (origin ? "&origin=" + encodeURIComponent(origin) : "") +
      "&travelmode=" + (action.mode || "drive");
  }

  function icsDate(date) {
    return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }

  function icsText(value) {
    return String(value || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  }

  function calendarFile(action) {
    var isReminder = action.type === "reminder";
    var start = new Date(isReminder ? action.at : action.start);
    var end = isReminder ? new Date(start.getTime() + 10 * 60 * 1000) : new Date(action.end || start.getTime() + 60 * 60 * 1000);
    var stamp = icsDate(new Date());
    var lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Ocean Muse//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      "UID:muse-" + Date.now() + "@ocean.ai",
      "DTSTAMP:" + stamp,
      "DTSTART:" + icsDate(start),
      "DTEND:" + icsDate(end),
      "SUMMARY:" + icsText(action.title),
    ];
    if (action.location) lines.push("LOCATION:" + icsText(action.location));
    if (action.notes) lines.push("DESCRIPTION:" + icsText(action.notes));
    lines.push("BEGIN:VALARM", isReminder ? "TRIGGER:PT0M" : "TRIGGER:-PT15M", "ACTION:DISPLAY", "DESCRIPTION:" + icsText(action.title), "END:VALARM");
    lines.push("END:VEVENT", "END:VCALENDAR");
    return lines.join("\r\n");
  }

  function contactFile(action) {
    var lines = ["BEGIN:VCARD", "VERSION:3.0", "FN:" + icsText(action.name)];
    if (action.org) lines.push("ORG:" + icsText(action.org));
    if (action.phone) lines.push("TEL;TYPE=CELL:" + icsText(action.phone));
    if (action.email) lines.push("EMAIL;TYPE=HOME:" + icsText(action.email));
    lines.push("END:VCARD");
    return lines.join("\r\n");
  }

  function downloadFile(name, content, mime) {
    var blob = new Blob([content], { type: mime || "text/plain" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      link.remove();
    }, 4000);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      try {
        var area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        var ok = document.execCommand("copy");
        area.remove();
        if (ok) resolve();
        else reject(new Error("Copy was blocked."));
      } catch (error) {
        reject(error);
      }
    });
  }

  /* ---------------- review sheet ---------------- */

  function openReview(action) {
    state.reviewAction = action;
    var title = $("review-title");
    var fields = $("review-fields");
    var open = $("review-open");
    fields.innerHTML = "";
    if (action.type === "text") {
      title.textContent = "Review the message";
      addReviewField(fields, "To", "review-to", action.number, "tel");
      addReviewField(fields, "Message", "review-body", action.body, "textarea");
      open.textContent = "Open Messages";
    } else {
      title.textContent = "Review the email";
      addReviewField(fields, "To", "review-to", action.to, "email");
      addReviewField(fields, "Subject", "review-subject", action.subject, "text");
      addReviewField(fields, "Message", "review-body", action.body, "textarea");
      open.textContent = "Open Mail";
    }
    $("review-dialog").showModal();
    setTimeout(function () { $("review-to") && $("review-to").focus(); }, 50);
  }

  function addReviewField(host, labelText, id, value, kind) {
    var label = el("label", "field");
    label.appendChild(el("span", null, labelText));
    var input;
    if (kind === "textarea") {
      input = document.createElement("textarea");
      input.rows = 6;
    } else {
      input = document.createElement("input");
      input.type = kind === "email" ? "email" : "text";
    }
    input.id = id;
    input.value = value || "";
    label.appendChild(input);
    host.appendChild(label);
  }

  async function submitReview(event) {
    event.preventDefault();
    var action = state.reviewAction;
    if (!action) return;
    var copy = Object.assign({}, action, {
      number: action.type === "text" ? $("review-to").value.trim() : action.number,
      to: action.type === "email" ? $("review-to").value.trim() : action.to,
      subject: action.type === "email" ? $("review-subject").value.trim() : action.subject,
      body: $("review-body").value,
    });
    $("review-dialog").close();
    state.reviewAction = null;
    await runAction(copy, null);
  }

  /* ---------------- goals ---------------- */

  function saveGoal(goal) {
    var exists = state.goals.some(function (item) {
      return String(item.title).toLowerCase() === String(goal.title).toLowerCase();
    });
    if (exists) {
      toast("That goal is already saved");
      return;
    }
    state.goals.unshift({
      id: "goal_" + Math.random().toString(36).slice(2, 9),
      title: goal.title,
      detail: goal.detail || "",
      due: goal.due || null,
      steps: (goal.steps || []).map(function (step) { return { text: step, done: false }; }),
      done: false,
      createdAt: Date.now(),
    });
    saveGoals();
    renderGoals();
    toast("Goal saved");
  }

  function renderGoals() {
    var host = $("goals-list");
    if (!host) return;
    host.innerHTML = "";
    if (!state.goals.length) {
      var empty = el("div", "empty");
      empty.appendChild(el("strong", null, "No goals yet"));
      empty.appendChild(document.createTextNode("Add one here, or ask Muse to plan something and save the goal it proposes."));
      host.appendChild(empty);
      return;
    }
    state.goals.forEach(function (goal) {
      var card = el("article", "goal" + (goal.done ? " done" : ""));
      var top = el("div", "goal-top");
      var copy = el("div");
      copy.appendChild(el("h3", null, goal.title));
      if (goal.detail) copy.appendChild(el("p", null, goal.detail));
      if (goal.due) {
        var due = el("div", "goal-due");
        due.appendChild(svgIcon("calendar"));
        due.appendChild(el("span", null, "Target " + formatDate(goal.due)));
        copy.appendChild(due);
      }
      top.appendChild(copy);
      var doneButton = el("button", "btn sm ghost", goal.done ? "Reopen" : "Done");
      doneButton.type = "button";
      doneButton.addEventListener("click", function () {
        goal.done = !goal.done;
        if (goal.done) goal.steps.forEach(function (step) { step.done = true; });
        saveGoals();
        renderGoals();
      });
      top.appendChild(doneButton);
      card.appendChild(top);

      if (goal.steps && goal.steps.length) {
        var list = el("ul", "steps");
        goal.steps.forEach(function (step, index) {
          var item = el("li", step.done ? "done" : "");
          var toggle = el("button");
          toggle.type = "button";
          toggle.setAttribute("aria-label", step.done ? "Mark step not done" : "Mark step done");
          toggle.appendChild(svgIcon("check"));
          toggle.addEventListener("click", function () {
            step.done = !step.done;
            saveGoals();
            renderGoals();
          });
          item.appendChild(toggle);
          item.appendChild(el("span", null, step.text));
          list.appendChild(item);
        });
        card.appendChild(list);
      }

      var actions = el("div", "goal-actions");
      var plan = el("button", "btn sm ghost", "Plan with Muse");
      plan.type = "button";
      plan.addEventListener("click", function () {
        switchTab("agent");
        var input = $("input");
        input.value = "Help me plan this goal: " + goal.title + "." + (goal.detail ? " " + goal.detail : "") + " Give me the next three small steps I can take from my phone.";
        autoGrow();
        input.focus();
      });
      actions.appendChild(plan);
      if (goal.due) {
        var remind = el("button", "btn sm ghost", "Remind me");
        remind.type = "button";
        remind.addEventListener("click", function () {
          var date = new Date(goal.due);
          date.setHours(9, 0, 0, 0);
          runAction({
            id: "goal-reminder-" + goal.id,
            type: "reminder",
            label: "Remind me: " + goal.title,
            title: goal.title,
            at: date.toISOString(),
            notes: goal.detail || "",
          }, null);
        });
        actions.appendChild(remind);
      }
      var remove = el("button", "btn sm danger", "Delete");
      remove.type = "button";
      remove.addEventListener("click", function () {
        if (!confirm("Delete this goal?")) return;
        state.goals = state.goals.filter(function (item) { return item.id !== goal.id; });
        saveGoals();
        renderGoals();
      });
      actions.appendChild(remove);
      card.appendChild(actions);
      host.appendChild(card);
    });
  }

  /* ---------------- activity ---------------- */

  function renderActivity() {
    var host = $("activity-list");
    if (!host) return;
    host.innerHTML = "";
    if (!state.activity.length) {
      var empty = el("div", "empty");
      empty.appendChild(el("strong", null, "Nothing here yet"));
      empty.appendChild(document.createTextNode("When you open a call, message, direction or calendar from Muse, it lands here so you can repeat it."));
      host.appendChild(empty);
      return;
    }
    state.activity.forEach(function (entry) {
      var row = el("div", "activity-row");
      var icon = el("div", "activity-icon");
      icon.appendChild(svgIcon(ICONS[entry.type] || "activity"));
      row.appendChild(icon);
      var copy = el("div", "activity-copy");
      copy.appendChild(el("strong", null, entry.label));
      copy.appendChild(el("span", null, timeAgo(entry.at) + " · " + entry.status));
      row.appendChild(copy);
      var repeat = el("button", "btn sm ghost", "Repeat");
      repeat.type = "button";
      repeat.addEventListener("click", function () { runAction(entry.action, null); });
      row.appendChild(repeat);
      host.appendChild(row);
    });
  }

  /* ---------------- ideas ---------------- */

  function renderIdeas() {
    var host = $("ideas-list");
    if (!host) return;
    host.innerHTML = "";
    IDEAS.forEach(function (group) {
      var section = el("section", "idea-group");
      section.appendChild(el("h3", null, group.group));
      section.appendChild(el("p", null, group.blurb));
      group.items.forEach(function (idea) {
        var button = el("button", "idea");
        button.type = "button";
        button.appendChild(el("strong", null, idea.title));
        button.appendChild(el("span", null, idea.note));
        button.addEventListener("click", function () {
          switchTab("agent");
          $("input").value = idea.prompt;
          autoGrow();
          $("input").focus();
        });
        section.appendChild(button);
      });
      host.appendChild(section);
    });
  }

  /* ---------------- settings ---------------- */

  function fillVoiceSelect() {
    var select = $("setting-voice");
    if (!select) return;
    var current = state.settings.voiceURI;
    select.innerHTML = "";
    var auto = document.createElement("option");
    auto.value = "";
    auto.textContent = "Automatic (best female voice)";
    select.appendChild(auto);
    state.voices.slice().sort(function (a, b) { return scoreVoice(b) - scoreVoice(a); }).forEach(function (voice) {
      var option = document.createElement("option");
      option.value = voice.voiceURI;
      option.textContent = voice.name + " · " + voice.lang;
      select.appendChild(option);
    });
    select.value = current;
  }

  function renderSettings() {
    var body = $("sheet-body");
    body.innerHTML = "";

    var voiceSection = el("section");
    voiceSection.appendChild(el("h3", null, "Voice"));
    voiceSection.appendChild(settingRow("Speak replies aloud", "Muse reads her answer after each reply.", checkbox("setting-speak", state.settings.speak)));
    voiceSection.appendChild(settingRow("Hands-free", "Reopen the mic after she speaks.", checkbox("setting-handsfree", state.settings.handsFree)));
    var voiceField = el("label", "field");
    voiceField.appendChild(el("span", null, "Voice"));
    var select = document.createElement("select");
    select.id = "setting-voice";
    voiceField.appendChild(select);
    voiceSection.appendChild(voiceField);
    voiceSection.appendChild(rangeRow("Speed", "setting-rate", 0.6, 1.6, 0.02, state.settings.rate));
    voiceSection.appendChild(rangeRow("Pitch", "setting-pitch", 0.6, 1.6, 0.02, state.settings.pitch));
    var hear = el("button", "btn sm ghost", "Hear her");
    hear.type = "button";
    hear.addEventListener("click", function () { speak("Hello. This is the voice you have given me. I can go faster, slower, higher or lower.", { force: true }); });
    voiceSection.appendChild(hear);
    body.appendChild(voiceSection);

    var accessSection = el("section");
    accessSection.appendChild(el("h3", null, "Reading and layout"));
    accessSection.appendChild(settingRow("High contrast", "Stronger text and borders.", checkbox("setting-contrast", state.settings.contrast)));
    var scaleRow = el("div", "setting-row");
    var scaleCopy = el("div", "setting-copy");
    scaleCopy.appendChild(el("strong", null, "Text size"));
    scaleCopy.appendChild(el("small", null, "Make Muse easier to read."));
    var scaleSelect = document.createElement("select");
    scaleSelect.id = "setting-scale";
    [["0.92", "Small"], ["1", "Default"], ["1.12", "Large"], ["1.24", "Larger"]].forEach(function (pair) {
      var option = document.createElement("option");
      option.value = pair[0];
      option.textContent = pair[1];
      if (String(state.settings.textScale) === pair[0]) option.selected = true;
      scaleSelect.appendChild(option);
    });
    scaleRow.appendChild(scaleCopy);
    scaleRow.appendChild(scaleSelect);
    accessSection.appendChild(scaleRow);
    body.appendChild(accessSection);

    var mapsSection = el("section");
    mapsSection.appendChild(el("h3", null, "Directions"));
    var mapsRow = el("div", "setting-row");
    var mapsCopy = el("div", "setting-copy");
    mapsCopy.appendChild(el("strong", null, "Maps app"));
    mapsCopy.appendChild(el("small", null, "Where directions open."));
    var mapsSelect = document.createElement("select");
    mapsSelect.id = "setting-maps";
    [["auto", "Automatic"], ["apple", "Apple Maps"], ["google", "Google Maps"]].forEach(function (pair) {
      var option = document.createElement("option");
      option.value = pair[0];
      option.textContent = pair[1];
      if (state.settings.maps === pair[0]) option.selected = true;
      mapsSelect.appendChild(option);
    });
    mapsRow.appendChild(mapsCopy);
    mapsRow.appendChild(mapsSelect);
    mapsSection.appendChild(mapsRow);
    body.appendChild(mapsSection);

    var aboutSection = el("section");
    aboutSection.appendChild(el("h3", null, "About you"));
    aboutSection.appendChild(el("p", "settings-note", "Muse keeps these on this device and uses them when you ask for somewhere by name. Never put a password or a card number here."));
    aboutSection.appendChild(textSetting("Your name", "setting-name", state.settings.name, "e.g. Ashton"));
    aboutSection.appendChild(textSetting("Home", "setting-home", state.settings.home, "e.g. 12 Main Street, Dublin"));
    aboutSection.appendChild(textSetting("Work", "setting-work", state.settings.work, "e.g. Grand Canal Dock"));
    body.appendChild(aboutSection);

    var deviceSection = el("section");
    deviceSection.appendChild(el("h3", null, "This device"));
    var dataNote = el("p", "settings-note", "Your key stays in this browser. The thread, goals and activity live here too, not on the server.");
    deviceSection.appendChild(dataNote);
    var openConsole = el("a", "btn sm ghost", "Open the console");
    openConsole.href = "/";
    deviceSection.appendChild(openConsole);
    var changeKey = el("button", "btn sm ghost", "Change key");
    changeKey.type = "button";
    changeKey.style.marginLeft = "7px";
    changeKey.addEventListener("click", function () {
      try {
        localStorage.removeItem(KEY_STORAGE);
        localStorage.removeItem(LEGACY_KEY_STORAGE);
      } catch (error) {}
      state.key = "";
      $("sheet").close();
      showGate("");
    });
    deviceSection.appendChild(changeKey);
    var clear = el("button", "btn sm danger", "Clear Muse data");
    clear.type = "button";
    clear.style.marginLeft = "7px";
    clear.addEventListener("click", function () {
      if (!confirm("Clear the thread, goals and activity on this device? Your key stays.")) return;
      localStorage.removeItem(THREAD_KEY);
      localStorage.removeItem(GOALS_KEY);
      localStorage.removeItem(ACTIVITY_KEY);
      state.thread = [];
      state.goals = [];
      state.activity = [];
      renderThread();
      renderGoals();
      renderActivity();
      seedThread();
      toast("Cleared");
    });
    deviceSection.appendChild(clear);
    var install = el("div", "install-hint", "To keep Muse on your home screen: on iPhone, tap Share then Add to Home Screen. On Android, open the browser menu and choose Install app.");
    deviceSection.appendChild(install);
    body.appendChild(deviceSection);

    fillVoiceSelect();
    wireSettings();
  }

  function settingRow(title, note, control) {
    var row = el("div", "setting-row");
    var copy = el("div", "setting-copy");
    copy.appendChild(el("strong", null, title));
    copy.appendChild(el("small", null, note));
    row.appendChild(copy);
    row.appendChild(control);
    return row;
  }

  function checkbox(id, checked) {
    var input = document.createElement("input");
    input.type = "checkbox";
    input.id = id;
    input.checked = Boolean(checked);
    return input;
  }

  function textSetting(title, id, value, placeholder) {
    var field = el("label", "field");
    field.appendChild(el("span", null, title));
    var input = document.createElement("input");
    input.type = "text";
    input.id = id;
    input.value = value || "";
    input.placeholder = placeholder || "";
    input.autocomplete = "off";
    field.appendChild(input);
    return field;
  }

  function rangeRow(title, id, min, max, step, value) {
    var row = el("div", "setting-row");
    var copy = el("div", "setting-copy");
    copy.appendChild(el("strong", null, title));
    var input = document.createElement("input");
    input.type = "range";
    input.id = id;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    row.appendChild(copy);
    row.appendChild(input);
    return row;
  }

  function wireSettings() {
    var speak = $("setting-speak");
    if (speak) speak.addEventListener("change", function () {
      state.settings.speak = speak.checked;
      saveSettings();
      updateVoiceButton();
      if (speak.checked) speak("Voice on.", { force: true });
    });
    var hands = $("setting-handsfree");
    if (hands) hands.addEventListener("change", function () {
      state.settings.handsFree = hands.checked;
      saveSettings();
    });
    var voice = $("setting-voice");
    if (voice) voice.addEventListener("change", function () {
      state.settings.voiceURI = voice.value;
      saveSettings();
      speak("This is me.", { force: true });
    });
    var rate = $("setting-rate");
    if (rate) rate.addEventListener("input", function () {
      state.settings.rate = Number(rate.value) || 1;
      saveSettings();
    });
    var pitch = $("setting-pitch");
    if (pitch) pitch.addEventListener("input", function () {
      state.settings.pitch = Number(pitch.value) || 1;
      saveSettings();
    });
    var contrast = $("setting-contrast");
    if (contrast) contrast.addEventListener("change", function () {
      state.settings.contrast = contrast.checked;
      saveSettings();
      applyAppearance();
    });
    var scale = $("setting-scale");
    if (scale) scale.addEventListener("change", function () {
      state.settings.textScale = Number(scale.value) || 1;
      saveSettings();
      applyAppearance();
    });
    var maps = $("setting-maps");
    if (maps) maps.addEventListener("change", function () {
      state.settings.maps = maps.value;
      saveSettings();
    });
    ["name", "home", "work"].forEach(function (key) {
      var field = $("setting-" + key);
      if (field) field.addEventListener("change", function () {
        state.settings[key] = field.value.trim();
        saveSettings();
      });
    });
  }

  function applyAppearance() {
    document.body.classList.toggle("contrast", Boolean(state.settings.contrast));
    document.documentElement.style.setProperty("--text-scale", String(state.settings.textScale || 1));
    updateVoiceButton();
  }

  function updateVoiceButton() {
    var button = $("voice-btn");
    if (!button) return;
    button.classList.toggle("off", !state.settings.speak);
    button.setAttribute("aria-label", state.settings.speak ? "Turn voice off" : "Turn voice on");
  }

  /* ---------------- suggestions and composer ---------------- */

  function renderSuggestions() {
    var host = $("suggestions");
    host.innerHTML = "";
    var items = [
      ["Call someone", "Call "],
      ["Text an update", "Text someone that I am running ten minutes late. Ask me for the number first."],
      ["Directions home", "Directions home."],
      ["Remind me", "Remind me to "],
    ];
    items.forEach(function (pair) {
      var button = el("button", "suggestion", pair[0]);
      button.type = "button";
      button.addEventListener("click", function () {
        $("input").value = pair[1];
        autoGrow();
        $("input").focus();
      });
      host.appendChild(button);
    });
  }

  function autoGrow() {
    var input = $("input");
    input.style.height = "auto";
    input.style.height = Math.min(150, input.scrollHeight) + "px";
  }

  function formatMuseBytes(bytes) {
    if (!Number.isFinite(bytes) || !bytes) return "";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  }

  function formatMuseDuration(seconds) {
    if (!Number.isFinite(seconds)) return "";
    var total = Math.round(seconds);
    return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
  }

  function renderAttachments() {
    var host = $("attachments");
    host.innerHTML = "";
    if (!state.attachment) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    var chip = el("div", "attach");
    var kindLabel = state.attachment.kind === "image" ? "Photo" : state.attachment.kind === "audio" ? "Audio" : state.attachment.kind === "video" ? "Video" : "File";
    var detail = [formatMuseDuration(state.attachment.duration_seconds), formatMuseBytes(state.attachment.size)].filter(Boolean).join(" · ");
    chip.appendChild(el("span", null, kindLabel + " · " + state.attachment.filename + (detail ? " (" + detail + ")" : "")));
    var remove = el("button", null, "×");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove file");
    remove.addEventListener("click", function () {
      if (state.attachment && state.attachment.preview) URL.revokeObjectURL(state.attachment.preview);
      state.attachment = null;
      renderAttachments();
    });
    chip.appendChild(remove);
    host.appendChild(chip);
  }

  function setBusy(busy) {
    state.busy = busy;
    $("send").disabled = busy;
    $("mic").disabled = busy;
  }

  async function send(text, options) {
    options = options || {};
    var input = $("input");
    var message = String(text || input.value || "").trim();
    if (!message && state.attachment) message = "Read this for me.";
    if (!message) { input.focus(); return; }
    if (state.busy) return;
    if (message.length > 4000) message = message.slice(0, 4000);

    var attachment = state.attachment;
    setBusy(true);
    setStatus("Thinking", "busy");
    input.value = "";
    autoGrow();
    state.attachment = null;
    renderAttachments();

    var history = state.thread
      .filter(function (item) { return item && (item.role === "user" || item.role === "muse"); })
      .slice(-10)
      .map(function (item) { return { role: item.role === "muse" ? "assistant" : "user", content: item.text }; });

    threadMessage("user", message, attachment ? { file: attachment.filename } : {});
    var bubble = renderPending();
    try {
      var body = { message: message, history: history, device: devicePayload() };
      if (attachment) body.file_id = attachment.file_id;
      var result = await api("/v1/muse", { method: "POST", body: body });
      bubble.remove();
      var actions = Array.isArray(result.actions) ? result.actions.slice() : [];
      if (result.goal && !actions.some(function (action) { return action.type === "goal"; })) {
        actions.push(Object.assign({ id: "act_goal_" + Date.now(), type: "goal", label: "Save goal: " + result.goal.title }, result.goal));
      }
      threadMessage("muse", result.reply || (result.image ? "Here is the image." : "I have that ready."), {
        actions: actions,
        followUp: result.follow_up || null,
        model: result.model || null,
        reasoning: result.reasoning || "",
        image: result.image || null,
        imageError: result.image_error || null,
      });
      setStatus("Ready", "live");
      if (state.settings.speak) speak(result.reply || "");
    } catch (error) {
      bubble.remove();
      var messageText;
      if (error.status === 401) {
        messageText = "That key was not accepted. Tap the gear and reconnect, or open the console for a new link.";
      } else if (error.status === 503) {
        messageText = "Muse needs a model. Open the console, connect a provider, then come back.";
      } else if (error.status === 429) {
        messageText = "Muse is at the rate limit. " + (error.message || "Try again shortly.");
      } else {
        messageText = error.message || "That did not go through.";
      }
      threadMessage("muse", messageText, { error: true });
      setStatus("Needs attention", "error");
    } finally {
      setBusy(false);
      if (attachment && attachment.preview) URL.revokeObjectURL(attachment.preview);
      if (!state.settings.speak) setStatus("Ready", "live");
    }
  }

  /* ---------------- navigation ---------------- */

  function switchTab(name) {
    if (!["agent", "goals", "activity", "ideas"].includes(name)) name = "agent";
    state.currentView = name;
    $$(".view").forEach(function (view) { view.classList.toggle("active", view.dataset.view === name); });
    $$(".tab").forEach(function (tab) { tab.classList.toggle("active", tab.dataset.tab === name); });
    if (name === "goals") renderGoals();
    if (name === "activity") renderActivity();
    if (name === "ideas") renderIdeas();
    if (name === "agent") {
      var thread = $("thread");
      thread.scrollTop = thread.scrollHeight;
    }
    try { history.replaceState(null, "", "#" + name); } catch (error) {}
  }

  /* ---------------- boot ---------------- */

  function seedThread() {
    if (state.thread.length) return;
    threadMessage("muse", "Muse here. Tell me what you need done, or tap Talk and say it. I can call, text, email, give directions, add something to your calendar, read text aloud, and turn a photo into words.", { actions: [], welcome: true });
  }

  function showGate(message) {
    $("boot").hidden = true;
    $("app").hidden = true;
    $("gate").hidden = false;
    $("gate-error").textContent = message || "";
  }

  async function connect(key) {
    state.key = String(key || "").trim();
    if (!state.key) { showGate(""); return; }
    try {
      var me = await api("/v1/me");
      state.me = me;
      try { localStorage.setItem(KEY_STORAGE, state.key); } catch (error) {}
      $("gate").hidden = true;
      $("boot").hidden = true;
      $("app").hidden = false;
      renderThread();
      seedThread();
      renderThread();
      renderGoals();
      renderActivity();
      renderIdeas();
      renderSuggestions();
      renderSettings();
      applyAppearance();
      var hash = (location.hash || "").replace("#", "");
      switchTab(["agent", "goals", "activity", "ideas"].includes(hash) ? hash : "agent");
      if (state.shared) {
        var sharedInput = $("input");
        if (sharedInput) {
          sharedInput.value = state.shared;
          autoGrow();
          sharedInput.focus();
        }
        state.shared = "";
        toast("Shared into Muse. Add a word or send it.");
      }
      setStatus("Ready", "live");
    } catch (error) {
      showGate(error.status === 401 ? "That key was not accepted. Check it and try again." : (error.message || "Could not reach the endpoint."));
    }
  }

  function wire() {
    $("gate-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var key = $("gate-key").value.trim();
      if (!key) return;
      connect(key);
    });
    $("composer").addEventListener("submit", function (event) {
      event.preventDefault();
      send();
    });
    $("input").addEventListener("input", autoGrow);
    $("input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    });
    $("mic").addEventListener("click", startListening);
    $("look").addEventListener("click", function () { $("file-input").click(); });
    $("file-input").addEventListener("change", uploadAttachment);
    $("locate").addEventListener("click", toggleLocation);
    $("settings-btn").addEventListener("click", function () {
      renderSettings();
      $("sheet").showModal();
    });
    $("sheet-close").addEventListener("click", function () { $("sheet").close(); });
    $("voice-btn").addEventListener("click", function () {
      state.settings.speak = !state.settings.speak;
      saveSettings();
      updateVoiceButton();
      if (!state.settings.speak) stopSpeaking();
      toast(state.settings.speak ? "Voice on" : "Voice off");
    });
    $$(".tab").forEach(function (tab) {
      tab.addEventListener("click", function () { switchTab(tab.dataset.tab); });
    });
    $("new-goal").addEventListener("click", function () {
      $("goal-form").reset();
      $("goal-dialog").showModal();
    });
    $$("[data-close-goal]").forEach(function (button) {
      button.addEventListener("click", function () { $("goal-dialog").close(); });
    });
    $("goal-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var title = $("goal-title").value.trim();
      if (!title) return;
      state.goals.unshift({
        id: "goal_" + Math.random().toString(36).slice(2, 9),
        title: title,
        detail: $("goal-detail").value.trim(),
        due: $("goal-due").value || null,
        steps: [],
        done: false,
        createdAt: Date.now(),
      });
      saveGoals();
      renderGoals();
      $("goal-dialog").close();
      toast("Goal saved");
    });
    $("review-form").addEventListener("submit", submitReview);
    $("review-close").addEventListener("click", function () { $("review-dialog").close(); state.reviewAction = null; });
    $("review-cancel").addEventListener("click", function () { $("review-dialog").close(); state.reviewAction = null; });
    $("clear-activity").addEventListener("click", function () {
      if (!state.activity.length) return;
      if (!confirm("Clear the activity list?")) return;
      state.activity = [];
      saveActivity();
      renderActivity();
      toast("Activity cleared");
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        if ($("review-dialog").open) { $("review-dialog").close(); state.reviewAction = null; }
        else if ($("goal-dialog").open) $("goal-dialog").close();
        else if ($("sheet").open) $("sheet").close();
      }
    });
    if (state.synth) {
      loadVoices();
      state.synth.onvoiceschanged = loadVoices;
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(function () {});
    }
    window.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      state.installPrompt = event;
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) setStatus("Ready", "live");
    });
  }

  async function uploadAttachment(event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 150 * 1024 * 1024) {
      toast("That file is over 150 MB. Audio and video can be up to 10 minutes.");
      return;
    }
    setStatus("Uploading", "busy");
    try {
      var form = new FormData();
      form.append("file", file);
      var uploaded = await api("/v1/files", { method: "POST", body: form });
      state.attachment = {
        file_id: uploaded.id,
        filename: uploaded.filename || file.name,
        mime: uploaded.mime_type || uploaded.mime || file.type,
        kind: uploaded.kind,
        bytes: uploaded.bytes || file.size,
        size: uploaded.bytes || file.size,
        duration_seconds: uploaded.duration_seconds,
        preview: file.type.indexOf("image/") === 0 ? URL.createObjectURL(file) : null,
      };
      renderAttachments();
      setStatus("Ready", "live");
      var input = $("input");
      if (!input.value.trim()) input.placeholder = "Ask about this file…";
      input.focus();
    } catch (error) {
      setStatus("Ready", "live");
      toast(error.message || "The upload failed.");
    }
  }

  function toggleLocation() {
    if (state.location) {
      state.location = null;
      $("locate").classList.remove("live");
      $("tool-note").textContent = "";
      toast("Location off");
      return;
    }
    if (!navigator.geolocation) {
      toast("This browser has no location access.");
      return;
    }
    $("tool-note").textContent = "Finding you…";
    navigator.geolocation.getCurrentPosition(function (position) {
      state.location = {
        lat: position.coords.latitude,
        lon: position.coords.longitude,
        accuracy: position.coords.accuracy,
      };
      $("locate").classList.add("live");
      $("tool-note").textContent = "Location on";
      toast("Location on for this request");
    }, function (error) {
      $("tool-note").textContent = "";
      toast(error.code === 1 ? "Location permission was denied. You can still type the place." : "Could not get your location.");
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }

  function boot() {
    els = {
      thread: $("thread"),
      input: $("input"),
      send: $("send"),
      mic: $("mic"),
      look: $("look"),
      locate: $("locate"),
    };
    loadState();
    applyAppearance();
    wire();
    renderSuggestions();
    var params = new URLSearchParams(location.search);
    var linkToken = params.get("session") || params.get("access") || "";
    if (linkToken) {
      try { localStorage.setItem(KEY_STORAGE, linkToken); } catch (error) {}
      params.delete("session");
      params.delete("access");
    }
    var shared = [params.get("text"), params.get("url")].filter(Boolean).join("\n").trim();
    if (!shared && params.get("title")) shared = String(params.get("title")).trim();
    if (shared) {
      state.shared = shared.slice(0, 3500);
      params.delete("title");
      params.delete("text");
      params.delete("url");
    }
    if (linkToken || shared) {
      try { history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params.toString() : "") + location.hash); } catch (error) {}
    }
    var key = linkToken || localStorage.getItem(KEY_STORAGE) || localStorage.getItem(LEGACY_KEY_STORAGE) || "";
    if (key) connect(key);
    else showGate("");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
