import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Menu,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import { BRAND } from "@/brand";
import { useWorkbench, type ThemeMode } from "@/store";
import { cn } from "@/lib/utils";

const THEME_OPTIONS: { mode: Exclude<ThemeMode, "system">; label: string; icon: LucideIcon }[] = [
  { mode: "light", label: "Light", icon: Sun },
  { mode: "dark", label: "Dark", icon: Moon },
];

type TextScale = "small" | "default" | "large";

const TEXT_SCALE_KEY = "agentroot-text-scale";

const TEXT_SCALE_OPTIONS: { value: TextScale; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
];

function loadTextScale(): TextScale {
  try {
    const saved = localStorage.getItem(TEXT_SCALE_KEY);
    return saved === "small" || saved === "large" ? saved : "default";
  } catch {
    return "default";
  }
}

function openAssistant() {
  const toggle = document.getElementById("assistant-toggle");
  if (toggle instanceof HTMLElement) toggle.click();
}

export function Topbar() {
  const targetInput = useWorkbench((state) => state.targetInput);
  const setTargetInput = useWorkbench((state) => state.setTargetInput);
  const probeSite = useWorkbench((state) => state.probeSite);
  const cancelProbe = useWorkbench((state) => state.cancelProbe);
  const probe = useWorkbench((state) => state.probe);
  const setSidebarOpen = useWorkbench((state) => state.setSidebarOpen);
  const setCmdOpen = useWorkbench((state) => state.setCmdOpen);
  const themeMode = useWorkbench((state) => state.themeMode);
  const setThemeMode = useWorkbench((state) => state.setThemeMode);

  const [displayOpen, setDisplayOpen] = useState(false);
  const [textScale, setTextScale] = useState<TextScale>(loadTextScale);
  const displayRef = useRef<HTMLDivElement>(null);
  const displayTriggerRef = useRef<HTMLButtonElement>(null);

  const probing = probe.status === "probing";
  const resolvedTheme: Exclude<ThemeMode, "system"> =
    themeMode === "light" || themeMode === "dark"
      ? themeMode
      : typeof document !== "undefined" && document.documentElement.dataset.theme === "dark"
        ? "dark"
        : "light";

  useEffect(() => {
    // theme-init.js sets this before first paint; the effect keeps dev builds
    // (which skip that script) and later changes in sync.
    document.documentElement.dataset.textScale = textScale;
  }, [textScale]);

  useEffect(() => {
    if (!displayOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!displayRef.current?.contains(event.target as Node)) setDisplayOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setDisplayOpen(false);
      displayTriggerRef.current?.focus();
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [displayOpen]);

  function chooseTextScale(next: TextScale) {
    setTextScale(next);
    try {
      localStorage.setItem(TEXT_SCALE_KEY, next);
    } catch {
      // Storage can be blocked in private windows; the scale still applies.
    }
  }

  function submitProbe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (probing) return;
    void probeSite(targetInput);
  }

  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-1.5 border-b border-[var(--border)] bg-[var(--surface)] px-2 sm:gap-2 sm:px-4 lg:gap-0 lg:pl-0 lg:pr-6">
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 lg:h-12 lg:w-[224px] lg:border-r lg:border-[var(--border)] lg:pr-4 lg:pl-4">
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open saved sites"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-control)] text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] lg:hidden"
        >
          <Menu className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="grid h-7 w-7 shrink-0 place-items-center rounded-[var(--radius-control)] bg-[var(--accent)] text-[0.75rem] font-semibold text-[var(--accent-fg)]"
            aria-hidden="true"
          >
            {BRAND.mark}
          </span>
          <span className="hidden truncate text-[0.8125rem] font-semibold tracking-tight text-[var(--ink)] sm:inline">
            {BRAND.name}
          </span>
        </div>
      </div>

      <form className="flex min-w-0 flex-1 items-center gap-1.5 lg:pl-6" onSubmit={submitProbe}>
        <label htmlFor="topbar-target" className="sr-only">
          Target site URL
        </label>
        <input
          id="topbar-target"
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          spellCheck={false}
          value={targetInput}
          onChange={(event) => setTargetInput(event.target.value)}
          placeholder="https://agentic.runglab.dev"
          aria-invalid={probe.invalid}
          aria-describedby="topbar-probe-status"
          className="mono min-h-[44px] min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[0.75rem] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--ink)] sm:min-h-[34px]"
        />
        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          aria-label="Open command palette"
          aria-keyshortcuts="Control+K Meta+K"
          className="mono hidden min-h-[28px] shrink-0 items-center rounded-[var(--radius-control)] border border-[var(--border)] px-1.5 text-[0.6875rem] font-medium text-[var(--muted)] transition-colors hover:border-[var(--ink-2)] hover:text-[var(--ink)] md:inline-flex"
        >
          Ctrl+K
        </button>
        <button
          type={probing ? "button" : "submit"}
          onClick={probing ? cancelProbe : undefined}
          aria-busy={probing || undefined}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[var(--radius-control)] border border-[var(--accent)] bg-[var(--accent)] px-3 text-[0.8125rem] font-medium text-[var(--accent-fg)] transition-colors hover:border-[var(--ink-2)] hover:bg-[var(--ink-2)] sm:min-h-[34px] sm:px-4"
        >
          {probing ? <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" /> : null}
          {probing ? "Cancel" : "Probe"}
        </button>
        <span
          id="topbar-probe-status"
          role="status"
          aria-live="polite"
          className="sr-only"
        >
          {probe.status === "error" ? probe.error : ""}
        </span>
      </form>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 lg:ml-2">
        <div ref={displayRef} className="relative">
          <button
            ref={displayTriggerRef}
            type="button"
            onClick={() => setDisplayOpen((open) => !open)}
            aria-label="Display settings"
            aria-haspopup="dialog"
            aria-expanded={displayOpen}
            title="Display settings"
            className={cn(
              "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[var(--radius-control)] border transition-colors sm:min-h-[34px] sm:min-w-[34px]",
              displayOpen
                ? "border-[var(--ink-2)] bg-[var(--surface-subtle)] text-[var(--ink)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--ink-2)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]",
            )}
          >
            <Monitor className="h-[15px] w-[15px]" strokeWidth={1.75} aria-hidden="true" />
          </button>

          {displayOpen ? (
            <div
              role="dialog"
              aria-label="Display settings"
              className="absolute right-0 top-[calc(100%+6px)] z-40 w-[14rem] rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-pop)]"
            >
              <fieldset className="min-w-0">
                <legend className="mb-1.5 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">
                  Theme
                </legend>
                <div className="grid grid-cols-2 gap-0.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--canvas)] p-0.5">
                  {THEME_OPTIONS.map(({ mode, label, icon: Icon }) => {
                    const active = resolvedTheme === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setThemeMode(mode)}
                        aria-pressed={active}
                        className={cn(
                          "inline-flex min-h-[2rem] items-center justify-center gap-1.5 rounded-[4px] px-2 text-[0.75rem] leading-tight transition-colors",
                          active
                            ? "bg-[var(--surface)] font-medium text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                            : "text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]",
                        )}
                      >
                        <Icon className="h-[14px] w-[14px]" strokeWidth={1.75} aria-hidden="true" />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset className="mt-3 min-w-0">
                <legend className="mb-1.5 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">
                  Text size
                </legend>
                <div className="grid grid-cols-3 gap-0.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--canvas)] p-0.5">
                  {TEXT_SCALE_OPTIONS.map((option) => {
                    const active = textScale === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => chooseTextScale(option.value)}
                        aria-pressed={active}
                        className={cn(
                          "inline-flex min-h-[2rem] items-center justify-center gap-1 rounded-[4px] px-0.5 text-[0.6875rem] leading-tight tracking-[-0.01em] transition-colors",
                          active
                            ? "bg-[var(--surface)] font-medium text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                            : "text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]",
                        )}
                      >
                        <span className="truncate">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={openAssistant}
          aria-label={BRAND.assistantTitle}
          title={BRAND.assistantTitle}
          className="hidden min-h-[34px] items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] md:inline-flex"
        >
          <Sparkles className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} aria-hidden="true" />
          <span>Ask AI</span>
        </button>
      </div>
    </header>
  );
}
