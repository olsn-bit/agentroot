import { Search, Wrench } from "lucide-react";
import { Card, EmptyState, StatusTag } from "@/components/Primitives";
import { useWorkbench } from "@/store";
import { cn } from "@/lib/utils";
import { severityLabel } from "@engine/ui/format.mjs";

const SEVERITY_PILLS = [
  { id: "all", label: "All" },
  { id: "error", label: "Errors" },
  { id: "warn", label: "Warnings" },
  { id: "info", label: "Notes" },
] as const;

const fixButton =
  "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] sm:min-h-[30px]";

function normalizedSeverity(finding: any): "error" | "warn" | "info" {
  if (finding?.severity === "error") return "error";
  if (finding?.severity === "warn" || finding?.severity === "warning") return "warn";
  return "info";
}

function statusKind(severity: "error" | "warn" | "info"): "pass" | "warn" | "fail" | "neutral" {
  if (severity === "error") return "fail";
  if (severity === "warn") return "warn";
  return "neutral";
}

export function FindingsTab({ report }: { report: any }) {
  const filter = useWorkbench((s) => s.filter);
  const setFilter = useWorkbench((s) => s.setFilter);
  const openFinding = useWorkbench((s) => s.openFinding);
  const setTab = useWorkbench((s) => s.setTab);

  const findings = Array.isArray(report?.findings) ? report.findings : [];
  const counts = {
    all: findings.length,
    error: findings.filter((f: any) => normalizedSeverity(f) === "error").length,
    warn: findings.filter((f: any) => normalizedSeverity(f) === "warn").length,
    info: findings.filter((f: any) => normalizedSeverity(f) === "info").length,
  };

  const query = filter.query.trim().toLowerCase();
  const visible = findings.filter((finding: any) => {
    if (filter.severity !== "all" && normalizedSeverity(finding) !== filter.severity) return false;
    if (!query) return true;
    return [finding?.code, finding?.title, finding?.detail, finding?.path]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  });

  const filtersActive = filter.severity !== "all" || query.length > 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div
          role="group"
          aria-label="Filter findings by severity"
          className="flex flex-wrap items-center gap-1.5"
        >
          {SEVERITY_PILLS.map((pill) => {
            const active = filter.severity === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter({ severity: pill.id })}
                className={cn(
                  "inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-control)] border px-3 text-[0.75rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--canvas)] sm:min-h-[30px]",
                  active
                    ? "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink)]"
                    : "border-transparent text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]",
                )}
              >
                {pill.label}
                <span className="text-[0.75rem] tabular-nums text-[var(--muted)]">
                  {counts[pill.id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative sm:ml-auto sm:w-64">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="search"
            value={filter.query}
            onChange={(event) => setFilter({ query: event.target.value })}
            placeholder="Search findings"
            aria-label="Search findings"
            className="min-h-[44px] w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-[0.78125rem] text-[var(--ink)] placeholder:text-[var(--muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--canvas)] sm:min-h-[34px]"
          />
        </div>
      </div>

      <Card className="p-0">
        {visible.length === 0 ? (
          <div className="px-4 py-8">
            <EmptyState
              title={filtersActive ? "No findings match your filters" : "No findings"}
              description={
                filtersActive
                  ? "Try a different severity or clear the search to see every finding."
                  : "Every evaluated conformance check passed and no risks were recorded."
              }
            />
            {filtersActive && (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => setFilter({ severity: "all", query: "" })}
                  className="inline-flex min-h-[44px] items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-3 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] sm:min-h-[30px]"
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {visible.map((finding: any, index: number) => {
              const severity = normalizedSeverity(finding);
              return (
                <li key={`${finding?.code || "finding"}-${index}`} className="px-4 py-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="button"
                      onClick={() => openFinding(finding)}
                      className="min-w-0 flex-1 rounded-[6px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-4 focus-visible:ring-offset-[var(--surface)]"
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <StatusTag kind={statusKind(severity)} label={severityLabel(finding?.severity)} />
                        {finding?.code && (
                          <code className="font-mono text-[0.75rem] text-[var(--muted)]">
                            {finding.code}
                          </code>
                        )}
                      </span>
                      <span className="mt-1 block text-[0.8125rem] font-medium text-[var(--ink)]">
                        {finding?.title || "Untitled finding"}
                      </span>
                      <span className="mt-0.5 block text-[0.78125rem] leading-relaxed text-[var(--ink-2)]">
                        {finding?.detail || "No detail was recorded for this finding."}
                      </span>
                      {finding?.path && (
                        <span
                          className="mt-1 block truncate font-mono text-[0.75rem] text-[var(--muted)]"
                          title={finding.path}
                        >
                          {finding.path}
                        </span>
                      )}
                    </button>

                    {finding?.fixable && (
                      <button
                        type="button"
                        onClick={() => {
                          openFinding(finding);
                          setTab("fixes");
                        }}
                        className={fixButton}
                      >
                        <Wrench className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                        View fix
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
