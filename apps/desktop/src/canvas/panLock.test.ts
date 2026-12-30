import { describe, expect, it } from "vitest";
import {
  filterPanDelta,
  filterWheelDelta,
  PAN_LOCK_PASSTHROUGH_MIN_PX,
  PAN_LOCK_PASSTHROUGH_RATIO,
  PAN_LOCK_SUPPRESS_MIN_PX,
  PAN_LOCK_SUPPRESS_RATIO,
} from "./panLock";

describe("panLock thresholds", () => {
  it("exports the raised horizontal suppress and passthrough floors and ratios", () => {
    expect(PAN_LOCK_SUPPRESS_MIN_PX).toBe(28);
    expect(PAN_LOCK_SUPPRESS_RATIO).toBe(1.6);
    expect(PAN_LOCK_PASSTHROUGH_MIN_PX).toBe(42);
    expect(PAN_LOCK_PASSTHROUGH_RATIO).toBe(2.4);
  });
});

describe("filterPanDelta", () => {
  it("returns dx and dy unchanged when verticalLock is false", () => {
    expect(filterPanDelta(4, 50, false)).toEqual({ dx: 4, dy: 50 });
    expect(filterPanDelta(-11, 2, false)).toEqual({ dx: -11, dy: 2 });
    expect(filterPanDelta(0, 0, false)).toEqual({ dx: 0, dy: 0 });
    expect(filterPanDelta(-35, -18, false)).toEqual({ dx: -35, dy: -18 });
  });

  it("locks normal sideways hold-and-drag up to 28px and diagonal scroll drift when verticalLock is true", () => {
    // Pure horizontal jitter & normal sideways hold-and-drag up to the 28px floor
    const suppressedHorizontal: Array<[number, number]> = [
      [0, 0],
      [5, 0],
      [-11.5, 0],
      [15, 0],
      [-20, 0],
      [27.9, 0],
      [28, 0],
      [-28, 0],
    ];
    for (const [dx, dy] of suppressedHorizontal) {
      const res = filterPanDelta(dx, dy, true);
      expect(Object.is(res.dx, 0)).toBe(true);
      expect(Object.is(res.dy, 0)).toBe(true);
    }

    // Diagonal scroll drift: |dy| = 100 -> suppress threshold = max(28, 160) = 160
    const suppressedDiagonal: Array<[number, number]> = [
      [25, 100],
      [-67.9, -100],
      [120, 100],
      [-159.9, -100],
      [160, 100],
      [-30, 20], // |dy| = 20 -> suppress threshold = max(28, 32) = 32
    ];
    for (const [dx, dy] of suppressedDiagonal) {
      const res = filterPanDelta(dx, dy, true);
      expect(Object.is(res.dx, 0)).toBe(true);
      expect(res.dy).toBe(dy);
    }
  });

  it("permits intentional strong horizontal gestures (>= 42px and >= 2.4 * |dy|) when verticalLock is true", () => {
    // At or above 42px floor with no vertical component
    expect(filterPanDelta(42, 0, true)).toEqual({ dx: 42, dy: 0 });
    expect(filterPanDelta(-42, 0, true)).toEqual({ dx: -42, dy: 0 });
    expect(filterPanDelta(55, 0, true)).toEqual({ dx: 55, dy: 0 });
    expect(filterPanDelta(-80, 0, true)).toEqual({ dx: -80, dy: 0 });

    // Strong horizontal swipe with small vertical component: |dy| = 10 -> threshold = max(42, 24) = 42
    expect(filterPanDelta(42, 10, true)).toEqual({ dx: 42, dy: 10 });
    expect(filterPanDelta(48, 10, true)).toEqual({ dx: 48, dy: 10 });
    expect(filterPanDelta(-50, -8, true)).toEqual({ dx: -50, dy: -8 });

    // Strong sideways drag even during diagonal motion: |dy| = 50 -> threshold = max(42, 120) = 120
    expect(filterPanDelta(120, 50, true)).toEqual({ dx: 120, dy: 50 });
    expect(filterPanDelta(135, 50, true)).toEqual({ dx: 135, dy: 50 });
    expect(filterPanDelta(-150, -50, true)).toEqual({ dx: -150, dy: -50 });
  });

  it("smoothly ramps dx linearly across (28, 42) and (1.6 * |dy|, 2.4 * |dy|)", () => {
    // With dy = 0: suppress = 28, passthrough = 42, midpoint = 35 -> weight = 0.5 -> dx = 17.5
    const mid = filterPanDelta(35, 0, true);
    expect(mid.dx).toBeCloseTo(17.5, 6);
    expect(mid.dy).toBe(0);

    // Negative direction preserves sign
    const midNeg = filterPanDelta(-35, 0, true);
    expect(midNeg.dx).toBeCloseTo(-17.5, 6);
    expect(midNeg.dy).toBe(0);

    // Exact boundary values
    expect(filterPanDelta(PAN_LOCK_SUPPRESS_MIN_PX, 0, true)).toEqual({ dx: 0, dy: 0 });
    expect(filterPanDelta(PAN_LOCK_PASSTHROUGH_MIN_PX, 0, true)).toEqual({
      dx: PAN_LOCK_PASSTHROUGH_MIN_PX,
      dy: 0,
    });

    // Monotonic increase across [28, 31, 35, 39, 42] when dy = 0
    const floorSamples = [28, 31, 35, 39, 42].map((dx) => filterPanDelta(dx, 0, true).dx);
    for (let i = 1; i < floorSamples.length; i += 1) {
      expect(floorSamples[i]!).toBeGreaterThan(floorSamples[i - 1]!);
    }
    expect(floorSamples[0]).toBe(0);
    expect(floorSamples[floorSamples.length - 1]).toBe(42);

    // Monotonic linear ramp across ratio band for |dy| = 100 (band: [160, 240])
    const ratioSamples = [160, 180, 200, 220, 240].map((dx) => filterPanDelta(dx, 100, true).dx);
    for (let i = 1; i < ratioSamples.length; i += 1) {
      expect(ratioSamples[i]!).toBeGreaterThan(ratioSamples[i - 1]!);
    }
    expect(ratioSamples[0]).toBe(0);
    expect(ratioSamples[2]).toBeCloseTo(100, 6); // 200 is midpoint of [160, 240] -> weight 0.5 -> 100
    expect(ratioSamples[ratioSamples.length - 1]).toBe(240);
  });

  it("handles non-finite inputs safely", () => {
    expect(filterPanDelta(Number.NaN, 20, true)).toEqual({ dx: 0, dy: 20 });
    expect(filterPanDelta(25, Number.POSITIVE_INFINITY, true)).toEqual({ dx: 0, dy: 0 });
    expect(filterPanDelta(50, Number.POSITIVE_INFINITY, true)).toEqual({ dx: 50, dy: 0 });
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

  it("damps trackpad horizontal jitter up to raised thresholds while passing intentional sideways swipes when verticalLock is ON", () => {
    // Typical two-finger vertical trackpad scroll & sideways drift within raised suppress thresholds
    expect(filterWheelDelta(7, 50, false, true)).toEqual({ dx: 0, dy: -50 });
    expect(filterWheelDelta(-10, -80, false, true)).toEqual({ dx: 0, dy: 80 });
    expect(filterWheelDelta(24, 0, false, true)).toEqual({ dx: 0, dy: 0 });
    expect(filterWheelDelta(-35, 30, false, true)).toEqual({ dx: 0, dy: -30 });

    // Intentional strong two-finger horizontal swipe (>= 42px and >= 2.4 * |deltaY|)
    expect(filterWheelDelta(48, 5, false, true)).toEqual({ dx: -48, dy: -5 });
    expect(filterWheelDelta(-60, 0, false, true)).toEqual({ dx: 60, dy: 0 });
  });
});
