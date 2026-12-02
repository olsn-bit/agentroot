import { useEffect } from "react";
import { Command } from "cmdk";
import {
  ArrowRightLeft,
  FlaskConical,
  Globe,
  LayoutGrid,
  Radio,
  ScanLine,
  Search,
  Sparkles,
  Upload,
} from "lucide-react";
import { LIVE_PRESETS, TABS, useWorkbench, type TabId } from "@/store";
import { hostOf, relativeTime, reportLabel } from "@engine/ui/format.mjs";

const TAB_LABELS: Record<TabId, string> = {
  overview: "Overview",
  findings: "Findings",
  checks: "Checks",
  actions: "Actions",
  topology: "Topology",
  playground: "Playground",
  fixes: "Fixes",
  wire: "Raw Wire",
};

type SavedReport = {
  id: string;
  origin?: string;
  offline?: boolean;
  timestamp?: string;
};

function toggleAssistant() {
  const toggle = document.getElementById("assistant-toggle");
  if (toggle instanceof HTMLElement) toggle.click();
}

export function CommandPalette() {
  const cmdOpen = useWorkbench((state) => state.cmdOpen);
  const setCmdOpen = useWorkbench((state) => state.setCmdOpen);
  const setTab = useWorkbench((state) => state.setTab);
  const selectReport = useWorkbench((state) => state.selectReport);
  const probeSite = useWorkbench((state) => state.probeSite);
  const scanFleet = useWorkbench((state) => state.scanFleet);
  const openFleet = useWorkbench((state) => state.openFleet);
  const openCompare = useWorkbench((state) => state.openCompare);
  const setOfflineOpen = useWorkbench((state) => state.setOfflineOpen);
  const loadDemo = useWorkbench((state) => state.loadDemo);
  const reports = useWorkbench((state) => state.reports) as SavedReport[];

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat) return;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      const state = useWorkbench.getState();
      state.setCmdOpen(!state.cmdOpen);
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function close() {
    setCmdOpen(false);
  }

  return (
    <Command.Dialog
      open={cmdOpen}
      onOpenChange={setCmdOpen}
      label="Command palette"
      overlayClassName="palette-overlay"
      contentClassName="palette-dialog"
    >
      <div className="relative flex-none border-b border-[var(--border)]">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <Command.Input
          placeholder="Search tabs, saved sites, presets and actions…"
          className="h-12 w-full bg-transparent pl-9 pr-14 text-[0.875rem] text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none"
        />
        <kbd className="mono pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-[var(--border)] px-1.5 py-0.5 text-[0.6875rem] font-medium text-[var(--muted)]">
          Esc
        </kbd>
      </div>

      <Command.List label="Commands">
        <Command.Empty>No matches. Try a tab, saved site, preset or action.</Command.Empty>

        <Command.Group heading="Tabs">
          {TABS.map((tab) => (
            <Command.Item
              key={tab}
              value={`tab ${TAB_LABELS[tab]}`}
              onSelect={() => {
                setTab(tab);
                close();
              }}
            >
              <span className="flex-1">{TAB_LABELS[tab]}</span>
            </Command.Item>
          ))}
        </Command.Group>

        {reports.length > 0 ? (
          <Command.Group heading="Saved sites">
            {reports.map((report) => {
              const label = String(reportLabel(report));
              const host = report.offline ? "" : String(hostOf(report.origin || ""));
              const primary = host || label;
              const ago = report.timestamp ? String(relativeTime(report.timestamp)) : "";
              const meta = [report.offline ? "Offline" : "", ago].filter(Boolean).join(" · ");
              return (
                <Command.Item
                  key={report.id}
                  value={`saved ${primary} ${label} ${report.id}`}
                  onSelect={() => {
                    selectReport(report.id);
                    close();
                  }}
                >
                  <Globe className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{primary}</span>
                  {meta ? (
                    <span className="mono shrink-0 text-[0.75rem] text-[var(--muted)]">{meta}</span>
                  ) : null}
                </Command.Item>
              );
            })}
          </Command.Group>
        ) : null}

        <Command.Group heading="Live presets">
          {LIVE_PRESETS.map((preset) => (
            <Command.Item
              key={preset.url}
              value={`preset ${preset.label} ${preset.url}`}
              onSelect={() => {
                close();
                void probeSite(preset.url);
              }}
            >
              <Radio className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{preset.label}</span>
              <span className="mono shrink-0 text-[0.75rem] text-[var(--muted)]">
                {String(hostOf(preset.url))}
              </span>
            </Command.Item>
          ))}
        </Command.Group>

        <Command.Group heading="Actions">
          <Command.Item
            value="action scan live sites fleet"
            onSelect={() => {
              close();
              void scanFleet();
            }}
          >
            <ScanLine className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">Scan live sites</span>
          </Command.Item>
          <Command.Item
            value="action fleet matrix"
            onSelect={() => {
              openFleet();
              close();
            }}
          >
            <LayoutGrid className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">Fleet matrix</span>
          </Command.Item>
          <Command.Item
            value="action compare reports"
            onSelect={() => {
              openCompare();
              close();
            }}
          >
            <ArrowRightLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">Compare reports</span>
          </Command.Item>
          <Command.Item
            value="action paste offline bundle import json"
            onSelect={() => {
              setOfflineOpen(true);
              close();
            }}
          >
            <Upload className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">Paste offline bundle</span>
          </Command.Item>
          <Command.Item
            value="action load demo reports"
            onSelect={() => {
              loadDemo();
              close();
            }}
          >
            <FlaskConical className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">Load demo reports</span>
          </Command.Item>
          <Command.Item
            value="action toggle assistant ai"
            onSelect={() => {
              toggleAssistant();
              close();
            }}
          >
            <Sparkles className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">Toggle Assistant</span>
          </Command.Item>
        </Command.Group>
      </Command.List>

      <div className="flex flex-none items-center justify-between gap-3 border-t border-[var(--border)] px-3 py-2 text-[0.75rem] text-[var(--muted)]">
        <span>↑ ↓ to move · Enter to run</span>
        <span className="tnum">
          {reports.length} saved {reports.length === 1 ? "site" : "sites"}
        </span>
      </div>
    </Command.Dialog>
  );
}
