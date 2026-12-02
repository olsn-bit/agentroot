import { useMemo, useState } from "react";
import { Card, EmptyState, StatusTag } from "@/components/Primitives";
import { checkLabel } from "@engine/ui/format.mjs";
import { cn } from "@/lib/utils";

type CheckFilter = "all" | "review";

const CATEGORY_BY_ID: Record<string, string> = {
  "manifest-fetch": "Discovery",
  "manifest-json": "Discovery",
  "manifest-root": "Discovery",
  "network-fetch": "Discovery",
  "network-validate": "Discovery",
  "front-man": "Discovery",
  "manifest-cors": "Headers & CORS",
  bridge: "Actions",
  "router-hygiene": "Actions",
  "peer-policy": "Federation",
};

function categoryOf(id: string): string {
  return CATEGORY_BY_ID[id] || "Other";
}

function statusKind(status: string): "pass" | "warn" | "fail" | "neutral" {
  if (status === "pass") return "pass";
  if (status === "fail") return "fail";
  return "neutral";
}

const filterButton =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[0.71875rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] sm:min-h-[26px]";

export function ChecksTab({ report }: { report: any }) {
  const [filter, setFilter] = useState<CheckFilter>("all");
  const checks = report?.checks || {};
  const items: any[] = Array.isArray(checks.items) ? checks.items : [];
  const passed = Number(checks.passed) || 0;
  const total = Number(checks.total) || 0;
  const failed = Number(checks.failed) || 0;
  const skipped = Number(checks.skipped) || 0;

  const reviewItems = useMemo(() => items.filter((item) => item?.status === "fail"), [items]);
  const shown = filter === "review" ? reviewItems : items;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-1 px-0.5">
        <h2 className="text-[0.8125rem] font-medium text-[var(--ink)]">Conformance checks</h2>
        <p className="text-[0.75rem] text-[var(--muted)]">
          <span className="tabular-nums text-[var(--ink-2)]">{passed}</span> of{" "}
          <span className="tabular-nums text-[var(--ink-2)]">{total}</span> passed ·{" "}
          <span className="tabular-nums">{failed}</span> failed ·{" "}
          <span className="tabular-nums">{skipped}</span> skipped
        </p>
      </div>

      {failed > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--danger)]"
              aria-hidden="true"
            />
            <p className="text-[0.78125rem] leading-5 text-[var(--ink)]">
              <span className="font-medium tabular-nums">{failed}</span>{" "}
              {failed === 1 ? "check needs" : "checks need"} review before publishing
            </p>
          </div>
          <div
            role="group"
            aria-label="Filter checks"
            className="flex items-center gap-0.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] p-0.5"
          >
            <button
              type="button"
              aria-pressed={filter === "all"}
              onClick={() => setFilter("all")}
              className={cn(
                filterButton,
                filter === "all"
                  ? "bg-[var(--surface-subtle)] font-medium text-[var(--ink)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)]",
              )}
            >
              All
              <span className="tabular-nums text-[var(--muted)]">{items.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={filter === "review"}
              onClick={() => setFilter("review")}
              className={cn(
                filterButton,
                filter === "review"
                  ? "bg-[var(--surface-subtle)] font-medium text-[var(--ink)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)]",
              )}
            >
              Needs review
              <span className="tabular-nums text-[var(--muted)]">{failed}</span>
            </button>
          </div>
        </div>
      ) : null}

      <Card className="overflow-hidden p-0">
        {shown.length === 0 ? (
          <div className="px-4 py-8">
            <EmptyState
              title="No checks were recorded"
              description="The probe did not return any conformance checks for this report."
            />
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--border)]">
                <th
                  scope="col"
                  className="px-4 py-2 text-[0.75rem] font-medium text-[var(--muted)]"
                >
                  Check
                </th>
                <th
                  scope="col"
                  className="px-4 py-2 text-[0.75rem] font-medium text-[var(--muted)]"
                >
                  Status
                </th>
                <th
                  scope="col"
                  className="hidden px-4 py-2 text-[0.75rem] font-medium text-[var(--muted)] sm:table-cell"
                >
                  Category
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {shown.map((item: any, index: number) => (
                <tr key={`${item?.id || "check"}-${index}`} className="align-top">
                  <td className="min-w-0 px-4 py-2.5">
                    <span className="block text-[0.78125rem] font-medium text-[var(--ink)]">
                      {item?.label || item?.id || "Unnamed check"}
                    </span>
                    {item?.id && (
                      <code className="mt-0.5 block font-mono text-[0.75rem] text-[var(--muted)]">
                        {item.id}
                      </code>
                    )}
                    <span className="mt-1 block text-[0.75rem] leading-relaxed text-[var(--ink-2)]">
                      {item?.detail || "No detail was recorded."}
                    </span>
                    <span className="mt-1 block text-[0.75rem] text-[var(--muted)] sm:hidden">
                      {categoryOf(item?.id || "")}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 align-middle">
                    <StatusTag kind={statusKind(item?.status)} label={checkLabel(item?.status)} />
                  </td>
                  <td className="hidden whitespace-nowrap px-4 py-2.5 align-middle text-[0.75rem] text-[var(--ink-2)] sm:table-cell">
                    {categoryOf(item?.id || "")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
