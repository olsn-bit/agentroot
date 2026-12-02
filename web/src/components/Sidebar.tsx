import {
  GitCompare,
  LayoutGrid,
  Package,
  Radar,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useWorkbench, LIVE_PRESETS } from "@/store";
import { cn } from "@/lib/utils";
import { hostOf, relativeTime, reportStatus } from "@engine/ui/format.mjs";

const quietButton =
  "inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-left text-[0.78125rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[34px]";

const toolButton =
  "inline-flex min-h-[44px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[0.78125rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] sm:min-h-[34px]";

const sectionLabel =
  "px-1.5 pb-1 text-[0.75rem] font-medium tracking-[0.01em] text-[var(--muted)]";

function statusDotClass(kind: string): string {
  if (kind === "warning") return "bg-[var(--warn)]";
  if (kind === "danger") return "bg-[var(--danger)]";
  return "bg-[var(--muted)]";
}

function dedupeSaved(reports: any[]): any[] {
  const seen = new Set<string>();
  return reports.filter((report) => {
    if (!report) return false;
    const key = report.offline || !report.origin ? `offline:${report.id}` : report.origin;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function SidebarBody({ onNavigate }: { onNavigate: () => void }) {
  const reports = useWorkbench((s) => s.reports);
  const selectedId = useWorkbench((s) => s.selectedId);
  const fleet = useWorkbench((s) => s.fleet);
  const selectReport = useWorkbench((s) => s.selectReport);
  const deleteReport = useWorkbench((s) => s.deleteReport);
  const probeSite = useWorkbench((s) => s.probeSite);
  const scanFleet = useWorkbench((s) => s.scanFleet);
  const openFleet = useWorkbench((s) => s.openFleet);
  const openCompare = useWorkbench((s) => s.openCompare);
  const setOfflineOpen = useWorkbench((s) => s.setOfflineOpen);
  const loadDemo = useWorkbench((s) => s.loadDemo);

  const saved = dedupeSaved(reports);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-3">
        <section aria-label="Live sites">
          <h2 className={sectionLabel}>Live sites</h2>
          <button
            type="button"
            onClick={() => {
              scanFleet();
              onNavigate();
            }}
            disabled={fleet.scanning}
            className={cn(quietButton, "w-full justify-center")}
          >
            <Radar
              className={cn("h-3.5 w-3.5", fleet.scanning && "animate-pulse")}
              strokeWidth={1.75}
              aria-hidden="true"
            />
            {fleet.scanning
              ? `Scanning ${fleet.done}/${fleet.total}…`
              : "Scan live sites"}
          </button>

          <ul className="mt-1.5 flex flex-col">
            {LIVE_PRESETS.map((preset) => (
              <li key={preset.url}>
                <button
                  type="button"
                  disabled={fleet.scanning}
                  onClick={() => {
                    probeSite(preset.url);
                    onNavigate();
                  }}
                  title={preset.url}
                  className="flex min-h-[44px] w-full flex-col items-start justify-center rounded-[6px] px-1.5 py-1 text-left transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[34px]"
                >
                  <span className="w-full truncate text-[0.78125rem] font-medium text-[var(--ink-2)]">
                    {preset.label}
                  </span>
                  <span className="w-full truncate font-mono text-[0.75rem] text-[var(--muted)]">
                    {hostOf(preset.url)}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={() => {
              openFleet();
              onNavigate();
            }}
            className={cn(toolButton, "mt-0.5 text-[var(--muted)] hover:text-[var(--ink)]")}
          >
            <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Fleet matrix
          </button>
        </section>

        <section aria-label="Saved sites">
          <h2 className={sectionLabel}>Saved sites</h2>
          {saved.length === 0 ? (
            <p className="px-1.5 text-[0.75rem] leading-relaxed text-[var(--muted)]">
              No saved probes yet. Probe a site or load the demo reports.
            </p>
          ) : (
            <ul className="flex flex-col">
              {saved.map((report) => {
                const status = reportStatus(report);
                const active = report.id === selectedId;
                const label = report.offline ? "Offline bundle" : hostOf(report.origin);
                return (
                  <li key={report.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => {
                        selectReport(report.id);
                        onNavigate();
                      }}
                      aria-current={active ? "true" : undefined}
                      title={`${label} · probed ${relativeTime(report.timestamp)}`}
                      className={cn(
                        "flex min-h-[44px] w-full items-center gap-2 rounded-[6px] px-1.5 py-1.5 pr-8 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] sm:min-h-[38px]",
                        active
                          ? "bg-[var(--surface-subtle)] text-[var(--ink)]"
                          : "text-[var(--ink-2)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", statusDotClass(status.kind))}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.78125rem] font-medium">{label}</span>
                        <span className="mt-0.5 block text-[0.75rem] text-[var(--muted)]">
                          {relativeTime(report.timestamp)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteReport(report.id)}
                      aria-label={`Delete saved probe for ${label}`}
                      title="Delete saved probe"
                      className="absolute right-1 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-[4px] text-[var(--muted)] opacity-0 transition-colors hover:bg-[var(--surface)] hover:text-[var(--danger)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] group-hover:opacity-100 group-focus-within:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section
        aria-label="Tools"
        className="shrink-0 border-t border-[var(--border)] px-3 py-2.5"
      >
        <h2 className={sectionLabel}>Tools</h2>
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={() => {
              openCompare();
              onNavigate();
            }}
            className={toolButton}
          >
            <GitCompare className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Compare sites
          </button>
          <button
            type="button"
            onClick={() => {
              setOfflineOpen(true);
              onNavigate();
            }}
            className={toolButton}
          >
            <Package className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Offline bundle
          </button>
          <button
            type="button"
            onClick={() => {
              loadDemo();
              onNavigate();
            }}
            className={toolButton}
          >
            <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Load demo
          </button>
        </div>
      </section>
    </div>
  );
}

export function Sidebar() {
  const sidebarOpen = useWorkbench((s) => s.sidebarOpen);
  const setSidebarOpen = useWorkbench((s) => s.setSidebarOpen);

  return (
    <>
      <aside
        aria-label="Site navigation"
        className="hidden h-full w-[224px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] lg:sticky lg:top-12 lg:flex lg:h-[calc(100dvh-3rem)]"
      >
        <SidebarBody onNavigate={() => undefined} />
      </aside>

      {sidebarOpen && (
        <div className="lg:hidden">
          <div
            className="fixed inset-0 z-40"
            style={{ backgroundColor: "color-mix(in oklab, var(--ink) 40%, transparent)" }}
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Site navigation"
            className="fixed inset-y-0 left-0 z-50 flex h-full w-[280px] max-w-[85vw] flex-col border-r border-[var(--border)] bg-[var(--surface)] shadow-lg"
          >
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] px-3">
              <span className="text-[0.78125rem] font-semibold text-[var(--ink)]">Navigate</span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close navigation"
                className="grid h-8 w-8 place-items-center rounded-[6px] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]"
              >
                <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
            <SidebarBody onNavigate={() => setSidebarOpen(false)} />
          </aside>
        </div>
      )}
    </>
  );
}
