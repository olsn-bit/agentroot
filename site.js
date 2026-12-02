// site.js — mounts Cognizant's browser runtime in the AgentRoot page.
// Load it with: <script type="module" src="./site.js"></script>
//
// The runtime loads agent-manifest.json, agentroot.network.json and site-actions.js
// from this folder. This file only supplies the page's own words: its greeting, its
// <dialog> review for irreversible actions, and focus handling for the consent card.
// It builds every node with createElement and textContent, so it never injects markup
// and works under the page's Trusted Types CSP.

import { previewIrreversible } from "./site-actions.js";

/**
 * Boots the runtime inside #agent-app and replaces its generic confirmation callback
 * with the page's own dialog.
 */
export class AssistantMount {
  /**
   * Observers and animation frames for the live Working… state.
   */
  static workingObserver = null;
  static busyFrame = 0;
  static wasBusy = false;

  /**
   * The first chat message once the visitor has a key.
   */
  static GREETING =
    "I can probe a site's agent surface, explain its conformance and risk, and generate copy-paste patches. Ask a question or probe a URL to start.";

  /**
   * A leftover demo setup from an earlier visit. The button below no longer
   * applies `browser://mock`, but a tab that still has it keeps the runtime's
   * honest demo badge and status line.
   */
  static LOCAL_DEMO = {
    key: "local-demo",
    router: "browser://mock",
    model: "",
  };

  /**
   * The page's confirmation words for each irreversible action.
   */
  static DIALOGS = {
    export_patch_bundle: {
      title: "Copy this remediation bundle?",
      sentence: "AgentRoot will put the generated patch files on your clipboard, or download them when you chose that.",
      confirm: "Copy the bundle",
      decline: "Don't copy",
    },
    clear_saved_probes: {
      title: "Clear all saved probes?",
      sentence: "This removes every saved probe report from this browser. The sites themselves are not changed.",
      confirm: "Clear saved probes",
      decline: "Keep my probes",
    },
  };

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    AssistantMount.wireAssistantToggle();
    AssistantMount.wireViewActions();
    AssistantMount.setView("chat");
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const demoMode = booted.engine.routerOverride === AssistantMount.LOCAL_DEMO.router;
      // The runtime only marks the declared router as mock. Our demo uses its
      // built-in browser router, so say so here: it keeps the header badge and
      // setup checks honest instead of reporting a routing error on every turn.
      if (demoMode) {
        booted.engine.mockLLM = true;
        const badge = document.querySelector("#agent-app .ns-llmbadge");
        if (badge) {
          badge.className = "ns-llmbadge mock";
          badge.textContent = "⚠ DEMO MODEL — no real AI";
          badge.title = "Demo mode uses a built-in sample model. It ignores the provider and model.";
        }
      }
      const needsKey = !booted.engine.mockLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      // The runtime just mounted its header, settings form and agents rail.
      // Reapply the current view so the default chat is clean and the settings
      // disclosures are closed until the visitor asks for them.
      AssistantMount.setView("chat");
      if (status) {
        status.textContent = demoMode
          ? "Demo mode is on: replies come from a built-in sample model, not a real AI. No key and no network calls."
          : needsKey
            ? "Assistant needs your AI provider key. Open AI model settings when you are ready."
            : "";
      }
      if (demoMode) {
        AssistantMount.greet(
          "Demo mode is on: replies come from a built-in sample model, not a real AI. Ask me anything to see the agent surface workbench in action.",
        );
      } else if (!needsKey) {
        AssistantMount.greet();
      }
      AssistantMount.wireWorkingIndicator();
      AssistantMount.updateBusyState();
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent =
          "The assistant could not load. You can still use the workbench directly.";
      }
      AssistantMount.updateBusyState();
      console.error("AgentRoot assistant startup failed", error);
      return null;
    }
  }

  /**
   * Show or hide the assistant drawer. The runtime keeps running while hidden.
   * The body class lets the stylesheet push the workbench left at desktop
   * widths, so the drawer is a true split view instead of covering the report.
   *
   * :param open: True to show the drawer, false to close or minimize it.
   * :param focus: "close" skips the heading focus, "none" leaves focus alone.
   */
  static setDrawerOpen(open, { focus } = {}) {
    const toggle = document.querySelector("#assistant-toggle");
    const panel = document.querySelector("#assistant");
    if (!toggle || !panel) return;
    panel.hidden = !open;
    document.body.classList.toggle("assistant-open", open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) delete panel.dataset.hasReply;
    AssistantMount.setMinimized(false);
    if (open) {
      // The Inspector and this drawer must never split the dashboard into four
      // columns, so opening the assistant closes an open Inspector.
      window.__agentroot?.closeInspector?.();
      // The React workbench closes its Inspector on this event, so the two
      // panels stay mutually exclusive whichever surface opened last.
      window.dispatchEvent(new CustomEvent("agentroot:assistant-opened"));
      // Every fresh open starts on the chat, never on a settings form or an
      // agent trace left behind by the last visit.
      AssistantMount.setView("chat");
      const heading = panel.querySelector("#assistant-heading");
      if (heading && focus !== "close") {
        heading.tabIndex = -1;
        heading.focus();
      }
    } else if (focus !== "none") {
      toggle.focus();
    }
  }

  /**
   * Collapse the open drawer into a small floating bar so the dashboard and
   * the AI's progress can be watched side by side. The drawer stays open; only
   * its body folds away, and Restore brings the full panel back.
   *
   * :param minimized: True to collapse, false to expand.
   * :param focus: "restore" focuses the heading after expanding; "none" skips
   *   focus so a close can take over.
   */
  static setMinimized(minimized, { focus } = {}) {
    const panel = document.querySelector("#assistant");
    if (!panel) return;
    document.body.classList.toggle("assistant-minimized", minimized);
    panel.dataset.minimized = minimized ? "true" : "false";
    if (minimized) {
      // A pointer click on Minimize must not yank focus onto the floating pill;
      // only keyboard activation keeps focus inside the collapsed bar.
      if (focus !== "none") panel.querySelector("#assistant-restore")?.focus();
    } else {
      // Restoring the full drawer consumes the unread reply, so the pill falls
      // back to Ready the next time the drawer is minimized.
      if (panel.dataset.hasReply) {
        delete panel.dataset.hasReply;
        AssistantMount.updateBusyState();
      }
      // Restoring the full drawer takes the space back from the Inspector.
      if (!panel.hidden) window.__agentroot?.closeInspector?.();
      if (focus === "restore") {
        const heading = panel.querySelector("#assistant-heading");
        if (heading) {
          heading.tabIndex = -1;
          heading.focus();
        }
      }
    }
  }

  /**
   * Watch the runtime's send button and message list, and reflect a running
   * turn in the header's Working… indicator and the minimized status pill.
   */
  static wireWorkingIndicator() {
    if (AssistantMount.workingObserver) return;
    const send = document.querySelector("#ns-send");
    const msgs = document.querySelector("#ns-msgs");
    if (msgs) AssistantMount.enhanceRichBlocks(msgs);
    const inputBar = document.querySelector("#agent-app .ns-inputbar");
    if (!send && !msgs) return;
    const observer = new MutationObserver(() => AssistantMount.scheduleBusyState());
    if (send) {
      observer.observe(send, { attributes: true, attributeFilter: ["disabled", "class"] });
      AssistantMount.wireSendCooldown(send);
    }
    if (msgs) observer.observe(msgs, { childList: true, subtree: true });
    if (inputBar) {
      observer.observe(inputBar, { attributes: true, attributeFilter: ["data-turn-active"] });
    }
    AssistantMount.workingObserver = observer;
    AssistantMount.updateBusyState();
  }

  /**
   * Immediately mute the runtime's Send/Update button for 3.5 seconds the
   * instant a message is sent (0ms lag, blocks rapid double-clicks and
   * double-Enter before the runtime even finishes toggling Update). Clears
   * immediately if the turn finishes before the cooldown expires.
   */
  static wireSendCooldown(send) {
    if (!send || send.dataset.cooldownWired === "true") return;
    send.dataset.cooldownWired = "true";

    const COOLDOWN_MS = 3500;
    let timer = 0;
    let cooldownUntil = 0;
    let wasSteering = send.classList.contains("ns-send-steering");

    const isCoolingDown = () => Date.now() < cooldownUntil;

    const clearCooldown = () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      cooldownUntil = 0;
      delete send.dataset.cooldown;
      send.removeAttribute("aria-disabled");
    };

    const startCooldown = () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      cooldownUntil = Date.now() + COOLDOWN_MS;
      send.dataset.cooldown = "true";
      send.setAttribute("aria-disabled", "true");
      timer = window.setTimeout(() => {
        timer = 0;
        cooldownUntil = 0;
        delete send.dataset.cooldown;
        send.removeAttribute("aria-disabled");
      }, COOLDOWN_MS);
    };

    const hasDraftText = () => {
      const input = document.querySelector("#agent-app textarea");
      return input instanceof HTMLTextAreaElement && input.value.trim().length > 0;
    };

    const classObserver = new MutationObserver(() => {
      const isSteering = send.classList.contains("ns-send-steering");
      if (isSteering && !wasSteering && !isCoolingDown()) {
        startCooldown();
      } else if (!isSteering && wasSteering) {
        clearCooldown();
      }
      wasSteering = isSteering;
    });
    classObserver.observe(send, { attributes: true, attributeFilter: ["class"] });

    send.addEventListener(
      "click",
      (event) => {
        if (isCoolingDown()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        if (hasDraftText()) {
          startCooldown();
        }
      },
      true
    );

    const agentApp = document.getElementById("agent-app");
    if (agentApp) {
      agentApp.addEventListener(
        "keydown",
        (event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.isComposing &&
            event.target instanceof HTMLTextAreaElement
          ) {
            if (isCoolingDown()) {
              event.preventDefault();
              event.stopImmediatePropagation();
              return;
            }
            if (event.target.value.trim().length > 0) {
              startCooldown();
            }
          }
        },
        true
      );
    }
  }

  /**
   * Coalesce runtime mutations into one paint-time state read.
   */
  static scheduleBusyState() {
    if (AssistantMount.busyFrame) return;
    AssistantMount.busyFrame = requestAnimationFrame(() => {
      AssistantMount.busyFrame = 0;
      AssistantMount.updateBusyState();
    });
  }

  /**
   * A turn is active when the send button is disabled or switched to Update,
   * when the input bar carries the runtime's turn flag, or when the chat holds
   * its transient turn-status line.
   */
  static updateBusyState() {
    const send = document.querySelector("#ns-send");
    const msgs = document.querySelector("#ns-msgs");
    if (msgs) AssistantMount.enhanceRichBlocks(msgs);
    const inputBar = document.querySelector("#agent-app .ns-inputbar");
    const status = document.querySelector("#assistant-status");
    const busy = Boolean(
      (send && (send.disabled || send.classList.contains("ns-send-steering")))
        || inputBar?.dataset.turnActive === "true"
        || msgs?.querySelector(".ns-turn-status"),
    );
    const working = document.querySelector("#assistant-working");
    if (working) working.hidden = !busy;
    const panel = document.querySelector("#assistant");
    if (panel) panel.dataset.busy = busy ? "true" : "false";
    // A turn that finishes while the drawer is folded into its bar leaves an
    // unread reply. Flag it so the bar can show a reply indicator until the
    // visitor restores the drawer or starts another turn.
    const finished = AssistantMount.wasBusy && !busy;
    if (panel && finished && panel.dataset.minimized === "true") {
      panel.dataset.hasReply = "true";
    } else if (panel && !AssistantMount.wasBusy && busy) {
      delete panel.dataset.hasReply;
    }
    AssistantMount.wasBusy = busy;
    const mini = document.querySelector("#assistant-mini-status");
    if (mini) {
      // The minimized bar has room for one short word. Keep the full status
      // sentence in the tooltip instead of truncating it inside the pill.
      const statusText = status?.textContent.trim() || "Ready";
      const hasReply = panel?.dataset.hasReply === "true";
      // Prefer the reply label over the generic connection status once a turn
      // finishes behind the minimized bar.
      mini.textContent = busy ? "Working…" : hasReply ? "Ready — reply" : "Ready";
      mini.title = busy
        ? "The assistant is working."
        : hasReply
          ? "A reply is ready. Restore the assistant to read it."
          : statusText;
    }
  }

  /**
   * Wire the launcher, the close button and Escape to setDrawerOpen.
   */
  static wireAssistantToggle() {
    const toggle = document.querySelector("#assistant-toggle");
    const panel = document.querySelector("#assistant");
    if (!toggle || !panel) return;
    AssistantMount.setDrawerOpen(!panel.hidden, { focus: "none" });
    const close = panel.querySelector("#assistant-close");

    toggle.addEventListener("click", () => {
      AssistantMount.setDrawerOpen(panel.hidden);
    });
    close?.addEventListener("click", () => AssistantMount.setDrawerOpen(false));
    // The Inspector owns the free column, so fold the drawer into its bar. The
    // React workbench announces "agentroot:inspector-opened" and the legacy
    // shell announces "agentroot:inspector-open"; answer both.
    const foldForInspector = () => {
      const current = document.querySelector("#assistant");
      if (!current || current.hidden || current.dataset.minimized === "true") return;
      AssistantMount.setMinimized(true, { focus: "none" });
    };
    window.addEventListener("agentroot:inspector-open", foldForInspector);
    window.addEventListener("agentroot:inspector-opened", foldForInspector);
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !panel.hidden) {
        AssistantMount.setDrawerOpen(false);
      }
    });
  }

  /**
   * The drawer header's one action row. Created once so every header control
   * can add itself without duplicating the row. The close button always sits
   * last, at the far right edge.
   *
   * :param head: The `.assistant-head` element.
   * :return: The `.assistant-head-actions` element.
   */
  static headActions(head) {
    const existing = head.querySelector(".assistant-head-actions");
    if (existing) return existing;
    const actions = document.createElement("div");
    actions.className = "assistant-head-actions";
    const close = head.querySelector("#assistant-close");
    if (close) actions.append(close);
    head.append(actions);
    return actions;
  }

  /**
   * Build the compact header controls: a three-way view switcher, the
   * loopback-only Local shortcut and the close button. This is the only header
   * control surface; the old text buttons and their duplicate settings bar are
   * gone, so the drawer has one crisp row.
   */
  static wireViewActions() {
    const head = document.querySelector(".assistant-head");
    if (!head) return;
    const actions = AssistantMount.headActions(head);

    if (!actions.querySelector(".assistant-head-views")) {
      const group = document.createElement("div");
      group.className = "assistant-head-views";
      group.style.display = "flex";
      group.style.alignItems = "center";
      group.style.gap = "var(--space-2)";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "Assistant views");
      const views = [
        { id: "assistant-chat-btn", view: "chat", label: "Chat", title: "Show the chat" },
        {
          id: "assistant-settings-btn",
          view: "settings",
          label: "AI model settings",
          title: "AI model settings",
        },
        {
          id: "assistant-agents-btn",
          view: "agents",
          label: "Agents and execution trace",
          title: "Agents and execution trace",
        },
      ];
      for (const spec of views) {
        const button = document.createElement("button");
        button.id = spec.id;
        button.type = "button";
        button.className = "icon-btn assistant-head-btn";
        button.dataset.assistantView = spec.view;
        button.title = spec.title;
        button.setAttribute("aria-label", spec.label);
        button.setAttribute("aria-pressed", "false");
        button.append(AssistantMount.icon(spec.view));
        button.addEventListener("click", () => {
          const current = AssistantMount.currentView();
          AssistantMount.setView(current === spec.view ? "chat" : spec.view);
        });
        group.append(button);
      }
      actions.insertBefore(group, actions.firstChild);
    }

    const headText = head.querySelector(".assistant-head-text");
    if (headText && !head.querySelector("#assistant-working")) {
      const working = document.createElement("span");
      working.id = "assistant-working";
      working.className = "assistant-working";
      working.hidden = true;
      working.setAttribute("role", "status");
      working.setAttribute("aria-live", "polite");
      working.textContent = "Working…";
      headText.append(working);

      const mini = document.createElement("span");
      mini.id = "assistant-mini-status";
      mini.className = "assistant-mini-status";
      mini.textContent = "Ready";
      head.parentElement?.insertBefore(mini, head.nextSibling);
    }

    if (!actions.querySelector("#assistant-restore")) {
      const restore = document.createElement("button");
      restore.id = "assistant-restore";
      restore.type = "button";
      restore.className = "assistant-quick assistant-restore";
      restore.textContent = "Restore";
      restore.title = "Restore assistant";
      restore.setAttribute("aria-label", "Restore assistant");
      restore.addEventListener("click", () => {
        AssistantMount.setMinimized(false, { focus: "restore" });
      });
      actions.insertBefore(restore, actions.querySelector("#assistant-close"));
    }

    if (!actions.querySelector("#assistant-minimize")) {
      const minimize = document.createElement("button");
      minimize.id = "assistant-minimize";
      minimize.type = "button";
      minimize.className = "icon-btn assistant-head-btn assistant-minimize";
      minimize.title = "Minimize assistant";
      minimize.setAttribute("aria-label", "Minimize assistant");
      minimize.append(AssistantMount.icon("minimize"));
      minimize.addEventListener("click", (event) => {
        const panel = document.querySelector("#assistant");
        // detail === 0 means the click came from Enter/Space, not a pointer.
        const viaKeyboard = event.detail === 0;
        AssistantMount.setMinimized(panel?.dataset.minimized !== "true", {
          focus: viaKeyboard ? "auto" : "none",
        });
      });
      actions.insertBefore(minimize, actions.querySelector("#assistant-close"));
    }

    const close = actions.querySelector("#assistant-close");
    if (close) actions.append(close);
    AssistantMount.setView(AssistantMount.currentView());
  }

  /**
   * Draw one of the header's line icons with SVG nodes, so the page never needs
   * an HTML string for its controls.
   *
   * :param kind: "chat", "settings", "agents" or "minimize".
   * :return: An aria-hidden SVG element.
   */
  static icon(kind) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "18");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const paths = {
      chat: ["M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H9l-5 4V5.5Z"],
      settings: [
        "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
        "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
      ],
      agents: [
        "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
        "M2.5 20a6.5 6.5 0 0 1 13 0",
        "M16 4.5a3 3 0 0 1 0 6",
        "M17.5 14.2A5 5 0 0 1 21.5 20",
      ],
      minimize: ["M5 12h14"],
    };
    for (const d of paths[kind] || []) {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }

  /**
   * Read the drawer's view from its data attribute, falling back to chat.
   *
   * :return: "chat", "settings" or "agents".
   */
  static currentView() {
    const panel = document.querySelector("#assistant");
    const view = panel?.dataset.assistantView;
    return view === "settings" || view === "agents" ? view : "chat";
  }

  /**
   * Show exactly one drawer view and keep the runtime's header, settings bar
   * and agents rail out of the way in the other two. The settings disclosure
   * opens only in the settings view, so there is one settings surface, not a
   * permanent bar plus a duplicate button.
   *
   * :param view: "chat", "settings" or "agents".
   */
  static setView(view) {
    const panel = document.querySelector("#assistant");
    if (!panel) return;
    const next = view === "settings" || view === "agents" ? view : "chat";
    panel.dataset.assistantView = next;

    for (const button of panel.querySelectorAll("[data-assistant-view]")) {
      button.setAttribute(
        "aria-pressed",
        button.dataset.assistantView === next ? "true" : "false",
      );
    }

    const header = panel.querySelector('[data-ns-slot="header"]');
    const settings = panel.querySelector('[data-ns-slot="settings"]');
    const panels = panel.querySelector(".assistant-panels");
    const chat = panel.querySelector('[data-ns-slot="chat"]');
    const agents = panel.querySelector('[data-ns-slot="agents"]');
    if (header) header.hidden = next !== "agents";
    if (settings) settings.hidden = next !== "settings";
    if (panels) {
      // The stylesheet gives this element display:grid, which outranks the
      // [hidden] UA rule, so hide it inline and clear the inline value to show.
      panels.style.display = next === "settings" ? "none" : "";
      panels.style.gridTemplateRows = "minmax(0, 1fr)";
    }
    if (chat) chat.hidden = next !== "chat";
    if (agents) agents.hidden = next !== "agents";

    if (settings) {
      // Open the AI model settings disclosure itself, but leave the nested
      // "Advanced settings" form closed so the view opens on the key field.
      for (const disclosure of settings.querySelectorAll("details")) {
        disclosure.open = next === "settings" && disclosure.classList.contains("ns-settings");
      }
      const body = settings.querySelector(".ns-settings-body");
      if (body) {
        body.style.maxHeight = next === "settings" ? "none" : "";
        body.style.overflowY = next === "settings" ? "visible" : "";
      }
    }

    const app = panel.querySelector("#agent-app");
    if (app) app.scrollTop = 0;
  }

  /**
   * Fold every settings disclosure before a reload, so the next boot opens on
   * the chat instead of a wall of form fields. The runtime opens the form
   * whenever no key is saved; this page keeps it inside the settings view.
   */
  static collapseSettings() {
    const slot = document.querySelector('[data-ns-slot="settings"]');
    if (!slot) return;
    for (const details of slot.querySelectorAll("details")) details.open = false;
  }

  /**
   * Replace the runtime's general first chat message with GREETING.
   *
   * :param text: The first message to show. Defaults to GREETING.
   */
  static greet(text = AssistantMount.GREETING) {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = text;
  }

  /**
   * Ask the visitor to confirm an irreversible action. This page's own actions get
   * the page's dialog; anything else, such as a partner's action, gets the runtime's.
   *
   * :param items: Actions waiting for confirmation.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason when its check refuses, or when a chat form
   *   bundles this page's dialog action with others.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(
            `Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`,
          );
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner.
   *
   * :param info: What the card shows.
   * :return: "allow", "always" or "decline".
   */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title and focus it while it waits.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out the dialog's words, details and exact call for one action.
   *
   * :param item: An action waiting for confirmation.
   * :return: The title, sentence, buttons, details, exact call and any refusal.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Return the readable details for an irreversible action, or {refusal} when the
   * site's own read-only check rejects the call.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {}.
   */
  static reviewDetails(action, args) {
    return previewIrreversible(action, args);
  }

  /**
   * Open the confirmation dialog with a question, a sentence, the details, the exact
   * call and two buttons named after what they do.
   *
   * :param content: What the dialog says, from dialogContent().
   * @param resolve Receives true on confirm, false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);

    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);

    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      exact.open = true;
    }

    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className = "assistant-confirm";
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.type = "button";
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    const actions = document.createElement("div");
    actions.className = "assistant-review-actions";
    actions.append(declineButton, confirmButton);
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, actions);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * @param resolve Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Add Copy and Expand controls to rendered code blocks and Markdown tables
   * inside the narrow chat drawer so visitors can copy snippets or inspect wide
   * tables in a clean modal without modifying Cognizant's runtime.
   *
   * :param msgs: The #ns-msgs container element.
   */
  static enhanceRichBlocks(msgs) {
    for (const pre of msgs.querySelectorAll(".ns-rich pre:not([data-ar-enhanced])")) {
      pre.dataset.arEnhanced = "1";
      const parent = pre.parentNode;
      if (!parent) continue;
      const box = document.createElement("div");
      box.className = "ar-chat-block ar-chat-code";
      const bar = AssistantMount.createBlockBar("Code", {
        getCopyText: () => pre.textContent || "",
        onExpand: () =>
          AssistantMount.openExpandDialog({
            title: "Code snippet",
            text: pre.textContent || "",
          }),
      });
      parent.insertBefore(box, pre);
      box.append(bar, pre);
    }

    for (const wrap of msgs.querySelectorAll(".ns-rich .ns-table-scroll:not([data-ar-enhanced])")) {
      const table = wrap.querySelector("table");
      if (!table) continue;
      wrap.dataset.arEnhanced = "1";
      const parent = wrap.parentNode;
      if (!parent) continue;
      const box = document.createElement("div");
      box.className = "ar-chat-block ar-chat-table";
      const bar = AssistantMount.createBlockBar("Table", {
        getCopyText: () => AssistantMount.tableToTsv(table),
        onExpand: () =>
          AssistantMount.openExpandDialog({
            title: "Expanded table",
            text: AssistantMount.tableToTsv(table),
            tableEl: table,
          }),
      });
      parent.insertBefore(box, wrap);
      box.append(bar, wrap);
    }
  }

  /**
   * Build the compact top bar (label + Copy + Expand) for a chat code or table block.
   */
  static createBlockBar(label, { getCopyText, onExpand }) {
    const bar = document.createElement("div");
    bar.className = "ar-chat-block-bar";

    const tag = document.createElement("span");
    tag.className = "ar-chat-block-label";
    tag.textContent = label;

    const actions = document.createElement("div");
    actions.className = "ar-chat-block-actions";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "ar-chat-block-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      const ok = await AssistantMount.copyPlainText(getCopyText());
      copyBtn.textContent = ok ? "Copied" : "Copy failed";
      window.setTimeout(() => {
        copyBtn.textContent = "Copy";
      }, 1500);
    });

    const expandBtn = document.createElement("button");
    expandBtn.type = "button";
    expandBtn.className = "ar-chat-block-btn";
    expandBtn.textContent = "Expand";
    expandBtn.addEventListener("click", onExpand);

    actions.append(copyBtn, expandBtn);
    bar.append(tag, actions);
    return bar;
  }

  /**
   * Convert an HTML table into clean tab-separated plain text for clipboard copy.
   */
  static tableToTsv(table) {
    const lines = [];
    for (const row of table.querySelectorAll("tr")) {
      const cells = Array.from(row.querySelectorAll("th, td")).map((cell) =>
        (cell.textContent || "").replace(/\s+/g, " ").trim(),
      );
      if (cells.length) lines.push(cells.join("\t"));
    }
    return lines.join("\n");
  }

  /**
   * Copy plain text to the clipboard safely.
   */
  static async copyPlainText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below when clipboard API is blocked.
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  /**
   * Open a clean modal showing a full-width table or code block with Copy and Close.
   */
  static openExpandDialog({ title, text, tableEl = null }) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-expand";
    dialog.setAttribute("aria-label", title);

    const head = document.createElement("div");
    head.className = "assistant-expand-head";

    const heading = document.createElement("h2");
    heading.textContent = title;

    const controls = document.createElement("div");
    controls.className = "assistant-expand-controls";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "assistant-decline";
    copyBtn.textContent = tableEl ? "Copy table" : "Copy code";
    copyBtn.addEventListener("click", async () => {
      const ok = await AssistantMount.copyPlainText(text);
      copyBtn.textContent = ok ? "Copied" : "Copy failed";
      window.setTimeout(() => {
        copyBtn.textContent = tableEl ? "Copy table" : "Copy code";
      }, 1500);
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "assistant-confirm";
    closeBtn.textContent = "Close";
    closeBtn.addEventListener("click", () => dialog.close());

    controls.append(copyBtn, closeBtn);
    head.append(heading, controls);

    const body = document.createElement("div");
    body.className = "assistant-expand-body";
    if (tableEl) {
      const tableClone = tableEl.cloneNode(true);
      body.append(tableClone);
    } else {
      const pre = document.createElement("pre");
      pre.textContent = text;
      body.append(pre);
    }

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      AssistantMount.keepFocusInChat();
    });

    dialog.append(head, body);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Put focus back in the chat input when a dialog or consent card left it on the body.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
