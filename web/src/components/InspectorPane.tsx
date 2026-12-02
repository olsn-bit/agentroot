import { useMemo, type ReactNode } from "react";
import { Copy, ExternalLink, X } from "lucide-react";
import { StatusTag } from "@/components/Primitives";
import { useWorkbench } from "@/store";
import { buildTopologyGraph } from "@engine/graph-layout.mjs";
import {
  effectLabel,
  findingKey,
  formatTimestamp,
  formatValue,
  hostOf,
  relativeTime,
  reportHealth,
  reportLabel,
  reportStatus,
  severityLabel,
  truncate,
} from "@engine/ui/format.mjs";

interface InspectorNode {
  id: string;
  kind: string;
  riskTier: string;
  label: string;
  rawId: string;
  subtitle: string;
  column: number;
  meta?: {
    allowedPeer?: boolean;
    bridgeShared?: boolean;
    url?: string;
    model?: string;
    instructions?: string;
    parameters?: unknown;
    slyDownstream?: unknown;
    slyUpstream?: unknown;
  };
}

interface InspectorGraph {
  columns: { id: string; index: number; label: string }[];
  nodes: InspectorNode[];
}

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

function severityKind(severity: string) {
  if (severity === "error") return "fail" as const;
  if (severity === "warn" || severity === "warning") return "warn" as const;
  return "neutral" as const;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-start gap-2 border-b border-[var(--border)] py-1.5 last:border-b-0">
      <span className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">{label}</span>
      <div className="min-w-0 text-[0.75rem] text-[var(--ink-2)]">{children}</div>
    </div>
  );
}

function CopyRow({ value, label, onCopy }: { value: string; label: string; onCopy: (text: string, label: string) => void }) {
  return (
    <span className="flex min-w-0 items-center justify-between gap-1">
      <span className="min-w-0 break-all font-mono text-[0.75rem] text-[var(--ink-2)]" title={value}>
        {truncate(value, 46)}
      </span>
      <button
        type="button"
        onClick={() => onCopy(value, `Copied ${label}`)}
        aria-label={`Copy ${label}`}
        title={`Copy ${label}`}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
      >
        <Copy className="h-3 w-3" strokeWidth={1.75} />
      </button>
    </span>
  );
}

export function InspectorPane({ report }: { report: unknown }) {
  const inspector = useWorkbench((state) => state.inspector);
  const closeInspector = useWorkbench((state) => state.closeInspector);
  const copyText = useWorkbench((state) => state.copyText);
  const setTab = useWorkbench((state) => state.setTab);

  const graph = useMemo<InspectorGraph | null>(() => {
    if (!inspector.open || inspector.kind !== "node" || !report) return null;
    try {
      return buildTopologyGraph(report) as InspectorGraph;
    } catch {
      return null;
    }
  }, [inspector.open, inspector.kind, report]);

  if (!inspector.open) return null;

  const root = record(report);
  const findings = arr(root.findings).map(record);
  const finding =
    inspector.kind === "finding" ? findings.find((item) => findingKey(item) === inspector.findingKey) || null : null;
  const node =
    inspector.kind === "node" ? graph?.nodes.find((item) => item.id === inspector.nodeId) || null : null;
  const columns = graph?.columns || [];

  const kindLabel = inspector.kind === "finding" ? "Finding" : inspector.kind === "node" ? "Topology node" : "Report";

  return (
    <aside
      aria-label="Inspector"
      className="flex h-full w-full shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)] sm:w-[360px]"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <h2 className="text-xs font-semibold text-[var(--ink)]">Inspector</h2>
        <span className="text-[0.6875rem] text-[var(--muted)]">{kindLabel}</span>
        <button
          type="button"
          onClick={closeInspector}
          aria-label="Close inspector"
          title="Close inspector"
          className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {!report ? (
          <p className="text-[0.75rem] leading-5 text-[var(--muted)]">
            Select a saved probe or run a new one to inspect its surface.
          </p>
        ) : finding ? (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusTag kind={severityKind(str(finding.severity, "info"))} label={severityLabel(finding.severity)} />
                <span className="rounded-full border border-[var(--border)] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[var(--ink-2)]">
                  {str(finding.code, "FINDING")}
                </span>
              </div>
              <h3 className="text-sm font-semibold leading-5 text-[var(--ink)]">{str(finding.title, "Untitled finding")}</h3>
              <p className="text-[0.75rem] leading-5 text-[var(--ink-2)]">{str(finding.detail, "No additional detail.")}</p>
            </div>

            <div>
              <Fact label="Path">
                <CopyRow value={str(finding.path, "No path")} label="path" onCopy={copyText} />
              </Fact>
              <Fact label="Fix">
                {finding.fixable === true ? (
                  <button
                    type="button"
                    onClick={() => setTab("fixes")}
                    className="text-[0.75rem] font-medium text-[var(--ink)] underline decoration-[var(--border)] underline-offset-2 hover:decoration-[var(--ink)]"
                  >
                    Patch available — open fixes
                  </button>
                ) : (
                  "Manual change"
                )}
              </Fact>
              <Fact label="Raw ID">
                <CopyRow value={findingKey(finding)} label="finding ID" onCopy={copyText} />
              </Fact>
            </div>
          </>
        ) : node ? (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusTag
                  kind={
                    node.kind === "action"
                      ? node.riskTier === "irreversible"
                        ? "fail"
                        : node.riskTier === "write"
                          ? "warn"
                          : "neutral"
                      : "neutral"
                  }
                  label={
                    node.kind === "action"
                      ? effectLabel(node.riskTier)
                      : node.kind === "front"
                        ? "Front agent"
                        : node.kind === "specialist"
                          ? "Specialist"
                          : node.kind === "mcp"
                            ? "MCP server"
                            : "Federated peer"
                  }
                />
              </div>
              <h3 className="text-sm font-semibold leading-5 text-[var(--ink)]">{node.label}</h3>
              <p className="break-all text-[0.75rem] leading-5 text-[var(--muted)]">{node.subtitle || node.rawId}</p>
            </div>

            <div>
              <Fact label="Type">
                {node.kind === "front"
                  ? "Front agent"
                  : node.kind === "specialist"
                    ? "Specialist"
                    : node.kind === "action"
                      ? "Website action"
                      : node.kind === "peer"
                        ? "Federated peer"
                        : "MCP server"}
              </Fact>
              <Fact label="Column">
                {columns.find((column) => column.index === node.column)?.label || `Column ${node.column + 1}`}
              </Fact>
              <Fact label="Raw ID">
                <CopyRow value={node.rawId} label="node ID" onCopy={copyText} />
              </Fact>
              {node.meta?.model ? <Fact label="Model">{node.meta.model}</Fact> : null}
              {node.kind === "action" ? (
                <Fact label="Sharing">
                  {node.meta?.bridgeShared ? "Shared with any origin" : "Trusted callers only"}
                </Fact>
              ) : null}
              {node.kind === "peer" || node.kind === "mcp" ? (
                <Fact label="Allowed">
                  {node.meta?.allowedPeer ? <StatusTag kind="pass" label="Allowed peer" /> : <StatusTag kind="warn" label="Not allowlisted" />}
                </Fact>
              ) : null}
              {node.meta?.url ? (
                <Fact label="URL">
                  <span className="flex min-w-0 items-start gap-1">
                    <a
                      href={node.meta.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 break-all font-mono text-[0.75rem] text-[var(--ink-2)] underline decoration-[var(--border)] underline-offset-2 hover:decoration-[var(--ink)]"
                      title={node.meta.url}
                    >
                      {truncate(node.meta.url, 38)}
                    </a>
                    <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
                  </span>
                  <span className="mt-1 block">
                    <CopyRow value={node.meta.url} label="URL" onCopy={copyText} />
                  </span>
                </Fact>
              ) : null}
              {node.meta?.slyDownstream !== undefined ? (
                <Fact label="SLY down">
                  <span className="break-all font-mono text-[0.75rem]">{formatValue(node.meta.slyDownstream)}</span>
                </Fact>
              ) : null}
              {node.meta?.slyUpstream !== undefined ? (
                <Fact label="SLY up">
                  <span className="break-all font-mono text-[0.75rem]">{formatValue(node.meta.slyUpstream)}</span>
                </Fact>
              ) : null}
            </div>

            {node.meta?.instructions ? (
              <section>
                <h4 className="mb-1 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Instructions</h4>
                <p className="text-[0.75rem] leading-5 text-[var(--ink-2)]">{node.meta.instructions}</p>
              </section>
            ) : null}

            {node.meta?.parameters ? (
              <section>
                <h4 className="mb-1 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Parameters</h4>
                <pre className="max-h-64 overflow-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--canvas)] p-2.5 font-mono text-[0.75rem] leading-5 text-[var(--ink-2)]">
                  {JSON.stringify(node.meta.parameters, null, 2)}
                </pre>
              </section>
            ) : null}
          </>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusTag kind={reportStatus(report).kind} label={reportStatus(report).label} />
                <span className="font-mono text-[0.75rem] tabular-nums text-[var(--ink-2)]">
                  {reportHealth(report)}/100
                </span>
              </div>
              <h3 className="break-all font-mono text-sm font-semibold leading-5 text-[var(--ink)]">{reportLabel(report)}</h3>
              <p className="text-[0.75rem] leading-5 text-[var(--muted)]">
                {str(root.networkName, "Unnamed network")} · {str(root.frontMan) || "No front agent"} ·{" "}
                {relativeTime(str(root.timestamp))}
              </p>
            </div>

            <div>
              <Fact label="Origin">
                {reportLabel(report) === "Offline bundle" ? (
                  "Offline bundle"
                ) : (
                  <CopyRow value={str(root.origin)} label="origin" onCopy={copyText} />
                )}
              </Fact>
              <Fact label="Manifest">
                {str(root.manifestUrl) ? (
                  <CopyRow value={str(root.manifestUrl)} label="manifest URL" onCopy={copyText} />
                ) : (
                  "Not published"
                )}
              </Fact>
              <Fact label="Network">
                {str(root.networkUrl) ? (
                  <CopyRow value={str(root.networkUrl)} label="network URL" onCopy={copyText} />
                ) : (
                  "Not fetched"
                )}
              </Fact>
              <Fact label="Host">{hostOf(str(root.origin))}</Fact>
              <Fact label="Probed">
                <span title={formatTimestamp(str(root.timestamp))}>
                  {relativeTime(str(root.timestamp))} · {formatTimestamp(str(root.timestamp))}
                </span>
              </Fact>
            </div>

            <div>
              <Fact label="Checks">
                <span className="font-mono tabular-nums">
                  {Number(record(root.checks).passed) || 0}/{Number(record(root.checks).total) || 0}
                </span>
              </Fact>
              <Fact label="Findings">
                <span className="font-mono tabular-nums">{findings.length}</span>
              </Fact>
              <Fact label="Actions">
                <span className="font-mono tabular-nums">{Object.keys(record(root.actionEffects)).length}</span>
              </Fact>
              <Fact label="Peers">
                <span className="font-mono tabular-nums">
                  {Number(record(record(record(root.kpis).peerPolicy)).allowedPeersCount) || 0} ·{" "}
                  {str(record(record(record(root.kpis).peerPolicy)).mode, "closed")}
                </span>
              </Fact>
              <Fact label="Report ID">
                <CopyRow value={str(root.id)} label="report ID" onCopy={copyText} />
              </Fact>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
