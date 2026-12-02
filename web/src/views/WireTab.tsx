import { useMemo, useState } from "react";
import { Copy, Download } from "lucide-react";
import { Card, EmptyState, StatusTag } from "@/components/Primitives";
import { cn } from "@/lib/utils";
import { useWorkbench } from "@/store";
import { formatTimestamp, reportLabel } from "@engine/ui/format.mjs";

interface FetchLogEntry {
  kind: string;
  url: string;
  method: string;
  status: number | null;
  ok: boolean;
  aborted: boolean;
  corsBlocked: boolean;
  jsonError: string;
  bytes: number | null;
  allowOrigin: string;
  sameOrigin: boolean;
}

interface WireEntry {
  id: string;
  label: string;
  kind: string;
  value: unknown;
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

function headerValue(headers: unknown, name: string) {
  for (const [key, value] of Object.entries(record(headers))) {
    if (key.toLowerCase() === name) return str(value);
  }
  return "";
}

function readLog(report: unknown): FetchLogEntry[] {
  return arr(record(report).fetchLog).map((raw) => {
    const entry = record(raw);
    return {
      kind: str(entry.kind),
      url: str(entry.url),
      method: str(entry.method, "GET"),
      status: typeof entry.status === "number" ? entry.status : null,
      ok: entry.ok === true,
      aborted: entry.aborted === true,
      corsBlocked: entry.corsBlocked === true,
      jsonError: str(entry.jsonError),
      bytes: typeof entry.bytes === "number" ? entry.bytes : null,
      allowOrigin: str(entry.accessControlAllowOrigin) || headerValue(entry.headers, "access-control-allow-origin"),
      sameOrigin: entry.sameOrigin === true,
    };
  });
}

function buildSections(report: unknown): WireEntry[] {
  const root = record(report);
  const artifacts = record(root.artifacts);
  const sections: WireEntry[] = [];
  const seen = new Set<string>();

  function add(id: string, label: string, kind: string, value: unknown) {
    if (value === undefined || seen.has(id)) return;
    seen.add(id);
    sections.push({ id, label, kind, value });
  }

  add("manifest", "Manifest", "manifest", artifacts.manifest ?? root.manifest);
  add("network", "Network", "network", artifacts.network ?? root.network);
  add("links", "Links", "links", artifacts.links ?? root.links);
  add("mcp", "MCP", "mcp", artifacts.mcp ?? root.mcp);
  add("wellknown", "Well-known", "wellknown", artifacts.wellKnown ?? root.wellKnown);
  add("raw", "Raw report", "raw", root.raw);
  add("fetchLog", "HTTP log", "fetchlog", root.fetchLog);
  add("checks", "Checks", "checks", root.checks);
  add("findings", "Findings", "findings", root.findings);
  add("report", "Report metadata", "report", {
    origin: root.origin,
    manifestUrl: root.manifestUrl,
    networkUrl: root.networkUrl,
    networkName: root.networkName,
    frontMan: root.frontMan,
    targetUrl: root.targetUrl,
    timestamp: root.timestamp,
    kpis: root.kpis,
    validation: root.validation,
    actionEffects: root.actionEffects,
  });

  return sections;
}

function wireJson(value: unknown) {
  try {
    const text = JSON.stringify(value ?? null, null, 2);
    return text === undefined ? String(value ?? "") : text;
  } catch {
    return String(value ?? "");
  }
}

function SectionReadout({ entry, log }: { entry: WireEntry; log: FetchLogEntry | null }) {
  if (!log) {
    return (
      <p className="text-[0.75rem] text-[var(--muted)]">
        Parsed artifact — the probe kept no HTTP response record for this section.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-[var(--muted)]">
      {log.status !== null ? (
        <StatusTag kind={log.ok ? "pass" : "fail"} label={`HTTP ${log.status}`} />
      ) : log.aborted ? (
        <StatusTag kind="fail" label="Aborted" />
      ) : (
        <StatusTag kind="fail" label="No response" />
      )}
      {log.corsBlocked ? <StatusTag kind="fail" label="CORS blocked" /> : null}
      {log.allowOrigin ? (
        <span className="rounded-full border border-[var(--border)] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[var(--ink-2)]">
          ACAO: {log.allowOrigin}
        </span>
      ) : null}
      {!log.corsBlocked && !log.allowOrigin && log.sameOrigin ? (
        <span className="text-[0.6875rem] text-[var(--muted)]">Same-origin read</span>
      ) : null}
      {!log.corsBlocked && !log.allowOrigin && !log.sameOrigin && log.ok ? (
        <StatusTag kind="pass" label="CORS OK" />
      ) : null}
      {log.jsonError ? <StatusTag kind="warn" label="Invalid JSON" /> : null}
      {log.bytes !== null ? (
        <span className="font-mono tabular-nums text-[var(--muted)]">{log.bytes} bytes</span>
      ) : null}
      <span className="truncate font-mono text-[0.6875rem] text-[var(--muted)]" title={log.url}>
        {log.method} {log.url}
      </span>
      <span className="sr-only">{entry.label} response status</span>
    </div>
  );
}

export function WireTab({ report }: { report: unknown }) {
  const copyText = useWorkbench((state) => state.copyText);
  const downloadText = useWorkbench((state) => state.downloadText);
  const sections = useMemo(() => buildSections(report), [report]);
  const logs = useMemo(() => readLog(report), [report]);
  const [activeId, setActiveId] = useState("");

  if (sections.length === 0) {
    return (
      <EmptyState
        title="No wire data"
        description="This report has no fetched artifacts. Re-probe the site or paste an offline bundle to capture raw JSON."
      />
    );
  }

  const active = sections.find((entry) => entry.id === activeId) || sections[0];
  const text = wireJson(active.value);
  const logKind = active.kind.replace(/[-_]/g, "").toLowerCase();
  const activeLog =
    active.kind === "fetchlog"
      ? null
      : [...logs]
          .reverse()
          .find((entry) => {
            const kind = entry.kind.replace(/[-_]/g, "").toLowerCase();
            return kind === logKind || (active.kind === "wellknown" && kind === "wellknown");
          }) || null;
  const filename = `${active.id}.json`;

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold tracking-tight text-[var(--ink)]">Raw Wire</h2>
        <p className="mt-0.5 text-xs text-[var(--muted)]">
          {reportLabel(report)} · {formatTimestamp(str(record(report).timestamp))} · exactly what the probe fetched,
          including response headers.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Raw artifact">
        {sections.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={active.id === entry.id}
            onClick={() => setActiveId(entry.id)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-[0.75rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40",
              active.id === entry.id
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)] hover:bg-[var(--surface-subtle)]",
            )}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          <SectionReadout entry={active} log={activeLog} />
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => copyText(text, "Copied raw JSON")}
              className="inline-flex items-center gap-1 rounded-[var(--radius-control)] px-1.5 py-1 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
            >
              <Copy className="h-3 w-3" strokeWidth={1.75} />
              Copy JSON
            </button>
            <button
              type="button"
              onClick={() => downloadText(filename, text)}
              className="inline-flex items-center gap-1 rounded-[var(--radius-control)] px-1.5 py-1 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
            >
              <Download className="h-3 w-3" strokeWidth={1.75} />
              Download
            </button>
          </div>
        </div>
        <pre className="max-h-[calc(100vh-300px)] min-h-[240px] overflow-x-auto overflow-y-auto p-4 font-mono text-xs leading-5 text-[var(--ink-2)]">
          {text}
        </pre>
      </Card>

      <p className="text-[0.75rem] leading-5 text-[var(--muted)]">
        Raw JSON is copied exactly as returned. Nothing is normalized or hidden.
      </p>
    </div>
  );
}
