import { useEffect, useRef, useState, type FormEvent } from "react";
import { FileJson, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkbench } from "@/store";

type Field = "manifest" | "network" | "";

function parseObject(text: string, label: string) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} is not valid JSON: ${message}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return value;
}

export function OfflineDialog() {
  const offlineOpen = useWorkbench((state) => state.offlineOpen);
  const setOfflineOpen = useWorkbench((state) => state.setOfflineOpen);
  const submitOffline = useWorkbench((state) => state.submitOffline);

  const [manifest, setManifest] = useState("");
  const [network, setNetwork] = useState("");
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState<Field>("");
  const manifestRef = useRef<HTMLTextAreaElement>(null);
  const networkRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!offlineOpen) return;
    setError("");
    setInvalidField("");
    const frame = window.requestAnimationFrame(() => manifestRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [offlineOpen]);

  useEffect(() => {
    if (!offlineOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOfflineOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [offlineOpen, setOfflineOpen]);

  useEffect(() => {
    if (!offlineOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [offlineOpen]);

  if (!offlineOpen) return null;

  function fail(message: string, field: Field) {
    setError(message);
    setInvalidField(field);
    if (field === "manifest") manifestRef.current?.focus();
    if (field === "network") networkRef.current?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const manifestText = manifest.trim();
    const networkText = network.trim();
    if (!manifestText) {
      fail("Paste the manifest JSON first.", "manifest");
      return;
    }
    try {
      parseObject(manifestText, "Manifest");
    } catch (submitError) {
      fail(submitError instanceof Error ? submitError.message : String(submitError), "manifest");
      return;
    }
    if (networkText) {
      try {
        parseObject(networkText, "Network");
      } catch (submitError) {
        fail(submitError instanceof Error ? submitError.message : String(submitError), "network");
        return;
      }
    }
    const result = submitOffline(manifestText, networkText);
    if (!result.ok) {
      fail(result.error || "The bundle could not be analyzed.", "manifest");
      return;
    }
    setManifest("");
    setNetwork("");
    setError("");
    setInvalidField("");
  }

  function close() {
    setOfflineOpen(false);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="offline-title"
        aria-describedby="offline-description"
        className="max-h-[calc(100vh-32px)] w-full max-w-[560px] overflow-y-auto rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] shadow-xl"
      >
        <div className="flex items-start gap-3 border-b border-[var(--border)] px-4 py-3">
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--muted)]">
            <FileJson className="h-4 w-4" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <h2 id="offline-title" className="text-sm font-semibold text-[var(--ink)]">
              Paste an offline bundle
            </h2>
            <p id="offline-description" className="mt-0.5 text-[0.75rem] leading-5 text-[var(--muted)]">
              For sites that block CORS or aren&apos;t live yet. Paste your local manifest (and optional network) JSON — everything runs locally in your browser.
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close offline bundle dialog"
            title="Close"
            className="ml-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40 sm:h-7 sm:w-7 sm:min-h-0 sm:min-w-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-3 p-4">
          <label className="block space-y-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-[0.75rem] font-medium text-[var(--ink-2)]">Manifest JSON</span>
              <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 py-0.5 font-sans text-[0.6875rem] font-medium leading-4 text-[var(--muted)]">Required</span>
            </span>
            <textarea
              ref={manifestRef}
              value={manifest}
              onChange={(event) => setManifest(event.target.value)}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={invalidField === "manifest"}
              placeholder={'{ "protocol_name": "nsdeploy", ... }'}
              className={cn(
                "min-h-[140px] w-full resize-y rounded-[var(--radius-card)] border bg-[var(--surface)] p-3 font-mono text-xs leading-5 text-[var(--ink)] placeholder:text-[var(--muted)]/65 focus:border-[var(--ink)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--ink)]/12",
                invalidField === "manifest" ? "border-[var(--danger)]" : "border-[var(--border)]",
              )}
            />
            <span className="block text-[0.6875rem] text-[var(--muted)]">The contents of /agent-manifest.json.</span>
          </label>

          <label className="block space-y-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-[0.75rem] font-medium text-[var(--ink-2)]">Network JSON</span>
              <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 py-0.5 font-sans text-[0.6875rem] font-medium leading-4 text-[var(--muted)]">Optional</span>
            </span>
            <textarea
              ref={networkRef}
              value={network}
              onChange={(event) => setNetwork(event.target.value)}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={invalidField === "network"}
              placeholder="The published network JSON"
              className={cn(
                "min-h-[110px] w-full resize-y rounded-[var(--radius-card)] border bg-[var(--surface)] p-3 font-mono text-xs leading-5 text-[var(--ink)] placeholder:text-[var(--muted)]/65 focus:border-[var(--ink)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--ink)]/12",
                invalidField === "network" ? "border-[var(--danger)]" : "border-[var(--border)]",
              )}
            />
            <span className="block text-[0.6875rem] text-[var(--muted)]">The published network file the manifest points at.</span>
          </label>

          {error ? (
            <p
              role="alert"
              aria-live="assertive"
              className="flex items-start gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-subtle)]/50 px-2.5 py-2 text-[0.75rem] leading-5 text-[var(--ink-2)]"
            >
              <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--danger)]" />
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
            <button
              type="button"
              onClick={close}
              className="inline-flex h-8 items-center rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[0.75rem] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex h-8 items-center rounded-[var(--radius-card)] border border-[var(--accent)] bg-[var(--accent)] px-3 text-[0.75rem] font-medium text-[var(--accent-fg)] transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]/40"
            >
              Analyze bundle
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
