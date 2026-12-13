(function () {
  "use strict";

  var KEY = "ocean.api.key";
  var WS_KEY = "ocean.studio.workspace";
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var KEYS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  var MODES = [
    ["major", "Major (Ionian)"], ["minor", "Natural minor"], ["dorian", "Dorian"],
    ["phrygian", "Phrygian"], ["lydian", "Lydian"], ["mixolydian", "Mixolydian"],
    ["harmonicMinor", "Harmonic minor"], ["melodicMinor", "Melodic minor"],
    ["pentatonicMajor", "Major pentatonic"], ["pentatonicMinor", "Minor pentatonic"], ["blues", "Blues"],
  ];
  var GENRES = ["pop", "rock", "hip-hop", "lofi", "jazz", "blues", "edm", "house", "techno", "cinematic", "synthwave", "folk", "country", "metal", "gospel", "ambient", "classical", "reggae", "latin", "afrobeat"];

  var state = { me: null, busy: false };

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

  var BT = String.fromCharCode(96);
  var NL = String.fromCharCode(10);

  function linkify(text) {
    var out = "";
    var index = 0;
    while (index < text.length) {
      var open = text.indexOf("[", index);
      if (open === -1) { out += text.slice(index); break; }
      var close = text.indexOf("](", open + 1);
      var end = close === -1 ? -1 : text.indexOf(")", close + 2);
      var url = end === -1 ? "" : text.slice(close + 2, end);
      var isHttp = url.slice(0, 7) === "http://" || url.slice(0, 8) === "https://";
      if (close === -1 || end === -1 || !isHttp) {
        out += text.slice(index, open + 1);
        index = open + 1;
        continue;
      }
      out += text.slice(index, open);
      out += '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + text.slice(open + 1, close) + "</a>";
      index = end + 1;
    }
    return out;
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
    toast.timer = setTimeout(function () { el.classList.remove("on"); }, 3400);
  }

  async function api(path, options) {
    options = options || {};
    var headers = {};
    if (options.body) headers["content-type"] = "application/json";
    var key = localStorage.getItem(KEY) || "";
    if (key) headers.authorization = "Bearer " + key;
    var response = await fetch(path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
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
  }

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
      return;
    }
    try {
      state.me = await api("/v1/me");
      conn.dataset.state = "on";
      label.textContent = (state.me.role || "member") + " connected";
    } catch (error) {
      conn.dataset.state = "off";
      label.textContent = "Key invalid";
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
  async function loadTheory() {
    var key = $("#t-key").value;
    var mode = $("#t-mode").value;
    var host = $("#theory-result");
    host.innerHTML = '<p class="muted">Working out the spelling...</p>';
    try {
      var data = await api("/v1/music/theory", { method: "POST", body: { key: key, mode: mode } });
      var notes = data.notes.map(function (note) { return "<span>" + esc(note) + "</span>"; }).join("");
      var rows = data.chords.map(function (chord) {
        return "<tr><td>" + esc(chord.roman) + "</td><td><strong>" + esc(chord.symbol) + "</strong></td><td>" + esc(chord.notes.join(" ")) + "</td><td>" + esc(chord.function) + "</td></tr>";
      }).join("");
      host.innerHTML =
        '<div class="scale-notes">' + notes + '</div>' +
        '<table class="theory-table"><thead><tr><th>Roman</th><th>Chord</th><th>Notes</th><th>Function</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p class="theory-caption">' + esc(data.label) + ". Relative " + esc(data.relative) + ". These are the seven diatonic triads; the composer uses them as its palette." + "</p>";
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  /* ---------------- compose ---------------- */
  function pill(text, accent) {
    return '<span class="pill' + (accent ? " accent" : "") + '">' + esc(text) + "</span>";
  }

  function renderComposition(data) {
    var song = data.composition;
    var host = $("#composition");
    var sections = song.sections.map(function (section) {
      var chords = section.chords.map(function (chord) {
        return '<span class="chord">' + esc(chord.symbol) + "<small>" + esc(chord.roman) + "</small></span>";
      }).join("");
      return '<div class="section-block"><div class="section-head"><h3>' + esc(section.name) + '</h3><span>' + section.bars + ' bars</span></div><div class="chord-row">' + chords + '</div></div>';
    }).join("");
    var theory = song.theory.map(function (line) { return "<li>" + esc(line) + "</li>"; }).join("");
    host.innerHTML =
      '<article class="card comp-card">' +
        '<div class="card-head"><div><h2 class="card-title">' + esc(song.title) + '</h2><p class="card-sub">' + esc(song.brief) + "</p></div></div>" +
        '<div class="comp-meta">' +
          pill(song.scale_label, true) + pill(song.bpm + " BPM") + pill(song.time_signature) + pill(song.seconds + "s") + pill(song.progression.label) +
        "</div>" +
        '<div class="comp-audio"><audio controls preload="none" src="' + esc(data.audio.url) + '"></audio>' +
          '<a class="btn ghost sm" href="' + esc(data.audio.url) + '" download>Download WAV</a>' +
          '<a class="btn ghost sm" href="' + esc(data.midi.url) + '" download>Download MIDI</a>' +
        "</div>" +
      "</article>" +
      '<article class="card comp-card"><div class="card-head"><div><h2 class="card-title">The chart</h2><p class="card-sub">Every bar, with its Roman numeral.</p></div></div>' + sections + "</article>" +
      '<article class="card comp-card"><div class="card-head"><div><h2 class="card-title">Why it works</h2><p class="card-sub">The theory behind the arrangement.</p></div></div><ul class="theory-list">' + theory + "</ul></article>";
    host.hidden = false;
    host.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function compose(event) {
    event.preventDefault();
    if (state.busy) return;
    var prompt = $("#c-prompt").value.trim();
    if (!prompt) { toast("Describe the track first."); return; }
    state.busy = true;
    var button = $("#compose-btn");
    button.disabled = true;
    button.textContent = "Composing...";
    try {
      var data = await api("/v1/music/compose", {
        method: "POST",
        body: {
          prompt: prompt,
          key: $("#c-key").value,
          mode: $("#c-mode").value,
          genre: $("#c-genre").value,
          bpm: Number($("#c-bpm").value) || undefined,
          bars: Number($("#c-bars").value) || undefined,
          seconds: Number($("#c-seconds").value) || undefined,
        },
      });
      renderComposition(data);
    } catch (error) {
      toast(error.message);
    } finally {
      state.busy = false;
      button.disabled = false;
      button.textContent = "Compose the track";
    }
  }

  async function askMusic(event) {
    event.preventDefault();
    var question = $("#music-question").value.trim();
    if (!question) return;
    var host = $("#music-answer");
    host.hidden = false;
    host.innerHTML = '<p class="muted">Thinking it through...</p>';
    try {
      var data = await api("/v1/music/ask", { method: "POST", body: { question: question } });
      host.innerHTML = md(data.answer || "No answer came back.");
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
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
        '<button class="btn ghost sm" type="button" data-use="' + index + '">Ask about this</button></div></div>';
    }).join("");
    host.dataset.results = JSON.stringify(data.results);
  }

  async function search(event) {
    event.preventDefault();
    var query = $("#web-query").value.trim();
    if (!query) return;
    var host = $("#web-results");
    host.innerHTML = '<p class="muted">Searching...</p>';
    try {
      var data = await api("/v1/web/search", { method: "POST", body: { query: query, limit: 8 } });
      renderResults(data);
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  async function readPage(url) {
    var host = $("#web-reader");
    var sub = $("#reader-sub");
    host.innerHTML = '<p class="muted">Reading...</p>';
    sub.textContent = url;
    try {
      var page = await api("/v1/web/fetch", { method: "POST", body: { url: url, max_chars: 16000 } });
      sub.textContent = page.title + " - " + page.url;
      host.innerHTML = '<div class="reader-meta">' + esc(page.url) + (page.truncated ? " - truncated" : "") + "</div>" + esc(page.text);
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  async function askWeb(event) {
    event.preventDefault();
    var question = $("#web-question").value.trim();
    if (!question) return;
    var host = $("#web-answer");
    host.hidden = false;
    host.innerHTML = '<p class="muted">Searching and reading...</p>';
    try {
      var key = localStorage.getItem(KEY) || "";
      var response = await fetch("/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + key },
        body: JSON.stringify({ model: "ocean", web: true, messages: [{ role: "user", content: question }] }),
      });
      var data = await response.json();
      if (!response.ok) throw new Error((data.error && data.error.message) || ("HTTP " + response.status));
      var text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content || "";
      var used = response.headers.get("x-ocean-web") || "off";
      host.innerHTML = md(text) + '<p class="source-line">Live web: ' + esc(used) + "</p>";
    } catch (error) {
      host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
    }
  }

  /* ---------------- agent ---------------- */
  function workspace() {
    var input = $("#agent-workspace");
    var value = input.value.trim().replace(/[^a-zA-Z0-9_-]/g, "");
    if (!value) {
      value = localStorage.getItem(WS_KEY) || "studio-" + Math.random().toString(36).slice(2, 8);
      localStorage.setItem(WS_KEY, value);
      input.value = value;
    }
    return value;
  }

  function renderSteps(steps) {
    var host = $("#agent-steps-list");
    if (!steps.length) {
      host.innerHTML = '<p class="muted">No tools were needed for this one.</p>';
      return;
    }
    host.innerHTML = steps.map(function (step) {
      var args = JSON.stringify(step.args, null, 2);
      return '<details class="step" data-ok="' + step.ok + '">' +
        '<summary><span class="step-icon">' + esc(step.tool.slice(0, 2).toUpperCase()) + '</span><span class="step-name">' + esc(step.tool) + '</span><span class="step-time">' + step.duration_ms + " ms</span></summary>" +
        '<div class="step-body"><div class="step-label">Input</div><pre>' + esc(args) + "</pre>" +
        '<div class="step-label">Output</div><pre>' + esc(step.output) + "</pre></div></details>";
    }).join("");
  }

  function renderFiles(files, ws) {
    var host = $("#agent-files");
    if (!files.length) { host.hidden = true; return; }
    host.hidden = false;
    host.innerHTML = '<div class="card-head"><div><h2 class="card-title">Workspace files</h2><p class="card-sub">' + esc(ws) + "</p></div></div>" +
      files.map(function (file) {
        return '<div class="file-row"><span>' + esc(file.path) + " - " + Math.max(1, Math.round(file.bytes / 1024)) + ' KB</span><button class="btn ghost sm" type="button" data-file="' + esc(file.path) + '">Download</button></div>';
      }).join("");
  }

  async function loadWorkspaceFiles() {
    var ws = localStorage.getItem(WS_KEY) || $("#agent-workspace").value.trim();
    if (!ws) return;
    var key = localStorage.getItem(KEY) || "";
    try {
      var response = await fetch("/v1/agent?workspace=" + encodeURIComponent(ws), { headers: { authorization: "Bearer " + key } });
      if (response.status === 405) return;
    } catch (error) {}
  }

  async function runAgent(event) {
    event.preventDefault();
    var task = $("#agent-task").value.trim();
    if (!task) { toast("Give the agent a task."); return; }
    if (state.busy) return;
    state.busy = true;
    var button = $("#agent-btn");
    button.disabled = true;
    button.textContent = "Working...";
    var run = $("#agent-run");
    run.hidden = false;
    $("#agent-title").textContent = "Working";
    $("#agent-status").textContent = "The agent is choosing its first tool.";
    $("#agent-steps-list").innerHTML = "";
    $("#agent-reply").hidden = true;
    $("#agent-files").hidden = true;
    try {
      var ws = workspace();
      var data = await api("/v1/agent", { method: "POST", body: { message: task, workspace: ws, max_steps: Number($("#agent-steps").value) || 6 } });
      $("#agent-title").textContent = data.finish_reason === "finished" ? "Done" : "Stopped at the step limit";
      $("#agent-status").textContent = data.tool_calls + " tool calls in workspace " + data.workspace;
      renderSteps(data.steps || []);
      var reply = $("#agent-reply");
      reply.hidden = false;
      reply.innerHTML = '<div class="card-head"><div><h2 class="card-title">Reply</h2></div></div><div class="answer" style="margin:0">' + md(data.reply || "") + "</div>";
      renderFiles(data.files || [], data.workspace);
      run.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      $("#agent-status").textContent = error.message;
      toast(error.message);
    } finally {
      state.busy = false;
      button.disabled = false;
      button.textContent = "Run the agent";
    }
  }

  async function downloadFile(workspaceName, filePath) {
    try {
      var key = localStorage.getItem(KEY) || "";
      var response = await fetch("/v1/agent/file?workspace=" + encodeURIComponent(workspaceName) + "&path=" + encodeURIComponent(filePath), {
        headers: { authorization: "Bearer " + key },
      });
      if (!response.ok) throw new Error("Could not download that file.");
      var blob = await response.blob();
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = filePath.split("/").pop();
      document.body.appendChild(link);
      link.click();
      setTimeout(function () { URL.revokeObjectURL(url); link.remove(); }, 2000);
    } catch (error) {
      toast(error.message);
    }
  }

  /* ---------------- boot ---------------- */
  function boot() {
    fillSelect($("#c-key"), KEYS, "A");
    fillSelect($("#c-mode"), MODES, "minor");
    fillSelect($("#c-genre"), GENRES, "lofi");
    fillSelect($("#t-key"), KEYS, "C");
    fillSelect($("#t-mode"), MODES, "major");

    $("#agent-workspace").value = localStorage.getItem(WS_KEY) || "";
    if (!$("#agent-workspace").value) workspace();

    $$(".studio-tabs [data-tab]").forEach(function (button) {
      button.addEventListener("click", function () { setTab(button.dataset.tab); });
    });

    $("#compose-form").addEventListener("submit", compose);
    $("#t-key").addEventListener("change", loadTheory);
    $("#t-mode").addEventListener("change", loadTheory);
    $("#music-ask-form").addEventListener("submit", askMusic);
    $("#web-form").addEventListener("submit", search);
    $("#web-ask-form").addEventListener("submit", askWeb);
    $("#agent-form").addEventListener("submit", runAgent);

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
        }
      }
    });

    $("#agent-files").addEventListener("click", function (event) {
      var button = event.target.closest("[data-file]");
      if (button) downloadFile(workspace(), button.dataset.file);
    });

    $("#agent-copy").addEventListener("click", function () {
      var reply = $("#agent-reply");
      var text = reply ? reply.textContent.trim() : "";
      if (!text) return;
      navigator.clipboard.writeText(text).then(function () { toast("Copied."); }, function () { toast("Copy was blocked."); });
    });

    $("#key-btn").addEventListener("click", openKeyDialog);
    $("#key-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var value = $("#key-input").value.trim();
      if (!value) return;
      localStorage.setItem(KEY, value);
      closeKeyDialog();
      checkKey();
      loadTheory();
    });
    $("#key-cancel").addEventListener("click", closeKeyDialog);

    token();
    checkKey();
    loadTheory();

    var hash = location.hash.replace("#", "");
    setTab(hash === "web" || hash === "agent" ? hash : "music");
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
