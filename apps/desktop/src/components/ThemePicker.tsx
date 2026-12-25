import React, { useEffect, useRef, useState } from "react";
import { Check, Moon, Sun } from "lucide-react";
import {
  THEME_FAMILIES,
  type ThemeAppearance,
  type ThemeFamilyId,
} from "../styles/themes";
import {
  DEFAULT_PAPER_BG_CONFIG,
  PAPER_BG_PRESETS,
  applyPaperBackgroundToRoot,
  normalizeHexColor,
  type PaperBgConfig,
  type PaperBgPresetId,
} from "../styles/paperBackground";
import "../styles/paperBg.css";

export interface ThemePickerProps {
  family: ThemeFamilyId;
  appearance: ThemeAppearance;
  onChangeFamily: (family: ThemeFamilyId) => void;
  onChangeAppearance: (appearance: ThemeAppearance) => void;
  paperBg?: PaperBgConfig;
  onChangePaperBg?: (next: PaperBgConfig) => void;
}

/**
 * Clean, minimal Appearance menu — uses plain typography names and Light/Dark switch only.
 * No color swatch icons, ratio badges, or decorative color chips in the top bar.
 */
export const ThemePicker: React.FC<ThemePickerProps> = ({
  family,
  appearance,
  onChangeFamily,
  onChangeAppearance,
  paperBg,
  onChangePaperBg,
}) => {
  const [open, setOpen] = useState(false);
  const [internalPaperBg, setInternalPaperBg] = useState<PaperBgConfig>(
    paperBg ?? DEFAULT_PAPER_BG_CONFIG,
  );
  const effectivePaperBg = paperBg ?? internalPaperBg;

  const [hexDraft, setHexDraft] = useState<string>(effectivePaperBg.customHex ?? "");
  const [hexInvalid, setHexInvalid] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (paperBg?.customHex !== undefined) {
      setHexDraft(paperBg.customHex);
      setHexInvalid(false);
    }
  }, [paperBg?.customHex]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  const emitPaperBg = (next: PaperBgConfig) => {
    if (onChangePaperBg) {
      onChangePaperBg(next);
    } else {
      setInternalPaperBg(next);
      applyPaperBackgroundToRoot(next);
    }
  };

  const handleSelectPreset = (presetId: Exclude<PaperBgPresetId, "custom">) => {
    setHexInvalid(false);
    emitPaperBg({
      ...effectivePaperBg,
      preset: presetId,
    });
  };

  const handleHexChange = (raw: string) => {
    setHexDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      setHexInvalid(false);
      return;
    }

    // Live-apply as soon as a full 6-digit HEX is typed (avoid premature expansion while typing 3 chars).
    if (/^#?[0-9a-fA-F]{6}$/.test(trimmed)) {
      const normalized = normalizeHexColor(trimmed);
      if (normalized) {
        setHexInvalid(false);
        emitPaperBg({
          ...effectivePaperBg,
          preset: "custom",
          customHex: normalized,
        });
      }
    } else {
      setHexInvalid(false);
    }
  };

  const commitHexDraft = () => {
    const trimmed = hexDraft.trim();
    if (!trimmed) {
      setHexInvalid(false);
      return;
    }
    const normalized = normalizeHexColor(trimmed);
    if (normalized) {
      setHexDraft(normalized);
      setHexInvalid(false);
      emitPaperBg({
        ...effectivePaperBg,
        preset: "custom",
        customHex: normalized,
      });
    } else {
      setHexInvalid(true);
    }
  };

  const handleToggleTintPdfs = (checked: boolean) => {
    emitPaperBg({
      ...effectivePaperBg,
      tintPdfs: checked,
    });
  };

  return (
    <div ref={wrapRef} className="theme-picker-wrap">
      <button
        type="button"
        className={`chrome-btn ${open ? "chrome-btn--active" : ""}`}
        title="Appearance & reading themes"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        {appearance === "light" ? <Sun size={15} /> : <Moon size={15} />}
      </button>

      {open && (
        <div className="theme-menu" role="menu" aria-label="Reading themes">
          <div className="theme-mode-segment" role="group" aria-label="Light or Dark mode">
            <span
              className={`theme-seg-glider ${appearance === "dark" ? "theme-seg-glider--dark" : ""}`}
              aria-hidden="true"
            />
            <button
              type="button"
              className={`theme-seg-btn ${appearance === "light" ? "theme-seg-btn--active" : ""}`}
              onClick={() => onChangeAppearance("light")}
            >
              <Sun size={13} />
              <span>Light</span>
            </button>
            <button
              type="button"
              className={`theme-seg-btn ${appearance === "dark" ? "theme-seg-btn--active" : ""}`}
              onClick={() => onChangeAppearance("dark")}
            >
              <Moon size={13} />
              <span>Dark</span>
            </button>
          </div>

          <div className="theme-menu-divider" />

          <div className="theme-family-list">
            {THEME_FAMILIES.map((item) => {
              const selected = item.id === family;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`theme-family-item ${selected ? "theme-family-item--active" : ""}`}
                  onClick={() => {
                    onChangeFamily(item.id);
                    setOpen(false);
                  }}
                >
                  <span>{item.name}</span>
                  {selected && <Check size={14} />}
                </button>
              );
            })}
          </div>

          <div className="theme-menu-divider" />

          <div className="paper-bg-section" role="group" aria-label="Page Background">
            <div className="paper-bg-section-label">Page Background</div>

            <div className="paper-bg-preset-grid">
              {PAPER_BG_PRESETS.map((preset) => {
                const selected = effectivePaperBg.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`paper-bg-preset-btn ${selected ? "paper-bg-preset-btn--active" : ""}`}
                    onClick={() => handleSelectPreset(preset.id)}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>

            <div className="paper-bg-custom-row">
              <label
                htmlFor="paper-bg-custom-hex"
                className={`paper-bg-custom-label ${effectivePaperBg.preset === "custom" ? "paper-bg-custom-label--active" : ""}`}
              >
                Custom HEX
              </label>
              <input
                id="paper-bg-custom-hex"
                type="text"
                inputMode="text"
                spellCheck={false}
                maxLength={7}
                placeholder="#RRGGBB"
                aria-label="Custom page background hex color"
                aria-invalid={hexInvalid}
                className={`paper-bg-hex-input ${effectivePaperBg.preset === "custom" ? "paper-bg-hex-input--active" : ""} ${hexInvalid ? "paper-bg-hex-input--invalid" : ""}`}
                value={hexDraft}
                onChange={(e) => handleHexChange(e.target.value)}
                onBlur={commitHexDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitHexDraft();
                  }
                }}
              />
            </div>

            <div className="paper-bg-tint-row">
              <label className="paper-bg-tint-toggle">
                <input
                  type="checkbox"
                  checked={effectivePaperBg.tintPdfs}
                  onChange={(e) => handleToggleTintPdfs(e.target.checked)}
                />
                <span>Tint PDFs</span>
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
