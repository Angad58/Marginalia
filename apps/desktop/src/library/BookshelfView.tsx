import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlignLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckSquare,
  Download,
  FileText,
  FileUp,
  Globe,
  HardDrive,
  Highlighter,
  Pencil,
  Plus,
  Search,
  Square,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { DocumentMeta } from "@marginalia/shared";
import { ThemePicker } from "../components/ThemePicker";
import type { StoredDocumentBundle } from "../storage/libraryBridge";
import type { PaperBgConfig } from "../styles/paperBackground";
import type { ThemeAppearance, ThemeFamilyId } from "../styles/themes";
import { searchLibraryBundles, type GlobalSearchHit } from "./librarySearch";

export interface DocumentJumpTarget {
  highlightId?: string;
  stickyId?: string;
  blockId?: string;
}

interface BookshelfViewProps {
  open: boolean;
  bundles: StoredDocumentBundle[];
  activeDocId: string;
  hasActiveSession: boolean;
  themeFamily: ThemeFamilyId;
  appearance: ThemeAppearance;
  paperBg?: PaperBgConfig;
  onChangeThemeFamily: (family: ThemeFamilyId) => void;
  onChangeAppearance: (appearance: ThemeAppearance) => void;
  onChangePaperBg?: (next: PaperBgConfig) => void;
  onResumeReading: () => void;
  onOpenDocument: (docId: string, jumpTarget?: DocumentJumpTarget) => void;
  onOpenPdfPicker: () => void;
  onOpenBackupModal: () => void;
  onExportDocumentPdf: (docId: string) => void;
  onRenameDocument: (docId: string, nextTitle: string) => Promise<void>;
  onUpdateDocumentTags: (docId: string, nextTags: string[]) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onDeleteDocuments: (docIds: string[]) => Promise<void>;
}

type SourceFilter = "all" | "pdf" | "web";

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatHost(url?: string): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function sourceLabel(source: DocumentMeta["source"]): string {
  if (source === "pdf") return "PDF";
  if (source === "web") return "Web";
  return "Sample";
}

export const BookshelfView: React.FC<BookshelfViewProps> = ({
  open,
  bundles,
  activeDocId,
  hasActiveSession,
  themeFamily,
  appearance,
  paperBg,
  onChangeThemeFamily,
  onChangeAppearance,
  onChangePaperBg,
  onResumeReading,
  onOpenDocument,
  onOpenPdfPicker,
  onOpenBackupModal,
  onExportDocumentPdf,
  onRenameDocument,
  onUpdateDocumentTags,
  onDeleteDocument,
  onDeleteDocuments,
}) => {
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [addingTagId, setAddingTagId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Batch Select & Delete state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [holdingDeleteId, setHoldingDeleteId] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const filterGroupRef = useRef<HTMLDivElement | null>(null);
  const [filterGlide, setFilterGlide] = useState<{ left: number; width: number } | null>(null);
  const deleteHoldTimerRef = useRef<number | null>(null);
  const deleteHoldTriggeredRef = useRef(false);

  const clearDeleteHold = () => {
    if (deleteHoldTimerRef.current !== null) {
      window.clearTimeout(deleteHoldTimerRef.current);
      deleteHoldTimerRef.current = null;
    }
    setHoldingDeleteId(null);
  };

  useEffect(() => {
    return () => clearDeleteHold();
  }, []);

  // Tab Pill Glide for source filter tabs (All / PDFs / Web Articles)
  useEffect(() => {
    const group = filterGroupRef.current;
    if (!group) return;
    const activeBtn = group.querySelector<HTMLButtonElement>(".bookshelf-chip--active");
    if (!activeBtn) return;
    setFilterGlide({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth });
  }, [sourceFilter, bundles.length, open]);

  useEffect(() => {
    if (!open) {
      setSelectMode(false);
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editingTitleId) {
          setEditingTitleId(null);
        } else if (addingTagId) {
          setAddingTagId(null);
        } else if (selectMode) {
          setSelectMode(false);
          setSelectedIds(new Set());
          setConfirmBulkDelete(false);
        } else if (query) {
          setQuery("");
        } else if (hasActiveSession) {
          onResumeReading();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addingTagId, editingTitleId, hasActiveSession, onResumeReading, open, query, selectMode]);

  // Keep selectedIds synced if bundles change
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(bundles.map((b) => b.meta.id));
      const next = new Set(Array.from(prev).filter((id) => valid.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [bundles]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const b of bundles) {
      for (const t of b.meta.tags ?? []) {
        if (t.trim()) set.add(t.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [bundles]);

  const counts = useMemo(() => {
    let pdf = 0;
    let web = 0;
    for (const b of bundles) {
      if (b.meta.source === "pdf") pdf += 1;
      if (b.meta.source === "web") web += 1;
    }
    return { all: bundles.length, pdf, web };
  }, [bundles]);

  const filteredBundles = useMemo(() => {
    return bundles.filter((b) => {
      if (sourceFilter === "pdf" && b.meta.source !== "pdf") return false;
      if (sourceFilter === "web" && b.meta.source !== "web") return false;
      if (tagFilter && !(b.meta.tags ?? []).includes(tagFilter)) return false;
      return true;
    });
  }, [bundles, sourceFilter, tagFilter]);

  const searchHits = useMemo<GlobalSearchHit[]>(() => {
    if (!query.trim()) return [];
    return searchLibraryBundles(bundles, query);
  }, [bundles, query]);

  if (!open) return null;

  const toggleSelectDoc = (docId: string) => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const handleExitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
  };

  const handleDeletePointerDown = (docId: string, e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.stopPropagation();
    deleteHoldTriggeredRef.current = false;
    clearDeleteHold();
    setHoldingDeleteId(docId);
    deleteHoldTimerRef.current = window.setTimeout(() => {
      deleteHoldTriggeredRef.current = true;
      setHoldingDeleteId(null);
      setConfirmDeleteId(null);
      setConfirmBulkDelete(false);
      setSelectMode(true);
      setSelectedIds(new Set([docId]));
    }, 420);
  };

  const handleSelectAllFiltered = () => {
    setConfirmBulkDelete(false);
    setSelectedIds(new Set(filteredBundles.map((b) => b.meta.id)));
  };

  const handleBulkDeleteConfirmed = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setConfirmBulkDelete(false);
    setSelectedIds(new Set());
    setSelectMode(false);
    await onDeleteDocuments(ids);
  };

  const commitRename = async (docId: string) => {
    const trimmed = titleDraft.trim();
    setEditingTitleId(null);
    if (trimmed) {
      await onRenameDocument(docId, trimmed);
    }
  };

  const commitAddTag = async (bundle: StoredDocumentBundle) => {
    const cleaned = tagDraft.trim().toLowerCase();
    setAddingTagId(null);
    setTagDraft("");
    if (!cleaned) return;
    const existing = bundle.meta.tags ?? [];
    if (existing.includes(cleaned)) return;
    await onUpdateDocumentTags(bundle.meta.id, [...existing, cleaned]);
  };

  const removeTag = async (bundle: StoredDocumentBundle, tag: string) => {
    const next = (bundle.meta.tags ?? []).filter((t) => t !== tag);
    await onUpdateDocumentTags(bundle.meta.id, next);
  };

  return (
    <div className="bookshelf-overlay" role="main" aria-label="Marginalia Home Library">
      <div className="bookshelf-shell">
        <header className="bookshelf-header">
          <div className="bookshelf-title-block">
            <div className="home-brand-block">
              <span className="brand-nib brand-nib--lg">M</span>
              <div className="bookshelf-heading">
                <h1>Marginalia</h1>
                <span className="bookshelf-subtitle">
                  {bundles.length} {bundles.length === 1 ? "document" : "documents"} · saved locally
                </span>
              </div>
            </div>
          </div>

          <div className="bookshelf-search-box">
            <Search size={15} className="bookshelf-search-icon" />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              placeholder="Search across all books, underlines, highlights & sticky notes…"
              aria-label="Global search across library"
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="bookshelf-search-clear"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  searchInputRef.current?.focus();
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="bookshelf-header-actions">
            <button
              type="button"
              className="bookshelf-back-btn"
              title="Create a 100% full backup or import a previous backup"
              onClick={onOpenBackupModal}
            >
              <HardDrive size={14} />
              <span>Backup &amp; Import</span>
            </button>

            <button
              type="button"
              className="bookshelf-primary-btn"
              onClick={onOpenPdfPicker}
            >
              <FileUp size={15} />
              <span>Open PDF</span>
            </button>

            {hasActiveSession && (
              <button
                type="button"
                className="bookshelf-back-btn"
                title="Return to your active reading desk"
                onClick={onResumeReading}
              >
                <span>Resume</span>
                <ArrowRight size={14} />
              </button>
            )}

            <ThemePicker
              family={themeFamily}
              appearance={appearance}
              paperBg={paperBg}
              onChangeFamily={onChangeThemeFamily}
              onChangeAppearance={onChangeAppearance}
              onChangePaperBg={onChangePaperBg}
            />
          </div>
        </header>

        {/* Batch Select & Delete Action Bar */}
        {selectMode && (
          <div className="bookshelf-select-bar" role="region" aria-label="Batch selection actions">
            <span className="bookshelf-select-count">
              {selectedIds.size} selected
            </span>
            <div className="bookshelf-select-btns">
              <button
                type="button"
                className="bookshelf-chip"
                onClick={handleSelectAllFiltered}
              >
                Select All ({filteredBundles.length})
              </button>
              <button
                type="button"
                className="bookshelf-chip"
                disabled={selectedIds.size === 0}
                onClick={() => {
                  setSelectedIds(new Set());
                  setConfirmBulkDelete(false);
                }}
              >
                Clear
              </button>

              {confirmBulkDelete ? (
                <div className="book-delete-confirm">
                  <button
                    type="button"
                    className="book-delete-yes"
                    onClick={() => void handleBulkDeleteConfirmed()}
                  >
                    Confirm Delete ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    className="book-delete-no"
                    onClick={() => setConfirmBulkDelete(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="bookshelf-danger-btn"
                  disabled={selectedIds.size === 0}
                  onClick={() => setConfirmBulkDelete(true)}
                >
                  <Trash2 size={13} />
                  <span>Delete Selected ({selectedIds.size})</span>
                </button>
              )}

              <button
                type="button"
                className="bookshelf-chip"
                onClick={handleExitSelectMode}
              >
                Done
              </button>
            </div>
          </div>
        )}

        {/* Global Search Results Section */}
        {query.trim().length > 0 && (
          <section className="bookshelf-search-results" aria-label="Global search results">
            <div className="bookshelf-section-header">
              <h2>
                Search Matches <span>({searchHits.length})</span>
              </h2>
              <span className="bookshelf-section-hint">
                Click any match to open the document and jump straight to that line
              </span>
            </div>

            {searchHits.length === 0 ? (
              <div className="bookshelf-empty-search">
                No titles, underlined passages, highlights, or sticky notes match “{query.trim()}”.
              </div>
            ) : (
              <div className="search-hits-list">
                {searchHits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    className="search-hit-row"
                    onClick={() => {
                      onOpenDocument(hit.docId, {
                        highlightId: hit.highlightId,
                        stickyId: hit.stickyId,
                        blockId: hit.blockId,
                      });
                    }}
                  >
                    <span className={`search-hit-badge search-hit-badge--${hit.kind}`}>
                      {hit.kind === "sticky" ? (
                        <StickyNote size={12} />
                      ) : hit.kind === "body" ? (
                        <AlignLeft size={12} />
                      ) : hit.kind === "document" ? (
                        hit.docSource === "pdf" ? (
                          <FileText size={12} />
                        ) : hit.docSource === "web" ? (
                          <Globe size={12} />
                        ) : (
                          <BookOpen size={12} />
                        )
                      ) : (
                        <Highlighter size={12} />
                      )}
                      <span>
                        {hit.kind === "underline"
                          ? "Underline"
                          : hit.kind === "highlight"
                            ? "Highlight"
                            : hit.kind === "sticky"
                              ? "Sticky Note"
                              : hit.kind === "body"
                                ? "Body"
                                : sourceLabel(hit.docSource)}
                      </span>
                    </span>

                    <div className="search-hit-body">
                      <div className="search-hit-meta">
                        <strong>{hit.docTitle}</strong>
                        {hit.pageNumber && <span>Page {hit.pageNumber}</span>}
                      </div>
                      <p className="search-hit-snippet">“{hit.snippet}”</p>
                      {hit.context && hit.context !== hit.snippet && (
                        <p className="search-hit-context">{hit.context}</p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Source & Tag Filters (with smooth Tab Pill Glide) */}
        <div className="bookshelf-filters">
          <div
            ref={filterGroupRef}
            className="bookshelf-filter-group bookshelf-filter-group--glided"
            role="tablist"
            aria-label="Filter by source"
          >
            {filterGlide && (
              <span
                className="tab-pill-glider"
                aria-hidden="true"
                style={{
                  transform: `translateX(${filterGlide.left}px)`,
                  width: filterGlide.width,
                }}
              />
            )}
            <button
              type="button"
              className={`bookshelf-chip bookshelf-chip--tab ${sourceFilter === "all" ? "bookshelf-chip--active" : ""}`}
              onClick={() => setSourceFilter("all")}
            >
              All ({counts.all})
            </button>
            <button
              type="button"
              className={`bookshelf-chip bookshelf-chip--tab ${sourceFilter === "pdf" ? "bookshelf-chip--active" : ""}`}
              onClick={() => setSourceFilter("pdf")}
            >
              <FileText size={13} />
              <span>PDFs ({counts.pdf})</span>
            </button>
            <button
              type="button"
              className={`bookshelf-chip bookshelf-chip--tab ${sourceFilter === "web" ? "bookshelf-chip--active" : ""}`}
              onClick={() => setSourceFilter("web")}
            >
              <Globe size={13} />
              <span>Web Articles ({counts.web})</span>
            </button>
          </div>

          {allTags.length > 0 && (
            <div className="bookshelf-filter-group">
              <span className="bookshelf-filter-label">
                <Tag size={12} />
                Tags:
              </span>
              {tagFilter && (
                <button
                  type="button"
                  className="bookshelf-chip"
                  onClick={() => setTagFilter(null)}
                >
                  All tags
                </button>
              )}
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`bookshelf-chip ${tagFilter === tag ? "bookshelf-chip--active" : ""}`}
                  onClick={() => setTagFilter((curr) => (curr === tag ? null : tag))}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Visual Cover Grid */}
        <div className="bookshelf-scroll">
          {filteredBundles.length === 0 ? (
            <div className="bookshelf-empty-state">
              <BookOpen size={28} />
              <h3>No documents in this filter yet</h3>
              <p>Open a PDF, clip any article from Chrome, or import a Marginalia backup.</p>
            </div>
          ) : (
            <div className="bookshelf-grid">
              {filteredBundles.map((bundle) => {
                const { meta } = bundle;
                const isActive = hasActiveSession && meta.id === activeDocId;
                const isSelected = selectedIds.has(meta.id);
                const highlightCount = bundle.highlights?.length ?? 0;
                const stickyCount = bundle.stickies?.length ?? 0;
                const strokeCount = bundle.strokes?.length ?? 0;
                const firstQuote = bundle.highlights?.[0]?.exactText;
                const firstSticky = bundle.stickies?.find((s) => s.typedText.trim())?.typedText.trim();
                const host = formatHost(meta.sourceUrl);
                const isEditingTitle = editingTitleId === meta.id;
                const isAddingTag = addingTagId === meta.id;
                const isConfirmingDelete = confirmDeleteId === meta.id;

                return (
                  <article
                    key={meta.id}
                    className={`book-card ${isActive ? "book-card--active" : ""} ${isSelected ? "book-card--selected" : ""}`}
                  >
                    {/* Visual Book / Page Cover Preview */}
                    <div
                      className={`book-cover book-cover--${meta.source}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (selectMode) toggleSelectDoc(meta.id);
                        else onOpenDocument(meta.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          if (selectMode) toggleSelectDoc(meta.id);
                          else onOpenDocument(meta.id);
                        }
                      }}
                    >
                      <div className="book-cover-spine" />
                      <div className="book-cover-top">
                        <span className="book-source-pill">
                          {meta.source === "pdf" ? (
                            <FileText size={11} />
                          ) : meta.source === "web" ? (
                            <Globe size={11} />
                          ) : (
                            <BookOpen size={11} />
                          )}
                          <span>{sourceLabel(meta.source)}</span>
                        </span>

                        {selectMode ? (
                          <span
                            className={`book-select-check ${isSelected ? "book-select-check--checked" : ""}`}
                            aria-checked={isSelected}
                          >
                            {isSelected ? <CheckSquare size={16} /> : <Square size={16} />}
                          </span>
                        ) : (
                          isActive && <span className="book-open-badge">Open</span>
                        )}
                      </div>

                      <div className="book-cover-excerpt">
                        {firstQuote ? (
                          <p className="book-cover-quote">“{firstQuote}”</p>
                        ) : firstSticky ? (
                          <p className="book-cover-quote">{firstSticky}</p>
                        ) : (
                          <div className="book-cover-lines" aria-hidden="true">
                            <span style={{ width: "86%" }} />
                            <span style={{ width: "94%" }} />
                            <span style={{ width: "72%" }} />
                            <span style={{ width: "60%" }} />
                          </div>
                        )}
                      </div>

                      <div className="book-cover-footer">
                        <span>
                          {meta.pageCount} {meta.pageCount === 1 ? "page" : "pages"}
                        </span>
                        <span>{formatRelativeTime(meta.updatedAt)}</span>
                      </div>
                    </div>

                    {/* Metadata & Actions */}
                    <div className="book-card-body">
                      {isEditingTitle ? (
                        <form
                          className="book-rename-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void commitRename(meta.id);
                          }}
                        >
                          <input
                            type="text"
                            value={titleDraft}
                            autoFocus
                            onChange={(e) => setTitleDraft(e.target.value)}
                            onBlur={() => void commitRename(meta.id)}
                          />
                          <button type="submit" aria-label="Save title">
                            <Check size={13} />
                          </button>
                        </form>
                      ) : (
                        <div className="book-card-title-row">
                          <h3
                            title={meta.title}
                            onClick={() => {
                              if (selectMode) toggleSelectDoc(meta.id);
                              else onOpenDocument(meta.id);
                            }}
                          >
                            {meta.title}
                          </h3>
                          {!selectMode && (
                            <button
                              type="button"
                              className="book-icon-btn"
                              title="Rename document"
                              aria-label={`Rename ${meta.title}`}
                              onClick={() => {
                                setEditingTitleId(meta.id);
                                setTitleDraft(meta.title);
                              }}
                            >
                              <Pencil size={12} />
                            </button>
                          )}
                        </div>
                      )}

                      <div className="book-card-stats">
                        {host && <span className="book-host">{host}</span>}
                        <span>
                          {highlightCount} {highlightCount === 1 ? "mark" : "marks"} ·{" "}
                          {stickyCount} {stickyCount === 1 ? "note" : "notes"}
                          {strokeCount > 0 ? ` · ${strokeCount} ink` : ""}
                        </span>
                      </div>

                      {/* Tags row */}
                      <div className="book-tags-row">
                        {(meta.tags ?? []).map((tag) => (
                          <span key={tag} className="book-tag-chip">
                            #{tag}
                            {!selectMode && (
                              <button
                                type="button"
                                aria-label={`Remove tag ${tag}`}
                                onClick={() => void removeTag(bundle, tag)}
                              >
                                <X size={10} />
                              </button>
                            )}
                          </span>
                        ))}

                        {!selectMode &&
                          (isAddingTag ? (
                            <form
                              className="book-tag-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void commitAddTag(bundle);
                              }}
                            >
                              <input
                                type="text"
                                value={tagDraft}
                                placeholder="tag name"
                                autoFocus
                                onChange={(e) => setTagDraft(e.target.value)}
                                onBlur={() => void commitAddTag(bundle)}
                              />
                            </form>
                          ) : (
                            <button
                              type="button"
                              className="book-add-tag-btn"
                              onClick={() => {
                                setAddingTagId(meta.id);
                                setTagDraft("");
                              }}
                            >
                              <Plus size={10} />
                              <span>tag</span>
                            </button>
                          ))}
                      </div>

                      <div className="book-card-actions">
                        {selectMode ? (
                          <button
                            type="button"
                            className="book-open-btn"
                            onClick={() => toggleSelectDoc(meta.id)}
                          >
                            {isSelected ? "Selected" : "Select"}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="book-open-btn"
                              onClick={() => onOpenDocument(meta.id)}
                            >
                              {(() => {
                                const autoBm = (bundle.bookmarks ?? []).find((b) => b.kind === "auto");
                                const isMultiPage = meta.pageCount > 1;
                                const resumeSuffix = !autoBm
                                  ? ""
                                  : isMultiPage && autoBm.pageIndex > 0
                                    ? ` · p. ${autoBm.pageIndex + 1}`
                                    : !isMultiPage &&
                                        typeof autoBm.scrollPercent === "number" &&
                                        autoBm.scrollPercent >= 2
                                      ? ` · ${Math.round(autoBm.scrollPercent)}%`
                                      : "";
                                return isActive
                                  ? `Continue Reading${resumeSuffix}`
                                  : `Open${resumeSuffix}`;
                              })()}
                            </button>

                            <button
                              type="button"
                              className="book-icon-btn"
                              title="Export document & all notes as PDF"
                              aria-label={`Export ${meta.title} as PDF`}
                              onClick={() => onExportDocumentPdf(meta.id)}
                            >
                              <Download size={13} />
                            </button>

                            {isConfirmingDelete ? (
                              <div className="book-delete-confirm">
                                <button
                                  type="button"
                                  className="book-delete-yes"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    void onDeleteDocument(meta.id);
                                  }}
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  className="book-delete-no"
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className={`book-icon-btn book-icon-btn--danger hold-ring-btn ${holdingDeleteId === meta.id ? "hold-ring-btn--active" : ""}`}
                                title="Click to delete · Hold to select multiple"
                                aria-label={`Delete ${meta.title}`}
                                onPointerDown={(e) => handleDeletePointerDown(meta.id, e)}
                                onPointerUp={clearDeleteHold}
                                onPointerLeave={clearDeleteHold}
                                onPointerCancel={clearDeleteHold}
                                onClick={() => {
                                  if (deleteHoldTriggeredRef.current) {
                                    deleteHoldTriggeredRef.current = false;
                                    return;
                                  }
                                  setConfirmDeleteId(meta.id);
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
