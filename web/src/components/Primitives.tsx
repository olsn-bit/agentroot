import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StatusKind = "pass" | "warn" | "fail" | "neutral";

/**
 * Quiet Normals status language: healthy rows stay calm and unfilled; warnings
 * and failures earn a hairline border plus one small semantic dot.
 */
export function StatusTag({
  kind,
  label,
  className,
}: {
  kind: StatusKind;
  label: string;
  className?: string;
}) {
  const dotted = kind === "warn" || kind === "fail";
  const bordered = kind !== "pass";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.75rem] font-medium leading-5 whitespace-nowrap",
        bordered && "border border-[var(--border)] bg-[var(--surface)]",
        kind === "pass" && "text-[var(--muted)]",
        kind === "neutral" && "text-[var(--muted)]",
        dotted && "text-[var(--ink)]",
        className,
      )}
    >
      {kind === "pass" ? (
        <Check className="h-3 w-3 shrink-0 text-[var(--ok)]" strokeWidth={2.25} aria-hidden="true" />
      ) : null}
      {dotted ? (
        <span
          className={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            kind === "warn" ? "bg-[var(--warn)]" : "bg-[var(--danger)]",
          )}
          aria-hidden="true"
        />
      ) : null}
      {label}
    </span>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export type SelectOption = { value: string; label: string };

/** Custom listbox select: one hairline trigger with a single lucide chevron and
 * a flat ink popover, so no native OS arrow or top-aligned label ever ships. */
export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  className,
  size = "md",
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  ariaLabel: string;
  className?: string;
  size?: "sm" | "md";
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedLabel = selectedIndex >= 0 ? options[selectedIndex].label : (options[0]?.label ?? "");

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, selectedIndex]);

  function commit(index: number) {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const last = options.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => Math.min(last, Math.max(0, index + step)));
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) commit(activeIndex);
      else setOpen(true);
      return;
    }
    if (event.key === "Escape" || event.key === "Tab") setOpen(false);
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          "inline-flex w-full items-center justify-between gap-2 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[0.75rem] text-[var(--ink)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/30",
          size === "sm" ? "h-8" : "h-9",
        )}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-[var(--muted)] transition-transform",
            open && "rotate-180",
          )}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 right-0 top-[calc(100%+4px)] z-40 max-h-60 overflow-y-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-[var(--shadow-pop)]"
        >
          {options.map((option, index) => {
            const active = index === activeIndex;
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => commit(index)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left text-[0.75rem] transition-colors",
                  active
                    ? "bg-[var(--surface-subtle)] font-medium text-[var(--ink)]"
                    : "text-[var(--ink-2)]",
                )}
              >
                <span className="truncate">{option.label}</span>
                {selected ? (
                  <Check
                    className="h-3.5 w-3.5 shrink-0 text-[var(--ink)]"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export type MetricTone = "neutral" | "ok" | "warn" | "danger";

const METRIC_TONE: Record<MetricTone, string> = {
  neutral: "text-[var(--ink)]",
  ok: "text-[var(--ok)]",
  warn: "text-[var(--warn)]",
  danger: "text-[var(--danger)]",
};

/** Three fixed tiers: tracked label, tabular figure, quiet secondary note. */
export function MetricCell({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: MetricTone;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">
        {label}
      </p>
      <p
        className={cn(
          "tnum text-[1.625rem] font-semibold leading-none tracking-[-0.02em]",
          METRIC_TONE[tone],
        )}
      >
        {value}
      </p>
      {sub ? <p className="text-[0.75rem] leading-4 text-[var(--muted)]">{sub}</p> : null}
    </div>
  );
}

/** One inset empty block, never a stack of loose paragraphs. */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-1 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-5">
      <p className="text-[0.875rem] font-medium text-[var(--ink)]">{title}</p>
      <p className="max-w-[62ch] text-[0.75rem] leading-5 text-[var(--muted)]">{description}</p>
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

type DiffRow = {
  kind: "same" | "add" | "del" | "gap";
  text: string;
  oldLine: number | null;
  newLine: number | null;
};

function diffLines(before: string, after: string): DiffRow[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;

  // Longest-common-subsequence table, built backwards so the walk is forward.
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] =
        a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;

  while (i < n && j < m) {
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

  while (i < n) {
    rows.push({ kind: "del", text: a[i], oldLine, newLine: null });
    i += 1;
    oldLine += 1;
  }

  while (j < m) {
    rows.push({ kind: "add", text: b[j], oldLine: null, newLine });
    j += 1;
    newLine += 1;
  }

  return rows;
}

/** Keep only changed hunks plus a few lines of context, with a gap marker
 * between non-adjacent hunks. A one-line edit in a 90-line file reads as a
 * three-line hunk instead of a wall of unchanged JSON. */
function collapseToHunks(rows: DiffRow[], context = 3): DiffRow[] {
  const changed: number[] = [];
  rows.forEach((row, index) => {
    if (row.kind !== "same" && row.kind !== "gap") changed.push(index);
  });
  if (changed.length === 0) return rows;
  const keep = new Set<number>();
  for (const index of changed) {
    const from = Math.max(0, index - context);
    const to = Math.min(rows.length - 1, index + context);
    for (let i = from; i <= to; i += 1) keep.add(i);
  }
  const shown: DiffRow[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (keep.has(i)) {
      shown.push(rows[i]);
    } else if (shown[shown.length - 1]?.kind !== "gap") {
      shown.push({ kind: "gap", text: "", oldLine: null, newLine: null });
    }
  }
  return shown;
}

/** Line-by-line before/after diff in JetBrains Mono. */
export function DiffBlock({ before, after }: { before: string; after: string }) {
  const rows = diffLines(before, after);
  const shown = collapseToHunks(rows);
  const added = rows.filter((row) => row.kind === "add").length;
  const removed = rows.filter((row) => row.kind === "del").length;

  return (
    <div
      className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]"
      role="group"
      aria-label={`Diff: ${added} added, ${removed} removed`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3 py-2">
        <span className="text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">
          Diff
        </span>
        <span className="tnum mono text-[0.75rem] text-[var(--muted)]">
          <span className="text-[var(--ok)]">+{added}</span>
          <span aria-hidden="true"> / </span>
          <span className="text-[var(--danger)]">−{removed}</span>
        </span>
      </div>
      <div className="max-h-[420px] overflow-auto">
        <div className="min-w-full w-max py-1">
          {shown.map((row, index) =>
            row.kind === "gap" ? (
              <div
                key={`gap-${index}`}
                className="mono px-3 py-1 text-[0.75rem] leading-5 text-[var(--muted)]"
                aria-hidden="true"
              >
                …
              </div>
            ) : (
              <div
                key={`${index}-${row.kind}`}
                className="mono grid grid-cols-[3rem_3rem_1.25rem_minmax(0,1fr)] items-start gap-2 px-3 text-[0.75rem] leading-5"
              >
                <span className="select-none text-right text-[var(--muted)]">
                  {row.oldLine ?? ""}
                </span>
                <span className="select-none text-right text-[var(--muted)]">
                  {row.newLine ?? ""}
                </span>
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
