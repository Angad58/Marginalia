import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Pipette, Plus } from "lucide-react";
import type { InkPreset } from "../state/studioState";

interface ColorPickerPopoverProps {
  color: string;
  onChangeColor: (hex: string) => void;
  gridColors: InkPreset[];
  customColors: string[];
  onAddCustomColor: (hex: string) => void;
}

interface Hsv {
  h: number;
  s: number;
  v: number;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

declare global {
  interface Window {
    EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
  }
}

export function hexToRgb(hex: string): Rgb | null {
  const clean = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0]! + clean[0]!, 16),
      g: parseInt(clean[1]! + clean[1]!, 16),
      b: parseInt(clean[2]! + clean[2]!, 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return null;
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

export function rgbToHsv({ r, g, b }: Rgb): Hsv {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToRgb({ h, s, v }: Hsv): Rgb {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rp = 0,
    gp = 0,
    bp = 0;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

/**
 * Unified Color Grid + Custom Picker Popover:
 * - Default view shows the curated color grid (Black, Red, Blue, Green, White + 5 more + saved custom colors)
 *   ending with a circular `+` button to add/pick any custom color.
 * - Clicking `+` opens the full 2D Saturation/Value gradient, Hue slider, Eyedropper, and HEX/RGB inputs.
 */
export const ColorPickerPopover: React.FC<ColorPickerPopoverProps> = ({
  color,
  onChangeColor,
  gridColors,
  customColors,
  onAddCustomColor,
}) => {
  const [view, setView] = useState<"grid" | "picker">("grid");
  const initialRgb = hexToRgb(color) ?? { r: 184, g: 68, b: 48 };
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(initialRgb));
  const [hexDraft, setHexDraft] = useState<string>(() => rgbToHex(initialRgb));
  const [rgb, setRgb] = useState<Rgb>(initialRgb);

  const svAreaRef = useRef<HTMLDivElement | null>(null);
  const draggingSvRef = useRef(false);

  useEffect(() => {
    const parsed = hexToRgb(color);
    if (!parsed) return;
    setRgb(parsed);
    setHexDraft(rgbToHex(parsed));
    setHsv((prev) => {
      const next = rgbToHsv(parsed);
      return next.s === 0 || next.v === 0 ? { ...next, h: prev.h } : next;
    });
  }, [color]);

  const commitHsv = (nextHsv: Hsv) => {
    setHsv(nextHsv);
    const nextRgb = hsvToRgb(nextHsv);
    const nextHex = rgbToHex(nextRgb);
    setRgb(nextRgb);
    setHexDraft(nextHex);
    onChangeColor(nextHex);
  };

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const box = svAreaRef.current?.getBoundingClientRect();
    if (!box) return;
    const s = Math.max(0, Math.min(1, (clientX - box.left) / Math.max(1, box.width)));
    const v = Math.max(0, Math.min(1, 1 - (clientY - box.top) / Math.max(1, box.height)));
    commitHsv({ ...hsv, s, v });
  };

  const handleHexChange = (val: string) => {
    setHexDraft(val);
    const parsed = hexToRgb(val);
    if (parsed) {
      setRgb(parsed);
      setHsv(rgbToHsv(parsed));
      onChangeColor(rgbToHex(parsed));
    }
  };

  const handleRgbChannel = (channel: "r" | "g" | "b", raw: string) => {
    const num = Math.max(0, Math.min(255, Number(raw) || 0));
    const nextRgb = { ...rgb, [channel]: num };
    const nextHex = rgbToHex(nextRgb);
    setRgb(nextRgb);
    setHexDraft(nextHex);
    setHsv(rgbToHsv(nextRgb));
    onChangeColor(nextHex);
  };

  const handleEyedropper = async () => {
    if (!window.EyeDropper) return;
    try {
      const dropper = new window.EyeDropper();
      const result = await dropper.open();
      if (result?.sRGBHex) {
        const parsed = hexToRgb(result.sRGBHex);
        if (parsed) {
          const hex = rgbToHex(parsed);
          setRgb(parsed);
          setHexDraft(hex);
          setHsv(rgbToHsv(parsed));
          onChangeColor(hex);
        }
      }
    } catch {
      // Cancelled
    }
  };

  const hueColor = rgbToHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));
  const supportsEyeDropper =
    typeof window !== "undefined" && typeof window.EyeDropper === "function";

  if (view === "grid") {
    return (
      <div className="ink-popover color-grid-popover" role="dialog" aria-label="Color palette">
        <div className="cp-grid-header">
          <span className="popover-section-label" style={{ padding: 0 }}>
            Colors
          </span>
          <button
            type="button"
            className="cp-text-link"
            onClick={() => setView("picker")}
          >
            Custom picker
          </button>
        </div>

        <div className="cp-color-grid">
          {gridColors.map((preset) => {
            const active = preset.color.toLowerCase() === color.toLowerCase();
            return (
              <button
                key={preset.color}
                type="button"
                className={`cp-grid-dot ${active ? "cp-grid-dot--active" : ""}`}
                style={{ backgroundColor: preset.color }}
                title={preset.label}
                aria-label={preset.label}
                onClick={() => onChangeColor(preset.color)}
              />
            );
          })}

          {customColors.map((hex) => {
            const active = hex.toLowerCase() === color.toLowerCase();
            return (
              <button
                key={hex}
                type="button"
                className={`cp-grid-dot ${active ? "cp-grid-dot--active" : ""}`}
                style={{ backgroundColor: hex }}
                title={`Custom ${hex}`}
                aria-label={`Custom ${hex}`}
                onClick={() => onChangeColor(hex)}
              />
            );
          })}

          {/* Circle with + as the next grid slot to pick & save a custom color */}
          <button
            type="button"
            className="cp-grid-add-btn"
            title="Pick a custom color (Gradient, Eyedropper, HEX, RGB)"
            aria-label="Add custom color"
            onClick={() => setView("picker")}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ink-popover color-picker-popover" role="dialog" aria-label="Custom color picker">
      <div className="cp-grid-header">
        <button
          type="button"
          className="cp-back-btn"
          onClick={() => setView("grid")}
        >
          <ArrowLeft size={13} />
          <span>Colors</span>
        </button>
        <button
          type="button"
          className="cp-save-btn"
          title="Save this color to your grid"
          onClick={() => {
            const hex = rgbToHex(rgb);
            onAddCustomColor(hex);
            onChangeColor(hex);
            setView("grid");
          }}
        >
          <Check size={12} />
          <span>Save to grid</span>
        </button>
      </div>

      {/* 2D Saturation / Value Gradient Box */}
      <div
        ref={svAreaRef}
        className="cp-sv-box"
        style={{ backgroundColor: hueColor }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          draggingSvRef.current = true;
          updateSvFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingSvRef.current) return;
          e.stopPropagation();
          updateSvFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          draggingSvRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
      >
        <div className="cp-sv-white" />
        <div className="cp-sv-black" />
        <div
          className="cp-sv-thumb"
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            backgroundColor: rgbToHex(rgb),
          }}
        />
      </div>

      {/* 360° Hue Slider + Eyedropper */}
      <div className="cp-hue-row">
        {supportsEyeDropper && (
          <button
            type="button"
            className="cp-eyedropper-btn"
            title="Pick any color from screen (Eyedropper)"
            onClick={() => void handleEyedropper()}
          >
            <Pipette size={14} />
          </button>
        )}
        <input
          type="range"
          min={0}
          max={360}
          value={Math.round(hsv.h)}
          aria-label="Hue"
          className="cp-hue-slider"
          onChange={(e) => commitHsv({ ...hsv, h: Number(e.target.value) })}
        />
      </div>

      {/* Synced HEX + RGB Direct Inputs */}
      <div className="cp-inputs-grid">
        <label className="cp-field cp-field--hex">
          <span>HEX</span>
          <input
            type="text"
            value={hexDraft}
            maxLength={7}
            spellCheck={false}
            onChange={(e) => handleHexChange(e.target.value)}
          />
        </label>
        <label className="cp-field">
          <span>R</span>
          <input
            type="number"
            min={0}
            max={255}
            value={rgb.r}
            onChange={(e) => handleRgbChannel("r", e.target.value)}
          />
        </label>
        <label className="cp-field">
          <span>G</span>
          <input
            type="number"
            min={0}
            max={255}
            value={rgb.g}
            onChange={(e) => handleRgbChannel("g", e.target.value)}
          />
        </label>
        <label className="cp-field">
          <span>B</span>
          <input
            type="number"
            min={0}
            max={255}
            value={rgb.b}
            onChange={(e) => handleRgbChannel("b", e.target.value)}
          />
        </label>
      </div>
    </div>
  );
};
