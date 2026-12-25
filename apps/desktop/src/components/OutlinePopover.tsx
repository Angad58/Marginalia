import React, { useEffect, useMemo, useRef, useState } from "react";
import { ListTree } from "lucide-react";
import type { BlockOutlineItem } from "@marginalia/shared";
import "../styles/blockDoc.css";

export interface OutlinePopoverProps {
  outline: BlockOutlineItem[];
  onJumpToBlock: (blockId: string) => void;
  activeBlockId?: string | null;
}

export const OutlinePopover: React.FC<OutlinePopoverProps> = ({
  outline,
  onJumpToBlock,
  activeBlockId = null,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const minLevel = useMemo(() => {
    if (outline.length === 0) return 1;
    let min = 6;
    for (const item of outline) {
      if (item.level < min) min = item.level;
    }
    return min;
  }, [outline]);

  if (outline.length === 0) return null;

  return (
    <div ref={wrapRef} className="mg-outline-wrap">
      <button
        type="button"
        className={`chrome-btn ${open ? "chrome-btn--active" : ""}`}
        title="Document outline"
        aria-label="Document outline"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <ListTree size={15} />
      </button>

      {open && (
        <nav className="mg-outline-popover" aria-label="Document outline">
          <div className="mg-outline-header">Outline</div>
          {outline.map((item) => {
            const indent = Math.max(0, item.level - minLevel);
            const isActive = activeBlockId === item.targetBlockId;
            return (
              <button
                key={item.id}
                type="button"
                className={`mg-outline-item ${isActive ? "mg-outline-item--active" : ""}`}
                style={{ paddingLeft: `${8 + indent * 14}px` }}
                title={item.label}
                onClick={() => {
                  onJumpToBlock(item.targetBlockId);
                  if (typeof window !== "undefined" && window.innerWidth < 920) {
                    setOpen(false);
                  }
                }}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
};
