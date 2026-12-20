import React, { useEffect, useRef, useState } from "react";
import { Pipette } from "lucide-react";

interface ColorPickerPopoverProps {
  color: string;
  onChangeColor: (hex: string) => void;
  suggestedThemeColors: string[];
}

interface Hsv {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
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

export const ColorPickerPopover: React.FC<ColorPickerPopoverProps> = ({
  color,
  onChangeColor,
  suggestedThemeColors,
}) => {
  const initialRgb = hexToRgb(color) ?? { r: 184, g: 68, b: 48 };
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(initialRgb));
  const [hexDraft, setHexDraft] = useState<string>(() => rgbToHex(initialRgb));
  const [rgb, setRgb] = useState<Rgb>(initialRgb);

  const svAreaRef = useRef<HTMLDivElement | null>(null);
  const draggingSvRef = useRef(false);

  // Sync external color prop updates cleanly
  useEffect(() => {
    const parsed = hexToRgb(color);
    if (!parsed) return;
    setRgb(parsed);
    setHexDraft(rgbToHex(parsed));
    setHsv((prev) => {
      const next = rgbToHsv(parsed);
      // Preserve hue when dragging near pure black/white so hue slider doesn't jump to 0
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
      // User pressed Esc to cancel eyedropper
    }
  };

  const hueColor = rgbToHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));
  const supportsEyeDropper = typeof window !== "undefined" && typeof window.EyeDropper === "function";

  return (
    <div className="ink-popover color-picker-popover" role="dialog" aria-label="Custom ink color">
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

      {/* 360° Hue Gradient Slider + Eyedropper */}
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

      {/* HEX + RGB Direct Inputs */}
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

      {/* Optional theme accent quick picks (never forces or overrides user's chosen color) */}
      {suggestedThemeColors.length > 0 && (
        <div className="cp-theme-row">
          <span className="cp-theme-label">Theme tones</span>
          <div className="cp-theme-dots">
            {suggestedThemeColors.map((hex) => (
              <button
                key={hex}
                type="button"
                className="cp-mini-dot"
                style={{ backgroundColor: hex }}
                title={hex}
                onClick={() => onChangeColor(hex)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
