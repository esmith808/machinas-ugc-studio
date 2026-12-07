// Theme before first paint: dark by default, a saved light choice wins, ?theme= overrides once.
// External (not inline) so the server's CSP can stay script-src 'self'.
(function () {
  var root = document.documentElement;
  root.classList.add("js");
  var theme = "dark";
  try {
    var saved = localStorage.getItem("aiops-theme");
    if (saved === "light" || saved === "dark") theme = saved;
    var param = new URLSearchParams(location.search).get("theme");
    if (param === "light" || param === "dark") {
      theme = param;
      localStorage.setItem("aiops-theme", param);
    }
  } catch (e) {}
  root.classList.toggle("dark", theme === "dark");
})();
