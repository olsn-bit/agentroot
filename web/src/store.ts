import { create } from "zustand";
import { toast } from "sonner";
import { BRAND } from "@/brand";
import {
  probeTargetSite,
  normalizeTargetUrl,
  parseOfflineBundle,
} from "@engine/probe-engine.mjs";
import { buildTopologyGraph } from "@engine/graph-layout.mjs";
import { findingKey, reportLabel } from "@engine/ui/format.mjs";
import { demoReports } from "@engine/ui/sample.mjs";
import {
  applyTheme,
  clearHistory,
  loadHistory,
  loadThemeMode,
  newId,
  saveHistory,
  saveThemeMode,
} from "@engine/ui/store.mjs";

export const LIVE_PRESETS = [
  { label: "RungLab", url: "https://agentic.runglab.dev" },
  { label: "Shutdown Clerk", url: "https://shutdown-clerk.pages.dev" },
  { label: "Agent Atlas", url: "https://agent-atlas-phi.vercel.app" },
  { label: "Worldwide Agentic Web", url: "https://worldwideagenticweb.org" },
  { label: "Deadline Desk", url: "https://deadline-desk-agent.pages.dev" },
] as const;

export type TabId =
  | "overview"
  | "findings"
  | "checks"
  | "actions"
  | "topology"
  | "playground"
  | "fixes"
  | "wire";

export const TABS: TabId[] = [
  "overview",
  "findings",
  "checks",
  "actions",
  "topology",
  "playground",
  "fixes",
  "wire",
];

export type ViewId = "report" | "compare" | "fleet";
export type ThemeMode = "system" | "light" | "dark";

export interface WorkbenchState {
  reports: any[];
  selectedId: string | null;
  view: ViewId;
  tab: TabId;
  targetInput: string;
  filter: { severity: string; query: string };
  compare: { leftId: string; rightId: string; mode: string; showUnchanged: boolean };
  inspector: { open: boolean; kind: "report" | "finding" | "node"; findingKey: string; nodeId: string };
  probe: { status: "idle" | "probing" | "error"; target: string; error: string; invalid: boolean };
  fleet: { scanning: boolean; done: number; total: number; current: string; errors: string[] };
  fix: { host: string; origin: string };
  themeMode: ThemeMode;
  sidebarOpen: boolean;
  cmdOpen: boolean;
  offlineOpen: boolean;
  demoMode: boolean;
  stateVersion: number;

  // Actions
  boot: () => void;
  setTargetInput: (v: string) => void;
  setTab: (tab: TabId) => void;
  setView: (view: ViewId) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setSidebarOpen: (open: boolean) => void;
  setCmdOpen: (open: boolean) => void;
  setOfflineOpen: (open: boolean) => void;
  setFilter: (patch: Partial<{ severity: string; query: string }>) => void;
  setFix: (patch: Partial<{ host: string; origin: string }>) => void;
  setCompare: (patch: Partial<{ leftId: string; rightId: string; mode: string; showUnchanged: boolean }>) => void;

  selectedReport: () => any | null;
  selectReport: (id: string) => void;
  deleteReport: (id: string) => void;
  clearAllReports: () => void;
  probeSite: (url: string, opts?: { tabAfter?: TabId; silent?: boolean }) => Promise<any>;
  cancelProbe: () => void;
  loadDemo: () => void;
  submitOffline: (manifestText: string, networkText?: string) => { ok: boolean; error?: string };
  scanFleet: () => Promise<void>;
  openCompare: (leftId?: string, rightId?: string) => void;
  closeCompare: () => void;
  openFleet: () => void;
  closeFleet: () => void;
  openFinding: (finding: any) => void;
  openNode: (nodeId: string) => void;
  showReportInspector: () => void;
  closeInspector: () => void;
  copyText: (text: string, label?: string) => Promise<boolean>;
  downloadText: (filename: string, text: string) => void;
}

let activeAbort: AbortController | null = null;

function dedupeReports(reports: any[]): any[] {
  const seen = new Set<string>();
  return reports.filter((item) => {
    if (!item) return false;
    if (item.offline || !item.origin) return true;
    if (seen.has(item.origin)) return false;
    seen.add(item.origin);
    return true;
  });
}

function computeComparePair(reports: any[], current: { leftId: string; rightId: string }) {
  const ids = new Set(reports.map((r) => r.id));
  let leftId = ids.has(current.leftId) ? current.leftId : "";
  let rightId = ids.has(current.rightId) ? current.rightId : "";
  if (!rightId) rightId = reports[0]?.id || "";
  if (!leftId || (leftId === rightId && reports.length >= 2)) {
    leftId = reports.find((r) => r.id !== rightId)?.id || rightId;
  }
  return { leftId, rightId };
}

export const useWorkbench = create<WorkbenchState>((set, get) => ({
  reports: [],
  selectedId: null,
  view: "report",
  tab: "overview",
  targetInput: "",
  filter: { severity: "all", query: "" },
  compare: { leftId: "", rightId: "", mode: "sites", showUnchanged: false },
  inspector: { open: false, kind: "report", findingKey: "", nodeId: "" },
  probe: { status: "idle", target: "", error: "", invalid: false },
  fleet: { scanning: false, done: 0, total: LIVE_PRESETS.length, current: "", errors: [] },
  fix: { host: "cloudflare-pages", origin: "" },
  themeMode: "system",
  sidebarOpen: false,
  cmdOpen: false,
  offlineOpen: false,
  demoMode: false,
  stateVersion: 1,

  selectedReport: () => {
    const s = get();
    return s.reports.find((r) => r.id === s.selectedId) || null;
  },

  setTargetInput: (v) => set({ targetInput: v }),
  setTab: (tab) => set((s) => ({ view: "report", tab, stateVersion: s.stateVersion + 1 })),
  setView: (view) => set((s) => ({ view, stateVersion: s.stateVersion + 1 })),
  setThemeMode: (mode) => {
    saveThemeMode(mode);
    applyTheme(mode);
    set({ themeMode: mode });
  },
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setCmdOpen: (open) => set({ cmdOpen: open }),
  setOfflineOpen: (open) => set({ offlineOpen: open }),
  setFilter: (patch) => set((s) => ({ filter: { ...s.filter, ...patch } })),
  setFix: (patch) => set((s) => ({ fix: { ...s.fix, ...patch } })),
  setCompare: (patch) => set((s) => ({ compare: { ...s.compare, ...patch }, stateVersion: s.stateVersion + 1 })),

  selectReport: (id) => {
    const s = get();
    const found = s.reports.find((r) => r.id === id);
    if (!found) return;
    set({
      selectedId: id,
      view: "report",
      sidebarOpen: false,
      inspector: { open: false, kind: "report", findingKey: "", nodeId: "" },
      stateVersion: s.stateVersion + 1,
    });
  },

  deleteReport: (id) => {
    const s = get();
    const next = s.reports.filter((r) => r.id !== id);
    const nextSelected = s.selectedId === id ? next[0]?.id || null : s.selectedId;
    if (!s.demoMode) saveHistory(next);
    const pair = computeComparePair(next, s.compare);
    set({
      reports: next,
      selectedId: nextSelected,
      compare: { ...s.compare, ...pair },
      stateVersion: s.stateVersion + 1,
    });
    toast.success("Removed saved probe");
  },

  clearAllReports: () => {
    const s = get();
    if (!s.demoMode) clearHistory();
    set({
      reports: [],
      selectedId: null,
      view: "report",
      compare: { ...s.compare, leftId: "", rightId: "" },
      inspector: { open: false, kind: "report", findingKey: "", nodeId: "" },
      stateVersion: s.stateVersion + 1,
    });
    toast.success("Cleared saved probes");
  },

  cancelProbe: () => {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    set((s) => ({ probe: { ...s.probe, status: "idle", error: "" } }));
  },

  probeSite: async (rawUrl, opts = {}) => {
    const normalized = normalizeTargetUrl(rawUrl);
    if (!normalized.ok) {
      set({
        probe: { status: "error", target: rawUrl, error: normalized.error || "Enter a valid https:// URL.", invalid: true },
      });
      return null;
    }
    if (activeAbort) activeAbort.abort();
    activeAbort = new AbortController();
    set({
      targetInput: normalized.url,
      probe: { status: "probing", target: normalized.url, error: "", invalid: false },
    });
    try {
      const result = await probeTargetSite(normalized.url, { signal: activeAbort.signal });
      const report = { ...result, id: newId() };
      const s = get();
      const deduped = s.reports.filter((item) => item.offline || item.origin !== report.origin);
      const next = [report, ...deduped].slice(0, 12);
      if (!s.demoMode) saveHistory(next);
      const pair = computeComparePair(next, { leftId: s.compare.leftId, rightId: report.id });
      set({
        reports: next,
        selectedId: report.id,
        view: "report",
        tab: opts.tabAfter || s.tab || "overview",
        probe: { status: "idle", target: "", error: "", invalid: false },
        compare: { ...s.compare, ...pair },
        filter: { severity: "all", query: "" },
        inspector: { open: false, kind: "report", findingKey: "", nodeId: "" },
        stateVersion: s.stateVersion + 1,
      });
      if (!opts.silent) toast.success(`Probed ${reportLabel(report)}`);
      return report;
    } catch (err: any) {
      if (err?.name === "AbortError") return null;
      const msg = err?.message || "Could not probe that site.";
      set({ probe: { status: "error", target: normalized.url, error: msg, invalid: false } });
      if (!opts.silent) toast.error(msg);
      return null;
    }
  },

  loadDemo: () => {
    const s = get();
    const existing = s.reports.filter((r) => r.demo);
    if (existing.length > 0) {
      get().selectReport(existing[0].id);
      toast("Demo reports are already loaded");
      return;
    }
    const demos = demoReports().map((r: any) => ({ ...r, demo: true, id: newId() }));
    const next = [...demos, ...s.reports].slice(0, 12);
    if (!s.demoMode) saveHistory(next);
    set({
      reports: next,
      selectedId: demos[0].id,
      view: "report",
      tab: "overview",
      compare: { ...s.compare, leftId: demos[1]?.id || demos[0].id, rightId: demos[0].id },
      stateVersion: s.stateVersion + 1,
    });
    toast.success("Loaded demo reports");
  },

  submitOffline: (manifestText, networkText = "") => {
    const parsed = parseOfflineBundle(manifestText, networkText);
    if (!parsed.ok) return { ok: false, error: parsed.error || "Invalid JSON bundle." };
    const report = { ...parsed.report, id: newId(), offline: true };
    const s = get();
    const next = [report, ...s.reports].slice(0, 12);
    if (!s.demoMode) saveHistory(next);
    const pair = computeComparePair(next, { leftId: s.compare.leftId, rightId: report.id });
    set({
      reports: next,
      selectedId: report.id,
      view: "report",
      tab: "overview",
      offlineOpen: false,
      compare: { ...s.compare, ...pair },
      stateVersion: s.stateVersion + 1,
    });
    toast.success("Analyzed offline bundle");
    return { ok: true };
  },

  scanFleet: async () => {
    if (get().fleet.scanning) return;
    set({
      view: "fleet",
      fleet: { scanning: true, done: 0, total: LIVE_PRESETS.length, current: "", errors: [] },
    });
    const errors: string[] = [];
    for (let i = 0; i < LIVE_PRESETS.length; i += 1) {
      const preset = LIVE_PRESETS[i];
      set((s) => ({ fleet: { ...s.fleet, done: i, current: preset.label } }));
      try {
        const result = await probeTargetSite(preset.url);
        const report = { ...result, id: newId() };
        const s = get();
        const deduped = s.reports.filter((item) => item.offline || item.origin !== report.origin);
        const next = [report, ...deduped].slice(0, 12);
        if (!s.demoMode) saveHistory(next);
        set({
          reports: next,
          selectedId: s.selectedId || report.id,
          stateVersion: s.stateVersion + 1,
        });
      } catch (err: any) {
        errors.push(`${preset.label}: ${err?.message || "probe failed"}`);
      }
    }
    set((s) => ({
      fleet: { scanning: false, done: LIVE_PRESETS.length, total: LIVE_PRESETS.length, current: "", errors },
      stateVersion: s.stateVersion + 1,
    }));
    toast.success(`Fleet scan finished (${LIVE_PRESETS.length - errors.length}/${LIVE_PRESETS.length} ok)`);
  },

  openCompare: (leftId, rightId) => {
    const s = get();
    const pair = computeComparePair(s.reports, {
      leftId: leftId || s.compare.leftId,
      rightId: rightId || s.compare.rightId,
    });
    set({
      view: "compare",
      sidebarOpen: false,
      compare: { ...s.compare, ...pair },
      stateVersion: s.stateVersion + 1,
    });
  },

  closeCompare: () => set((s) => ({ view: "report", stateVersion: s.stateVersion + 1 })),
  openFleet: () => set((s) => ({ view: "fleet", sidebarOpen: false, stateVersion: s.stateVersion + 1 })),
  closeFleet: () => set((s) => ({ view: "report", stateVersion: s.stateVersion + 1 })),

  openFinding: (finding) => {
    window.dispatchEvent(new CustomEvent("agentroot:inspector-opened"));
    set((s) => ({
      inspector: { open: true, kind: "finding", findingKey: findingKey(finding), nodeId: "" },
      stateVersion: s.stateVersion + 1,
    }));
  },

  openNode: (nodeId) => {
    window.dispatchEvent(new CustomEvent("agentroot:inspector-opened"));
    set((s) => ({
      inspector: { open: true, kind: "node", findingKey: "", nodeId },
      stateVersion: s.stateVersion + 1,
    }));
  },

  showReportInspector: () => {
    window.dispatchEvent(new CustomEvent("agentroot:inspector-opened"));
    set((s) => ({
      inspector: { open: true, kind: "report", findingKey: "", nodeId: "" },
      stateVersion: s.stateVersion + 1,
    }));
  },

  closeInspector: () =>
    set((s) => ({
      inspector: { ...s.inspector, open: false },
      stateVersion: s.stateVersion + 1,
    })),

  copyText: async (text, label = "Copied to clipboard") => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(label);
      return true;
    } catch {
      toast.error("Could not copy to clipboard");
      return false;
    }
  },

  downloadText: (filename, text) => {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`Downloaded ${filename}`);
  },

  boot: () => {
    // Sync single-source BRAND into document title and Cognizant assistant mount
    document.title = BRAND.title;
    const toggle = document.getElementById("assistant-toggle");
    if (toggle) toggle.textContent = BRAND.assistantTitle;
    const heading = document.getElementById("assistant-heading");
    if (heading) heading.textContent = BRAND.assistantTitle;

    const themeMode = loadThemeMode() as ThemeMode;
    applyTheme(themeMode);

    const params = new URLSearchParams(window.location.search);
    const demoMode = params.get("demo") === "1";
    let reports = dedupeReports(loadHistory());
    let selectedId: string | null = reports[0]?.id || null;
    let leftId = "";
    let rightId = "";

    if (demoMode) {
      const demos = demoReports().map((r: any) => ({ ...r, demo: true, id: newId() }));
      reports = [...demos, ...reports.filter((r) => !r.demo)].slice(0, 12);
      selectedId = demos[0].id;
      leftId = demos[1]?.id || demos[0].id;
      rightId = demos[0].id;
    }

    const tabParam = params.get("tab") as TabId | null;
    const initialTab: TabId = tabParam && TABS.includes(tabParam) ? tabParam : "overview";
    const viewParam = params.get("view");
    const initialView: ViewId = viewParam === "compare" ? "compare" : viewParam === "fleet" ? "fleet" : "report";

    const pair = computeComparePair(reports, { leftId, rightId });
    set({
      themeMode,
      demoMode,
      reports,
      selectedId,
      tab: initialTab,
      view: initialView,
      compare: { ...get().compare, ...pair },
    });

    // Mutual exclusion with Cognizant assistant drawer
    window.addEventListener("agentroot:assistant-opened", () => {
      if (get().inspector.open) get().closeInspector();
    });

    // Register Cognizant site-actions.js / app-state.mjs / site.js controller contract
    const ctrl = {
      get state() {
        return get();
      },
      get stateVersion() {
        return get().stateVersion;
      },
      set stateVersion(v: number) {
        set({ stateVersion: v });
      },
      selectedReport: () => get().selectedReport(),
      ensureComparePair: () => {
        const s = get();
        const p = computeComparePair(s.reports, s.compare);
        set({ compare: { ...s.compare, ...p } });
      },
      setTab: (tab: TabId) => get().setTab(tab),
      showTopology: () => get().setTab("topology"),
      showFixes: (opts?: { host?: string }) => {
        if (opts?.host) get().setFix({ host: opts.host });
        get().setTab("fixes");
      },
      revealReport: (id: string) => {
        const found = get().reports.find((r) => r.id === id);
        if (!found) return false;
        get().selectReport(id);
        return true;
      },
      selectTopologyNode: (nodeOrId: string | { id?: string }) => {
        const id = typeof nodeOrId === "string" ? nodeOrId : String(nodeOrId?.id || "");
        const report = get().selectedReport();
        if (!report || !id) return false;
        const graph = buildTopologyGraph(report);
        const node = graph.nodes.find((n: any) => n.id === id);
        if (!node) return false;
        get().setTab("topology");
        get().openNode(id);
        return true;
      },
      openCompare: (l?: string, r?: string) => get().openCompare(l, r),
      closeCompare: () => get().closeCompare(),
      selectReport: (id: string) => get().selectReport(id),
      probeSite: (url: string, opts?: { tabAfter?: TabId }) => get().probeSite(url, opts),
      clearSavedProbes: () => get().clearAllReports(),
      openFinding: (f: any) => get().openFinding(f),
      openNode: (nodeOrId: string | { id?: string }) => {
        const id = typeof nodeOrId === "string" ? nodeOrId : String(nodeOrId?.id || "");
        if (id) get().openNode(id);
      },
      showReportInspector: () => get().showReportInspector(),
      closeInspector: () => get().closeInspector(),
      openOffline: () => get().setOfflineOpen(true),
      loadDemo: () => get().loadDemo(),
      scanFleet: () => get().scanFleet(),
      openFleet: () => get().openFleet(),
      closeFleet: () => get().closeFleet(),
      closeSidebar: () => get().setSidebarOpen(false),
      copyText: (t: string, l?: string) => get().copyText(t, l),
      downloadText: (f: string, t: string) => get().downloadText(f, t),
    };
    (window as any).__agentroot = ctrl;
    (window as any).__agentrootController = ctrl;

    const targetParam = params.get("target");
    if (targetParam) {
      get().probeSite(targetParam, { tabAfter: initialTab });
    } else if (!demoMode && reports.length === 0 && params.get("empty") !== "1") {
      get().probeSite("https://agentic.runglab.dev", { tabAfter: "overview", silent: true });
    }
  },
}));
