import { ChevronRight } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import { Card, MetricCell } from "@/components/Primitives";
import { useWorkbench } from "@/store";
import { cn } from "@/lib/utils";
import {
  formatTimestamp,
  humanize,
  relativeTime,
  reportHealth,
  reportHealthCategories,
} from "@engine/ui/format.mjs";

const jumpButton =
  "inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)] sm:min-h-[30px]";

function manifestPath(report: any): string {
  if (report.offline) return "Pasted offline";
  try {
    return new URL(report.manifestUrl).pathname || "/agent-manifest.json";
  } catch {
    return report.manifestUrl || "/agent-manifest.json";
  }
}

function categoryDot(score: number, failed: number): string | null {
  if (failed > 0) return "bg-[var(--danger)]";
  if (score < 100) return "bg-[var(--warn)]";
  return null;
}

export function OverviewTab({ report }: { report: any }) {
  const setTab = useWorkbench((s) => s.setTab);

  const conformance = report?.kpis?.conformance || {};
  const risk = report?.kpis?.riskSurface || {};
  const peer = report?.kpis?.peerPolicy || {};
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  const categories = reportHealthCategories(report);
  const health = Number(reportHealth(report)) || 0;

  const passed = Number(conformance.passed) || 0;
  const total = Number(conformance.total) || 0;
  const failed = Number(conformance.failed) || 0;
  const skipped = Number(conformance.skipped) || 0;

  const errors = findings.filter((f: any) => f?.severity === "error").length;
  const warnings = findings.filter((f: any) => f?.severity === "warn").length;
  const notes = findings.filter((f: any) => f?.severity === "info").length;
  const actionsTotal = Number(risk.totalActions) || Object.keys(report?.actionEffects || {}).length;

  const ringData = [
    { name: "score", value: Math.max(0, Math.min(100, health)), fill: "var(--ink)" },
    { name: "remaining", value: 100 - Math.max(0, Math.min(100, health)), fill: "var(--surface-subtle)" },
  ];

  const summary =
    health >= 85
      ? "Core conformance is healthy. Review any notes below before publishing."
      : health >= 60
        ? "Most checks pass. Warnings and failed checks need review before publishing."
        : "Blocking conformance failures were found. Fix the errors before partners connect.";

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCell
          label="Checks passed"
          value={`${passed}/${total}`}
          sub={`${failed} failed · ${skipped} skipped`}
        />
        <MetricCell
          label="Findings"
          value={String(findings.length)}
          sub={`${errors} errors · ${warnings} warnings · ${notes} notes`}
        />
        <MetricCell
          label="Actions"
          value={String(actionsTotal)}
          sub={`${risk.read || 0} read · ${risk.write || 0} write · ${risk.irreversible || 0} irreversible`}
        />
        <MetricCell
          label="Peer access"
          value={humanize(peer.mode || "closed")}
          sub={`${peer.allowedPeersCount || 0} allowed · bridge ${humanize(
            peer.bridgeStatus || "skipped",
          ).toLowerCase()}`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-4 lg:col-span-4">
          <h2 className="text-[0.8125rem] font-medium text-[var(--ink)]">Conformance health</h2>
          <p className="mt-0.5 text-[0.75rem] text-[var(--muted)]">
            Weighted across evaluated checks and findings.
          </p>

          <div
            className="relative mx-auto mt-2 h-[168px] w-full max-w-[200px]"
            role="img"
            aria-label={`Conformance health ${health} out of 100`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={ringData}
                  dataKey="value"
                  startAngle={90}
                  endAngle={-270}
                  innerRadius="72%"
                  outerRadius="88%"
                  stroke="none"
                  isAnimationActive={false}
                >
                  {ringData.map((slice) => (
                    <Cell key={slice.name} fill={slice.fill} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
            >
              <span className="text-[1.75rem] font-semibold leading-none tabular-nums text-[var(--ink)]">
                {health}
              </span>
              <span className="mt-1 text-[0.75rem] tabular-nums text-[var(--muted)]">out of 100</span>
            </div>
          </div>

          <p className="text-center text-[0.75rem] leading-relaxed text-[var(--ink-2)]">{summary}</p>
        </Card>

        <Card className="p-4 lg:col-span-8">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h2 className="text-[0.8125rem] font-medium text-[var(--ink)]">Category breakdown</h2>
            <span className="text-[0.75rem] text-[var(--muted)]">
              {passed} of {total} checks passed
            </span>
          </div>

          <div className="mt-4 flex flex-col gap-4">
            {categories.map((category: any) => {
              const dot = categoryDot(category.score, category.failed);
              return (
                <div key={category.id}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[0.78125rem] font-medium text-[var(--ink)]">
                      {dot && (
                        <span
                          aria-hidden="true"
                          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)}
                        />
                      )}
                      {category.label}
                    </span>
                    <span className="text-[0.78125rem] font-medium tabular-nums text-[var(--ink-2)]">
                      {category.score}%
                    </span>
                  </div>
                  <div
                    className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
                    role="progressbar"
                    aria-label={`${category.label} ${category.score} percent`}
                    aria-valuenow={category.score}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full rounded-full bg-[var(--ink)]"
                      style={{ width: `${category.score}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[0.75rem] text-[var(--muted)]">
                    {category.failed > 0
                      ? `${category.failed} failed`
                      : category.passed > 0
                        ? `${category.passed} passed`
                        : "Not evaluated"}
                    {category.skipped > 0 ? ` · ${category.skipped} skipped` : ""}
                  </p>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <Card className="@container p-4">
        <div className="flex flex-col gap-4 @[42rem]:flex-row @[42rem]:items-center @[42rem]:justify-between">
          {/* Container-based, not viewport-based: with the Inspector or the
              Assistant drawer open the card is ~520px wide even on a 1440px
              screen, so stacking the jump buttons below gives every label room. */}
          <dl className="grid w-full min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-3 @[42rem]:grid-cols-4">
            <div className="min-w-0">
              <dt className="text-[0.75rem] text-[var(--muted)]">Network</dt>
              <dd className="mt-0.5 break-words text-[0.78125rem] text-[var(--ink-2)]">
                {report?.artifacts?.network
                  ? report?.networkName || "Published"
                  : "Not published"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[0.75rem] text-[var(--muted)]">Front agent</dt>
              <dd className="mt-0.5 break-words text-[0.78125rem] text-[var(--ink-2)]">
                {report?.frontMan ? humanize(report.frontMan) : "Not found"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[0.75rem] text-[var(--muted)]">Manifest path</dt>
              <dd
                className="mt-0.5 break-all font-mono text-[0.71875rem] text-[var(--ink-2)]"
                title={manifestPath(report)}
              >
                {manifestPath(report)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[0.75rem] text-[var(--muted)]">Probed</dt>
              <dd
                className="mt-0.5 text-[0.78125rem] tabular-nums text-[var(--ink-2)]"
                title={formatTimestamp(report?.timestamp)}
              >
                {relativeTime(report?.timestamp)}
              </dd>
            </div>
          </dl>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setTab("findings")} className={jumpButton}>
              Findings
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setTab("topology")} className={jumpButton}>
              Topology
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setTab("fixes")} className={jumpButton}>
              Fixes
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      </Card>
    </div>
  );
}
