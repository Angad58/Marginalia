import React, { useMemo, useState } from "react";
import { BookMarked, Search, Trash2, X } from "lucide-react";
import type { PageFrame, TextHighlight } from "@marginalia/shared";

interface HighlightsDrawerProps {
  open: boolean;
  onClose: () => void;
  highlights: TextHighlight[];
  frames: PageFrame[];
  onJumpToHighlight: (highlight: TextHighlight) => void;
  onDeleteHighlight: (highlightId: string) => void;
}

type FilterKind = "all" | "pen-underline" | "mouse-highlight";

export const HighlightsDrawer: React.FC<HighlightsDrawerProps> = ({
  open,
  onClose,
  highlights,
  frames,
  onJumpToHighlight,
  onDeleteHighlight,
}) => {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");

  const pageNumberById = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of frames) {
      map.set(f.id, f.index + 1);
    }
    return map;
  }, [frames]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...highlights]
      .filter((h) => (filter === "all" ? true : h.source === filter))
      .filter((h) => {
        if (!q) return true;
        return (
          h.exactText.toLowerCase().includes(q) ||
          h.contextBefore.toLowerCase().includes(q) ||
          h.contextAfter.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const pa = pageNumberById.get(a.pageId) ?? 0;
        const pb = pageNumberById.get(b.pageId) ?? 0;
        if (pa !== pb) return pa - pb;
        const ya = a.rects[0]?.y ?? 0;
        const yb = b.rects[0]?.y ?? 0;
        return ya - yb;
      });
  }, [filter, highlights, pageNumberById, query]);

  if (!open) return null;

  return (
    <aside className="highlights-drawer" aria-label="Highlights and Underlines">
      <div className="drawer-header">
        <div className="drawer-title">
          <BookMarked size={15} />
          <span>Underlines &amp; Highlights</span>
          <span className="drawer-count">{highlights.length}</span>
        </div>
        <button
          type="button"
          className="chrome-btn"
          style={{ width: 28, height: 28, padding: 0 }}
          title="Close drawer (L)"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>

      <div className="drawer-search-wrap">
        <div className="drawer-search-box">
          <Search size={13} className="drawer-search-icon" />
          <input
            type="text"
            className="drawer-search-input"
            placeholder="Search underlined lines & context…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="drawer-filters" role="tablist">
          {(
            [
              { id: "all", label: "All" },
              { id: "pen-underline", label: "Underlines" },
              { id: "mouse-highlight", label: "Highlights" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={`drawer-filter-pill ${filter === tab.id ? "drawer-filter-pill--active" : ""}`}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="drawer-list">
        {filtered.length === 0 ? (
          <div className="drawer-empty">
            {highlights.length === 0 ? (
              <>
                Underline any sentence with your <strong>Pen</strong> or sweep over words with the{" "}
                <strong>Line-Aware Highlighter</strong>—every marked passage is captured right here
                with its surrounding context.
              </>
            ) : (
              <>No matching highlights for “{query}”.</>
            )}
          </div>
        ) : (
          filtered.map((hl) => {
            const pageNum = pageNumberById.get(hl.pageId) ?? 1;
            const isUnderline = hl.source === "pen-underline";
            return (
              <div
                key={hl.id}
                role="button"
                tabIndex={0}
                className="highlight-card"
                onClick={() => onJumpToHighlight(hl)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onJumpToHighlight(hl);
                  }
                }}
              >
                <div className="highlight-card-meta">
                  <span className="highlight-card-badge">
                    <span className="highlight-color-bar" style={{ backgroundColor: hl.color }} />
                    <span>{isUnderline ? "Underline" : "Highlight"}</span>
                    <span>· Page {pageNum}</span>
                  </span>
                  <button
                    type="button"
                    className="highlight-card-delete"
                    title="Remove highlight"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteHighlight(hl.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <p className="highlight-card-quote">“{hl.exactText}”</p>

                {(hl.contextBefore || hl.contextAfter) && (
                  <div className="highlight-card-context">
                    {hl.contextBefore ? `…${hl.contextBefore} ` : ""}
                    <strong>{hl.exactText}</strong>
                    {hl.contextAfter ? ` ${hl.contextAfter}…` : ""}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
