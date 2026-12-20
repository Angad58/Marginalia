/**
 * Central Marginalia Motion & Animation Engine
 * ---------------------------------------------------------------------------
 * Single source of truth for all UI motion budgets, loaded-state gating,
 * reduced-motion compliance, velocity tilt math, and zero-lag scroll settle.
 *
 * Core Engineering Rules:
 * 1. NEVER animate an element that is already loaded (no replay shimmer / gray flash).
 * 2. NEVER trigger React state churn on every scroll frame.
 * 3. Only animate GPU-composited properties (`transform`, `opacity`).
 * 4. Respect `prefers-reduced-motion: reduce` automatically.
 */

export const MOTION_TIMING = {
  /** Tactile squash & popovers */
  fastMs: 130,
  /** Origin-aware menus & tab pill glide */
  uiMs: 175,
  /** Skeleton handoff crossfade (only on first load of a focused page) */
  handoffMs: 180,
  /** Hold-to-confirm threshold (library multi-select / desk clear-all) */
  holdConfirmMs: 460,
  /** Scroll settle window before mounting newly entered virtualized pages */
  scrollSettleMs: 150,
} as const;

/**
 * Tracks page IDs that have already completed initial render so scrolling back
 * to a previously viewed page NEVER replays Skeleton Handoff or flashes gray.
 */
const loadedPageIds = new Set<string>();
const MAX_TRACKED_LOADED_PAGES = 400;

export function markPageHydrated(pageKey: string): void {
  if (loadedPageIds.size >= MAX_TRACKED_LOADED_PAGES) {
    const oldest = loadedPageIds.values().next().value;
    if (oldest) loadedPageIds.delete(oldest);
  }
  loadedPageIds.add(pageKey);
}

export function isPageHydrated(pageKey: string): boolean {
  return loadedPageIds.has(pageKey);
}

export function clearHydratedPagesForDoc(docPrefix: string): void {
  for (const key of Array.from(loadedPageIds)) {
    if (key.startsWith(docPrefix)) {
      loadedPageIds.delete(key);
    }
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Clamped velocity tilt calculator for dragged cards/pages.
 * Returns 0 when motion is reduced or horizontal drag speed is negligible.
 */
export function computeVelocityTilt(deltaX: number, maxDegrees = 2.6): number {
  if (prefersReducedMotion()) return 0;
  if (Math.abs(deltaX) < 1.5) return 0;
  return Math.max(-maxDegrees, Math.min(maxDegrees, deltaX * 0.14));
}

/**
 * Lightweight, allocation-free scroll-settle gate.
 * Calls `onSettled()` ONLY once scrolling stops for `delayMs` — never spams
 * React state updates while the user is actively wheeling or panning.
 */
export class ScrollSettleGate {
  private timer: number | null = null;
  private active = false;

  notifyMotion(speedPxPerMs: number, onEnterFast?: () => void, onSettled?: () => void): void {
    if (speedPxPerMs > 0.9) {
      if (!this.active) {
        this.active = true;
        onEnterFast?.();
      }
      if (this.timer !== null) {
        window.clearTimeout(this.timer);
      }
      this.timer = window.setTimeout(() => {
        this.timer = null;
        this.active = false;
        onSettled?.();
      }, MOTION_TIMING.scrollSettleMs);
    }
  }

  isFast(): boolean {
    return this.active;
  }

  dispose(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.active = false;
  }
}
