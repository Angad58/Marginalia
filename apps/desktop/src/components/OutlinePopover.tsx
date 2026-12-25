import React, { useEffect, useMemo, useRef, useState } from "react";
import { ListTree, Search, X } from "lucide-react";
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
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  const showFilter = outline.length >= 15;

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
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

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      const listEl = listRef.current;
      const activeEl = activeItemRef.current;
      if (!listEl || !activeEl) return;
      const listRect = listEl.getBoundingClientRect();
      const itemRect = activeEl.getBoundingClientRect();
      const itemTopInList = itemRect.top - listRect.top + listEl.scrollTop;
      const targetScrollTop =
        itemTopInList - listEl.clientHeight / 2 + itemRect.height / 2;
      listEl.scrollTop = Math.max(0, targetScrollTop);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const minLevel = useMemo(() => {
    if (outline.length === 0) return 1;
    let min = 6;
    for (const item of outline) {
      if (item.level < min) min = item.level;
    }
    return min;
  }, [outline]);

  const normalizedQuery = showFilter ? query.trim().toLowerCase() : "";

  const filteredOutline = useMemo(() => {
    if (!normalizedQuery) return outline;
    return outline.filter((item) =>
      item.label.toLowerCase().includes(normalizedQuery),
    );
  }, [outline, normalizedQuery]);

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
          <div className="mg-outline-header">
            <span>Outline · {outline.length}</span>
            {normalizedQuery && (
              <span className="mg-outline-header-match">
                {filteredOutline.length} shown
              </span>
            )}
          </div>

          {showFilter && (
            <div className="mg-outline-search-wrap">
              <Search
                size={13}
                className="mg-outline-search-icon"
                aria-hidden="true"
              />
              <input
                type="text"
                className="mg-outline-search-input"
                placeholder="Filter headings…"
                aria-label="Filter outline headings"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="mg-outline-search-clear"
                  aria-label="Clear filter"
                  onClick={() => setQuery("")}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          <div ref={listRef} className="mg-outline-list">
            {filteredOutline.length === 0 ? (
              <div className="mg-outline-empty">No matching headings</div>
            ) : (
              filteredOutline.map((item) => {
                const indent = Math.max(0, item.level - minLevel);
                const isActive = activeBlockId === item.targetBlockId;
                return (
                  <button
                    key={item.id}
                    ref={isActive ? activeItemRef : null}
                    type="button"
                    className={`mg-outline-item ${isActive ? "mg-outline-item--active" : ""}`}
                    style={{ paddingLeft: `${8 + indent * 14}px` }}
                    title={item.label}
                    aria-current={isActive ? "location" : undefined}
                    onClick={() => {
                      onJumpToBlock(item.targetBlockId);
                      if (
                        typeof window !== "undefined" &&
                        window.innerWidth < 920
                      ) {
                        setOpen(false);
                      }
                    }}
                  >
                    <span className="mg-outline-item-label">{item.label}</span>
                  </button>
                );
              })
            )}
          </div>
        </nav>
      )}
    </div>
  );
};
