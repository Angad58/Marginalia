import React, { useEffect, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, Plus, Trash2 } from "lucide-react";
import type { BookmarkEntry } from "@marginalia/shared";
import { formatBookmarkLocation } from "../documents/bookmarkAnchors";

interface BookmarkPopoverProps {
  bookmarks: BookmarkEntry[];
  currentPageNumber: number;
  totalPages?: number;
  currentLineExcerpt?: string;
  currentScrollPercent?: number;
  currentZoomPercent: number;
  open?: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
  /** When true, renders only the floating dialog panel (anchored top-right below top chrome). */
  dialogOnly?: boolean;
  onSaveManualBookmark: (label: string, note: string) => void;
  onJumpToBookmark: (bookmark: BookmarkEntry) => void;
  onDeleteBookmark: (id: string) => void;
}

export const BookmarkPopover: React.FC<BookmarkPopoverProps> = ({
  bookmarks,
  currentPageNumber,
  totalPages = 1,
  currentLineExcerpt,
  currentScrollPercent,
  currentZoomPercent,
  open: controlledOpen,
  onOpenChange,
  dialogOnly = false,
  onSaveManualBookmark,
  onJumpToBookmark,
  onDeleteBookmark,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(open) : next;
    if (controlledOpen === undefined) setUncontrolledOpen(resolved);
    onOpenChange?.(resolved);
  };
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const manualBookmarks = bookmarks.filter((b) => b.kind === "manual");
  const autoBookmark = bookmarks.find((b) => b.kind === "auto");
  const isMultiPage = totalPages > 1;
  const currentLocationLabel = isMultiPage
    ? `Page ${currentPageNumber}`
    : typeof currentScrollPercent === "number"
      ? `${Math.round(currentScrollPercent)}%`
      : "current line";
  const autoStatusText = autoBookmark
    ? isMultiPage
      ? `Auto-resume · p. ${autoBookmark.pageIndex + 1}`
      : typeof autoBookmark.scrollPercent === "number"
        ? `Auto-resume · ${Math.round(autoBookmark.scrollPercent)}%`
        : "Auto-resume · Line saved"
    : `Auto-resume · ${currentLocationLabel}`;
  const defaultPlaceholderLabel = currentLineExcerpt
    ? `“${currentLineExcerpt}”`
    : currentLocationLabel;
  const hasCurrentSpotBookmark = manualBookmarks.some((b) =>
    isMultiPage ? b.pageIndex + 1 === currentPageNumber : true,
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-bookmark-trigger], [data-overflow-item-id="bookmark"]')) return;
      if (wrapRef.current && !wrapRef.current.contains(target)) {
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
    onSaveManualBookmark(
      label.trim() || currentLineExcerpt || (isMultiPage ? `Page ${currentPageNumber}` : currentLocationLabel),
      note.trim(),
    );
    setLabel("");
    setNote("");
  };

  const renderPanelContent = () => (
    <>
      <div className="doc-switcher-header">
        <span>Bookmarks</span>
        <span className="doc-switcher-status">{autoStatusText}</span>
      </div>

      {currentLineExcerpt && (
        <div
          className="bookmark-current-line-preview"
          title={currentLineExcerpt}
        >
          Line: “{currentLineExcerpt}”
        </div>
      )}

      <form className="bookmark-form" onSubmit={handleSubmit}>
        <input
          type="text"
          className="bookmark-input"
          placeholder={`Label (default: ${defaultPlaceholderLabel})`}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <textarea
          className="bookmark-textarea"
          rows={2}
          placeholder="Optional detailed note for this line…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button type="submit" className="bookmark-save-btn">
          <Plus size={13} />
          <span>
            Bookmark line ({currentLocationLabel} · {currentZoomPercent}%)
          </span>
        </button>
      </form>

      {manualBookmarks.length > 0 && (
        <div className="doc-switcher-list bookmark-list">
          {manualBookmarks.map((bm) => {
            const loc = formatBookmarkLocation(bm, totalPages);
            const titleText = bm.label.trim() || bm.excerpt || loc;
            const showExcerptSub =
              bm.excerpt && bm.excerpt.trim() !== titleText.trim();
            return (
              <div key={bm.id} className="bookmark-row">
                <button
                  type="button"
                  className="bookmark-jump-btn"
                  onClick={() => {
                    onJumpToBookmark(bm);
                    setOpen(false);
                  }}
                >
                  <span className="bookmark-row-title">{titleText}</span>
                  <span className="bookmark-row-meta">
                    {loc}
                    {showExcerptSub ? ` · “${bm.excerpt}”` : ""}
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
            );
          })}
        </div>
      )}
    </>
  );

  if (dialogOnly) {
    if (!open) return null;
    return (
      <div
        ref={wrapRef}
        className="export-popover bookmark-popover bookmark-popover--floating"
        role="dialog"
        aria-label="Reading bookmarks"
        style={{ position: "fixed", top: 60, right: 16, zIndex: 90 }}
      >
        {renderPanelContent()}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="export-menu-anchor">
      <button
        type="button"
        data-bookmark-trigger="true"
        className={`chrome-btn ${open || hasCurrentSpotBookmark ? "chrome-btn--active" : ""}`}
        title={`Bookmarks — auto-saves reading line (${currentLocationLabel}); click to bookmark this line`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        {hasCurrentSpotBookmark ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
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
          {renderPanelContent()}
        </div>
      )}
    </div>
  );
};
