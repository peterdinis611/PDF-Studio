(function () {
  var el = document.getElementById("preload");
  if (!el) return;

  var key = "pdf-studio-theme";
  var saved = localStorage.getItem(key);
  var theme =
    saved === "light" || saved === "dark"
      ? saved
      : window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
  document.documentElement.setAttribute("data-theme", theme);

  var minMs = Number(el.getAttribute("data-preload-min")) || 700;
  var start = Date.now();
  var status = document.getElementById("preload-status");
  var messages = ["Loading fonts…", "Warming editor…", "Almost ready…"];
  var i = 0;
  var tick = setInterval(function () {
    if (status && messages[i]) status.textContent = messages[i++];
  }, 280);

  function finish() {
    clearInterval(tick);
    var wait = Math.max(0, minMs - (Date.now() - start));
    setTimeout(function () {
      el.classList.add("is-done");
      setTimeout(function () {
        el.remove();
      }, 560);
    }, wait);
  }

  if (document.readyState === "complete") finish();
  else window.addEventListener("load", finish);
})();
