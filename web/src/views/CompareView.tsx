import type { ReactNode } from "react";
import { ArrowLeft, ArrowRightLeft } from "lucide-react";
import { Card, EmptyState, Select, StatusTag } from "@/components/Primitives";
import { cn } from "@/lib/utils";
import { useWorkbench } from "@/store";
import { computeSiteDiff } from "@engine/diff-engine.mjs";
import {
  effectLabel,
  formatValue,
  reportOptionLabel,
  severityLabel,
} from "@engine/ui/format.mjs";

interface ManifestRow {
  path: string;
  status: string;
  severity: string;
  left: unknown;
  right: unknown;
}

interface AgentRow {
  name: string;
  status: string;
  leftTools: string[];
  rightTools: string[];
  modelChanged: boolean;
}

interface ActionRow {
  name: string;
  status: string;
  leftEffect: string | null;
  rightEffect: string | null;
  escalated: boolean;
}

interface PeerRow {
  origin: string;
  status: string;
  inLeftAllowed: boolean;
  inRightAllowed: boolean;
}

interface DiffFinding {
  code: string;
  severity: string;
  path: string;
  title: string;
  detail: string;
}

interface SiteDiff {
  leftLabel: string;
  rightLabel: string;
  summary: {
    added: number;
    removed: number;
    changed: number;
    riskEscalations: number;
    peerChanges: number;
  };
  sections: {
    manifest: ManifestRow[];
    agents: AgentRow[];
    actions: ActionRow[];
    peers: PeerRow[];
    findings: {
      resolved: DiffFinding[];
      introduced: DiffFinding[];
      persistent: DiffFinding[];
    };
  };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function Section({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
        <h2 className="text-xs font-semibold text-[var(--ink)]">{title}</h2>
        <span className="font-mono text-[0.6875rem] tabular-nums text-[var(--muted)]">{sub}</span>
      </div>
      {children}
    </Card>
  );
}

function ChangeTag({ status, severity }: { status: string; severity?: string }) {
  if (status === "same") return <span className="text-[0.6875rem] text-[var(--muted)]">Same</span>;
  if (status === "added") return <StatusTag kind="neutral" label="Added" />;
  if (status === "removed") return <StatusTag kind="neutral" label="Removed" />;
  return <StatusTag kind={severity === "error" ? "fail" : "warn"} label="Changed" />;
}

function Value({ value }: { value: unknown }) {
  const text = formatValue(value);
  return (
    <span className="break-all font-mono text-[0.75rem] text-[var(--ink-2)]" title={text}>
      {text}
    </span>
  );
}

function TableShell({ headers, children }: { headers: { label: string; right?: boolean }[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-xs">
        <thead>
          <tr className="border-b border-[var(--border)] text-[0.6875rem] uppercase tracking-[0.06em] text-[var(--muted)]">
            {headers.map((header) => (
              <th
                key={header.label}
                scope="col"
                className={cn("px-3 py-1.5 font-medium", header.right ? "text-right" : "text-left")}
              >
                {header.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">{children}</tbody>
      </table>
    </div>
  );
}

function FindingGroup({ title, kind, findings }: { title: string; kind: "fail" | "pass" | "neutral"; findings: DiffFinding[] }) {
  if (findings.length === 0) return null;
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <StatusTag kind={kind} label={title} />
        <span className="font-mono text-[0.6875rem] tabular-nums text-[var(--muted)]">{findings.length}</span>
      </div>
      <ul className="divide-y divide-[var(--border)]">
        {findings.map((finding) => (
          <li key={`${finding.code}|${finding.path}|${finding.detail}`} className="flex items-start gap-2 px-3 py-2">
            <span
              aria-hidden="true"
              className={cn(
                "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                finding.severity === "error"
                  ? "bg-[var(--danger)]"
                  : finding.severity === "warn"
                    ? "bg-[var(--warn)]"
                    : "bg-[var(--muted)]",
              )}
            />
            <div className="min-w-0">
              <p className="text-[0.75rem] font-medium text-[var(--ink)]">{finding.title}</p>
              <p className="mt-0.5 break-all font-mono text-[0.6875rem] text-[var(--muted)]">
                {finding.code} · {finding.path || "No path"} · {severityLabel(finding.severity)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CompareView() {
  const reports = useWorkbench((state) => state.reports) as unknown[];
  const reportOptions = reports.map((report) => ({
    value: str(record(report).id),
    label: reportOptionLabel(report),
  }));
  const compare = useWorkbench((state) => state.compare);
  const setCompare = useWorkbench((state) => state.setCompare);
  const closeCompare = useWorkbench((state) => state.closeCompare);
  const loadDemo = useWorkbench((state) => state.loadDemo);

  const left = reports.find((report) => str(record(report).id) === compare.leftId) || null;
  const right = reports.find((report) => str(record(report).id) === compare.rightId) || null;

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[0.6875rem] font-medium uppercase tracking-[0.08em] text-[var(--muted)]">Compare</p>
        <h1 className="mt-0.5 text-lg font-semibold tracking-tight text-[var(--ink)]">Report differences</h1>
        <p className="mt-1 text-xs text-[var(--muted)]">
          Compare a site before and after a deploy, or compare any two saved probes.
        </p>
      </div>
      <button
        type="button"
        onClick={closeCompare}
        className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
      >
        <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
        Back to report
      </button>
    </div>
  );

  if (reports.length < 2) {
    return (
      <div className="space-y-4">
        {header}
        <EmptyState
          title="Compare needs two saved probes"
          description="Probe the same site before and after a deploy, or load the demo reports, then compare them side by side."
          action={
            <button
              type="button"
              onClick={loadDemo}
              className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--accent)] bg-[var(--accent)] px-3 text-[0.75rem] font-medium text-[var(--accent-fg)] transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
            >
              Load demo reports
            </button>
          }
        />
      </div>
    );
  }

  const diff = (left && right ? computeSiteDiff(left, right) : null) as SiteDiff | null;
  const sameReport = Boolean(left && right && str(record(left).id) === str(record(right).id));

  const leftConf = record(record(record(left).kpis).conformance);
  const rightConf = record(record(record(right).kpis).conformance);
  const conformanceRows = [
    { label: "Status", left: leftConf.status, right: rightConf.status },
    { label: "Checks passed", left: leftConf.passed, right: rightConf.passed },
    { label: "Checks failed", left: leftConf.failed, right: rightConf.failed },
    { label: "Checks skipped", left: leftConf.skipped, right: rightConf.skipped },
    { label: "Checks total", left: leftConf.total, right: rightConf.total },
    { label: "Router header", left: leftConf.corsHeaderOk, right: rightConf.corsHeaderOk },
    { label: "Validation errors", left: leftConf.validateErrors, right: rightConf.validateErrors },
  ];

  const changedManifest = diff?.sections.manifest.filter((row) => row.status !== "same") ?? [];
  const changedAgents = diff?.sections.agents.filter((row) => row.status !== "same") ?? [];
  const changedActions = diff?.sections.actions.filter((row) => row.status !== "same") ?? [];
  const changedPeers = diff?.sections.peers.filter((row) => row.status !== "same") ?? [];
  const findings = diff?.sections.findings;

  const hasChanges = Boolean(
    changedManifest.length ||
      changedAgents.length ||
      changedActions.length ||
      changedPeers.length ||
      findings?.introduced.length ||
      findings?.resolved.length,
  );

  return (
    <div className="space-y-4">
      {header}

      <Card className="grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="flex flex-col gap-1">
          <span className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Left report (older)</span>
          <Select
            value={compare.leftId}
            onChange={(next) => setCompare({ leftId: next })}
            options={reportOptions}
            ariaLabel="Left report (older)"
            size="sm"
            className="w-full"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Right report (newer)</span>
          <Select
            value={compare.rightId}
            onChange={(next) => setCompare({ rightId: next })}
            options={reportOptions}
            ariaLabel="Right report (newer)"
            size="sm"
            className="w-full"
          />
        </label>

        <button
          type="button"
          onClick={() => setCompare({ leftId: compare.rightId, rightId: compare.leftId })}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Swap
        </button>
      </Card>

      {sameReport ? (
        <Card className="flex items-start gap-2 p-3">
          <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warn)]" />
          <p className="text-[0.75rem] text-[var(--ink-2)]">Pick two different reports to compare.</p>
        </Card>
      ) : !diff ? (
        <Card className="p-3 text-[0.75rem] text-[var(--muted)]">Select two saved probes to compare.</Card>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[
              { label: "Added", value: diff.summary.added, sub: "surfaces published" },
              { label: "Removed", value: diff.summary.removed, sub: "surfaces dropped" },
              { label: "Changed", value: diff.summary.changed, sub: "fields and tools" },
              {
                label: "Risk escalations",
                value: diff.summary.riskEscalations,
                sub: `${diff.summary.peerChanges} peer ${diff.summary.peerChanges === 1 ? "change" : "changes"}`,
                danger: diff.summary.riskEscalations > 0,
              },
            ].map((cell) => (
              <Card key={cell.label} className="p-3">
                <p className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">{cell.label}</p>
                <p
                  className={cn(
                    "mt-1 font-mono text-xl font-semibold tabular-nums",
                    cell.danger ? "text-[var(--danger)]" : "text-[var(--ink)]",
                  )}
                >
                  {cell.value}
                </p>
                <p className="mt-0.5 text-[0.6875rem] text-[var(--muted)]">{cell.sub}</p>
              </Card>
            ))}
          </div>

          <p className="text-[0.75rem] text-[var(--muted)]">
            <span className="font-mono text-[var(--ink-2)]">{diff.leftLabel}</span> →{" "}
            <span className="font-mono text-[var(--ink-2)]">{diff.rightLabel}</span>
          </p>

          <Section title="Conformance" sub={`${leftConf.passed ?? 0}/${leftConf.total ?? 0} → ${rightConf.passed ?? 0}/${rightConf.total ?? 0} checks`}>
            <TableShell headers={[{ label: "Signal" }, { label: "Before" }, { label: "After" }, { label: "Change", right: true }]}>
              {conformanceRows.map((row) => {
                const status = JSON.stringify(row.left ?? null) === JSON.stringify(row.right ?? null) ? "same" : "changed";
                return (
                  <tr key={row.label}>
                    <td className="px-3 py-1.5 text-[0.75rem] text-[var(--ink-2)]">{row.label}</td>
                    <td className="px-3 py-1.5 text-[0.75rem]">
                      <Value value={row.left} />
                    </td>
                    <td className="px-3 py-1.5 text-[0.75rem]">
                      <Value value={row.right} />
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <ChangeTag status={status} />
                    </td>
                  </tr>
                );
              })}
            </TableShell>
          </Section>

          <Section
            title="Findings"
            sub={`${findings?.introduced.length ?? 0} introduced · ${findings?.resolved.length ?? 0} resolved`}
          >
            {findings && (findings.introduced.length || findings.resolved.length || findings.persistent.length) ? (
              <div className="divide-y divide-[var(--border)]">
                <FindingGroup title="Introduced" kind="fail" findings={findings.introduced} />
                <FindingGroup title="Resolved" kind="pass" findings={findings.resolved} />
                <FindingGroup title="Still present" kind="neutral" findings={findings.persistent} />
              </div>
            ) : (
              <p className="px-3 py-3 text-[0.75rem] text-[var(--muted)]">No finding changes.</p>
            )}
          </Section>

          {changedActions.length ? (
            <Section title="Actions" sub={`${changedActions.length} changed`}>
              <TableShell headers={[{ label: "Action" }, { label: "Before" }, { label: "After" }, { label: "Change", right: true }]}>
                {changedActions.map((row) => (
                  <tr key={row.name}>
                    <td className="px-3 py-1.5 font-mono text-[0.75rem] text-[var(--ink)]">{row.name}</td>
                    <td className="px-3 py-1.5 text-[0.75rem] text-[var(--ink-2)]">
                      {row.leftEffect ? effectLabel(row.leftEffect) : "Not published"}
                    </td>
                    <td className="px-3 py-1.5 text-[0.75rem] text-[var(--ink-2)]">
                      {row.rightEffect ? effectLabel(row.rightEffect) : "Removed"}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {row.escalated ? (
                        <StatusTag kind="fail" label="Risk increased" />
                      ) : (
                        <ChangeTag status={row.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </TableShell>
            </Section>
          ) : null}

          {changedPeers.length ? (
            <Section title="Peers" sub={`${changedPeers.length} changed`}>
              <TableShell headers={[{ label: "Peer origin" }, { label: "Before" }, { label: "After" }, { label: "Change", right: true }]}>
                {changedPeers.map((row) => (
                  <tr key={row.origin}>
                    <td className="px-3 py-1.5 font-mono text-[0.75rem] text-[var(--ink)]">{row.origin}</td>
                    <td className="px-3 py-1.5 text-[0.75rem] text-[var(--ink-2)]">
                      {row.inLeftAllowed ? "Allowed" : "Observed only"}
                    </td>
                    <td className="px-3 py-1.5 text-[0.75rem] text-[var(--ink-2)]">
                      {row.inRightAllowed ? "Allowed" : "Observed only"}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <ChangeTag status={row.status} severity={row.status === "removed" ? "error" : "info"} />
                    </td>
                  </tr>
                ))}
              </TableShell>
            </Section>
          ) : null}

          {changedManifest.length || changedAgents.length ? (
            <Section
              title="Metadata"
              sub={`${changedManifest.length} manifest fields · ${changedAgents.length} agents`}
            >
              <div className="divide-y divide-[var(--border)]">
                {changedManifest.length ? (
                  <div>
                    <p className="px-3 pb-1 pt-2 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">
                      Manifest fields
                    </p>
                    <TableShell
                      headers={[{ label: "Field" }, { label: "Before" }, { label: "After" }, { label: "Change", right: true }]}
                    >
                      {changedManifest.map((row) => (
                        <tr key={row.path}>
                          <td className="px-3 py-1.5 font-mono text-[0.75rem] text-[var(--ink)]">{row.path}</td>
                          <td className="px-3 py-1.5 text-[0.75rem]">
                            <Value value={row.left} />
                          </td>
                          <td className="px-3 py-1.5 text-[0.75rem]">
                            <Value value={row.right} />
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            <ChangeTag status={row.status} severity={row.severity} />
                          </td>
                        </tr>
                      ))}
                    </TableShell>
                  </div>
                ) : null}

                {changedAgents.length ? (
                  <div>
                    <p className="px-3 pb-1 pt-2 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">
                      Agents
                    </p>
                    <TableShell headers={[{ label: "Agent" }, { label: "Model" }, { label: "Tools", right: true }, { label: "Change", right: true }]}>
                      {changedAgents.map((row) => (
                        <tr key={row.name}>
                          <td className="px-3 py-1.5 font-mono text-[0.75rem] text-[var(--ink)]">{row.name}</td>
                          <td className="px-3 py-1.5 text-[0.75rem] text-[var(--ink-2)]">
                            {row.modelChanged ? "Changed" : "—"}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono text-[0.75rem] tabular-nums text-[var(--ink-2)]">
                            {row.leftTools.length} → {row.rightTools.length}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            <ChangeTag status={row.status} />
                          </td>
                        </tr>
                      ))}
                    </TableShell>
                  </div>
                ) : null}
              </div>
            </Section>
          ) : null}

          {!hasChanges ? (
            <Card className="flex items-start gap-2 p-3">
              <StatusTag kind="pass" label="No differences found" />
              <p className="text-[0.75rem] leading-5 text-[var(--muted)]">
                Both reports publish the same manifest fields, agents, actions, peers and findings.
              </p>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
