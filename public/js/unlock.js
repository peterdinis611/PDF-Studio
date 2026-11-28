(function () {
  var form = document.getElementById("unlock-form");
  var tokenInput = document.getElementById("unlock-token");
  var errorEl = document.getElementById("unlock-error");
  if (!form || !tokenInput) return;

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (errorEl) {
      errorEl.classList.add("hidden");
      errorEl.textContent = "";
    }
    var token = String(tokenInput.value || "").trim();
    if (!token) return;

    fetch("/api/access", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: token }),
    })
      .then(function (res) {
        if (!res.ok) throw new Error("Invalid access token");
        return res.json();
      })
      .then(function () {
        var next = form.getAttribute("data-next") || "/editor";
        if (next.charAt(0) !== "/" || next.indexOf("//") === 0) next = "/editor";
        window.location.assign(next);
      })
      .catch(function () {
        if (errorEl) {
          errorEl.textContent = "Invalid access token.";
          errorEl.classList.remove("hidden");
        }
      });
  });
})();
