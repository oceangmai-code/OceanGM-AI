(function () {
  "use strict";

  var KEY = "ocean.api.key";
  var WS_KEY = "ocean.studio.workspace";
  var RECENT_KEY = "ocean.studio.recent";
  var MAX_FILE_BYTES = 150 * 1024 * 1024;
  var MAX_ATTACHMENTS = 6;
  var ACCEPT = "audio/*,video/*,image/*,application/pdf,.txt,.md,.markdown,.csv,.json,.xml,.yaml,.yml,.html,.css,.js,.mjs,.ts,.tsx,.py,.sh,.sql,.log,.docx,.pptx,.xlsx";
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var BT = String.fromCharCode(96);
  var NL = String.fromCharCode(10);

  var KEYS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  var MODES = [
    ["major", "Major (Ionian)"], ["minor", "Natural minor"], ["dorian", "Dorian"],
    ["phrygian", "Phrygian"], ["lydian", "Lydian"], ["mixolydian", "Mixolydian"],
    ["harmonicMinor", "Harmonic minor"], ["melodicMinor", "Melodic minor"],
    ["pentatonicMajor", "Major pentatonic"], ["pentatonicMinor", "Minor pentatonic"], ["blues", "Blues"],
  ];
  var GENRES = ["pop", "rock", "hip-hop", "lofi", "jazz", "blues", "edm", "house", "techno", "cinematic", "synthwave", "folk", "country", "metal", "gospel", "ambient", "classical", "reggae", "latin", "afrobeat"];
  var PROGRESSIONS = [
    ["", "Auto from genre"],
    ["pop", "I–V–vi–IV (pop)"], ["pop-ballad", "vi–IV–I–V (ballad)"], ["rock", "I–IV–V–IV (rock)"],
    ["blues", "12-bar blues"], ["jazz", "ii–V–I–vi (jazz)"], ["lofi", "ii–V–I–vi (lofi)"],
    ["cinematic", "i–VI–III–VII (cinematic)"], ["epic", "i–VII–VI–VII (epic)"],
    ["edm", "vi–IV–I–V (EDM)"], ["synthwave", "i–VI–III–VII (synthwave)"],
    ["folk", "I–IV–I–V (folk)"], ["gospel", "I–IV–I–V (7ths)"], ["ambient", "i–VII–iv–VI (ambient)"],
    ["metal", "i–VI–VII–i (metal)"],
  ];
  var MUSIC_PROMPTS = [
    "A warm lofi beat for studying in the rain, E minor, 82 BPM",
    "A cinematic ten-minute rise from quiet piano to a full orchestra",
    "A bright gospel groove in Bb with seventh chords and a Hammond organ",
    "A late-night synthwave drive, F# minor, 104 BPM, neon and nostalgic",
    "An afrobeat celebration in G major with a rolling bassline and bright percussion",
  ];
  var MUSIC_QUESTIONS = [
    "Why does a ii–V–I feel like a resolution?",
    "How do I make a chorus lift without just adding volume?",
    "What should I change to stop a mix sounding muddy?",
    "Explain how to write a bridge that earns its place.",
  ];
  var WEB_QUERIES = [
    "What changed in the EU AI Act this year?",
    "Best open-source music models 2026",
    "How does a trust-region optimiser work?",
    "Current price of a Raspberry Pi 5",
  ];
  var RESEARCH_QUESTIONS = [
    "Compare the two best options and cite the sources.",
    "Give me the latest facts on this topic with links.",
    "Find the primary source and summarise it.",
    "What are the risks people are not talking about?",
  ];
  var AGENT_TASKS = [
    "Build a script that downloads the Hacker News front page, extracts the top ten stories and writes them to stories.csv.",
    "Write a Python script that inspects every file in uploads/ and prints its type, size and duration if it is media.",
    "Create a small markdown report on a topic you research, saved as report.md.",
    "Write and run a Node script that checks the workspace files for syntax errors and prints a summary.",
  ];
  var MUSIC_MAX_SECONDS = 600;

  var state = {
    me: null,
    busy: false,
    musicFile: null,
    webFile: null,
    agentFiles: [],
    theory: null,
    audioCtx: null,
    activeChord: null,
    composeSeed: "",
    musicBusy: false,
    agentAbort: null,
    webAbort: null,
    searchAbort: null,
    previewUrl: null,
    readerText: "",
  };

  function token() {
    var params = new URLSearchParams(location.search);
    var link = params.get("session") || params.get("key");
    if (link) {
      localStorage.setItem(KEY, link);
      params.delete("session");
      params.delete("key");
      var rest = params.toString();
      history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + (location.hash || ""));
    }
    return localStorage.getItem(KEY) || "";
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function linkify(text) {
    return bareLinks(text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, function (_, label, url) {
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + "</a>";
    }));
  }

  function bareLinks(html) {
    return html.replace(/(<a\b[^>]*>[\s\S]*?<\/a>)|(https?:\/\/[^\s<>"']+)/g, function (match, anchor, url) {
      if (anchor) return anchor;
      var clean = url.replace(/[.,;:!?)]+$/, "");
      return '<a href="' + clean + '" target="_blank" rel="noopener noreferrer">' + clean + "</a>" + url.slice(clean.length);
    });
  }

  function inlineMd(text) {
    var out = "";
    var codeParts = text.split(BT);
    for (var c = 0; c < codeParts.length; c += 1) {
      if (c % 2 === 1) {
        out += "<code>" + codeParts[c] + "</code>";
        continue;
      }
      var boldParts = codeParts[c].split("**");
      for (var b = 0; b < boldParts.length; b += 1) {
        if (b % 2 === 1) out += "<strong>" + linkify(boldParts[b]) + "</strong>";
        else out += linkify(boldParts[b]);
      }
    }
    return out;
  }

  function md(source) {
    if (window.OceanMarkdown && typeof window.OceanMarkdown.render === "function") {
      return window.OceanMarkdown.render(source || "");
    }
    var html = esc(source);
    var fences = html.split(BT + BT + BT);
    var blocks = [];
    for (var f = 0; f < fences.length; f += 1) {
      if (f % 2 === 1) {
        var code = fences[f];
        while (code.charAt(0) === NL) code = code.slice(1);
        while (code.charAt(code.length - 1) === NL) code = code.slice(0, -1);
        blocks.push("<pre>" + code + "</pre>");
      } else {
        blocks.push(inlineMd(fences[f]));
      }
    }
    var body = blocks.join("");
    var lines = body.split(NL);
    var out = "";
    var list = null;
    var para = [];
    function flush() { if (para.length) { out += "<p>" + para.join("<br>") + "</p>"; para = []; } }
    function closeList() { if (list) { out += "</" + list + ">"; list = null; } }
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var trimmed = line.trim();
      var bullet = trimmed.slice(0, 2) === "- " || trimmed.slice(0, 2) === "* " ? trimmed.slice(2) : null;
      var dot = trimmed.indexOf(". ");
      var digits = dot > 0 ? trimmed.slice(0, dot) : "";
      var numbered = !bullet && digits.length > 0 && digits.split("").every(function (char) { return char >= "0" && char <= "9"; }) ? trimmed.slice(dot + 2) : null;
      if (bullet) {
        flush();
        if (list !== "ul") { closeList(); out += "<ul>"; list = "ul"; }
        out += "<li>" + bullet + "</li>";
      } else if (numbered) {
        flush();
        if (list !== "ol") { closeList(); out += "<ol>"; list = "ol"; }
        out += "<li>" + numbered + "</li>";
      } else if (!trimmed) {
        flush(); closeList();
      } else {
        closeList(); para.push(line);
      }
    }
    closeList(); flush();
    return out;
  }

  function toast(message) {
    var el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("on");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.classList.remove("on"); }, 4200);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return "";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds)) return "";
    var total = Math.round(seconds);
    var minutes = Math.floor(total / 60);
    var rest = total % 60;
    return minutes + ":" + String(rest).padStart(2, "0");
  }

  function fileSummary(file) {
    if (!file) return "";
    var bits = [];
    if (Number.isFinite(file.duration_seconds)) bits.push(formatDuration(file.duration_seconds));
    bits.push(formatBytes(file.bytes || file.size || 0));
    if (file.kind) bits.push(file.kind);
    return bits.filter(Boolean).join(" · ");
  }

  async function api(path, options) {
    options = options || {};
    var headers = {};
    var body;
    if (options.form) {
      body = options.form;
    } else if (options.body) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.body);
    }
    var key = localStorage.getItem(KEY) || "";
    if (key) headers.authorization = "Bearer " + key;
    var response = await fetch(path, {
      method: options.method || "GET",
      headers: headers,
      body: body,
      signal: options.signal,
    });
    var payload = null;
    try { payload = await response.json(); } catch (error) { payload = null; }
    if (response.status === 401) {
      openKeyDialog();
      throw new Error("That key was not accepted. Add a valid Ocean key.");
    }
    if (!response.ok) {
      var message = payload && (payload.error && payload.error.message || payload.message) || ("HTTP " + response.status);
      throw new Error(message);
    }
    return payload;
  }

  function uploadFile(file, onProgress) {
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error("No file chosen.")); return; }
      if (file.size > MAX_FILE_BYTES) {
        reject(new Error((file.name || "That file") + " is over 150 MB. Audio and video can be up to 10 minutes."));
        return;
      }
      var xhr = new XMLHttpRequest();
      xhr.open("POST", "/v1/files");
      xhr.setRequestHeader("authorization", "Bearer " + (localStorage.getItem(KEY) || ""));
      xhr.upload.onprogress = function (event) {
        if (event.lengthComputable && onProgress) onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      };
      xhr.onload = function () {
        var payload = null;
        try { payload = JSON.parse(xhr.responseText); } catch (error) { payload = null; }
        if (xhr.status === 401) {
          openKeyDialog();
          reject(new Error("That key was not accepted. Add a valid Ocean key."));
          return;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          var message = payload && (payload.error && payload.error.message || payload.message) || ("Upload failed (" + xhr.status + ")");
          reject(new Error(message));
          return;
        }
        resolve(payload);
      };
      xhr.onerror = function () { reject(new Error("The upload was interrupted. Try again.")); };
      var form = new FormData();
      form.append("file", file, file.name || "upload");
      xhr.send(form);
    });
  }

  function fillSelect(select, values, selected) {
    if (!select) return;
    select.innerHTML = "";
    values.forEach(function (value) {
      var option = document.createElement("option");
      if (Array.isArray(value)) { option.value = value[0]; option.textContent = value[1]; }
      else { option.value = value; option.textContent = value; }
      if (option.value === selected) option.selected = true;
      select.appendChild(option);
    });
    if (select.options.length) select.value = selected;
  }

  function renderChips(hostId, items, onPick) {
    var host = $(hostId);
    if (!host) return;
    host.innerHTML = "";
    items.forEach(function (text) {
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.addEventListener("click", function () { onPick(text); });
      host.appendChild(button);
    });
  }

  function setBusy(button, busy, idleLabel, busyLabel) {
    if (!button) return;
    button.disabled = busy;
    if (idleLabel) button.textContent = busy ? busyLabel : idleLabel;
  }

  function copyText(text, okMessage) {
    if (!text) return;
    navigator.clipboard.writeText(text).then(function () { toast(okMessage || "Copied."); }, function () { toast("Copy was blocked by the browser."); });
  }

  /* ---------------- handoff to the main chat ---------------- */
  // Stages a prompt + attachments in localStorage and opens the console Playground,
  // which picks it up on load (see app.js: readHandoff / applyHandoff).
  function chatHandoff(payload) {
    try {
      localStorage.setItem("ocean.handoff", JSON.stringify(Object.assign({ at: Date.now(), source: "Studio" }, payload)));
    } catch (error) {
      toast("Could not hand that to the chat.");
      return;
    }
    location.href = "/?handoff=1#/playground";
  }

  function compositionAttachment(data) {
    var audio = (data && data.audio) || {};
    var song = (data && data.composition) || {};
    if (!audio.file_id) return [];
    return [{
      id: audio.file_id,
      name: "ocean-composition.wav",
      mime: audio.mime || "audio/wav",
      size: Number(audio.bytes) || 0,
      url: audio.url || "",
      duration_seconds: song.seconds || audio.seconds || undefined
    }];
  }

  function sendCompositionToChat(data) {
    var song = (data && data.composition) || {};
    var prompt = "I composed this track in Studio: \"" + (song.title || "Untitled") + "\"" +
      (song.brief ? " — " + song.brief : "") + ". It is in " + (song.scale_label || "a key") + ", " +
      (song.bpm || "?") + " BPM" +
      (song.progression && song.progression.label ? ", " + song.progression.label : "") +
      ", " + (song.seconds || 0) + " seconds, " + (song.bars || "?") + " bars. Listen to the audio and critique it like a producer: " +
      "what works, what to fix in the arrangement or mix, and what to try for the next variation.";
    var attachments = compositionAttachment(data);
    if (!attachments.length && data && data.audio && data.audio.url) {
      prompt += "\n\nAudio file: " + data.audio.url + (data.midi && data.midi.url ? " · MIDI: " + data.midi.url : "");
    }
    chatHandoff({ prompt: prompt, attachments: attachments, source: "Studio music" });
  }

  function currentMusicQuestion() {
    var input = $("#music-question");
    return input && input.value.trim() ? input.value.trim() : (state.lastMusicQuestion || "");
  }

  /* ---------------- key dialog ---------------- */
  function openKeyDialog() {
    var dialog = $("#key-dialog");
    if (!dialog) return;
    if (typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
    else dialog.setAttribute("open", "");
    setTimeout(function () { var input = $("#key-input"); if (input) input.focus(); }, 60);
  }

  function closeKeyDialog() {
    var dialog = $("#key-dialog");
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  async function checkKey() {
    var key = localStorage.getItem(KEY) || "";
    var conn = $("#conn");
    var label = $("#conn-label");
    if (!key) {
      conn.dataset.state = "off";
      label.textContent = "No key";
      return false;
    }
    try {
      state.me = await api("/v1/me");
      conn.dataset.state = "on";
      label.textContent = (state.me.role || "member") + " connected";
      return true;
    } catch (error) {
      conn.dataset.state = "off";
      label.textContent = "Key invalid";
      return false;
    }
  }

  /* ---------------- tabs ---------------- */
  function setTab(name) {
    $$(".studio-tabs [data-tab]").forEach(function (button) {
      button.setAttribute("aria-selected", String(button.dataset.tab === name));
    });
    $$(".studio-panel").forEach(function (panel) {
      panel.hidden = panel.id !== "panel-" + name;
    });
    if (location.hash !== "#" + name) history.replaceState(null, "", location.pathname + location.search + "#" + name);
    if (name === "agent") loadWorkspaceFiles();
  }

  /* ---------------- theory ---------------- */
  function audioContext() {
    if (!state.audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) state.audioCtx = new AC();
    }
    if (state.audioCtx && state.audioCtx.state === "suspended") state.audioCtx.resume().catch(function () {});
    return state.audioCtx;
  }

  function playChord(chord, row) {
    var ctx = audioContext();
    if (!ctx) { toast("This browser cannot play audio."); return; }
    var now = ctx.currentTime;
    var midis = Array.isArray(chord.midi) && chord.midi.length ? chord.midi : [];
    if (!midis.length) { toast("No notes to play."); return; }
    if (state.activeChord) {
      try { state.activeChord.stop(now); } catch (error) {}
      state.activeChord = null;
    }
    $$(".theory-table tbody tr.playing").forEach(function (tr) { tr.classList.remove("playing"); });
    if (row) row.classList.add("playing");
    var master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.16, now + 0.03);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
    master.connect(ctx.destination);
    var oscillators = [];
    midis.forEach(function (midi) {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = 440 * Math.pow(2, (Number(midi) - 69) / 12);
      gain.gain.value = 0.5;
      osc.connect(gain);
      gain.connect(master);
      osc.start(now);
      osc.stop(now + 1.6);
      oscillators.push(osc);
    });
    state.activeChord = {
      stop: function (when) {
        oscillators.forEach(function (osc) { try { osc.stop(when); } catch (error) {} });
      },
    };
    setTimeout(function () {
      if (row) row.classList.remove("playing");
    }, 1600);
  }

  async function loadTheory() {
    var key = $("#t-key").value;
    var mode = $("#t-mode").value;
    var seventh = $("#t-seventh") && $("#t-seventh").checked;
    var host = $("#theory-result");
    host.innerHTML = '<p class="muted">Working out the spelling…</p>';
    try {
      var data = await api("/v1/music/theory", { method: "POST", body: { key: key, mode: mode, seventh: Boolean(seventh) } });
      state.theory = data;
      var notes = data.notes.map(function (note) { return "<span>" + esc(note) + "</span>"; }).join("");
      var rows = data.chords.map(function (chord, index) {
        return '<tr data-chord="' + index + '" tabindex="0" role="button" aria-label="Play ' + esc(chord.symbol) + '">' +
          '<td>' + esc(chord.roman) + '</td><td><button class="theory-play" type="button" tabindex="-1" aria-hidden="true">Play</button></td>' +
          '<td><strong>' + esc(chord.symbol) + '</strong></td><td>' + esc((chord.notes || []).join(" ")) + '</td><td>' + esc(chord.function) + '</td></tr>';
      }).join("");
      host.innerHTML =
        '<div class="scale-notes">' + notes + '</div>' +
        '<div class="theory-scroll"><table class="theory-table"><thead><tr><th>Roman</th><th></th><th>Chord</th><th>Notes</th><th>Function</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="theory-caption">' + esc(data.label) + ". Relative " + esc(data.relative) + ". Tap a row to hear it. " + (seventh ? "Seventh chords add the diatonic seventh." : "These are the seven diatonic triads; the composer uses them as its palette.") + "</p>";
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  function onTheoryClick(event) {
    if (!state.theory) return;
    var row = event.target.closest("tr[data-chord]");
    if (!row) return;
    var chord = state.theory.chords[Number(row.dataset.chord)];
    if (chord) playChord(chord, row);
  }

  /* ---------------- attachments ---------------- */
  function renderUploadChip(el, file, onRemove, progress) {
    if (!el) return;
    if (!file) { el.hidden = true; el.innerHTML = ""; return; }
    el.hidden = false;
    var status = file.uploading ? "Uploading" + (Number.isFinite(progress) ? " " + progress + "%" : "…") : fileSummary(file);
    el.innerHTML = '<span class="upload-name">' + esc(file.filename || "file") + '</span><span class="upload-meta">' + esc(status) + '</span>' +
      (file.uploading ? "" : '<button type="button" class="upload-remove" aria-label="Remove file">×</button>');
    var remove = $(".upload-remove", el);
    if (remove && onRemove) remove.addEventListener("click", onRemove);
  }

  async function attachTo(slot, input, chip, onDone) {
    var file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { toast((file.name || "That file") + " is over 150 MB."); return; }
    var holder = { filename: file.name, size: file.size, uploading: true };
    state[slot] = holder;
    renderUploadChip(chip, holder, null, 0);
    try {
      var uploaded = await uploadFile(file, function (percent) {
        if (state[slot] === holder) renderUploadChip(chip, holder, null, percent);
      });
      var entry = {
        file_id: uploaded.id,
        filename: uploaded.filename || file.name,
        mime: uploaded.mime_type || file.type,
        kind: uploaded.kind,
        bytes: uploaded.bytes || file.size,
        duration_seconds: uploaded.duration_seconds,
      };
      return entry;
    } catch (error) {
      toast(error.message || "The upload failed.");
      return null;
    }
  }

  async function pickOneFile(slot, event, chipSel, after) {
    var entry = await attachTo(slot, event.target, $(chipSel), null);
    state[slot] = entry || null;
    after();
  }
  function pickMusicFile(event) { return pickOneFile("musicFile", event, "#music-file-chip", renderMusicChip); }

  function renderMusicChip() {
    renderUploadChip($("#music-file-chip"), state.musicFile, function () {
      state.musicFile = null;
      renderMusicChip();
    });
    var analyze = $("#music-analyze");
    if (analyze) analyze.hidden = !state.musicFile;
  }

  function pickWebFile(event) { return pickOneFile("webFile", event, "#web-file-chip", renderWebChip); }

  function renderWebChip() {
    renderUploadChip($("#web-file-chip"), state.webFile, function () {
      state.webFile = null;
      renderWebChip();
    });
    if (state.webFile) $("#web-question").placeholder = "Ask about " + state.webFile.filename + " with the web on…";
  }

  async function pickAgentFiles(event) {
    var files = Array.prototype.slice.call(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    var remaining = MAX_ATTACHMENTS - state.agentFiles.length;
    if (remaining <= 0) { toast("Up to " + MAX_ATTACHMENTS + " files per agent run."); return; }
    files = files.slice(0, remaining);
    for (var i = 0; i < files.length; i += 1) {
      var file = files[i];
      if (file.size > MAX_FILE_BYTES) { toast((file.name || "That file") + " is over 150 MB."); continue; }
      var entry = { filename: file.name, size: file.size, uploading: true, progress: 0 };
      state.agentFiles.push(entry);
      renderAgentFiles();
      (async function (entryRef, sourceFile) {
        try {
          var uploaded = await uploadFile(sourceFile, function (percent) {
            entryRef.progress = percent;
            renderAgentFiles();
          });
          entryRef.file_id = uploaded.id;
          entryRef.filename = uploaded.filename || sourceFile.name;
          entryRef.mime = uploaded.mime_type || sourceFile.type;
          entryRef.kind = uploaded.kind;
          entryRef.bytes = uploaded.bytes || sourceFile.size;
          entryRef.duration_seconds = uploaded.duration_seconds;
          entryRef.uploading = false;
        } catch (error) {
          entryRef.uploading = false;
          entryRef.error = error.message || "Upload failed";
          toast(entryRef.filename + ": " + entryRef.error);
        }
        renderAgentFiles();
      })(entry, file);
    }
  }

  function renderAgentFiles() {
    var host = $("#agent-uploads");
    var chip = $("#agent-file-chip");
    if (!host) return;
    if (!state.agentFiles.length) {
      if (chip) chip.hidden = true;
      host.hidden = true;
      host.innerHTML = "";
      return;
    }
    if (chip) {
      chip.hidden = false;
      chip.innerHTML = '<span class="upload-name">' + state.agentFiles.length + " file" + (state.agentFiles.length === 1 ? "" : "s") + ' ready for the agent</span>';
    }
    host.hidden = false;
    host.innerHTML = state.agentFiles.map(function (file, index) {
      var meta = file.uploading ? "Uploading " + file.progress + "%…" : file.error ? file.error : fileSummary(file);
      return '<div class="upload-item" data-index="' + index + '">' +
        '<div class="upload-info"><strong>' + esc(file.filename) + '</strong><span>' + esc(meta) + '</span></div>' +
        (file.uploading ? "" : '<button class="btn ghost sm" type="button" data-remove-upload="' + index + '">Remove</button>') +
        '</div>';
    }).join("");
  }

  /* ---------------- engines ---------------- */
  async function loadMusicStatus() {
    var el = $("#music-engine");
    if (!el) return;
    try {
      var data = await api("/v1/music/status");
      state.musicStatus = data;
      el.textContent = data.active_engine === "gemini-lyria"
        ? "Music engines: Gemini Lyria last succeeded · Ocean's offline composer is always available as backup."
        : "Music engines: Ocean's offline composer is ready (WAV + MIDI, up to 10 minutes). Hosted Lyria: " + (data.reason || "not available on this key.");
    } catch (error) {
      el.textContent = "Ocean's offline composer is ready: WAV and MIDI up to 10 minutes, no key or bill needed.";
    }
  }

  async function generateLyria(event) {
    if (event) event.preventDefault();
    var prompt = $("#lyria-prompt").value.trim();
    if (!prompt) { toast("Describe the song first."); return; }
    var button = $("#lyria-btn");
    var host = $("#lyria-result");
    host.hidden = false;
    host.innerHTML = '<p class="muted">Asking Gemini Lyria<span class="thinking-dots"></span></p>';
    setBusy(button, true, "Generate song", "Generating…");
    var started = Date.now();
    try {
      var seconds = Math.min(120, Math.max(8, Number($("#c-seconds").value) || 30));
      var data = await api("/v1/audio/music", { method: "POST", body: { prompt: prompt, seconds: seconds } });
      var fallback = Boolean(data.ocean && data.ocean.fallback);
      var reason = data.ocean && data.ocean.fallback_reason;
      var took = ((Date.now() - started) / 1000).toFixed(1);
      host.innerHTML =
        '<audio controls preload="metadata" src="' + esc(data.url) + '"></audio>' +
        '<div class="comp-actions"><a class="btn ghost sm" href="' + esc(data.url) + '" download>Download WAV</a>' +
        '<button class="btn primary sm" type="button" id="lyria-chat">Ask Ocean in chat</button></div>' +
        '<p class="source-line">' + (fallback
          ? "Rendered by Ocean's offline composer in " + esc(took) + "s because: " + esc(reason || "hosted Lyria was unavailable")
          : "Rendered by Gemini Lyria in " + esc(took) + "s.") + "</p>";
      var lyriaChat = $("#lyria-chat", host);
      if (lyriaChat) lyriaChat.addEventListener("click", function () {
        chatHandoff({
          prompt: "I generated this song in Studio with the prompt: \"" + prompt + "\". Listen to it and tell me what works, what to improve, and how I could make the next version better.",
          attachments: data.file_id ? [{ id: data.file_id, name: "ocean-song." + (String(data.mime_type || "wav").includes("mpeg") ? "mp3" : String(data.mime_type || "wav").includes("midi") ? "mid" : "wav"), mime: data.mime_type || "audio/wav", size: data.bytes || 0, url: data.url }] : [],
          source: "Studio music"
        });
      });
      loadMusicStatus();
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    } finally {
      setBusy(button, false, "Generate song", "Generating…");
    }
  }

  /* ---------------- compose ---------------- */
  function pill(text, accent) {
    return '<span class="pill' + (accent ? " accent" : "") + '">' + esc(text) + "</span>";
  }

  function renderComposition(data, container, options) {
    options = options || {};
    var song = data.composition;
    var host = container || $("#composition");
    var sections = (song.sections || []).map(function (section) {
      var chords = section.chords.map(function (chord) {
        return '<span class="chord">' + esc(chord.symbol) + "<small>" + esc(chord.roman) + "</small></span>";
      }).join("");
      return '<div class="section-block"><div class="section-head"><h3>' + esc(section.name) + '</h3><span>' + section.bars + ' bars</span></div><div class="chord-row">' + chords + '</div></div>';
    }).join("");
    var theory = (song.theory || []).map(function (line) { return "<li>" + esc(line) + "</li>"; }).join("");
    var meta = song.seconds >= 60 ? Math.floor(song.seconds / 60) + ":" + String(song.seconds % 60).padStart(2, "0") : song.seconds + "s";
    host.innerHTML =
      '<article class="card comp-card">' +
        '<div class="card-head"><div><h2 class="card-title">' + esc(song.title) + '</h2><p class="card-sub">' + esc(song.brief) + "</p></div></div>" +
        '<div class="comp-meta">' +
          pill(song.scale_label, true) + pill(song.bpm + " BPM") + pill(song.time_signature) + pill(meta) + pill(song.progression.label) + pill(song.bars + " bars") +
        "</div>" +
        '<div class="comp-audio"><audio controls preload="metadata" src="' + esc(data.audio.url) + '"></audio>' +
          '<a class="btn ghost sm" href="' + esc(data.audio.url) + '" download>Download WAV</a>' +
          '<a class="btn ghost sm" href="' + esc(data.midi.url) + '" download>Download MIDI</a>' +
        "</div>" +
        '<div class="comp-actions">' +
          '<button class="btn primary sm" type="button" id="compose-chat">Ask Ocean in chat</button>' +
          (options.recent ? "" : '<button class="btn ghost sm" type="button" id="compose-variation">New variation</button>') +
        "</div>" +
      "</article>" +
      '<article class="card comp-card"><div class="card-head"><div><h2 class="card-title">The chart</h2><p class="card-sub">Every bar, with its Roman numeral.</p></div></div><div class="chart-scroll">' + sections + "</div></article>" +
      '<article class="card comp-card"><div class="card-head"><div><h2 class="card-title">Why it works</h2><p class="card-sub">The theory behind the arrangement.</p></div></div><ul class="theory-list">' + theory + "</ul></article>";
    host.hidden = false;
    if (!options.noScroll) host.scrollIntoView({ behavior: "smooth", block: "start" });
    var variation = $("#compose-variation", host);
    if (variation) variation.addEventListener("click", function () { compose(null, true); });
    var chatButton = $("#compose-chat", host);
    if (chatButton) chatButton.addEventListener("click", function () { sendCompositionToChat(data); });
  }

  function recentKey() { return RECENT_KEY; }

  function loadRecent() {
    try {
      var raw = JSON.parse(localStorage.getItem(recentKey()) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (error) { return []; }
  }

  function saveRecent(data) {
    try {
      var song = data.composition || {};
      var slim = {
        title: song.title,
        brief: song.brief,
        scale_label: song.scale_label,
        bpm: song.bpm,
        time_signature: song.time_signature,
        seconds: song.seconds,
        bars: song.bars,
        progression: song.progression,
        sections: song.sections,
        theory: song.theory,
      };
      var entry = {
        at: Date.now(),
        composition: slim,
        audio: { url: data.audio.url, mime: data.audio.mime, file_id: data.audio.file_id, seconds: data.audio.seconds, bytes: data.audio.bytes },
        midi: { url: data.midi.url, mime: data.midi.mime, file_id: data.midi.file_id },
      };
      var list = loadRecent().filter(function (item) { return item.audio && item.audio.url !== entry.audio.url; });
      list.unshift(entry);
      localStorage.setItem(recentKey(), JSON.stringify(list.slice(0, 4)));
      renderRecent();
    } catch (error) {}
  }

  function renderRecent() {
    var card = $("#recent-card");
    var list = $("#recent-list");
    if (!card || !list) return;
    var items = loadRecent();
    card.hidden = !items.length;
    if (!items.length) { list.innerHTML = ""; return; }
    list.innerHTML = items.map(function (item, index) {
      var song = item.composition || {};
      var meta = [song.scale_label, song.bpm ? song.bpm + " BPM" : "", typeof song.seconds === "number" ? formatDuration(song.seconds) : ""].filter(Boolean).join(" · ");
      return '<div class="recent-item"><div class="recent-main"><strong>' + esc(song.title || "Composition") + '</strong><small>' + esc(meta) + '</small></div>' +
        '<button class="btn ghost sm" type="button" data-recent="' + index + '">Open</button></div>';
    }).join("");
  }

  async function compose(event, variation) {
    if (event) event.preventDefault();
    if (state.busy) return;
    var prompt = $("#c-prompt").value.trim();
    if (!prompt) { toast("Describe the track first."); return; }
    if (variation) state.composeSeed = "v" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    else if (!state.composeSeed || !variation) state.composeSeed = "";
    state.busy = true;
    var button = $("#compose-btn");
    var seconds = Math.max(8, Math.min(MUSIC_MAX_SECONDS, Number($("#c-seconds").value) || 30));
    $("#c-seconds").value = seconds;
    setBusy(button, true, "Compose the track", seconds > 180 ? "Rendering up to " + formatDuration(seconds) + "…" : "Composing…");
    try {
      var body = {
        prompt: prompt,
        key: $("#c-key").value,
        mode: $("#c-mode").value,
        genre: $("#c-genre").value,
        bpm: Number($("#c-bpm").value) || undefined,
        bars: Number($("#c-bars").value) || undefined,
        seconds: seconds,
      };
      var progression = $("#c-progression") && $("#c-progression").value;
      if (progression) body.progression = progression;
      if (state.composeSeed) body.seed = state.composeSeed;
      var data = await api("/v1/music/compose", { method: "POST", body: body });
      renderComposition(data);
      saveRecent(data);
    } catch (error) {
      toast(error.message);
    } finally {
      state.busy = false;
      setBusy(button, false, "Compose the track", "Composing…");
    }
  }

  function syncDurationChips() {
    var seconds = Number($("#c-seconds").value) || 30;
    $$("#duration-chips button").forEach(function (button) {
      button.classList.toggle("active", Number(button.dataset.seconds) === seconds);
    });
  }

  async function askMusic(event, presetQuestion) {
    if (event) event.preventDefault();
    if (state.musicBusy) return;
    var question = typeof presetQuestion === "string" ? presetQuestion : $("#music-question").value.trim();
    if (!question) { toast("Ask a music question first."); return; }
    state.musicBusy = true;
    var host = $("#music-answer");
    var wrap = $("#music-answer-wrap");
    wrap.hidden = false;
    host.innerHTML = '<p class="muted">Thinking it through<span class="thinking-dots"></span></p>';
    var button = $("#music-ask-btn");
    var analyze = $("#music-analyze");
    setBusy(button, true, "Ask", "Thinking…");
    if (analyze) analyze.disabled = true;
    try {
      var body = { question: question };
      if (state.musicFile && state.musicFile.file_id) body.file_id = state.musicFile.file_id;
      var data = await api("/v1/music/ask", { method: "POST", body: body });
      var thought = data.reasoning
        ? '<details class="thoughts" open><summary><span>Thought process</span></summary><div class="thoughts-body"><div class="thought-reasoning">' + esc(data.reasoning) + "</div></div></details>"
        : "";
      host.innerHTML = thought + md(data.answer || "No answer came back.");
      state.lastMusicQuestion = question;
      state.lastMusicFile = state.musicFile || null;
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    } finally {
      state.musicBusy = false;
      setBusy(button, false, "Ask", "Thinking…");
      if (analyze) analyze.disabled = false;
    }
  }

  /* ---------------- web ---------------- */
  function renderResults(data) {
    $("#web-source").textContent = data.results.length + " results from " + data.source + " at " + new Date(data.fetched_at).toLocaleTimeString();
    var host = $("#web-results");
    if (!data.results.length) {
      host.innerHTML = '<p class="muted">No results. Try a different query.</p>';
      return;
    }
    host.innerHTML = data.results.map(function (result, index) {
      return '<div class="result" data-url="' + esc(result.url) + '">' +
        '<a class="result-title" href="' + esc(result.url) + '" target="_blank" rel="noopener noreferrer">' + esc(result.title) + "</a>" +
        '<div class="result-url">' + esc(result.url) + "</div>" +
        '<p class="result-snippet">' + esc(result.snippet || "") + "</p>" +
        '<div class="result-actions"><button class="btn ghost sm" type="button" data-read="' + index + '">Read here</button>' +
        '<button class="btn ghost sm" type="button" data-use="' + index + '">Ask about this</button>' +
        '<button class="btn ghost sm" type="button" data-chatweb="' + index + '">Open in chat</button></div></div>';
    }).join("");
    host.dataset.results = JSON.stringify(data.results);
  }

  async function search(event) {
    event.preventDefault();
    var query = $("#web-query").value.trim();
    if (!query) return;
    var host = $("#web-results");
    host.innerHTML = '<p class="muted">Searching<span class="thinking-dots"></span></p>';
    var button = $("#web-search-btn");
    setBusy(button, true, "Search", "Searching…");
    try {
      var data = await api("/v1/web/search", { method: "POST", body: { query: query, limit: 8 } });
      renderResults(data);
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    } finally {
      setBusy(button, false, "Search", "Searching…");
    }
  }

  async function readPage(url) {
    var host = $("#web-reader");
    var sub = $("#reader-sub");
    var copy = $("#reader-copy");
    host.innerHTML = '<p class="muted">Reading<span class="thinking-dots"></span></p>';
    sub.textContent = url;
    copy.hidden = true;
    var readerChat = $("#reader-chat");
    if (readerChat) readerChat.hidden = true;
    state.readerText = "";
    state.readerUrl = url;
    try {
      var page = await api("/v1/web/fetch", { method: "POST", body: { url: url, max_chars: 16000 } });
      sub.textContent = page.title + " - " + page.url;
      state.readerUrl = page.url;
      state.readerTitle = page.title || "";
      if (readerChat) readerChat.hidden = false;
      var links = Array.isArray(page.links) ? page.links.slice(0, 12) : [];
      var linksHtml = links.length
        ? '<div class="reader-links"><strong>Links on this page</strong>' + links.map(function (link) {
            return '<a href="' + esc(link.url) + '" target="_blank" rel="noopener noreferrer">' + esc(link.title || link.url) + "</a>";
          }).join("") + "</div>"
        : "";
      host.innerHTML = '<div class="reader-meta">' + esc(page.url) + (page.truncated ? " - truncated" : "") + "</div>" + esc(page.text) + linksHtml;
      state.readerText = page.title + "\n" + page.url + "\n\n" + page.text;
      copy.hidden = false;
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  async function readSse(response, onEvent) {
    if (!response.body) throw new Error("This browser cannot read a streamed reply.");
    var reader = response.body.getReader();
    var decoder = new TextDecoder();
    var buffer = "";
    while (true) {
      var chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      var match;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        var block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        var data = block.split(/\r?\n/).filter(function (line) { return line.slice(0, 5) === "data:"; }).map(function (line) { return line.slice(5).trim(); }).join("\n");
        if (!data || data === "[DONE]") continue;
        var payload = null;
        try { payload = JSON.parse(data); } catch (error) { continue; }
        onEvent(payload);
      }
    }
  }

  async function askWeb(event) {
    event.preventDefault();
    if (state.webAbort) { try { state.webAbort.abort(); } catch (error) {} state.webAbort = null; }
    var question = $("#web-question").value.trim();
    if (!question && state.webFile) question = "Read this file and tell me what matters, using the web where it helps.";
    if (!question) { toast("Ask a question first."); return; }
    var host = $("#web-answer");
    var wrap = $("#web-answer-wrap");
    wrap.hidden = false;
    host.innerHTML = '<p class="muted">Searching and reading<span class="thinking-dots"></span></p>';
    var stop = $("#web-ask-stop");
    stop.hidden = false;
    setBusy($("#web-ask-btn"), true, "Research", "Researching…");
    var controller = new AbortController();
    state.webAbort = controller;
    var key = localStorage.getItem(KEY) || "";
    var content = [{ type: "text", text: question }];
    if (state.webFile && state.webFile.file_id) content.push({ type: "file", file: { file_id: state.webFile.file_id } });
    var accumulated = "";
    var reasoning = "";
    var webUsed = "off";
    var imagePending = false;
    var imageError = null;

    function paintWeb(live, footnote) {
      var html = "";
      if (reasoning || imagePending || imageError) {
        html += '<details class="thoughts" open><summary><span>Thought process</span>' +
          (live ? '<span class="thoughts-live">Live</span>' : "") + "</summary>" +
          '<div class="thoughts-body">' +
          (reasoning ? '<div class="thought-reasoning">' + esc(reasoning) + "</div>" : "") +
          (!reasoning && live ? '<div class="thought-pending"><span class="thinking-dot"></span><span class="thinking-dot"></span><span class="thinking-dot"></span><span>Working through it…</span></div>' : "") +
          (imagePending ? '<div class="thought-pending"><span class="thinking-dot"></span><span>Generating image…</span></div>' : "") +
          (imageError ? '<div class="thought-pending">Image: ' + esc(imageError) + "</div>" : "") +
          "</div></details>";
      }
      html += md(accumulated);
      if (footnote) html += footnote;
      host.innerHTML = html;
    }

    try {
      var response = await fetch("/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + key },
        body: JSON.stringify({ model: "ocean", web: true, stream: true, messages: [{ role: "user", content: state.webFile ? content : question }] }),
        signal: controller.signal,
      });
      webUsed = response.headers.get("x-ocean-web") || "auto";
      if (response.status === 401) { openKeyDialog(); throw new Error("That key was not accepted. Add a valid Ocean key."); }
      if (!response.ok) {
        var failure = null;
        try { failure = await response.json(); } catch (error) {}
        throw new Error((failure && failure.error && failure.error.message) || ("Request failed (" + response.status + ")"));
      }
      await readSse(response, function (payload) {
        if (payload.error) throw new Error(payload.error.message || "The answer failed.");
        var ocean = payload.ocean || {};
        if (ocean.image) {
          if (ocean.image.status === "generating") { imagePending = true; imageError = null; }
          else if (ocean.image.status === "generated") { imagePending = false; imageError = null; }
          else if (ocean.image.status === "failed") { imagePending = false; imageError = ocean.image.error || "Image generation failed."; }
          paintWeb(true);
        }
        if (ocean.image_error) { imageError = ocean.image_error; imagePending = false; paintWeb(true); }
        var delta = payload.choices && payload.choices[0] && payload.choices[0].delta;
        if (!delta) return;
        if (delta.reasoning_content || delta.reasoning) {
          reasoning += delta.reasoning_content || delta.reasoning;
          paintWeb(true);
        }
        if (Array.isArray(delta.images)) {
          var added = false;
          delta.images.forEach(function (image) {
            var url = image && image.image_url && image.image_url.url;
            if (url && accumulated.indexOf(url) === -1) {
              accumulated += (accumulated ? "\n\n" : "") + "![Generated image](" + url + ")";
              added = true;
            }
          });
          if (added) { imagePending = false; imageError = null; paintWeb(true); }
        }
        if (delta.content) {
          accumulated += delta.content;
          paintWeb(true);
        }
      });
      imagePending = false;
      if (!accumulated && !imageError) accumulated = "No answer came back. Try a different question.";
      state.lastWebQuestion = question;
      state.lastWebFileId = state.webFile && state.webFile.file_id ? state.webFile.file_id : null;
      paintWeb(false, '<p class="source-line">Live web: ' + esc(webUsed) + "</p>");
    } catch (error) {
      imagePending = false;
      if (error && error.name === "AbortError") {
        paintWeb(false, '<p class="source-line">Stopped.</p>');
      } else if (accumulated) {
        paintWeb(false, '<p class="source-line">' + esc(error.message || "The stream stopped early.") + "</p>");
      } else {
        host.innerHTML = '<p class="muted">' + esc(error.message || "The request failed.") + "</p>";
      }
    } finally {
      state.webAbort = null;
      stop.hidden = true;
      setBusy($("#web-ask-btn"), false, "Research", "Researching…");
    }
  }

  /* ---------------- agent ---------------- */
  function workspaceInput() {
    return $("#agent-workspace");
  }

  function workspace() {
    var input = workspaceInput();
    var value = input.value.trim().replace(/[^a-zA-Z0-9_-]/g, "");
    if (!value) {
      value = localStorage.getItem(WS_KEY) || "studio-" + Math.random().toString(36).slice(2, 8);
      localStorage.setItem(WS_KEY, value);
    }
    input.value = value;
    return value;
  }

  function renderSteps(steps) {
    var host = $("#agent-steps-list");
    if (!host) return;
    if (!steps.length) {
      host.innerHTML = '<p class="muted">Choosing the first tool<span class="thinking-dots"></span></p>';
      return;
    }
    host.innerHTML = steps.map(function (step, index) {
      var args = JSON.stringify(step.args, null, 2);
      return '<details class="step" data-ok="' + step.ok + '">' +
        '<summary><span class="step-icon">' + esc(String(step.tool || "").slice(0, 2).toUpperCase()) + '</span>' +
        '<span class="step-index">#' + (step.step || index + 1) + '</span><span class="step-name">' + esc(step.tool) + '</span>' +
        '<span class="step-time">' + step.duration_ms + " ms</span></summary>" +
        '<div class="step-body"><div class="step-label">Input</div><pre>' + esc(args || "{}") + "</pre>" +
        '<div class="step-label">Output</div><pre>' + esc(step.output) + "</pre></div></details>";
    }).join("");
  }

  function renderFiles(files) {
    var host = $("#agent-files");
    if (!host) return;
    if (!files.length) {
      host.innerHTML = '<p class="muted">No files yet. Run a task and whatever it writes, or add files above, lands here.</p>';
      return;
    }
    host.innerHTML = files.map(function (file) {
      var size = Math.max(1, Math.round((file.bytes || 0) / 1024));
      var meta = size + " KB" + (file.modified ? " · " + new Date(file.modified).toLocaleString() : "");
      return '<div class="file-row"><div class="file-info"><button class="file-name" type="button" data-preview="' + esc(file.path) + '">' + esc(file.path) + '</button><span class="file-meta">' + esc(meta) + '</span></div>' +
        '<div class="file-actions"><button class="btn ghost sm" type="button" data-file="' + esc(file.path) + '">Download</button>' +
        '<button class="btn ghost sm" type="button" data-chat-file="' + esc(file.path) + '">Chat</button>' +
        '<button class="btn ghost sm" type="button" data-delete="' + esc(file.path) + '">Delete</button></div></div>';
    }).join("");
  }

  async function loadWorkspaceFiles() {
    var ws = workspace();
    var host = $("#agent-files");
    var sub = $("#files-sub");
    if (!ws) return;
    if (sub) sub.textContent = "Workspace " + ws;
    try {
      var data = await api("/v1/agent/files?workspace=" + encodeURIComponent(ws));
      renderFiles(data.files || []);
    } catch (error) {
      if (host) host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  function closePreview() {
    var preview = $("#file-preview");
    if (preview) preview.hidden = true;
    if (state.previewUrl) {
      try { URL.revokeObjectURL(state.previewUrl); } catch (error) {}
      state.previewUrl = null;
    }
    var body = $("#file-preview-body");
    if (body) body.innerHTML = "";
  }

  async function fetchWorkspaceFile(workspaceName, filePath) {
    var key = localStorage.getItem(KEY) || "";
    var response = await fetch("/v1/agent/file?workspace=" + encodeURIComponent(workspaceName) + "&path=" + encodeURIComponent(filePath), {
      headers: { authorization: "Bearer " + key },
    });
    if (response.status === 401) openKeyDialog();
    if (!response.ok) throw new Error("Could not read that file.");
    return response;
  }

  async function previewFile(workspaceName, filePath) {
    var preview = $("#file-preview");
    var body = $("#file-preview-body");
    $("#file-preview-name").textContent = filePath;
    preview.hidden = false;
    body.innerHTML = '<p class="muted">Opening…</p>';
    closePreviewUrlOnly();
    try {
      var response = await fetchWorkspaceFile(workspaceName, filePath);
      var type = (response.headers.get("content-type") || "").toLowerCase();
      var name = filePath.split("/").pop() || "file";
      if (type.startsWith("image/")) {
        var blob = await response.blob();
        state.previewUrl = URL.createObjectURL(blob);
        body.innerHTML = '<img alt="' + esc(name) + '" src="' + state.previewUrl + '">';
      } else if (type.startsWith("audio/")) {
        var audioBlob = await response.blob();
        state.previewUrl = URL.createObjectURL(audioBlob);
        body.innerHTML = '<audio controls src="' + state.previewUrl + '"></audio>';
      } else if (type.startsWith("video/")) {
        var videoBlob = await response.blob();
        state.previewUrl = URL.createObjectURL(videoBlob);
        body.innerHTML = '<video controls playsinline src="' + state.previewUrl + '"></video>';
      } else {
        var text = await response.text();
        var binary = type.indexOf("text") !== 0 && type.indexOf("json") < 0 && text.indexOf("\u0000") >= 0;
        if (binary || text.length > 120000) {
          body.innerHTML = '<p class="muted">' + esc(binary ? "Binary file. Use Download to open it in the right app." : "Too long to preview. Use Download.") + "</p>";
        } else {
          body.innerHTML = "<pre>" + esc(text.slice(0, 120000)) + "</pre>";
        }
      }
    } catch (error) {
      body.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  function closePreviewUrlOnly() {
    if (state.previewUrl) {
      try { URL.revokeObjectURL(state.previewUrl); } catch (error) {}
      state.previewUrl = null;
    }
  }

  async function downloadFile(workspaceName, filePath) {
    try {
      var response = await fetchWorkspaceFile(workspaceName, filePath);
      var blob = await response.blob();
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = filePath.split("/").pop() || "download";
      document.body.appendChild(link);
      link.click();
      setTimeout(function () { URL.revokeObjectURL(url); link.remove(); }, 2000);
    } catch (error) {
      toast(error.message);
    }
  }

  async function deleteFile(workspaceName, filePath) {
    try {
      await api("/v1/agent/file?workspace=" + encodeURIComponent(workspaceName) + "&path=" + encodeURIComponent(filePath), { method: "DELETE" });
      toast("Deleted " + filePath);
      closePreview();
      await loadWorkspaceFiles();
    } catch (error) {
      toast(error.message);
    }
  }

  async function sendWorkspaceFileToChat(workspaceName, filePath) {
    toast("Sending " + filePath + " to chat…");
    try {
      var response = await fetchWorkspaceFile(workspaceName, filePath);
      var blob = await response.blob();
      if (blob.size > MAX_FILE_BYTES) throw new Error("That file is over 150 MB.");
      var name = filePath.split("/").pop() || "file";
      var type = response.headers.get("content-type") || blob.type || "";
      var uploaded = await uploadFile(new File([blob], name, { type: type }));
      chatHandoff({
        prompt: "Here is \"" + filePath + "\" from my Studio agent workspace (\"" + workspaceName + "\"). Look at it and tell me what you think, and what to do next.",
        attachments: uploaded && uploaded.id ? [{ id: uploaded.id, name: uploaded.filename || name, mime: uploaded.mime_type || type, size: uploaded.bytes || blob.size, url: uploaded.url || "" }] : [],
        source: "Studio agent"
      });
    } catch (error) {
      toast((error && error.message) || "Could not send that file to chat.");
    }
  }

  async function runAgent(event) {
    event.preventDefault();
    var task = $("#agent-task").value.trim();
    if (!task) { toast("Give the agent a task."); return; }
    if (state.busy) return;
    state.busy = true;
    var button = $("#agent-btn");
    var stop = $("#agent-stop");
    var ws = workspace();
    setBusy(button, true, "Run the agent", "Working…");
    stop.hidden = false;
    var run = $("#agent-run");
    run.hidden = false;
    $("#agent-title").textContent = "Working";
    $("#agent-status").textContent = "The agent is choosing its first tool.";
    $("#agent-steps-list").innerHTML = '<p class="muted">Choosing the first tool<span class="thinking-dots"></span></p>';
    $("#agent-reply").hidden = true;
    var steps = [];
    var start = Date.now();
    var controller = new AbortController();
    state.agentAbort = controller;
    var key = localStorage.getItem(KEY) || "";

    // Wait for any files still uploading, then send their ids with the task.
    for (var tries = 0; tries < 600; tries += 1) {
      if (!state.agentFiles.some(function (file) { return file.uploading; })) break;
      await new Promise(function (resolve) { setTimeout(resolve, 100); });
    }
    var fileIds = state.agentFiles.filter(function (file) { return file.file_id && !file.error; }).map(function (file) { return file.file_id; });
    var payload = { message: task, workspace: ws, max_steps: Number($("#agent-steps").value) || 6, stream: true };
    if (fileIds.length) payload.file_ids = fileIds;
    var finished = null;
    var failure = null;
    try {
      var response = await fetch("/v1/agent", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + key },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (response.status === 401) { openKeyDialog(); throw new Error("That key was not accepted. Add a valid Ocean key."); }
      if (!response.ok) {
        var body = null;
        try { body = await response.json(); } catch (error) {}
        throw new Error((body && body.error && body.error.message) || ("The agent could not start (" + response.status + ")"));
      }
      await readSse(response, function (eventPayload) {
        if (eventPayload.error) throw new Error(eventPayload.error.message || "The agent stopped with an error.");
        if (eventPayload.object === "ocean.agent.step" && eventPayload.step) {
          steps.push(eventPayload.step);
          renderSteps(steps);
          $("#agent-status").textContent = "Step " + steps.length + ": " + eventPayload.step.tool + " finished in " + eventPayload.step.duration_ms + " ms";
        }
        if (eventPayload.object === "ocean.agent.done") finished = eventPayload;
      });
      if (!finished) throw new Error("The agent stream ended before it finished.");
      finished.steps = finished.steps || steps;
      $("#agent-title").textContent = finished.finish_reason === "finished" ? "Done" : "Stopped at the step limit";
      $("#agent-status").textContent = (finished.tool_calls || 0) + " tool calls in " + ((Date.now() - start) / 1000).toFixed(1) + " s · workspace " + finished.workspace;
      renderSteps(finished.steps);
      var reply = $("#agent-reply");
      reply.hidden = false;
      reply.innerHTML = '<div class="card-head"><div><h2 class="card-title">Reply</h2></div></div><div class="answer" style="margin:0">' + md(finished.reply || "") + "</div>";
      state.lastAgent = { task: task, reply: finished.reply || "", workspace: finished.workspace || ws, files: finished.files || [] };
      var agentChat = $("#agent-chat");
      if (agentChat) agentChat.hidden = false;
      var agentCopy = $("#agent-copy");
      if (agentCopy) agentCopy.hidden = false;
      renderFiles(finished.files || []);
      if (fileIds.length) {
        state.agentFiles = [];
        renderAgentFiles();
      }
      run.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      if (error && error.name === "AbortError") {
        $("#agent-title").textContent = "Stopped";
        $("#agent-status").textContent = "Stopped after " + steps.length + " step" + (steps.length === 1 ? "" : "s") + ".";
        if (steps.length) renderSteps(steps);
      } else {
        failure = error;
        $("#agent-title").textContent = "The run failed";
        $("#agent-status").textContent = error.message || "Unknown error";
        if (steps.length) renderSteps(steps);
        toast(error.message || "The agent failed.");
      }
    } finally {
      state.busy = false;
      state.agentAbort = null;
      setBusy(button, false, "Run the agent", "Working…");
      stop.hidden = true;
    }
    if (!failure && !controller.signal.aborted) loadWorkspaceFiles();
  }

  /* ---------------- boot ---------------- */
  function boot() {
    fillSelect($("#c-key"), KEYS, "A");
    fillSelect($("#c-mode"), MODES, "minor");
    fillSelect($("#c-genre"), GENRES, "lofi");
    fillSelect($("#c-progression"), PROGRESSIONS, "");
    fillSelect($("#t-key"), KEYS, "C");
    fillSelect($("#t-mode"), MODES, "major");

    var wsInput = workspaceInput();
    wsInput.value = localStorage.getItem(WS_KEY) || "";
    if (!wsInput.value) workspace();

    renderChips("#prompt-chips", MUSIC_PROMPTS, function (text) {
      $("#c-prompt").value = text;
      $("#c-prompt").focus();
    });
    renderChips("#music-chips", MUSIC_QUESTIONS, function (text) {
      $("#music-question").value = text;
      $("#music-question").focus();
    });
    renderChips("#web-chips", WEB_QUERIES, function (text) {
      $("#web-query").value = text;
      $("#web-query").focus();
    });
    renderChips("#web-answer-chips", RESEARCH_QUESTIONS, function (text) {
      $("#web-question").value = text;
      $("#web-question").focus();
    });
    renderChips("#agent-chips", AGENT_TASKS, function (text) {
      $("#agent-task").value = text;
      $("#agent-task").focus();
    });

    $$(".studio-tabs [data-tab]").forEach(function (button) {
      button.addEventListener("click", function () { setTab(button.dataset.tab); });
    });
    $$("#duration-chips button").forEach(function (button) {
      button.addEventListener("click", function () {
        $("#c-seconds").value = button.dataset.seconds;
        syncDurationChips();
      });
    });
    $("#c-seconds").addEventListener("input", syncDurationChips);
    syncDurationChips();

    $("#compose-form").addEventListener("submit", compose);
    var lyriaForm = $("#lyria-form");
    if (lyriaForm) lyriaForm.addEventListener("submit", generateLyria);
    $("#t-key").addEventListener("change", loadTheory);
    $("#t-mode").addEventListener("change", loadTheory);
    $("#t-seventh").addEventListener("change", loadTheory);
    $("#theory-result").addEventListener("click", onTheoryClick);
    $("#theory-result").addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        var row = event.target.closest("tr[data-chord]");
        if (row) { event.preventDefault(); onTheoryClick({ target: row }); }
      }
    });
    $("#music-ask-form").addEventListener("submit", function (event) { askMusic(event); });
    $("#music-analyze").addEventListener("click", function () {
      if (!state.musicFile) return;
      askMusic(null, "Analyse this attached file as a music director: identify the genre, likely tempo and key, describe the arrangement and production, and give three concrete improvements. If it is not audio, tell me what it is and how it helps a music project.");
    });
    $("#music-attach").addEventListener("click", function () { $("#music-file").click(); });
    $("#music-file").addEventListener("change", pickMusicFile);
    $("#music-copy").addEventListener("click", function () { copyText($("#music-answer").textContent.trim(), "Answer copied."); });
    $("#recent-clear").addEventListener("click", function () { localStorage.removeItem(recentKey()); renderRecent(); });
    $("#recent-list").addEventListener("click", function (event) {
      var button = event.target.closest("[data-recent]");
      if (!button) return;
      var item = loadRecent()[Number(button.dataset.recent)];
      if (!item) return;
      renderComposition({ composition: item.composition, audio: item.audio, midi: item.midi }, $("#composition"), { recent: true });
    });

    $("#web-form").addEventListener("submit", search);
    $("#web-ask-form").addEventListener("submit", askWeb);
    $("#web-ask-stop").addEventListener("click", function () {
      if (state.webAbort) { try { state.webAbort.abort(); } catch (error) {} }
    });
    $("#web-attach").addEventListener("click", function () { $("#web-file").click(); });
    $("#web-file").addEventListener("change", pickWebFile);
    $("#web-copy").addEventListener("click", function () { copyText($("#web-answer").textContent.trim(), "Answer copied."); });
    $("#reader-copy").addEventListener("click", function () { copyText(state.readerText, "Page text copied."); });

    $("#web-results").addEventListener("click", function (event) {
      var button = event.target.closest("button");
      if (!button) return;
      var results = JSON.parse($("#web-results").dataset.results || "[]");
      if (button.dataset.read != null) {
        var read = results[Number(button.dataset.read)];
        if (read) readPage(read.url);
      }
      if (button.dataset.use != null) {
        var used = results[Number(button.dataset.use)];
        if (used) {
          $("#web-question").value = "Summarise this page and tell me what matters: " + used.url;
          $("#web-question").focus();
          $("#web-question").scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
      if (button.dataset.chatweb != null) {
        var chatted = results[Number(button.dataset.chatweb)];
        if (chatted) {
          chatHandoff({
            prompt: "Open this page with me and tell me what matters: " + chatted.url + (chatted.title ? " — " + chatted.title : ""),
            attachments: [],
            source: "Studio web"
          });
        }
      }
    });

    $("#theory-chat").addEventListener("click", function () {
      if (!state.theory) { toast("Theory is still loading."); return; }
      var theory = state.theory;
      var seventh = $("#t-seventh") && $("#t-seventh").checked;
      var chords = (theory.chords || []).map(function (chord) { return chord.roman + " " + chord.symbol + " (" + (chord.notes || []).join(" ") + ")"; }).join("; ");
      chatHandoff({
        prompt: "In the Studio Theory Lab I'm looking at " + (theory.label || "") + (theory.relative ? " (" + theory.relative + ")" : "") + (seventh ? " with seventh chords" : "") + ". Scale notes: " + (theory.notes || []).join(" ") + ". Chords: " + chords + ". Explain how these chords work together, which progressions to try, and give me a short chord sequence to play with in this key.",
        attachments: [],
        source: "Studio theory"
      });
    });
    $("#music-chat").addEventListener("click", function () {
      var question = currentMusicQuestion();
      var answer = ($("#music-answer").textContent || "").trim();
      var musicFile = state.lastMusicFile || state.musicFile || null;
      var attachments = [];
      if (musicFile && musicFile.file_id) {
        attachments.push({ id: musicFile.file_id, name: musicFile.filename || musicFile.name || "audio", mime: musicFile.mime_type || musicFile.mime || "", size: musicFile.bytes || musicFile.size || 0, url: musicFile.url || "" });
      }
      if (!answer) { toast("Ask the music director something first."); return; }
      chatHandoff({
        prompt: "Continue this in the main chat. In Studio's music director I asked: \"" + question + "\".\n\nAnswer so far:\n" + answer.slice(0, 2800) + "\n\nBuild on it: give me the practical next steps, one worked example, and the pitfalls to avoid.",
        attachments: attachments,
        source: "Studio music"
      });
    });
    $("#reader-chat").addEventListener("click", function () {
      if (!state.readerUrl) return;
      chatHandoff({
        prompt: "I was reading \"" + (state.readerTitle || state.readerUrl) + "\" (" + state.readerUrl + ") in Studio. Summarise it, pull out the key facts with links, and tell me what matters.\n\nExcerpt:\n" + (state.readerText || "").slice(0, 1800),
        attachments: [],
        source: "Studio web"
      });
    });
    $("#web-chat").addEventListener("click", function () {
      var question = state.lastWebQuestion || $("#web-question").value.trim() || "Research this for me";
      var answer = ($("#web-answer").textContent || "").trim();
      if (!answer) { toast("Run a research question first."); return; }
      var attachments = [];
      if (state.lastWebFileId) {
        var webFile = state.webFile || {};
        attachments.push({ id: state.lastWebFileId, name: webFile.filename || webFile.name || "attachment", mime: webFile.mime_type || webFile.mime || "", size: webFile.bytes || webFile.size || 0, url: webFile.url || "" });
      }
      chatHandoff({
        prompt: "Follow on from my Studio research. Question: \"" + question + "\"\n\nAnswer so far:\n" + answer.slice(0, 2800) + "\n\nVerify the key claims, add the best source links, and go deeper where it matters.",
        attachments: attachments,
        source: "Studio web"
      });
    });
    $("#agent-chat").addEventListener("click", function () {
      var run = state.lastAgent;
      if (!run) { toast("Run the agent first."); return; }
      var files = (run.files || []).map(function (file) { return file.path; }).slice(0, 12).join(", ") || "none";
      chatHandoff({
        prompt: "Continue from my Studio agent run.\n\nTask: " + String(run.task || "").slice(0, 1200) + "\n\nAgent reply:\n" + String(run.reply || "").slice(0, 2500) + "\n\nWorkspace \"" + run.workspace + "\" files: " + files + ".\n\nPick this apart, tell me what to improve, and give the next concrete steps.",
        attachments: [],
        source: "Studio agent"
      });
    });

    $("#agent-form").addEventListener("submit", runAgent);
    $("#agent-stop").addEventListener("click", function () {
      if (state.agentAbort) { try { state.agentAbort.abort(); } catch (error) {} }
    });
    $("#agent-attach").addEventListener("click", function () { $("#agent-file").click(); });
    $("#agent-file").addEventListener("change", pickAgentFiles);
    $("#agent-uploads").addEventListener("click", function (event) {
      var button = event.target.closest("[data-remove-upload]");
      if (!button) return;
      var index = Number(button.dataset.removeUpload);
      var item = state.agentFiles[index];
      if (item && item.uploading) return;
      state.agentFiles.splice(index, 1);
      renderAgentFiles();
    });
    $("#files-refresh").addEventListener("click", loadWorkspaceFiles);
    wsInput.addEventListener("change", function () {
      var cleaned = wsInput.value.trim().replace(/[^a-zA-Z0-9_-]/g, "");
      if (!cleaned) cleaned = workspace();
      wsInput.value = cleaned;
      localStorage.setItem(WS_KEY, cleaned);
      closePreview();
      loadWorkspaceFiles();
    });

    $("#agent-files").addEventListener("click", function (event) {
      var workspaceName = workspace();
      var preview = event.target.closest("[data-preview]");
      if (preview) { previewFile(workspaceName, preview.dataset.preview); return; }
      var download = event.target.closest("[data-file]");
      if (download) { downloadFile(workspaceName, download.dataset.file); return; }
      var chatFile = event.target.closest("[data-chat-file]");
      if (chatFile) { sendWorkspaceFileToChat(workspaceName, chatFile.dataset.chatFile); return; }
      var remove = event.target.closest("[data-delete]");
      if (remove) deleteFile(workspaceName, remove.dataset.delete);
    });
    $("#file-preview-close").addEventListener("click", closePreview);

    $("#agent-copy").addEventListener("click", function () {
      var reply = $("#agent-reply");
      var text = reply ? reply.textContent.trim() : "";
      copyText(text, "Copied.");
    });

    $("#key-btn").addEventListener("click", openKeyDialog);
    $("#key-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var value = $("#key-input").value.trim();
      if (!value) return;
      localStorage.setItem(KEY, value);
      closeKeyDialog();
      checkKey().then(function (ok) { if (ok) loadTheory(); });
    });
    $("#key-cancel").addEventListener("click", closeKeyDialog);
    $("#key-clear").addEventListener("click", function () {
      localStorage.removeItem(KEY);
      state.me = null;
      closeKeyDialog();
      checkKey();
    });

    renderRecent();
    token();
    checkKey().then(function (ok) {
      if (!ok) openKeyDialog();
      else { loadTheory(); loadMusicStatus(); }
    });

    var hash = location.hash.replace("#", "");
    setTab(hash === "web" || hash === "agent" ? hash : "music");
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
