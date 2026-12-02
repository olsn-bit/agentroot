import { GitCompare, Info, RefreshCw } from "lucide-react";
import { useWorkbench, TABS, type TabId } from "@/store";
import { StatusTag } from "@/components/Primitives";
import { cn } from "@/lib/utils";
import { hostOf, reportHealth } from "@engine/ui/format.mjs";

const quietButton =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--canvas)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[30px] sm:min-w-0";

function healthMeta(score: number): { kind: "pass" | "warn" | "fail"; label: string } {
  if (score >= 85) return { kind: "pass", label: "Healthy" };
  if (score >= 60) return { kind: "warn", label: "Review" };
  return { kind: "fail", label: "At risk" };
}

function actionCount(report: any): number {
  if (Array.isArray(report?.actions)) return report.actions.length;
  const effects = report?.actionEffects;
  if (effects && typeof effects === "object" && Object.keys(effects).length > 0) {
    return Object.keys(effects).length;
  }
  const actions = report?.artifacts?.manifest?.actions;
  const names = new Set<string>();
  if (actions && typeof actions === "object") {
    for (const key of ["agentTools", "catalog", "actions", "items", "tools"]) {
      if (!Array.isArray(actions[key])) continue;
      for (const entry of actions[key]) {
        const name = typeof entry === "string" ? entry : entry?.name || entry?.id;
        if (name) names.add(String(name));
      }
    }
  }
  return names.size || Number(report?.kpis?.riskSurface?.totalActions) || 0;
}

function tabCount(report: any, id: TabId): number | null {
  if (id === "findings") return (report.findings || []).length;
  if (id === "checks") return Number(report?.checks?.total) || 0;
  if (id === "actions") return actionCount(report);
  if (id === "fixes") return (report.findings || []).filter((f: any) => f?.fixable).length;
  return null;
}

/** Failed checks are the only tab count that hides a decision behind a total. */
function checksNeedingReview(report: any): number {
  return Number(report?.checks?.failed) || 0;
}

export function SiteHeader({ report }: { report: any }) {
  const tab = useWorkbench((s) => s.tab);
  const setTab = useWorkbench((s) => s.setTab);
  const probeSite = useWorkbench((s) => s.probeSite);
  const openCompare = useWorkbench((s) => s.openCompare);
  const showReportInspector = useWorkbench((s) => s.showReportInspector);

  if (!report) return null;

  const offline = Boolean(report.offline);
  const health = Number(reportHealth(report)) || 0;
  const status = healthMeta(health);
  const hostLabel = offline ? "Offline bundle" : hostOf(report.origin);
  const fullTarget = report.targetUrl || report.origin || report.manifestUrl || "";

  const reprobe = () => {
    if (offline) return;
    probeSite(fullTarget);
  };

  return (
    <div className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--canvas)]/95 backdrop-blur-sm">
      <div className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 sm:px-6">
        <h1
          className="w-full min-w-0 shrink-0 truncate font-mono text-sm font-semibold tracking-[-0.01em] text-[var(--ink)] sm:w-auto sm:flex-1 sm:text-base"
          title={fullTarget}
        >
          {hostLabel}
        </h1>

        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[0.8125rem] font-semibold tabular-nums text-[var(--ink)]">
            {health}/100
          </span>
          <StatusTag kind={status.kind} label={status.label} />
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={reprobe}
            disabled={offline}
            title={
              offline
                ? "Offline bundles cannot be re-probed. Probe the live site instead."
                : "Run the probe again"
            }
            className={quietButton}
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">Re-probe</span>
          </button>
          <button
            type="button"
            onClick={() => openCompare(undefined, report.id)}
            title="Compare this report with another site"
            className={quietButton}
          >
            <GitCompare className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">Compare</span>
          </button>
          <button
            type="button"
            onClick={() => showReportInspector()}
            title="Open report details"
            className={quietButton}
          >
            <Info className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">Details</span>
          </button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Report sections"
        className="flex min-w-0 gap-4 overflow-x-auto px-4 sm:px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TABS.map((id) => {
          const count = tabCount(report, id);
          const active = tab === id;
          const review = id === "checks" ? checksNeedingReview(report) : 0;
          const reviewLabel = review
            ? `${review} ${review === 1 ? "check needs" : "checks need"} review`
            : "";
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(id)}
              title={reviewLabel || undefined}
              className={cn(
                "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center border-b-2 pb-1.5 pt-1 text-[0.8125rem] leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--canvas)] sm:min-h-[34px] sm:min-w-0",
                active
                  ? "border-[var(--ink)] font-medium text-[var(--ink)]"
                  : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]",
              )}
            >
              <span className="inline-flex items-baseline gap-1.5">
                <span>{id === "wire" ? "Wire" : id.charAt(0).toUpperCase() + id.slice(1)}</span>
                {count !== null && (
                  <span
                    className={cn(
                      "text-[0.75rem] tabular-nums",
                      active ? "text-[var(--ink-2)]" : "text-[var(--muted)]",
                    )}
                  >
                    {count}
                  </span>
                )}
              </span>
              {review > 0 && (
                <span
                  className="ml-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--danger)]"
                  role="img"
                  aria-label={reviewLabel}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
