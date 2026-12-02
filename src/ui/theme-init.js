// theme-init.js — blocking classic script that applies the saved theme before
// first paint so the workbench never flashes the wrong canvas color.
(function () {
  var mode = "system";
  try {
    var stored = localStorage.getItem("agentroot.theme");
    if (stored === "light" || stored === "dark" || stored === "system") mode = stored;
  } catch (error) {
    mode = "system";
  }

  var dark = false;
  if (mode === "dark") dark = true;
  else if (mode === "system") {
    try {
      dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    } catch (error) {
      dark = false;
    }
  }

  // Text scale is applied in the same blocking pass so the workbench never
  // reflows from the default size to the saved size after paint.
  var textScale = "default";
  try {
    var storedScale = localStorage.getItem("agentroot-text-scale");
    if (storedScale === "small" || storedScale === "large") textScale = storedScale;
  } catch (error) {
    textScale = "default";
  }

  var root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  root.dataset.themeMode = mode;
  root.dataset.textScale = textScale;
})();
