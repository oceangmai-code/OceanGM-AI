(function () {
  "use strict";
  var origin = "https://oceangm.shop";
  document.querySelectorAll("[data-origin]").forEach(function (el) { el.textContent = origin; });

  var snippets = {
    bubblewrap: "npm i -g @bubblewrap/cli\nbubblewrap init --manifest " + origin + "/manifest.webmanifest\nbubblewrap build",
    capacitor: "npm i @capacitor/core @capacitor/cli @capacitor/ios\nnpx cap init \"Ocean AI\" ai.ocean.app --web-dir=public\nnpx cap add ios\nnpx cap open ios"
  };

  function copy(text, button) {
    var done = function () {
      var old = button.textContent;
      button.textContent = "Copied";
      setTimeout(function () { button.textContent = old; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallback(); });
    } else {
      fallback();
    }
    function fallback() {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try { document.execCommand("copy"); done(); } catch (error) {}
      area.remove();
    }
  }

  document.querySelectorAll("[data-copy]").forEach(function (button) {
    button.addEventListener("click", function () {
      var text = button.dataset.copy === "origin" ? origin : snippets[button.dataset.copy];
      if (text) copy(text, button);
    });
  });
  document.querySelectorAll("[data-copy-origin]").forEach(function (button) {
    button.addEventListener("click", function () { copy(origin, button); });
  });
})();
