import { useEffect } from "react";
import { Toaster } from "sonner";
import { AlertCircle, Loader2, X } from "lucide-react";
import { BRAND } from "@/brand";
import { useWorkbench, LIVE_PRESETS } from "@/store";
import { Topbar } from "@/components/Topbar";
import { Sidebar } from "@/components/Sidebar";
import { SiteHeader } from "@/components/SiteHeader";
import { CommandPalette } from "@/components/CommandPalette";
import { InspectorPane } from "@/components/InspectorPane";
import { OfflineDialog } from "@/components/OfflineDialog";
import { EmptyState } from "@/components/Primitives";
import { OverviewTab } from "@/views/OverviewTab";
import { FindingsTab } from "@/views/FindingsTab";
import { ChecksTab } from "@/views/ChecksTab";
import { ActionsTab } from "@/views/ActionsTab";
import { TopologyTab } from "@/views/TopologyTab";
import { PlaygroundTab } from "@/views/PlaygroundTab";
import { FixesTab } from "@/views/FixesTab";
import { WireTab } from "@/views/WireTab";
import { FleetView } from "@/views/FleetView";
import { CompareView } from "@/views/CompareView";

export default function App() {
  const boot = useWorkbench((s) => s.boot);
  const view = useWorkbench((s) => s.view);
  const tab = useWorkbench((s) => s.tab);
  const probe = useWorkbench((s) => s.probe);
  const cancelProbe = useWorkbench((s) => s.cancelProbe);
  const probeSite = useWorkbench((s) => s.probeSite);
  const loadDemo = useWorkbench((s) => s.loadDemo);
  const setOfflineOpen = useWorkbench((s) => s.setOfflineOpen);
  const selectedId = useWorkbench((s) => s.selectedId);
  const reports = useWorkbench((s) => s.reports);
  const report = reports.find((r) => r.id === selectedId) || null;

  useEffect(() => {
    boot();
  }, [boot]);

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--canvas)] text-[var(--ink)]">
      <Topbar />

      <div className="flex flex-1 min-h-0">
        <Sidebar />

        <main
          id="workspace"
          className="flex-1 min-w-0 flex flex-col overflow-x-hidden"
        >
          {probe.status === "probing" && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--surface-subtle)] text-xs text-[var(--ink-2)]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span className="truncate">
                  Probing <span className="font-mono text-[var(--ink)]">{probe.target}</span>…
                </span>
              </div>
              <button
                type="button"
                onClick={cancelProbe}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)] transition-colors shrink-0"
              >
                <X className="h-3 w-3" />
                Cancel
              </button>
            </div>
          )}

          {probe.status === "error" && probe.error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--surface)] text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
                <span className="text-[var(--ink)] truncate">{probe.error}</span>
              </div>
              {probe.target && !probe.invalid && (
                <button
                  type="button"
                  onClick={() => probeSite(probe.target)}
                  className="px-2.5 py-1 rounded border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)] transition-colors shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {view === "fleet" ? (
            <div className="p-4 sm:p-6 max-w-[1200px] w-full mx-auto">
              <FleetView />
            </div>
          ) : view === "compare" ? (
            <div className="p-4 sm:p-6 max-w-[1200px] w-full mx-auto">
              <CompareView />
            </div>
          ) : !report ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="max-w-lg w-full">
                <EmptyState
                  title={`Probe an Open Agentic Website`}
                  description={`${BRAND.name} inspects agent-manifest.json, .network.json, CORS headers, actions, and federated peers directly in your browser.`}
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => probeSite(LIVE_PRESETS[0].url)}
                        className="min-h-[44px] sm:min-h-[34px] px-3.5 py-1.5 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-medium hover:opacity-90 transition-opacity"
                      >
                        Probe RungLab
                      </button>
                      <button
                        type="button"
                        onClick={loadDemo}
                        className="min-h-[44px] sm:min-h-[34px] px-3.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] text-xs font-medium hover:bg-[var(--surface-subtle)] transition-colors"
                      >
                        Load demo reports
                      </button>
                      <button
                        type="button"
                        onClick={() => setOfflineOpen(true)}
                        className="min-h-[44px] sm:min-h-[34px] px-3.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] text-xs font-medium hover:bg-[var(--surface-subtle)] transition-colors"
                      >
                        Paste offline bundle
                      </button>
                    </div>
                  }
                />
              </div>
            </div>
          ) : (
            <>
              <SiteHeader report={report} />
              <div
                className={
                  tab === "topology"
                    ? "p-4 sm:p-6 flex-1 min-w-0 w-full"
                    : "p-4 sm:p-6 flex-1 min-w-0 max-w-[1200px] w-full mx-auto"
                }
              >
                {tab === "overview" && <OverviewTab report={report} />}
                {tab === "findings" && <FindingsTab report={report} />}
                {tab === "checks" && <ChecksTab report={report} />}
                {tab === "actions" && <ActionsTab report={report} />}
                {tab === "topology" && <TopologyTab report={report} />}
                {tab === "playground" && <PlaygroundTab report={report} />}
                {tab === "fixes" && <FixesTab report={report} />}
                {tab === "wire" && <WireTab report={report} />}
              </div>
            </>
          )}
        </main>

        <InspectorPane report={report} />
      </div>

      <CommandPalette />
      <OfflineDialog />
      <Toaster
        position="top-center"
        offset={62}
        richColors
        toastOptions={{
          style: {
            background: "var(--surface)",
            color: "var(--ink)",
            border: "1px solid var(--border-strong)",
            boxShadow: "0 8px 24px rgba(17, 17, 19, 0.14)",
          },
        }}
      />
    </div>
  );
}
