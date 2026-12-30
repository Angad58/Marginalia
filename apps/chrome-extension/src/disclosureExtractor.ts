import {
  ALREADY_OPEN_OR_ACTION_RE,
  DISCLOSURE_TEXT_RE,
  FLOATING_POPOVER_SELECTOR,
} from "./capture";

export type DisclosureVariant = "omission" | "accordion" | "solution" | "details";

export interface LazyDisclosureState {
  /** Triggers that were originally collapsed BEFORE temporary expansion (so IR preserves defaultOpen: false). */
  originallyCollapsedTriggers: WeakSet<Element>;
  /** Panels discovered via DOM mutation / aria-controls right after clicking a lazy trigger. */
  pairedPanelsByTrigger: WeakMap<Element, HTMLElement>;
  /** Restore all temporarily clicked triggers back to their original DOM state (reverse order). */
  restore: () => void;
}

export interface ResolvedDisclosureParts {
  trigger: HTMLElement;
  panel: HTMLElement;
  defaultOpen: boolean;
  variant: DisclosureVariant;
  /** Extra sibling/wrapper nodes (like sticky button containers or height spacers) to mark consumed. */
  extraConsumed?: Element[];
}

export interface DisclosureHelpers {
  navChromeSelector: string;
  isStyleOrLayoutVisible: (
    el: Element,
    win: Window,
    useLayout: boolean,
    ignoreZeroRect?: boolean,
  ) => boolean;
  isAudioOrDialogControl: (el: Element) => boolean;
  isOmittedEndFooterButton: (el: Element) => boolean;
  normalizeText: (text: string) => string;
}

const REJECTED_TARGET_ROLES = new Set([
  "menu",
  "menubar",
  "listbox",
  "dialog",
  "alertdialog",
  "tooltip",
  "tabpanel",
]);

const MEDIA_SELECTOR = "img, svg, table, iframe";
const MAX_LAZY_PASSES = 3;
const MAX_LAZY_CLICKS = 35;
const MAX_LAZY_TIME_MS = 2500;
const LAZY_SETTLE_MS = 90;

export function inferDisclosureVariant(
  triggerText: string,
): "omission" | "accordion" | "solution" {
  if (/\[\s*(?:\.\.\.|…)\s*\]|omitted/i.test(triggerText)) {
    return "omission";
  }
  if (/solution|answer|proof|hint/i.test(triggerText)) {
    return "solution";
  }
  return "accordion";
}

function isValidControlledTarget(
  target: Element | null | undefined,
  trigger: Element,
  activeRoot?: HTMLElement,
): target is HTMLElement {
  if (!target || !(target instanceof HTMLElement)) return false;
  const role = (target.getAttribute("role") || "").trim().toLowerCase();
  if (REJECTED_TARGET_ROLES.has(role)) return false;
  if (target === trigger || target.contains(trigger)) return false;
  if (activeRoot && !activeRoot.contains(target)) return false;
  return true;
}

export function resolveControlledTargetElement(
  trigger: Element,
  doc: Document,
  activeRoot?: HTMLElement,
): HTMLElement | null {
  // a. aria-controls (space-separated IDs)
  const ariaControls = trigger.getAttribute("aria-controls");
  if (ariaControls) {
    const ids = ariaControls.trim().split(/\s+/).filter(Boolean);
    for (const id of ids) {
      const target = doc.getElementById(id);
      if (isValidControlledTarget(target, trigger, activeRoot)) {
        return target;
      }
    }
  }

  // b. data-bs-target / data-target
  const rawTarget = (
    trigger.getAttribute("data-bs-target") ||
    trigger.getAttribute("data-target") ||
    ""
  ).trim();
  if (rawTarget) {
    let candidate: Element | null = null;
    if (rawTarget.startsWith("#") && rawTarget.length > 1) {
      candidate = doc.getElementById(rawTarget.slice(1));
    } else {
      try {
        candidate = (activeRoot ?? doc).querySelector(rawTarget);
      } catch {
        candidate = null;
      }
    }
    if (isValidControlledTarget(candidate, trigger, activeRoot)) {
      return candidate;
    }
  }

  // c. <a href="#..."> with role="button", aria-expanded, or data-bs-toggle="collapse"
  if (trigger.tagName === "A") {
    const href = (trigger.getAttribute("href") || "").trim();
    if (
      href.startsWith("#") &&
      href.length > 1 &&
      (trigger.getAttribute("role") === "button" ||
        trigger.hasAttribute("aria-expanded") ||
        trigger.getAttribute("data-bs-toggle") === "collapse")
    ) {
      const candidate = doc.getElementById(href.slice(1));
      if (isValidControlledTarget(candidate, trigger, activeRoot)) {
        return candidate;
      }
    }
  }

  return null;
}

export function isEligibleDisclosureTrigger(
  el: HTMLElement,
  helpers: DisclosureHelpers,
): boolean {
  const haspopup = el.getAttribute("aria-haspopup");
  if (haspopup !== null && haspopup !== "false") return false;
  if (el.closest("[aria-haspopup]:not([aria-haspopup='false'])")) return false;
  if (el.closest("[role='tablist'], [role='menu'], [role='menubar'], [role='toolbar']")) {
    return false;
  }
  if (el.closest(helpers.navChromeSelector) || el.closest(FLOATING_POPOVER_SELECTOR)) {
    return false;
  }
  if (helpers.isAudioOrDialogControl(el) || helpers.isOmittedEndFooterButton(el)) {
    return false;
  }

  const hasExpanded = el.hasAttribute("aria-expanded");
  const dataState = el.getAttribute("data-state");
  const isBsCollapse = el.getAttribute("data-bs-toggle") === "collapse";

  if (el.tagName === "A") {
    const href = (el.getAttribute("href") || "").trim();
    const isAnchorButton = el.getAttribute("role") === "button" && href.startsWith("#");
    if (!hasExpanded && !isBsCollapse && !isAnchorButton) {
      return false;
    }
  }

  if (hasExpanded || dataState === "open" || dataState === "closed" || isBsCollapse) {
    return true;
  }

  if (el.tagName === "BUTTON" || el.getAttribute("role") === "button") {
    const text = helpers.normalizeText(el.textContent || "").trim();
    if (
      text.length >= 1 &&
      text.length <= 120 &&
      DISCLOSURE_TEXT_RE.test(text) &&
      !ALREADY_OPEN_OR_ACTION_RE.test(text)
    ) {
      return true;
    }
  }

  return false;
}

function hasPopulatedContent(el: Element): boolean {
  if ((el.textContent || "").trim().length > 0) return true;
  return Boolean(el.querySelector(MEDIA_SELECTOR));
}

function isSpacerElement(el: Element): boolean {
  if ((el.textContent || "").trim().length > 0) return false;
  return !el.querySelector(MEDIA_SELECTOR);
}

function isTriggerPanelClosed(trigger: HTMLElement, panel: HTMLElement): boolean {
  if (trigger.getAttribute("aria-expanded") === "false") return true;
  if (trigger.getAttribute("data-state") === "closed") return true;
  if (panel.getAttribute("data-collapsible") === "closed") return true;
  if (panel.getAttribute("data-state") === "closed") return true;
  if (panel.hasAttribute("hidden")) return true;
  if (panel.style.display === "none") return true;
  if (
    trigger.getAttribute("data-bs-toggle") === "collapse" &&
    !panel.classList.contains("show")
  ) {
    return true;
  }
  return false;
}

function pickObserveContainer(trigger: HTMLElement, activeRoot: HTMLElement): HTMLElement {
  let cur: HTMLElement = trigger;
  for (let i = 0; i < 3; i++) {
    const parent = cur.parentElement;
    if (!parent || !activeRoot.contains(parent)) break;
    cur = parent;
    if (cur === activeRoot) break;
  }
  return cur;
}

function isInsideExpandedPanel(
  el: Element,
  expandedPanelElements: Set<Element>,
): boolean {
  for (const panel of expandedPanelElements) {
    if (panel.contains(el)) return true;
  }
  return false;
}

export async function expandLazyDisclosures(
  activeRoot: HTMLElement,
  win: Window,
  useLayout: boolean,
  helpers: DisclosureHelpers,
): Promise<LazyDisclosureState> {
  const doc = activeRoot.ownerDocument;
  const clicked = new Set<Element>();
  const restoreActions: Array<() => void> = [];
  const originallyCollapsedTriggers = new WeakSet<Element>();
  const pairedPanelsByTrigger = new WeakMap<Element, HTMLElement>();
  const expandedPanelElements = new Set<Element>();
  const startTime = Date.now();
  let totalClicks = 0;

  const candidateSelector =
    "[aria-expanded='false'], [data-state='closed'], [data-bs-toggle='collapse'], button, [role='button']";

  for (let pass = 0; pass < MAX_LAZY_PASSES; pass++) {
    if (totalClicks >= MAX_LAZY_CLICKS || Date.now() - startTime >= MAX_LAZY_TIME_MS) {
      break;
    }

    const candidates = Array.from(activeRoot.querySelectorAll(candidateSelector));
    const passClicked: Array<{
      trigger: HTMLElement;
      observeContainer: HTMLElement;
      beforeSnapshot: Set<Element>;
    }> = [];

    for (const raw of candidates) {
      if (totalClicks >= MAX_LAZY_CLICKS || Date.now() - startTime >= MAX_LAZY_TIME_MS) {
        break;
      }
      if (!(raw instanceof HTMLElement)) continue;
      if (clicked.has(raw)) continue;
      if (!isEligibleDisclosureTrigger(raw, helpers)) continue;

      const insideExpanded = pass > 0 && isInsideExpandedPanel(raw, expandedPanelElements);
      if (!helpers.isStyleOrLayoutVisible(raw, win, useLayout, insideExpanded)) continue;

      // Skip already-open triggers
      const ariaExp = raw.getAttribute("aria-expanded");
      const dataState = raw.getAttribute("data-state");
      const isBsCollapse = raw.getAttribute("data-bs-toggle") === "collapse";
      const controlled = resolveControlledTargetElement(raw, doc, activeRoot);

      if (ariaExp === "true" || dataState === "open") continue;
      if (isBsCollapse && controlled && controlled.classList.contains("show")) continue;

      // Check if it already has a populated panel in DOM
      const lensWrapper = raw.closest("[data-lens-collapsible]");
      if (lensWrapper) {
        const existingPanel = lensWrapper.querySelector("[data-collapsible]");
        if (existingPanel && (existingPanel.textContent || "").trim().length > 0) {
          continue;
        }
      }

      if (controlled && (controlled.textContent || "").trim().length > 0) {
        continue;
      }

      const hasExplicitTargetAttr =
        raw.hasAttribute("aria-controls") ||
        raw.hasAttribute("data-bs-target") ||
        raw.hasAttribute("data-target");
      if (!hasExplicitTargetAttr) {
        const sibling = raw.nextElementSibling;
        if (
          sibling &&
          !sibling.matches("button, [role='button']") &&
          (sibling.textContent || "").trim().length > 0
        ) {
          continue;
        }
      }

      const isCollapsed =
        ariaExp === "false" ||
        dataState === "closed" ||
        (isBsCollapse && (!controlled || !controlled.classList.contains("show"))) ||
        (!ariaExp && !dataState && !isBsCollapse);

      if (!isCollapsed) continue;

      clicked.add(raw);
      originallyCollapsedTriggers.add(raw);

      const observeContainer = pickObserveContainer(raw, activeRoot);
      const beforeSnapshot = new Set<Element>(observeContainer.querySelectorAll("*"));

      try {
        raw.click();
        totalClicks += 1;
        passClicked.push({ trigger: raw, observeContainer, beforeSnapshot });
        restoreActions.push(() => {
          try {
            raw.click();
          } catch {
            // ignore restore click errors
          }
        });
      } catch {
        // ignore click errors
      }
    }

    if (passClicked.length === 0) break;

    await new Promise<void>((resolve) => {
      win.setTimeout(resolve, LAZY_SETTLE_MS);
    });

    for (const item of passClicked) {
      const target = resolveControlledTargetElement(item.trigger, doc, activeRoot);
      if (target && hasPopulatedContent(target)) {
        pairedPanelsByTrigger.set(item.trigger, target);
        expandedPanelElements.add(target);
        continue;
      }

      // Fallback: find topmost newly inserted element inside observeContainer
      const afterElements = Array.from(item.observeContainer.querySelectorAll("*"));
      const newlyInserted = new Set<Element>();
      for (const el of afterElements) {
        if (!item.beforeSnapshot.has(el)) {
          newlyInserted.add(el);
        }
      }

      let foundPanel: HTMLElement | null = null;
      for (const el of newlyInserted) {
        if (!(el instanceof HTMLElement)) continue;
        if (el === item.trigger || el.contains(item.trigger) || item.trigger.contains(el)) {
          continue;
        }
        if (!hasPopulatedContent(el)) continue;

        // Prefer topmost newly inserted element (no parent in newlyInserted)
        let hasNewAncestor = false;
        let p = el.parentElement;
        while (p && p !== item.observeContainer) {
          if (newlyInserted.has(p)) {
            hasNewAncestor = true;
            break;
          }
          p = p.parentElement;
        }
        if (!hasNewAncestor) {
          foundPanel = el;
          break;
        }
      }

      if (foundPanel) {
        pairedPanelsByTrigger.set(item.trigger, foundPanel);
        expandedPanelElements.add(foundPanel);
      }
    }
  }

  return {
    originallyCollapsedTriggers,
    pairedPanelsByTrigger,
    restore: () => {
      for (let i = restoreActions.length - 1; i >= 0; i--) {
        restoreActions[i]!();
      }
    },
  };
}

function isAllowedSiblingNoise(child: Element, helpers: DisclosureHelpers): boolean {
  if (isSpacerElement(child)) return true;
  if (helpers.isOmittedEndFooterButton(child)) return true;
  if (helpers.isAudioOrDialogControl(child)) return true;
  return false;
}

function isTightDisclosureWrapper(
  container: Element,
  trigger: HTMLElement,
  panel: HTMLElement,
  helpers: DisclosureHelpers,
): boolean {
  let current: Element = container;
  // Walk down single-meaningful-child wrappers until we reach the fork node
  for (let depth = 0; depth < 8; depth++) {
    const children = Array.from(current.children);
    let triggerBranch: Element | null = null;
    let panelBranch: Element | null = null;

    for (const child of children) {
      const hasTrigger = child === trigger || child.contains(trigger);
      const hasPanel = child === panel || child.contains(panel);

      if (hasTrigger && hasPanel) {
        // Both are inside this single child; verify all other siblings are noise
        triggerBranch = child;
        panelBranch = child;
      } else if (hasTrigger) {
        triggerBranch = child;
      } else if (hasPanel) {
        panelBranch = child;
      } else if (!isAllowedSiblingNoise(child, helpers)) {
        return false;
      }
    }

    if (!triggerBranch || !panelBranch) return false;
    if (triggerBranch === panelBranch) {
      current = triggerBranch;
      continue;
    }
    return true;
  }
  return false;
}

function collectCandidateTriggers(
  container: Element,
  helpers: DisclosureHelpers,
  maxDepth = 3,
): HTMLElement[] {
  const results: HTMLElement[] = [];

  function walk(node: Element, depth: number): void {
    if (depth > maxDepth) return;
    for (const child of Array.from(node.children)) {
      if (isSpacerElement(child)) continue;
      if (child instanceof HTMLElement && isEligibleDisclosureTrigger(child, helpers)) {
        results.push(child);
        continue;
      }
      walk(child, depth + 1);
    }
  }

  walk(container, 1);
  return results;
}

export function findDisclosureInContainer(
  el: Element,
  doc: Document,
  activeRoot: HTMLElement,
  lazyState: LazyDisclosureState,
  helpers: DisclosureHelpers,
): ResolvedDisclosureParts | null {
  // Case A: [data-lens-collapsible] fast path
  if (el.hasAttribute("data-lens-collapsible")) {
    const trigger = el.querySelector<HTMLElement>("button[aria-expanded], [role='button']");
    const panel = el.querySelector<HTMLElement>("[data-collapsible]");
    if (trigger && panel && trigger !== panel) {
      const defaultOpen = lazyState.originallyCollapsedTriggers.has(trigger)
        ? false
        : panel.getAttribute("data-collapsible") === "open" ||
          trigger.getAttribute("aria-expanded") === "true";
      const triggerText = helpers.normalizeText(trigger.textContent || "").trim();
      return {
        trigger,
        panel,
        defaultOpen,
        variant: inferDisclosureVariant(triggerText),
        extraConsumed: [trigger, panel],
      };
    }
  }

  if (el === activeRoot) return null;

  const tag = el.tagName;
  if (tag !== "DIV" && tag !== "SECTION" && tag !== "LI" && tag !== "ARTICLE") {
    return null;
  }

  // Case B: Trigger + paired panel inside a tight wrapper container
  const candidates = collectCandidateTriggers(el, helpers, 3);
  for (const trigger of candidates) {
    let panel: HTMLElement | null =
      lazyState.pairedPanelsByTrigger.get(trigger) ?? null;

    if (!panel) {
      panel = resolveControlledTargetElement(trigger, doc, activeRoot);
    }

    if (
      !panel &&
      (trigger.hasAttribute("aria-expanded") ||
        trigger.hasAttribute("data-state") ||
        trigger.getAttribute("data-bs-toggle") === "collapse")
    ) {
      const attrPanel = el.querySelector<HTMLElement>("[data-collapsible], [data-state]");
      if (attrPanel && attrPanel !== trigger) {
        panel = attrPanel;
      }
    }

    if (
      !panel ||
      !el.contains(panel) ||
      panel === trigger ||
      panel.contains(trigger) ||
      trigger.contains(panel)
    ) {
      continue;
    }

    if (!isTightDisclosureWrapper(el, trigger, panel, helpers)) {
      continue;
    }

    const defaultOpen = lazyState.originallyCollapsedTriggers.has(trigger)
      ? false
      : !isTriggerPanelClosed(trigger, panel);
    const triggerText = helpers.normalizeText(trigger.textContent || "").trim();

    return {
      trigger,
      panel,
      defaultOpen,
      variant: inferDisclosureVariant(triggerText),
      extraConsumed: [trigger, panel],
    };
  }

  // Case C: Fallback generic 2-child wrapper [triggerOr1ChildBtn, panel]
  if (el.children.length === 2) {
    const first = el.children[0]!;
    const second = el.children[1]!;
    if (second instanceof HTMLElement) {
      let trigger: HTMLElement | null = null;
      if (
        first instanceof HTMLElement &&
        (first.tagName === "BUTTON" || first.getAttribute("role") === "button")
      ) {
        trigger = first;
      } else if (first.children.length === 1) {
        const inner = first.children[0]!;
        if (
          inner instanceof HTMLElement &&
          (inner.tagName === "BUTTON" || inner.getAttribute("role") === "button")
        ) {
          trigger = inner;
        }
      }

      if (trigger && isEligibleDisclosureTrigger(trigger, helpers)) {
        const defaultOpen = lazyState.originallyCollapsedTriggers.has(trigger)
          ? false
          : !isTriggerPanelClosed(trigger, second);
        const triggerText = helpers.normalizeText(trigger.textContent || "").trim();
        return {
          trigger,
          panel: second,
          defaultOpen,
          variant: inferDisclosureVariant(triggerText),
          extraConsumed: [trigger, second],
        };
      }
    }
  }

  return null;
}

export function findDirectTriggerDisclosure(
  el: Element,
  doc: Document,
  activeRoot: HTMLElement,
  lazyState: LazyDisclosureState,
  helpers: DisclosureHelpers,
): ResolvedDisclosureParts | null {
  let trigger: HTMLElement | null = null;

  if (el instanceof HTMLElement && isEligibleDisclosureTrigger(el, helpers)) {
    trigger = el;
  } else if (
    /^H[1-6]$/.test(el.tagName) ||
    el.getAttribute("role") === "heading" ||
    el.tagName === "DIV" ||
    el.tagName === "P" ||
    el.tagName === "SPAN"
  ) {
    const buttons = Array.from(
      el.querySelectorAll<HTMLElement>(
        "button, [role='button'], [aria-expanded], [data-bs-toggle='collapse']",
      ),
    ).filter((b) => isEligibleDisclosureTrigger(b, helpers));
    if (buttons.length === 1) {
      const btn = buttons[0]!;
      const btnText = helpers.normalizeText(btn.textContent || "").trim();
      const elText = helpers.normalizeText(el.textContent || "").trim();
      if (btnText.length > 0 && btnText === elText) {
        trigger = btn;
      }
    }
  }

  if (!trigger) return null;

  const panel =
    lazyState.pairedPanelsByTrigger.get(trigger) ??
    resolveControlledTargetElement(trigger, doc, activeRoot);

  if (
    !panel ||
    panel === trigger ||
    el.contains(panel) ||
    panel.contains(el) ||
    !activeRoot.contains(panel)
  ) {
    return null;
  }

  const defaultOpen = lazyState.originallyCollapsedTriggers.has(trigger)
    ? false
    : !isTriggerPanelClosed(trigger, panel);
  const triggerText = helpers.normalizeText(trigger.textContent || "").trim();

  return {
    trigger,
    panel,
    defaultOpen,
    variant: inferDisclosureVariant(triggerText),
    extraConsumed: [trigger, panel],
  };
}
