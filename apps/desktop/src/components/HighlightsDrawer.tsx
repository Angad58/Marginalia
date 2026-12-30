import React, { useMemo, useState } from "react";
import { Bookmark, BookMarked, Search, StickyNote as StickyIcon, Trash2, X } from "lucide-react";
import type { BookmarkEntry, PageFrame, StickyNote, TextHighlight } from "@marginalia/shared";
import { formatBookmarkLocation } from "../documents/bookmarkAnchors";

interface HighlightsDrawerProps {
  open: boolean;
  onClose: () => void;
  highlights: TextHighlight[];
  stickies: StickyNote[];
  frames: PageFrame[];
  bookmarks?: BookmarkEntry[];
  onJumpToHighlight: (highlight: TextHighlight) => void;
  onJumpToSticky: (sticky: StickyNote) => void;
  onCreateStickyForHighlight: (highlight: TextHighlight) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onDeleteSticky: (stickyId: string) => void;
  onJumpToBookmark?: (bm: BookmarkEntry) => void;
  onDeleteBookmark?: (id: string) => void;
}

type FilterKind = "all" | "marks" | "mouse-highlight" | "notes" | "bookmarks";

function isMarkHighlight(source: TextHighlight["source"]): boolean {
  return source === "pen-underline" || source === "pen-circle" || source === "pen-mark";
}

function getHighlightBadgeLabel(source: TextHighlight["source"]): string {
  switch (source) {
    case "pen-underline":
      return "Underline";
    case "pen-circle":
      return "Circled";
    case "pen-mark":
      return "Ink Mark";
    case "mouse-highlight":
    default:
      return "Highlight";
  }
}

export const HighlightsDrawer: React.FC<HighlightsDrawerProps> = ({
  open,
  onClose,
  highlights,
  stickies,
  frames,
  bookmarks,
  onJumpToHighlight,
  onJumpToSticky,
  onCreateStickyForHighlight,
  onDeleteHighlight,
  onDeleteSticky,
  onJumpToBookmark,
  onDeleteBookmark,
}) => {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const hasBookmarksProp = bookmarks !== undefined;

  const pageNumberById = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of frames) {
      map.set(f.id, f.index + 1);
    }
    return map;
  }, [frames]);

  const q = query.trim().toLowerCase();

  const filteredHighlights = useMemo(() => {
    if (filter === "notes" || filter === "bookmarks") return [];
    return [...highlights]
      .filter((h) => {
        if (filter === "all") return true;
        if (filter === "marks") return isMarkHighlight(h.source);
        return h.source === filter;
      })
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

  const filteredStickies = useMemo(() => {
    if (filter === "marks" || filter === "mouse-highlight" || filter === "bookmarks") return [];
    return stickies.filter((s) => {
      if (!q) return true;
      return s.typedText.toLowerCase().includes(q);
    });
  }, [filter, q, stickies]);

  const filteredBookmarks = useMemo(() => {
    if (!bookmarks || (filter !== "all" && filter !== "bookmarks")) return [];
    return [...bookmarks]
      .filter((bm) => {
        if (!q) return true;
        return (
          bm.label.toLowerCase().includes(q) ||
          bm.note.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const pa = pageNumberById.get(a.pageId) ?? a.pageIndex + 1;
        const pb = pageNumberById.get(b.pageId) ?? b.pageIndex + 1;
        if (pa !== pb) return pa - pb;
        return a.createdAt.localeCompare(b.createdAt);
      });
  }, [bookmarks, filter, pageNumberById, q]);

  if (!open) return null;

  const totalCount = highlights.length + stickies.length + (bookmarks?.length ?? 0);
  const visibleCount =
    filteredHighlights.length + filteredStickies.length + filteredBookmarks.length;

  const filterTabs: Array<{ id: FilterKind; label: string }> = [
    { id: "all", label: "All" },
    { id: "marks", label: "Marks" },
    { id: "mouse-highlight", label: "Highlights" },
    { id: "notes", label: "Notes" },
    ...(hasBookmarksProp ? [{ id: "bookmarks" as const, label: "Bookmarks" }] : []),
  ];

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
            placeholder={
              hasBookmarksProp
                ? "Search marks, highlights, notes & bookmarks…"
                : "Search marks, highlights & sticky notes…"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="drawer-filters" role="tablist" style={{ flexWrap: "wrap" }}>
          {filterTabs.map((tab) => (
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
                Underline or circle with your <strong>Pencil</strong>, highlight with the{" "}
                <strong>Line-Aware Highlighter</strong>, or attach a <strong>Sticky Note</strong>—
                everything stays indexed here for one-click jumping.
              </>
            ) : query.trim() ? (
              <>No matching entries for “{query}”.</>
            ) : filter === "bookmarks" ? (
              <>No bookmarks saved yet.</>
            ) : (
              <>No entries in this tab yet.</>
            )}
          </div>
        ) : (
          <>
            {filteredHighlights.map((hl) => {
              const pageNum = pageNumberById.get(hl.pageId) ?? 1;
              const badgeLabel = getHighlightBadgeLabel(hl.source);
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
                      <span>{badgeLabel}</span>
                      <span>· Page {pageNum}</span>
                    </span>
                    <span style={{ display: "inline-flex", gap: 2 }}>
                      <button
                        type="button"
                        className="highlight-card-delete"
                        title="Add a note (linked sticky)"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCreateStickyForHighlight(hl);
                        }}
                      >
                        <StickyIcon size={13} />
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

            {filteredStickies.map((s) => {
              const anchorCount = (s.anchors ?? []).length;
              const pageNum = s.pageId
                ? pageNumberById.get(s.pageId)
                : s.anchors?.[0]?.pageId
                  ? pageNumberById.get(s.anchors[0].pageId)
                  : undefined;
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
                      <span>
                        Sticky Note
                        {anchorCount > 0 ? ` · ${anchorCount} linked` : ""}
                        {s.folded ? " (Folded)" : ""}
                      </span>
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
                      (s.inkStrokes.length > 0 ? "Handwritten note" : "Empty sticky note")}
                  </p>
                </div>
              );
            })}

            {filteredBookmarks.map((bm) => {
              const pageNum = pageNumberById.get(bm.pageId) ?? bm.pageIndex + 1;
              const loc = formatBookmarkLocation(bm, frames.length, pageNum);
              const title = bm.label.trim() || bm.excerpt || `${loc} Bookmark`;
              const showExcerpt = bm.excerpt && bm.excerpt.trim() !== title.trim();
              return (
                <div
                  key={bm.id}
                  role="button"
                  tabIndex={0}
                  className="highlight-card"
                  onClick={() => onJumpToBookmark?.(bm)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onJumpToBookmark?.(bm);
                    }
                  }}
                >
                  <div className="highlight-card-meta">
                    <span className="highlight-card-badge">
                      <Bookmark size={12} />
                      <span>{bm.kind === "auto" ? "Reading Spot" : "Bookmark"}</span>
                      <span>· {loc}</span>
                    </span>
                    {onDeleteBookmark && (
                      <button
                        type="button"
                        className="highlight-card-delete"
                        title="Delete bookmark"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteBookmark(bm.id);
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  <p className="highlight-card-quote">{title}</p>
                  {showExcerpt && (
                    <div className="highlight-card-context">“{bm.excerpt}”</div>
                  )}
                  {bm.note.trim() && (
                    <div className="highlight-card-context">{bm.note.trim()}</div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>
    </aside>
  );
};
