// store.mjs — localStorage for theme, probe history and small UI preferences.
// Reports are plain JSON so they survive reloads and can be compared later.

const THEME_KEY = "agentroot.theme";
const HISTORY_KEY = "agentroot.history.v1";
const MAX_REPORTS = 12;

export function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function loadThemeMode() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch (error) {
    // Storage can be blocked in private windows; system is a safe default.
  }
  return "system";
}

export function saveThemeMode(mode) {
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch (error) {
    // Ignore storage failures.
  }
}

export function resolveTheme(mode) {
  if (mode === "light" || mode === "dark") return mode;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch (error) {
    return "light";
  }
}

export function applyTheme(mode) {
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(mode);
  root.dataset.themeMode = mode;
}

export function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((report) => report && typeof report === "object" && report.timestamp)
      .slice(0, MAX_REPORTS)
      .map((report) => ({ ...report, id: report.id || newId() }));
  } catch (error) {
    return [];
  }
}

export function saveHistory(reports) {
  try {
    const trimmed = reports.slice(0, MAX_REPORTS);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
  } catch (error) {
    // Reports can get large; never break the workbench because storage is full.
  }
}

export function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch (error) {
    // Ignore storage failures.
  }
}
