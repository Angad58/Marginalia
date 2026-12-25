import { describe, expect, it } from "vitest";
import {
  filterPanDelta,
  filterWheelDelta,
  PAN_LOCK_PASSTHROUGH_MIN_PX,
  PAN_LOCK_SUPPRESS_MIN_PX,
} from "./panLock";

describe("filterPanDelta", () => {
  it("returns dx and dy unchanged when verticalLock is false", () => {
    expect(filterPanDelta(4, 50, false)).toEqual({ dx: 4, dy: 50 });
    expect(filterPanDelta(-11, 2, false)).toEqual({ dx: -11, dy: 2 });
    expect(filterPanDelta(0, 0, false)).toEqual({ dx: 0, dy: 0 });
    expect(filterPanDelta(-35, -18, false)).toEqual({ dx: -35, dy: -18 });
  });

  it("suppresses accidental horizontal wobble during vertical scrolling when verticalLock is true", () => {
    // Small pure horizontal jitter below 12px floor
    expect(filterPanDelta(0, 0, true)).toEqual({ dx: 0, dy: 0 });
    expect(filterPanDelta(5, 0, true)).toEqual({ dx: 0, dy: 0 });
    expect(filterPanDelta(-11.5, 0, true)).toEqual({ dx: 0, dy: 0 });

    // Vertical scroll with diagonal wobble: |dy| = 100 -> suppress threshold = 68
    expect(filterPanDelta(25, 100, true)).toEqual({ dx: 0, dy: 100 });
    expect(filterPanDelta(-67.9, -100, true)).toEqual({ dx: 0, dy: -100 });

    // Verify +0 (not -0) when dx is suppressed
    const suppressed = filterPanDelta(-8, 40, true);
    expect(Object.is(suppressed.dx, 0)).toBe(true);
    expect(suppressed.dy).toBe(40);
  });

  it("permits intentional strong horizontal gestures when verticalLock is true", () => {
    // Above 18px floor with no vertical component
    expect(filterPanDelta(19, 0, true)).toEqual({ dx: 19, dy: 0 });
    expect(filterPanDelta(-42, 0, true)).toEqual({ dx: -42, dy: 0 });

    // Strong horizontal swipe with small vertical component: |dy| = 10 -> threshold = max(18, 13.5) = 18
    expect(filterPanDelta(24, 10, true)).toEqual({ dx: 24, dy: 10 });
    expect(filterPanDelta(-30, -8, true)).toEqual({ dx: -30, dy: -8 });

    // Strong sideways drag even during diagonal motion: |dy| = 50 -> threshold = max(18, 67.5) = 67.5
    expect(filterPanDelta(80, 50, true)).toEqual({ dx: 80, dy: 50 });
    expect(filterPanDelta(-95, -50, true)).toEqual({ dx: -95, dy: -50 });
  });

  it("smoothly ramps dx between suppress and passthrough thresholds", () => {
    // With dy = 0: suppress = 12, passthrough = 18, midpoint = 15 -> weight = 0.5 -> dx = 7.5
    const mid = filterPanDelta(15, 0, true);
    expect(mid.dx).toBeCloseTo(7.5, 6);
    expect(mid.dy).toBe(0);

    // Negative direction preserves sign
    const midNeg = filterPanDelta(-15, 0, true);
    expect(midNeg.dx).toBeCloseTo(-7.5, 6);
    expect(midNeg.dy).toBe(0);

    // Exact boundary values
    expect(filterPanDelta(PAN_LOCK_SUPPRESS_MIN_PX, 0, true)).toEqual({ dx: 0, dy: 0 });
    expect(filterPanDelta(PAN_LOCK_PASSTHROUGH_MIN_PX, 0, true)).toEqual({
      dx: PAN_LOCK_PASSTHROUGH_MIN_PX,
      dy: 0,
    });

    // Monotonic increase across the transition band for |dy| = 100 (band: [68, 135])
    const samples = [68, 85, 100, 120, 135].map((dx) => filterPanDelta(dx, 100, true).dx);
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i]!).toBeGreaterThan(samples[i - 1]!);
    }
    expect(samples[0]).toBe(0);
    expect(samples[samples.length - 1]).toBe(135);
  });

  it("handles non-finite inputs safely", () => {
    expect(filterPanDelta(Number.NaN, 20, true)).toEqual({ dx: 0, dy: 20 });
    expect(filterPanDelta(25, Number.POSITIVE_INFINITY, true)).toEqual({ dx: 25, dy: 0 });
    expect(filterPanDelta(Number.NaN, Number.NEGATIVE_INFINITY, false)).toEqual({ dx: 0, dy: 0 });
  });
});

describe("filterWheelDelta", () => {
  it("preserves explicit Shift+Wheel horizontal scrolling even when verticalLock is ON", () => {
    // Standard mouse wheel with Shift held (deltaY carries the scroll amount)
    expect(filterWheelDelta(0, 120, true, true)).toEqual({ dx: -120, dy: 0 });
    expect(filterWheelDelta(0, -8, true, true)).toEqual({ dx: 8, dy: 0 });

    // Browsers/OSes that swap Shift+Wheel directly into deltaX
    expect(filterWheelDelta(6, 0, true, true)).toEqual({ dx: -6, dy: 0 });
    expect(filterWheelDelta(-45, 0, true, true)).toEqual({ dx: 45, dy: 0 });

    // Also works when verticalLock is OFF
    expect(filterWheelDelta(0, 100, true, false)).toEqual({ dx: -100, dy: 0 });
  });

  it("passes wheel deltas through inverted to camera space when verticalLock is OFF", () => {
    expect(filterWheelDelta(8, 60, false, false)).toEqual({ dx: -8, dy: -60 });
    expect(filterWheelDelta(-15, -30, false, false)).toEqual({ dx: 15, dy: 30 });
    expect(filterWheelDelta(0, 0, false, false)).toEqual({ dx: 0, dy: 0 });
  });

  it("damps small trackpad horizontal jitter while allowing intentional sideways swipes when verticalLock is ON", () => {
    // Typical two-finger vertical trackpad scroll with slight horizontal drift
    expect(filterWheelDelta(7, 50, false, true)).toEqual({ dx: 0, dy: -50 });
    expect(filterWheelDelta(-10, -80, false, true)).toEqual({ dx: 0, dy: 80 });
    expect(filterWheelDelta(5, 0, false, true)).toEqual({ dx: 0, dy: 0 });

    // Intentional strong two-finger horizontal swipe to inspect margin stickies
    expect(filterWheelDelta(45, 5, false, true)).toEqual({ dx: -45, dy: -5 });
    expect(filterWheelDelta(-32, 0, false, true)).toEqual({ dx: 32, dy: 0 });
  });
});
