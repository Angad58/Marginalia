import React, { useMemo, useState } from "react";
import { BookMarked, MessageSquarePlus, Search, StickyNote as StickyIcon, Trash2, X } from "lucide-react";
import type { MarginCallout, PageFrame, StickyNote, TextHighlight } from "@marginalia/shared";

interface HighlightsDrawerProps {
  open: boolean;
  onClose: () => void;
  highlights: TextHighlight[];
  callouts: MarginCallout[];
  stickies: StickyNote[];
  frames: PageFrame[];
  onJumpToHighlight: (highlight: TextHighlight) => void;
  onJumpToCallout: (callout: MarginCallout) => void;
  onJumpToSticky: (sticky: StickyNote) => void;
  onAttachCalloutToHighlight: (highlight: TextHighlight) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onDeleteCallout: (calloutId: string) => void;
  onDeleteSticky: (stickyId: string) => void;
}

type FilterKind = "all" | "pen-underline" | "mouse-highlight" | "notes";

export const HighlightsDrawer: React.FC<HighlightsDrawerProps> = ({
  open,
  onClose,
  highlights,
  callouts,
  stickies,
  frames,
  onJumpToHighlight,
  onJumpToCallout,
  onJumpToSticky,
  onAttachCalloutToHighlight,
  onDeleteHighlight,
  onDeleteCallout,
  onDeleteSticky,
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

  const q = query.trim().toLowerCase();

  const filteredHighlights = useMemo(() => {
    if (filter === "notes") return [];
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
        return (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0);
      });
  }, [filter, highlights, pageNumberById, q]);

  const filteredCallouts = useMemo(() => {
    if (filter === "pen-underline" || filter === "mouse-highlight") return [];
    return callouts.filter((c) => {
      if (!q) return true;
      return c.typedText.toLowerCase().includes(q);
    });
  }, [callouts, filter, q]);

  const filteredStickies = useMemo(() => {
    if (filter === "pen-underline" || filter === "mouse-highlight") return [];
    return stickies.filter((s) => {
      if (!q) return true;
      return s.typedText.toLowerCase().includes(q);
    });
  }, [filter, q, stickies]);

  if (!open) return null;

  const totalCount = highlights.length + callouts.length + stickies.length;
  const visibleCount =
    filteredHighlights.length + filteredCallouts.length + filteredStickies.length;

  return (
    <aside className="highlights-drawer" aria-label="Highlights and Notes">
      <div className="drawer-header">
        <div className="drawer-title">
          <BookMarked size={15} />
          <span>Highlights &amp; Notes</span>
          <span className="drawer-count">{totalCount}</span>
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
            placeholder="Search underlines, margin notes & stickies…"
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
              { id: "notes", label: "Notes" },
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
        {visibleCount === 0 ? (
          <div className="drawer-empty">
            {totalCount === 0 ? (
              <>
                Underline with your <strong>Pencil</strong>, sweep with the{" "}
                <strong>Line-Aware Highlighter</strong>, attach a <strong>Margin Note</strong>, or
                drop a <strong>Sticky Note</strong>—everything stays indexed here for one-click
                jumping.
              </>
            ) : (
              <>No matching entries for “{query}”.</>
            )}
          </div>
        ) : (
          <>
            {filteredHighlights.map((hl) => {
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
                    <span style={{ display: "inline-flex", gap: 2 }}>
                      <button
                        type="button"
                        className="highlight-card-delete"
                        title="Attach a Margin Callout Note with arrow"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAttachCalloutToHighlight(hl);
                        }}
                      >
                        <MessageSquarePlus size={13} />
                      </button>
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
                    </span>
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
            })}

            {filteredCallouts.map((c) => {
              const pageNum = pageNumberById.get(c.pageId) ?? 1;
              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  className="highlight-card"
                  onClick={() => onJumpToCallout(c)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onJumpToCallout(c);
                    }
                  }}
                >
                  <div className="highlight-card-meta">
                    <span className="highlight-card-badge">
                      <MessageSquarePlus size={12} />
                      <span>Margin Note</span>
                      <span>· Page {pageNum}</span>
                    </span>
                    <button
                      type="button"
                      className="highlight-card-delete"
                      title="Delete margin note"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCallout(c.id);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <p className="highlight-card-quote">
                    {c.typedText.trim() ||
                      (c.inkStrokes.length > 0 ? "Handwritten margin note" : "Empty margin note")}
                  </p>
                </div>
              );
            })}

            {filteredStickies.map((s) => {
              const pageNum = s.pageId ? pageNumberById.get(s.pageId) : undefined;
              return (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  className="highlight-card"
                  onClick={() => onJumpToSticky(s)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onJumpToSticky(s);
                    }
                  }}
                >
                  <div className="highlight-card-meta">
                    <span className="highlight-card-badge">
                      <StickyIcon size={12} />
                      <span>Sticky Note{s.folded ? " (Folded)" : ""}</span>
                      {pageNum && <span>· Page {pageNum}</span>}
                    </span>
                    <button
                      type="button"
                      className="highlight-card-delete"
                      title="Delete sticky note"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSticky(s.id);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <p className="highlight-card-quote">
                    {s.typedText.trim() ||
                      (s.inkStrokes.length > 0 ? "Handwritten sticky note" : "Empty sticky note")}
                  </p>
                </div>
              );
            })}
          </>
        )}
      </div>
    </aside>
  );
};
