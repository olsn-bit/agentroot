import { ArrowLeft, GitCompare, Lens, Loader2, ScanLine, Search } from "lucide-react";
import { Card } from "@/components/Primitives";
import { cn } from "@/lib/utils";
import { LIVE_PRESETS, useWorkbench } from "@/store";
import { hostOf, reportHealth } from "@engine/ui/format.mjs";

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function originOf(value: unknown) {
  const raw = str(value);
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

function hostOnly(value: unknown) {
  const raw = str(value);
  if (!raw) return "Unknown target";
  try {
    return new URL(raw).host;
  } catch {
    return hostOf(raw);
  }
}

function checksText(report: unknown) {
  const checks = record(record(report).checks);
  const passed = Number(checks.passed) || 0;
  const total = Number(checks.total) || 0;
  return `${passed}/${total}`;
}

function findingsCount(report: unknown) {
  return arr(record(report).findings).length;
}

function actionsCount(report: unknown) {
  const risk = record(record(record(report).kpis).riskSurface);
  const total = Number(risk.totalActions);
  if (Number.isFinite(total)) return total;
  return Object.keys(record(record(report).actionEffects)).length;
}

function peersText(report: unknown) {
  const peer = record(record(record(report).kpis).peerPolicy);
  const allowed = Number(peer.allowedPeersCount) || 0;
  return `${allowed} · ${str(peer.mode, "closed")}`;
}

function scoreOf(report: unknown): number | null {
  if (!report) return null;
  const value = reportHealth(report);
  return Number.isFinite(value) ? Math.round(value) : null;
}

function scoreTone(score: number) {
  if (score >= 85) return "text-[var(--ink)]";
  if (score >= 60) return "text-[var(--warn)]";
  return "text-[var(--danger)]";
}

export function FleetView() {
  const reports = useWorkbench((state) => state.reports) as unknown[];
  const fleet = useWorkbench((state) => state.fleet);
  const scanFleet = useWorkbench((state) => state.scanFleet);
  const closeFleet = useWorkbench((state) => state.closeFleet);
  const selectReport = useWorkbench((state) => state.selectReport);
  const probeSite = useWorkbench((state) => state.probeSite);
  const openCompare = useWorkbench((state) => state.openCompare);

  const presetOrigins = new Set(LIVE_PRESETS.map((preset) => originOf(preset.url)).filter(Boolean));
  const extras = reports.filter((report) => {
    if (record(report).demo === true || record(report).offline === true) return false;
    const origin = originOf(record(report).origin) || originOf(record(report).targetUrl);
    return origin && !presetOrigins.has(origin);
  });

  const rows = [
    ...LIVE_PRESETS.map((preset) => {
      const origin = originOf(preset.url);
      const report =
        reports.find((item) => {
          const itemOrigin = originOf(record(item).origin) || originOf(record(item).targetUrl);
          return itemOrigin === origin;
        }) || null;
      return { key: `preset:${preset.url}`, label: preset.label, url: preset.url, host: hostOnly(origin), report };
    }),
    ...extras.map((report) => {
      const root = record(report);
      const url = str(root.origin) || str(root.targetUrl);
      return {
        key: `report:${str(root.id) || url}`,
        label: str(root.networkName) || "Saved probe",
        url,
        host: hostOnly(url),
        report,
      };
    }),
  ];

  const canDiff = reports.length > 1;
  const progress = fleet.total > 0 ? Math.min(100, Math.round((fleet.done / fleet.total) * 100)) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[0.6875rem] font-medium uppercase tracking-[0.08em] text-[var(--muted)]">Fleet</p>
          <h1 className="mt-0.5 text-lg font-semibold tracking-tight text-[var(--ink)]">Fleet matrix</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Scores, checks and peers refresh from the newest probe of each site.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={closeFleet}
            className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            Back to report
          </button>
          <button
            type="button"
            disabled={fleet.scanning}
            onClick={() => void scanFleet()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[0.75rem] font-medium text-[var(--accent-fg)] transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 disabled:opacity-60"
          >
            {fleet.scanning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" strokeWidth={1.75} />
            ) : (
              <ScanLine className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            {fleet.scanning ? `Scanning ${fleet.done}/${fleet.total}…` : "Scan live sites"}
          </button>
        </div>
      </div>

      {fleet.scanning ? (
        <Card className="space-y-2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem] text-[var(--ink-2)]">
            <span aria-live="polite">
              Scanning {fleet.current || "live sites"} · {fleet.done} of {fleet.total} complete
            </span>
            <span className="font-mono tabular-nums text-[var(--muted)]">{progress}%</span>
          </div>
          <div
            className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={fleet.total}
            aria-valuenow={fleet.done}
            aria-label="Fleet scan progress"
          >
            <div
              className="h-full rounded-full bg-[var(--ink)] transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${progress}%` }}
            />
          </div>
        </Card>
      ) : fleet.errors.length > 0 ? (
        <Card className="flex items-start gap-2 border-[var(--border)] p-3">
          <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warn)]" />
          <div>
            <p className="text-[0.75rem] font-medium text-[var(--ink)]">Some sites could not be scanned</p>
            <p className="mt-0.5 text-[0.75rem] leading-5 text-[var(--muted)]">
              {fleet.errors.join(", ")}. Re-run the scan or probe them one at a time.
            </p>
          </div>
        </Card>
      ) : null}

      <div className="@container overflow-x-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-[0.6875rem] uppercase tracking-[0.06em] text-[var(--muted)]">
              <th scope="col" className="py-2 pl-3 pr-2 text-left font-medium">
                Host
              </th>
              <th scope="col" className="w-px whitespace-nowrap px-2 py-2 text-right font-medium">
                Score
              </th>
              <th scope="col" className="w-px whitespace-nowrap px-2 py-2 text-right font-medium">
                Checks
              </th>
              <th scope="col" className="hidden w-px whitespace-nowrap px-2 py-2 text-right font-medium @[48rem]:table-cell">
                Findings
              </th>
              <th scope="col" className="hidden w-px whitespace-nowrap px-2 py-2 text-right font-medium @[48rem]:table-cell">
                Actions
              </th>
              <th scope="col" className="hidden w-px whitespace-nowrap py-2 pl-5 pr-2 text-left font-medium @[38rem]:table-cell">
                Peers
              </th>
              <th scope="col" className="w-px whitespace-nowrap py-2 pl-2 pr-3 text-right font-medium">
                Open
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((row) => {
              const score = scoreOf(row.report);
              const findings = row.report ? findingsCount(row.report) : null;
              const reportRoot = record(row.report);
              return (
                <tr key={row.key} className="transition-colors hover:bg-[var(--surface-subtle)]/50">
                  <td className="max-w-[14rem] py-2 pl-3 pr-2 @[42rem]:max-w-[18rem]">
                    <span className="block truncate font-mono text-xs font-medium text-[var(--ink)]" title={row.url}>
                      {row.host}
                    </span>
                    <span className="mt-0.5 block truncate text-[0.6875rem] text-[var(--muted)]">
                      {row.label}
                      {reportRoot.offline ? " · offline bundle" : ""}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    {score === null ? (
                      <span className="text-[0.75rem] text-[var(--muted)]">—</span>
                    ) : (
                      <span className={cn("inline-flex items-center gap-1.5 font-mono text-xs tabular-nums", scoreTone(score))}>
                        {score < 85 ? (
                          <span
                            aria-hidden="true"
                            className={cn("h-1.5 w-1.5 rounded-full", score >= 60 ? "bg-[var(--warn)]" : "bg-[var(--danger)]")}
                          />
                        ) : null}
                        {score}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-xs tabular-nums text-[var(--ink-2)]">
                    {row.report ? checksText(row.report) : "—"}
                  </td>
                  <td className="hidden whitespace-nowrap px-2 py-2 text-right font-mono text-xs tabular-nums text-[var(--ink-2)] @[48rem]:table-cell">
                    {findings === null ? "—" : findings}
                  </td>
                  <td className="hidden whitespace-nowrap px-2 py-2 text-right font-mono text-xs tabular-nums text-[var(--ink-2)] @[48rem]:table-cell">
                    {row.report ? actionsCount(row.report) : "—"}
                  </td>
                  <td className="hidden whitespace-nowrap py-2 pl-5 pr-2 font-mono text-[0.75rem] text-[var(--ink-2)] @[38rem]:table-cell">
                    {row.report ? peersText(row.report) : "—"}
                  </td>
                  <td className="whitespace-nowrap py-2 pl-2 pr-3">
                    <div className="flex items-center justify-end gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (row.report) {
                            selectReport(str(reportRoot.id));
                          } else {
                            void probeSite(row.url, { tabAfter: "overview" });
                          }
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
                      >
                        {row.report ? (
                          <Lens className="h-3 w-3" strokeWidth={1.75} />
                        ) : (
                          <Search className="h-3 w-3" strokeWidth={1.75} />
                        )}
                        {row.report ? "Inspect" : "Probe"}
                      </button>
                      <button
                        type="button"
                        disabled={!row.report || !canDiff}
                        title={
                          !row.report
                            ? "Probe this site before diffing."
                            : !canDiff
                              ? "Diff needs a second saved probe."
                              : "Compare this site with another saved probe."
                        }
                        onClick={() => {
                          if (row.report) openCompare(str(reportRoot.id));
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 disabled:opacity-40"
                      >
                        <GitCompare className="h-3 w-3" strokeWidth={1.75} />
                        Diff
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-[0.75rem] leading-5 text-[var(--muted)]">
        Sites that block CORS stay listed as not probed. Scan live sites runs the live presets in order and keeps the newest
        report for each origin.
      </p>
    </div>
  );
}
