import { describe, expect, it } from "vitest";
import { computeInkLayerGpuTransform, INK_OVERSCAN_PX } from "./strokeRenderer";

describe("GPU Overscanned Ink Layer Transform", () => {
  it("maps any world point to exact target screen coordinates during pan and zoom", () => {
    const snapCam = { x: 120, y: -340, scale: 1.15 };
    const liveCam = { x: 45, y: -420, scale: 1.4 };
    const O = INK_OVERSCAN_PX;

    const gpu = computeInkLayerGpuTransform(liveCam, snapCam, 1440, 900, O);

    // Verify arbitrary world points land at exact screen positions under (-O + tx + cx * ds)
    for (const [wx, wy] of [
      [0, 0],
      [350, 820],
      [712, 1640],
    ] as const) {
      const cx = wx * snapCam.scale + snapCam.x + O;
      const cy = wy * snapCam.scale + snapCam.y + O;
      const renderedScreenX = -O + gpu.tx + cx * gpu.ds;
      const renderedScreenY = -O + gpu.ty + cy * gpu.ds;
      expect(renderedScreenX).toBeCloseTo(wx * liveCam.scale + liveCam.x, 6);
      expect(renderedScreenY).toBeCloseTo(wy * liveCam.scale + liveCam.y, 6);
    }
  });

  it("avoids canvas redraws within the 220px overscan buffer and triggers crisp reraster once exited or zoom drifts", () => {
    const snapCam = { x: 200, y: 80, scale: 1.0 };

    // Small pan (+140px) stays inside 220px overscan -> ZERO redraw needed!
    const smallPan = computeInkLayerGpuTransform({ x: 340, y: -60, scale: 1.0 }, snapCam, 1440, 900);
    expect(smallPan.needsReraster).toBe(false);

    // Pan past 220px overscan -> signals crisp redraw
    const bigPan = computeInkLayerGpuTransform({ x: 460, y: 80, scale: 1.0 }, snapCam, 1440, 900);
    expect(bigPan.needsReraster).toBe(true);

    // Zoom past 1.48x -> signals crisp retina redraw
    const bigZoom = computeInkLayerGpuTransform({ x: 200, y: 80, scale: 1.65 }, snapCam, 1440, 900);
    expect(bigZoom.needsReraster).toBe(true);
  });
});
