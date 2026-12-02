import { useMemo } from "react";
import { Copy, Download } from "lucide-react";
import { Card, EmptyState, Select, StatusTag } from "@/components/Primitives";
import { BRAND } from "@/brand";
import { cn } from "@/lib/utils";
import { useWorkbench } from "@/store";
import { generatePatches } from "@engine/patch-gen.mjs";
import { analyzeBundle } from "@engine/probe-engine.mjs";

interface Patch {
  id: string;
  artifact: string;
  filename: string;
  title: string;
  reason: string;
  code: string;
  content: string;
  validated: boolean;
  validationErrors?: string[];
  codes?: string[];
}

interface DryRun {
  before: { passed: number; total: number; findings: number };
  after: { passed: number; total: number; findings: number };
  warnings: number;
}

const MANIFEST_FILE = "agent-manifest.json";
const HOSTS = [
  { value: "cloudflare-pages", label: "Cloudflare Pages / Netlify (_headers)" },
  { value: "vercel", label: "Vercel (vercel.json)" },
  { value: "github-pages", label: "GitHub Pages (.nojekyll + guidance)" },
];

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

function fixTarget(report: unknown) {
  const origin = str(record(report).origin);
  return /^https?:\/\//i.test(origin) ? origin : "https://example.pages.dev";
}

function manifestSource(report: unknown): string | null {
  const root = record(report);
  const raw = record(root.artifacts).manifest ?? root.manifest ?? null;
  if (!raw) return null;
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (value === null || typeof value !== "object") return null;
  return JSON.stringify(value, null, 2);
}

function bridgeProbeOf(report: unknown) {
  const items = arr(record(record(report).checks).items).map(record);
  const item = items.find((entry) => str(entry.id) === "bridge");
  if (!item) return null;
  if (str(item.status) === "pass") return { status: "reachable" };
  if (str(item.status) === "fail") {
    return { status: /frame/i.test(str(item.detail)) ? "frame_blocked" : "error", reason: str(item.detail) };
  }
  return null;
}

function dryRunManifest(report: unknown, content: string): DryRun | null {
  const root = record(report);
  const checks = record(root.checks);
  if (checks.total === undefined) return null;
  let patched: unknown;
  try {
    patched = JSON.parse(content);
  } catch {
    return null;
  }
  if (patched === null || typeof patched !== "object") return null;
  const artifacts = record(root.artifacts);
  let next: unknown;
  try {
    next = analyzeBundle({
      origin: str(root.origin),
      manifestUrl: str(root.manifestUrl),
      manifest: patched,
      networkUrl: str(root.networkUrl),
      network: artifacts.network ?? null,
      links: artifacts.links ?? null,
      mcp: artifacts.mcp ?? null,
      wellKnown: artifacts.wellKnown ?? null,
      bridgeProbe: bridgeProbeOf(report),
      fetchLog: arr(root.fetchLog),
    });
  } catch {
    return null;
  }
  const nextChecks = record(record(next).checks);
  if (!nextChecks.total) return null;
  return {
    before: {
      passed: Number(checks.passed) || 0,
      total: Number(checks.total) || 0,
      findings: arr(root.findings).length,
    },
    after: {
      passed: Number(nextChecks.passed) || 0,
      total: Number(nextChecks.total) || 0,
      findings: arr(record(next).findings).length,
    },
    warnings: arr(record(record(next).validation).warnings).length,
  };
}

function dedupePatches(patches: Patch[]) {
  const map = new Map<string, Patch>();
  for (const patch of patches) {
    const key = `${patch.artifact}|${patch.filename}|${patch.content}`;
    const existing = map.get(key);
    if (existing) {
      existing.codes = [...new Set([...(existing.codes || []), patch.code].filter(Boolean))];
      continue;
    }
    map.set(key, { ...patch, codes: [patch.code].filter(Boolean) });
  }
  return [...map.values()];
}

type DiffRowKind = "same" | "add" | "del" | "gap";

interface DiffRow {
  kind: DiffRowKind;
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

/** Longest-common-subsequence line diff, local to this tab so the manifest
 * viewer can control how the hunks and their separators are rendered. */
function diffRows(before: string, after: string): DiffRow[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      rows.push({ kind: "same", text: a[i], oldLine, newLine });
      i += 1;
      j += 1;
      oldLine += 1;
      newLine += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      rows.push({ kind: "del", text: a[i], oldLine, newLine: null });
      i += 1;
      oldLine += 1;
    } else {
      rows.push({ kind: "add", text: b[j], oldLine: null, newLine });
      j += 1;
      newLine += 1;
    }
  }
  while (i < a.length) {
    rows.push({ kind: "del", text: a[i], oldLine, newLine: null });
    i += 1;
    oldLine += 1;
  }
  while (j < b.length) {
    rows.push({ kind: "add", text: b[j], oldLine: null, newLine });
    j += 1;
    newLine += 1;
  }
  return rows;
}

/** Keep only changed rows plus ±3 lines of context, with a quiet separator
 * between non-adjacent hunks so a one-field JSON edit never dumps the file. */
function hunkRows(rows: DiffRow[], context = 3): DiffRow[] {
  const keep = new Set<number>();
  rows.forEach((row, index) => {
    if (row.kind === "same") return;
    const from = Math.max(0, index - context);
    const to = Math.min(rows.length - 1, index + context);
    for (let cursor = from; cursor <= to; cursor += 1) keep.add(cursor);
  });
  if (keep.size === 0) return rows.slice(0, 1);
  const shown: DiffRow[] = [];
  rows.forEach((row, index) => {
    if (keep.has(index)) {
      shown.push(row);
    } else if (shown[shown.length - 1]?.kind !== "gap") {
      shown.push({ kind: "gap", text: "", oldLine: null, newLine: null });
    }
  });
  return shown;
}

function ManifestDiff({ before, after }: { before: string; after: string }) {
  const { rows, added, removed } = useMemo(() => {
    const all = diffRows(before, after);
    return {
      rows: hunkRows(all),
      added: all.filter((row) => row.kind === "add").length,
      removed: all.filter((row) => row.kind === "del").length,
    };
  }, [before, after]);

  return (
    <div
      className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]"
      role="group"
      aria-label={`Diff: ${added} added, ${removed} removed`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3 py-2">
        <span className="text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Diff</span>
        <span className="tnum mono text-[0.75rem] text-[var(--muted)]">
          <span className="text-[var(--ok)]">+{added}</span>
          <span aria-hidden="true"> / </span>
          <span className="text-[var(--danger)]">−{removed}</span>
        </span>
      </div>
      <div className="max-h-[420px] overflow-auto">
        <div className="min-w-full w-max py-1">
          {rows.map((row, index) =>
            row.kind === "gap" ? (
              <div
                key={`gap-${index}`}
                className="mono grid grid-cols-[3rem_3rem_1.25rem_minmax(0,1fr)] gap-2 px-3 text-[0.75rem] leading-4 text-[var(--muted)]"
                aria-hidden="true"
              >
                <span className="col-span-3 text-center">···</span>
              </div>
            ) : (
              <div
                key={`${index}-${row.kind}`}
                className="mono grid grid-cols-[3rem_3rem_1.25rem_minmax(0,1fr)] items-start gap-2 px-3 text-[0.75rem] leading-5"
              >
                <span className="select-none text-right text-[var(--muted)]">{row.oldLine ?? ""}</span>
                <span className="select-none text-right text-[var(--muted)]">{row.newLine ?? ""}</span>
                <span
                  className={cn(
                    "select-none",
                    row.kind === "add" && "text-[var(--ok)]",
                    row.kind === "del" && "text-[var(--danger)]",
                    row.kind === "same" && "text-[var(--muted)]",
                  )}
                  aria-hidden="true"
                >
                  {row.kind === "add" ? "+" : row.kind === "del" ? "−" : " "}
                </span>
                <span
                  className={cn(
                    "whitespace-pre",
                    row.kind === "add" && "text-[var(--ok)]",
                    row.kind === "del" && "text-[var(--danger)]",
                    row.kind === "same" && "text-[var(--ink-2)]",
                  )}
                >
                  {row.text || " "}
                </span>
              </div>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

function CodeBlock({
  patch,
  onCopy,
  onDownload,
}: {
  patch: Patch;
  onCopy: () => void;
  onDownload: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)]/50 px-3 py-1.5">
        <span className="truncate font-mono text-[0.75rem] text-[var(--muted)]">{patch.filename}</span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1 rounded-[var(--radius-control)] px-1.5 py-1 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
          >
            <Copy className="h-3 w-3" strokeWidth={1.75} />
            Copy
          </button>
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-1 rounded-[var(--radius-control)] px-1.5 py-1 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
          >
            <Download className="h-3 w-3" strokeWidth={1.75} />
            Download
          </button>
        </div>
      </div>
      <pre className="max-h-72 overflow-auto p-3 font-mono text-[0.75rem] leading-5 text-[var(--ink-2)]">
        {patch.content || "(empty file)"}
      </pre>
    </div>
  );
}

export function FixesTab({ report }: { report: unknown }) {
  const fix = useWorkbench((state) => state.fix);
  const setFix = useWorkbench((state) => state.setFix);
  const copyText = useWorkbench((state) => state.copyText);
  const downloadText = useWorkbench((state) => state.downloadText);

  const targetOrigin = fix.origin || fixTarget(report);
  const host = fix.host || "cloudflare-pages";

  const findingCodes = useMemo(() => {
    const findings = arr(record(report).findings).map(record);
    const fixable = findings.filter((finding) => finding.fixable === true).map((finding) => str(finding.code)).filter(Boolean);
    if (fixable.length) return fixable;
    return findings.map((finding) => str(finding.code)).filter(Boolean);
  }, [report]);

  const patches = useMemo(() => {
    try {
      const generated = generatePatches({
        report,
        findingCodes,
        host,
        targetOrigin,
      }) as Patch[];
      return dedupePatches(Array.isArray(generated) ? generated : []);
    } catch {
      return [];
    }
  }, [report, findingCodes, host, targetOrigin]);

  const manifestBefore = useMemo(() => manifestSource(report), [report]);

  function copyAll() {
    const text = patches
      .map((patch) => `===== ${patch.filename} (${patch.code}) =====\n${patch.content}`)
      .join("\n\n");
    copyText(text, `Copied ${patches.length} ${patches.length === 1 ? "patch" : "patches"}`);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-[var(--ink)]">Generated fixes</h2>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            {patches.length
              ? `${patches.length} ${patches.length === 1 ? "patch" : "patches"} · review each change before shipping`
              : "No generated patches for this report"}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Deployment host</span>
            <Select
              value={host}
              onChange={(next) => setFix({ host: next })}
              options={HOSTS}
              ariaLabel="Deployment host"
              size="md"
              className="w-[260px] max-w-full"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Target origin</span>
            <input
              type="url"
              value={fix.origin}
              onChange={(event) => setFix({ origin: event.target.value })}
              placeholder={fixTarget(report)}
              spellCheck={false}
              aria-label="Deployment origin used in generated patches"
              className="h-[36px] min-h-[44px] w-[220px] max-w-full rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 font-mono text-[0.75rem] text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 sm:min-h-[36px]"
            />
          </label>
          <button
            type="button"
            onClick={copyAll}
            disabled={patches.length === 0}
            className="inline-flex h-[36px] min-h-[44px] shrink-0 items-center gap-1.5 rounded-[var(--radius-card)] sm:min-h-[36px] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 disabled:opacity-45"
          >
            <Copy className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Copy all fixes
          </button>
        </div>
      </div>

      {patches.length === 0 ? (
        <EmptyState
          title="No auto-fixable findings"
          description="Every finding on this report needs a manual change. Open a finding to see the exact path to edit."
        />
      ) : (
        <div className="space-y-3">
          {patches.map((patch) => {
            const isManifest = patch.filename === MANIFEST_FILE || patch.artifact === MANIFEST_FILE;
            const dryRun = isManifest ? dryRunManifest(report, patch.content) : null;
            const codes = patch.codes?.length ? patch.codes : [patch.code].filter(Boolean);
            const regressed = dryRun ? dryRun.after.passed < dryRun.before.passed : false;
            return (
              <Card key={`${patch.code}:${patch.artifact}:${patch.filename}`} className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-[var(--ink)]">{patch.title}</h3>
                    <p className="mt-0.5 text-[0.75rem] leading-5 text-[var(--muted)]">{patch.reason}</p>
                  </div>
                  <StatusTag kind={patch.validated ? "pass" : "warn"} label={patch.validated ? "Validated" : "Needs review"} />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-[var(--muted)]">
                  <span>Artifact:</span>
                  <span className="rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[0.75rem] leading-5 text-[var(--ink)]">
                    {patch.artifact}
                  </span>
                  {codes.map((code) => (
                    <span
                      key={code}
                      className="rounded-full border border-[var(--border)] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[var(--ink-2)]"
                    >
                      {code}
                    </span>
                  ))}
                  {dryRun ? (
                    <span
                      className={cn(
                        "ml-auto inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2 py-0.5 font-mono text-[0.6875rem] tabular-nums",
                        regressed ? "text-[var(--warn)]" : "text-[var(--ink-2)]",
                      )}
                      title={`Re-scored in the browser with this patch applied: ${dryRun.before.passed}/${dryRun.before.total} → ${dryRun.after.passed}/${dryRun.after.total} checks, ${dryRun.after.findings} findings, ${dryRun.warnings} warnings. Nothing was deployed.`}
                    >
                      Dry-run: {dryRun.before.passed} → {dryRun.after.passed} checks
                      <span aria-hidden="true">✓</span>
                    </span>
                  ) : null}
                </div>

                {isManifest && manifestBefore && patch.content.trim() !== manifestBefore.trim() ? (
                  <ManifestDiff before={manifestBefore} after={patch.content} />
                ) : null}

                <CodeBlock
                  patch={patch}
                  onCopy={() => copyText(patch.content, `Copied ${patch.filename}`)}
                  onDownload={() => downloadText(patch.filename, patch.content)}
                />

                {patch.validationErrors && patch.validationErrors.length > 0 ? (
                  <div className="rounded-[var(--radius-card)] border border-[var(--warn)]/40 bg-[var(--surface-subtle)]/40 p-2.5">
                    <p className="text-[0.75rem] font-medium text-[var(--ink-2)]">The generator flagged this patch:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[0.75rem] text-[var(--muted)]">
                      {patch.validationErrors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </Card>
            );
          })}
          <p className="text-[0.75rem] leading-5 text-[var(--muted)]">
            {BRAND.name} never deploys changes or executes site code. Review each patch, apply it, then re-probe to confirm.
          </p>
        </div>
      )}
    </div>
  );
}
