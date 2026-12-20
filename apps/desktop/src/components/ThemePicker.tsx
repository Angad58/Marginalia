import React, { useEffect, useRef, useState } from "react";
import { Check, Moon, Sun } from "lucide-react";
import {
  THEME_FAMILIES,
  type ThemeAppearance,
  type ThemeFamilyId,
} from "../styles/themes";

interface ThemePickerProps {
  family: ThemeFamilyId;
  appearance: ThemeAppearance;
  onChangeFamily: (family: ThemeFamilyId) => void;
  onChangeAppearance: (appearance: ThemeAppearance) => void;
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
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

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
        </div>
      )}
    </div>
  );
};
