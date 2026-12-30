/**
 * Pure vertical pan-lock filters for touch/pen panning and wheel/trackpad scrolling.
 *
 * When verticalLock is enabled, small accidental horizontal wobble during vertical
 * reading is suppressed while intentional strong horizontal gestures pass through
 * cleanly so the user can always peek at margin stickies without feeling trapped.
 */

export interface PanDelta {
  dx: number;
  dy: number;
}

/** Minimum horizontal delta (px) below which wobble is always suppressed when locked. */
export const PAN_LOCK_SUPPRESS_MIN_PX = 28;

/** Horizontal-to-vertical ratio below which wobble is suppressed when locked. */
export const PAN_LOCK_SUPPRESS_RATIO = 1.6;

/** Minimum horizontal delta (px) above which intentional horizontal gestures pass through. */
export const PAN_LOCK_PASSTHROUGH_MIN_PX = 42;

/** Horizontal-to-vertical ratio above which intentional horizontal gestures pass through. */
export const PAN_LOCK_PASSTHROUGH_RATIO = 2.4;

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function toFinite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/**
 * Filter a pan gesture delta `{ dx, dy }` according to `verticalLock`.
 *
 * - `verticalLock === false`: returns `{ dx, dy }` unchanged.
 * - `verticalLock === true`:
 *   - Suppresses accidental horizontal wobble when
 *     `Math.abs(dx) <= Math.max(28, Math.abs(dy) * 1.6)` (`dx -> 0`).
 *   - Passes intentional strong horizontal gestures through cleanly when
 *     `Math.abs(dx) >= Math.max(42, Math.abs(dy) * 2.4)`.
 *   - Smoothly ramps `dx` between the suppress and passthrough thresholds to avoid
 *     a jarring horizontal snap when transitioning into an intentional sideways drag.
 */
export function filterPanDelta(dx: number, dy: number, verticalLock: boolean): PanDelta {
  const safeDx = toFinite(dx);
  const safeDy = toFinite(dy);

  if (!verticalLock) {
    return {
      dx: normalizeZero(safeDx),
      dy: normalizeZero(safeDy),
    };
  }

  const absDx = Math.abs(safeDx);
  const absDy = Math.abs(safeDy);

  const suppressThreshold = Math.max(PAN_LOCK_SUPPRESS_MIN_PX, absDy * PAN_LOCK_SUPPRESS_RATIO);
  if (absDx <= suppressThreshold) {
    return {
      dx: 0,
      dy: normalizeZero(safeDy),
    };
  }

  const passthroughThreshold = Math.max(
    PAN_LOCK_PASSTHROUGH_MIN_PX,
    absDy * PAN_LOCK_PASSTHROUGH_RATIO,
  );
  if (absDx >= passthroughThreshold) {
    return {
      dx: normalizeZero(safeDx),
      dy: normalizeZero(safeDy),
    };
  }

  // Smooth linear ramp across [suppressThreshold, passthroughThreshold]
  const span = passthroughThreshold - suppressThreshold;
  const weight = span > 0 ? (absDx - suppressThreshold) / span : 1;

  return {
    dx: normalizeZero(safeDx * weight),
    dy: normalizeZero(safeDy),
  };
}

/**
 * Convert raw `WheelEvent` deltas (`deltaX`, `deltaY`) into camera pan deltas `{ dx, dy }`,
 * preserving explicit `Shift + Wheel` horizontal scrolling while damping small trackpad
 * horizontal jitter when `verticalLock` is enabled.
 */
export function filterWheelDelta(
  deltaX: number,
  deltaY: number,
  shiftKey: boolean,
  verticalLock: boolean,
): PanDelta {
  const safeDeltaX = toFinite(deltaX);
  const safeDeltaY = toFinite(deltaY);

  if (shiftKey) {
    // Explicit horizontal scroll: support both browsers that keep Shift+Wheel in deltaY
    // and browsers/OSes that swap axes into deltaX. Never blocked by verticalLock.
    const dominantHorizontal =
      Math.abs(safeDeltaX) >= Math.abs(safeDeltaY) ? safeDeltaX : safeDeltaY;
    return {
      dx: normalizeZero(-dominantHorizontal),
      dy: 0,
    };
  }

  return filterPanDelta(-safeDeltaX, -safeDeltaY, verticalLock);
}
