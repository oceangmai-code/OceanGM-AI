/* Ocean's shared, dependency-free markdown renderer.
   Used by the console, Talk, Muse and Studio so a reply looks and behaves the
   same everywhere: blue clickable links, safe images, lists and code blocks. */
(function () {
  "use strict";

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function unescapeAttribute(value) {
    return String(value || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  }

  function isSafeUrl(value, allowImageData) {
    var raw = unescapeAttribute(value).trim();
    if (/^https?:\/\//i.test(raw)) return true;
    if (/^mailto:/i.test(raw)) return true;
    if (allowImageData && /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(raw)) return true;
    return false;
  }

  function anchor(url, label) {
    return '<a class="ocean-link" href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + "</a>";
  }

  function figure(url, alt) {
    var safeAlt = alt || "Generated image";
    return '<figure class="ocean-figure">' +
      '<a class="ocean-figure-link" href="' + url + '" target="_blank" rel="noopener noreferrer" aria-label="Open image in a new tab">' +
      '<img src="' + url + '" alt="' + safeAlt + '" loading="lazy" decoding="async">' +
      "</a>" +
      '<figcaption><a class="ocean-link ocean-figure-caption" href="' + url + '" target="_blank" rel="noopener noreferrer">Open image ↗</a></figcaption>' +
      "</figure>";
  }

  function videoFigure(url, label) {
    var isAudio = /^(audio)$/i.test(label || "");
    var tag = isAudio
      ? '<audio controls preload="metadata" src="' + url + '"></audio>'
      : '<video controls playsinline preload="metadata" src="' + url + '"></video>';
    return '<figure class="ocean-video' + (isAudio ? " ocean-audio" : "") + '">' +
      '<div class="ocean-video-frame">' + tag + "</div>" +
      '<figcaption><a class="ocean-link ocean-video-caption" href="' + url + '" target="_blank" rel="noopener noreferrer">' +
      (isAudio ? "Open audio ↗" : "Open video ↗") + "</a></figcaption>" +
      "</figure>";
  }

  function render(source) {
    var text = String(source == null ? "" : source).replace(/\r\n/g, "\n");
    if (!text.trim()) return "";

    var codeBlocks = [];
    var inlineBlocks = [];
    var anchors = [];
    var media = [];

    // Fenced code blocks first so markdown inside them stays untouched.
    text = escapeHtml(text);
    text = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, function (_, code) {
      codeBlocks.push('<pre class="ocean-code"><code>' + code.replace(/^\n+|\n+$/g, "") + "</code></pre>");
      return "\u0000K" + (codeBlocks.length - 1) + "\u0000";
    });

    // Inline code.
    text = text.replace(/`([^`\n]+)`/g, function (_, code) {
      inlineBlocks.push("<code>" + code + "</code>");
      return "\u0000I" + (inlineBlocks.length - 1) + "\u0000";
    });

    // Inline video and audio players: ![video](https://.../clip.mp4)
    text = text.replace(/!\[(video|audio)\]\(([^)\s]+)\)/gi, function (match, label, url) {
      if (!isSafeUrl(url, false)) return match;
      media.push(videoFigure(url, label));
      return "\u0000M" + (media.length - 1) + "\u0000";
    });

    // Markdown images next so their URLs are not also turned into links.
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (match, alt, url) {
      if (!isSafeUrl(url, true)) return match;
      media.push(figure(url, alt));
      return "\u0000M" + (media.length - 1) + "\u0000";
    });

    // Explicit markdown links.
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (match, label, url) {
      if (!isSafeUrl(url, false)) return match;
      anchors.push(anchor(url, label));
      return "\u0000A" + (anchors.length - 1) + "\u0000";
    });

    // Bare http(s) URLs become clickable links. Existing anchors are protected.
    text = text.replace(/(https?:\/\/[^\s<>"']+)/g, function (match) {
      var clean = match.replace(/[.,;:!?)\]]+$/, "");
      var tail = match.slice(clean.length);
      if (!/^https?:\/\//i.test(clean)) return match;
      anchors.push(anchor(clean, clean));
      return "\u0000A" + (anchors.length - 1) + "\u0000" + tail;
    });

    // Bold text.
    text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");

    function restoreInline(value) {
      return value
        .replace(/\u0000I(\d+)\u0000/g, function (_, index) { return inlineBlocks[Number(index)] || ""; })
        .replace(/\u0000A(\d+)\u0000/g, function (_, index) { return anchors[Number(index)] || ""; })
        .replace(/\u0000M(\d+)\u0000/g, function (_, index) { return media[Number(index)] || ""; });
    }

    var lines = text.split("\n");
    var out = "";
    var paragraph = [];
    var list = null;

    function flushParagraph() {
      if (paragraph.length) {
        out += "<p>" + restoreInline(paragraph.join("<br>")) + "</p>";
        paragraph = [];
      }
    }
    function closeList() {
      if (list) {
        out += "</" + list + ">";
        list = null;
      }
    }
    function flush() {
      flushParagraph();
      closeList();
    }

    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var block = /^\u0000K(\d+)\u0000$/.exec(line.trim());
      if (block) {
        flush();
        out += codeBlocks[Number(block[1])] || "";
        continue;
      }
      if (!line.trim()) {
        flush();
        continue;
      }
      var heading = /^#{1,4}\s+(.*)$/.exec(line);
      if (heading) {
        flush();
        out += "<h3>" + restoreInline(heading[1]) + "</h3>";
        continue;
      }
      var bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
      var numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
      if (bullet) {
        flushParagraph();
        if (list !== "ul") { closeList(); out += "<ul>"; list = "ul"; }
        out += "<li>" + restoreInline(bullet[1]) + "</li>";
        continue;
      }
      if (numbered) {
        flushParagraph();
        if (list !== "ol") { closeList(); out += "<ol>"; list = "ol"; }
        out += "<li>" + restoreInline(numbered[2]) + "</li>";
        continue;
      }
      closeList();
      paragraph.push(line);
    }
    flush();
    return restoreInline(out);
  }

  function renderInto(element, text) {
    if (!element) return;
    element.innerHTML = render(text);
  }

  function renderLinks(links) {
    var list = Array.isArray(links) ? links : [];
    if (!list.length) return "";
    return '<div class="ocean-sources" role="group" aria-label="Live web links"><span class="ocean-sources-label">From the web</span>' +
      list.map(function (item) {
        var url = isSafeUrl(item && item.url, false) ? item.url : "#";
        var title = escapeHtml(item && (item.title || item.url) || "source");
        return '<a class="ocean-link ocean-source" href="' + url + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml(item && item.snippet || "") + '">' + title + " ↗</a>";
      }).join("") + "</div>";
  }

  window.OceanMarkdown = {
    escapeHtml: escapeHtml,
    render: render,
    renderInto: renderInto,
    renderLinks: renderLinks,
  };
})();
