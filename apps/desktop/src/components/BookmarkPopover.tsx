import React, { useEffect, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, Plus, Trash2 } from "lucide-react";
import type { BookmarkEntry } from "@marginalia/shared";

interface BookmarkPopoverProps {
  bookmarks: BookmarkEntry[];
  currentPageNumber: number;
  currentZoomPercent: number;
  onSaveManualBookmark: (label: string, note: string) => void;
  onJumpToBookmark: (bookmark: BookmarkEntry) => void;
  onDeleteBookmark: (id: string) => void;
}

export const BookmarkPopover: React.FC<BookmarkPopoverProps> = ({
  bookmarks,
  currentPageNumber,
  currentZoomPercent,
  onSaveManualBookmark,
  onJumpToBookmark,
  onDeleteBookmark,
}) => {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const manualBookmarks = bookmarks.filter((b) => b.kind === "manual");
  const autoBookmark = bookmarks.find((b) => b.kind === "auto");
  const hasCurrentPageBookmark = manualBookmarks.some(
    (b) => b.pageIndex + 1 === currentPageNumber,
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveManualBookmark(label.trim() || `Page ${currentPageNumber}`, note.trim());
    setLabel("");
    setNote("");
  };

  return (
    <div ref={wrapRef} className="export-menu-anchor">
      <button
        type="button"
        className={`chrome-btn ${open || hasCurrentPageBookmark ? "chrome-btn--active" : ""}`}
        title={`Bookmarks — auto-saves reading spot (Page ${currentPageNumber}); click to add detailed bookmark`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        {hasCurrentPageBookmark ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
        <span>Bookmark</span>
        {manualBookmarks.length > 0 && (
          <span className="badge-count">{manualBookmarks.length}</span>
        )}
      </button>

      {open && (
        <div
          className="export-popover bookmark-popover"
          role="dialog"
          aria-label="Reading bookmarks"
        >
          <div className="doc-switcher-header">
            <span>Bookmarks</span>
            <span className="doc-switcher-status">
              Auto-resume · p. {autoBookmark ? autoBookmark.pageIndex + 1 : currentPageNumber}
            </span>
          </div>

          <form className="bookmark-form" onSubmit={handleSubmit}>
            <input
              type="text"
              className="bookmark-input"
              placeholder={`Bookmark label (default: Page ${currentPageNumber})`}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <textarea
              className="bookmark-textarea"
              rows={2}
              placeholder="Optional detailed note for this mark…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button type="submit" className="bookmark-save-btn">
              <Plus size={13} />
              <span>
                Save at Page {currentPageNumber} ({currentZoomPercent}%)
              </span>
            </button>
          </form>

          {manualBookmarks.length > 0 && (
            <div className="doc-switcher-list bookmark-list">
              {manualBookmarks.map((bm) => (
                <div key={bm.id} className="bookmark-row">
                  <button
                    type="button"
                    className="bookmark-jump-btn"
                    onClick={() => {
                      onJumpToBookmark(bm);
                      setOpen(false);
                    }}
                  >
                    <span className="bookmark-row-title">
                      {bm.label || `Page ${bm.pageIndex + 1}`}
                    </span>
                    <span className="bookmark-row-meta">
                      Page {bm.pageIndex + 1} · {Math.round(bm.scale * 100)}%
                      {bm.note ? ` · ${bm.note}` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="highlight-card-delete"
                    title="Remove bookmark"
                    onClick={() => onDeleteBookmark(bm.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
