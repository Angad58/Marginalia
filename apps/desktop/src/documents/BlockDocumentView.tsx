import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import {
  AlertTriangle,
  ChevronRight,
  Info,
  Lightbulb,
  Quote,
  StickyNote as NoteIcon,
  X,
} from "lucide-react";
import type {
  Block,
  InlineMark,
  InlineNode,
  MarginaliaBlockDocument,
} from "@marginalia/shared";
import type { ActiveTool } from "../state/studioState";
import type { BlockLayoutRegistry } from "./blockLayoutMap";
import "../styles/blockDoc.css";

export interface BlockDocumentViewProps {
  pageId: string;
  blockDoc: MarginaliaBlockDocument;
  /** Optional subset of top-level block IDs to display on this page */
  blockIds?: string[];
  frameWidth?: number;
  frameHeight?: number;
  openDisclosures?: Record<string, boolean>;
  activeTabs?: Record<string, string>;
  activeTool?: ActiveTool;
  isFirstPage?: boolean;
  layoutRegistry?: BlockLayoutRegistry;
  highlightedBlockId?: string | null;
  onToggleDisclosure?: (blockId: string) => void;
  onSelectTab?: (tabsBlockId: string, tabId: string) => void;
  onOpenExternalUrl?: (url: string) => void;
  onJumpInternalBlock?: (blockId: string) => void;
  onMeasuredHeight?: (pageId: string, height: number) => void;
}

const TAP_MAX_TRAVEL_PX = 6;
const HTTP_URL_RE = /^https?:\/\//i;

function isSafeHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!HTTP_URL_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isSafeExternalUrl(url: string): boolean {
  return isSafeHttpUrl(url);
}

function sanitizeSvgMarkup(rawSvg: string): string {
  if (!rawSvg.trim()) return "";
  if (typeof DOMPurify?.sanitize !== "function") return "";
  return DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["script", "foreignObject"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "contenteditable"],
  });
}

function sanitizeMathMl(rawMathMl: string): string {
  if (!rawMathMl.trim()) return "";
  if (typeof DOMPurify?.sanitize !== "function") return "";
  return DOMPurify.sanitize(rawMathMl, {
    USE_PROFILES: { mathMl: true },
    FORBID_TAGS: ["script"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "contenteditable"],
  });
}

function sanitizeRawFragment(rawHtml: string): string {
  if (!rawHtml.trim()) return "";
  if (typeof DOMPurify?.sanitize !== "function") return "";
  return DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: [
      "script",
      "iframe",
      "object",
      "embed",
      "form",
      "input",
      "textarea",
      "select",
      "style",
    ],
    FORBID_ATTR: [
      "onerror",
      "onload",
      "onclick",
      "onmouseover",
      "onfocus",
      "contenteditable",
    ],
  });
}

function wrapTextWithMarks(
  content: React.ReactNode,
  marks: InlineMark[] | undefined,
  keyPrefix: string,
): React.ReactNode {
  if (!marks || marks.length === 0) return content;
  let node = content;
  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i]!;
    const key = `${keyPrefix}-m${i}`;
    switch (mark) {
      case "bold":
        node = <strong key={key}>{node}</strong>;
        break;
      case "italic":
        node = <em key={key}>{node}</em>;
        break;
      case "underline":
        node = <u key={key}>{node}</u>;
        break;
      case "strike":
        node = <s key={key}>{node}</s>;
        break;
      case "code":
        node = (
          <code key={key} className="mg-inline-code">
            {node}
          </code>
        );
        break;
      case "sup":
        node = <sup key={key}>{node}</sup>;
        break;
      case "sub":
        node = <sub key={key}>{node}</sub>;
        break;
      case "highlight":
        node = (
          <mark key={key} className="mg-mark">
            {node}
          </mark>
        );
        break;
      case "kbd":
        node = (
          <kbd key={key} className="mg-kbd">
            {node}
          </kbd>
        );
        break;
      case "smallcaps":
        node = (
          <span key={key} className="mg-smallcaps">
            {node}
          </span>
        );
        break;
      default: {
        const _exhaustive: never = mark;
        void _exhaustive;
      }
    }
  }
  return node;
}

function renderCalloutIcon(tone: "note" | "tip" | "warning" | "quote" | "info") {
  switch (tone) {
    case "tip":
      return <Lightbulb size={15} />;
    case "warning":
      return <AlertTriangle size={15} />;
    case "quote":
      return <Quote size={15} />;
    case "info":
      return <Info size={15} />;
    case "note":
    default:
      return <NoteIcon size={15} />;
  }
}

interface RenderContext {
  blockDoc: MarginaliaBlockDocument;
  activeTool: ActiveTool;
  openDisclosures: Record<string, boolean>;
  activeTabs: Record<string, string>;
  highlightedBlockId: string | null;
  openFootnoteKey: string | null;
  setOpenFootnoteKey: React.Dispatch<React.SetStateAction<string | null>>;
  copiedCodeBlockId: string | null;
  onCopyCode: (blockId: string, code: string) => void;
  onToggleDisclosure?: (blockId: string) => void;
  onSelectTab?: (tabsBlockId: string, tabId: string) => void;
  onOpenExternalUrl?: (url: string) => void;
  onJumpInternalBlock?: (blockId: string) => void;
}

function InlineList({
  inlines,
  ctx,
  keyPrefix,
}: {
  inlines: InlineNode[];
  ctx: RenderContext;
  keyPrefix: string;
}) {
  const canClickLinks = ctx.activeTool === "select";

  return (
    <>
      {inlines.map((node, idx) => {
        const key = `${keyPrefix}-i${idx}`;
        switch (node.type) {
          case "text":
            return (
              <React.Fragment key={key}>
                {wrapTextWithMarks(node.text, node.marks, key)}
              </React.Fragment>
            );
          case "link": {
            if (node.targetKind === "internal") {
              const safeInternalHref = node.targetBlockId ? `#${node.targetBlockId}` : "#";
              return (
                <a
                  key={key}
                  href={safeInternalHref}
                  className={`mg-link ${canClickLinks ? "mg-link--interactive" : "mg-link--disabled"}`}
                  data-mg-link-kind={node.targetKind}
                  data-mg-target-block={node.targetBlockId}
                  tabIndex={canClickLinks ? 0 : -1}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (ctx.activeTool !== "select") return;
                    if (node.targetBlockId) {
                      ctx.onJumpInternalBlock?.(node.targetBlockId);
                    }
                  }}
                >
                  <InlineList inlines={node.children} ctx={ctx} keyPrefix={key} />
                </a>
              );
            }

            if (!isSafeExternalUrl(node.href)) {
              return (
                <span
                  key={key}
                  className="mg-link mg-link--disabled"
                  data-mg-link-kind={node.targetKind}
                >
                  <InlineList inlines={node.children} ctx={ctx} keyPrefix={key} />
                </span>
              );
            }

            const safeExternalHref = node.href.trim();
            return (
              <a
                key={key}
                href={safeExternalHref}
                className={`mg-link ${canClickLinks ? "mg-link--interactive" : "mg-link--disabled"}`}
                data-mg-link-kind={node.targetKind}
                data-mg-target-block={node.targetBlockId}
                tabIndex={canClickLinks ? 0 : -1}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (ctx.activeTool !== "select") return;
                  if (isSafeExternalUrl(safeExternalHref)) {
                    ctx.onOpenExternalUrl?.(safeExternalHref);
                  }
                }}
              >
                <InlineList inlines={node.children} ctx={ctx} keyPrefix={key} />
              </a>
            );
          }
          case "footnote-ref": {
            const fnInstanceKey = `${key}:${node.footnoteId}`;
            const isOpen = canClickLinks && ctx.openFootnoteKey === fnInstanceKey;
            const fnBlocks = ctx.blockDoc.footnotes[node.footnoteId] ?? [];
            return (
              <sup key={key} className="mg-footnote-ref-wrap">
                <button
                  type="button"
                  className="mg-footnote-ref"
                  data-mg-footnote-id={node.footnoteId}
                  disabled={!canClickLinks}
                  aria-expanded={isOpen}
                  aria-label={`Footnote ${node.label}`}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (ctx.activeTool !== "select") return;
                    ctx.setOpenFootnoteKey((prev) =>
                      prev === fnInstanceKey ? null : fnInstanceKey,
                    );
                  }}
                >
                  {node.label}
                </button>
                {isOpen && (
                  <span
                    className="mg-footnote-popover"
                    role="dialog"
                    aria-label={`Footnote ${node.label}`}
                    data-mg-ignore-text="true"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="mg-footnote-popover-head">
                      <span>Footnote {node.label}</span>
                      <button
                        type="button"
                        className="mg-footnote-popover-close"
                        aria-label="Close footnote"
                        onClick={() => ctx.setOpenFootnoteKey(null)}
                      >
                        <X size={13} />
                      </button>
                    </span>
                    <span className="mg-footnote-popover-body">
                      {fnBlocks.length > 0 ? (
                        fnBlocks.map((fnBlock) => (
                          <BlockNode key={fnBlock.id} block={fnBlock} ctx={ctx} nested />
                        ))
                      ) : (
                        <span>Footnote #{node.footnoteId}</span>
                      )}
                    </span>
                  </span>
                )}
              </sup>
            );
          }
          case "inline-math": {
            const cleanMath = node.mathml ? sanitizeMathMl(node.mathml) : "";
            if (cleanMath) {
              return (
                <span
                  key={key}
                  className="mg-inline-math"
                  dangerouslySetInnerHTML={{ __html: cleanMath }}
                />
              );
            }
            return (
              <span key={key} className="mg-inline-math">
                {node.tex ?? node.fallbackText}
              </span>
            );
          }
          case "inline-image": {
            const asset = ctx.blockDoc.assets[node.assetId];
            const src = asset?.dataUrl || asset?.originalUrl || "";
            if (!src) {
              return (
                <span key={key} className="mg-badge mg-badge--muted">
                  {node.alt || "image"}
                </span>
              );
            }
            return (
              <img
                key={key}
                className="mg-inline-image"
                src={src}
                alt={node.alt}
                width={node.width}
                height={node.height}
                draggable={false}
              />
            );
          }
          case "badge":
            return (
              <span key={key} className={`mg-badge mg-badge--${node.tone}`}>
                {node.text}
              </span>
            );
          default: {
            const _exhaustive: never = node;
            void _exhaustive;
            return null;
          }
        }
      })}
    </>
  );
}

function useTapGuard(enabled: boolean, onActivate: () => void) {
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressedClickRef = useRef(false);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!enabled) return;
      downPosRef.current = { x: e.clientX, y: e.clientY };
      suppressedClickRef.current = false;
    },
    [enabled],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (!enabled || !downPosRef.current) return;
      const dist = Math.hypot(
        e.clientX - downPosRef.current.x,
        e.clientY - downPosRef.current.y,
      );
      downPosRef.current = null;
      if (dist >= TAP_MAX_TRAVEL_PX) {
        suppressedClickRef.current = true;
      }
    },
    [enabled],
  );

  const onClick = useCallback(
    (e: React.MouseEvent) => {
      if (!enabled) {
        e.preventDefault();
        return;
      }
      if (suppressedClickRef.current) {
        suppressedClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
      onActivate();
    },
    [enabled, onActivate],
  );

  return { onPointerDown, onPointerUp, onClick };
}

function DisclosureBlockView({
  block,
  ctx,
}: {
  block: Extract<Block, { type: "disclosure" }>;
  ctx: RenderContext;
}) {
  const isOpen = ctx.openDisclosures[block.id] ?? block.defaultOpen;
  const canToggle = ctx.activeTool === "select" || ctx.activeTool === "hand";

  const tapHandlers = useTapGuard(canToggle, () => {
    ctx.onToggleDisclosure?.(block.id);
  });

  return (
    <div
      className={`mg-disclosure mg-disclosure--${block.variant} ${isOpen ? "mg-disclosure--open" : ""}`}
    >
      <button
        type="button"
        className="mg-disclosure-toggle"
        data-mg-disclosure-toggle={block.id}
        aria-expanded={isOpen}
        disabled={!canToggle}
        onPointerDown={tapHandlers.onPointerDown}
        onPointerUp={tapHandlers.onPointerUp}
        onClick={tapHandlers.onClick}
      >
        <ChevronRight size={16} className="mg-disclosure-chevron" />
        <span className="mg-disclosure-summary">
          <InlineList inlines={block.summary} ctx={ctx} keyPrefix={`${block.id}-sum`} />
        </span>
      </button>

      <div
        className="mg-disclosure-body"
        hidden={!isOpen}
        data-mg-collapsed-host={!isOpen ? block.id : undefined}
      >
        {block.children.map((child) => (
          <BlockNode key={child.id} block={child} ctx={ctx} />
        ))}
      </div>
    </div>
  );
}

function TabButton({
  tabsBlockId,
  tabId,
  label,
  isActive,
  canToggle,
  onSelectTab,
}: {
  tabsBlockId: string;
  tabId: string;
  label: string;
  isActive: boolean;
  canToggle: boolean;
  onSelectTab?: (tabsBlockId: string, tabId: string) => void;
}) {
  const tapHandlers = useTapGuard(canToggle, () => {
    onSelectTab?.(tabsBlockId, tabId);
  });

  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      className={`mg-tab-btn ${isActive ? "mg-tab-btn--active" : ""}`}
      data-mg-tab-btn={`${tabsBlockId}:${tabId}`}
      disabled={!canToggle}
      onPointerDown={tapHandlers.onPointerDown}
      onPointerUp={tapHandlers.onPointerUp}
      onClick={tapHandlers.onClick}
    >
      {label}
    </button>
  );
}

function TabsBlockView({
  block,
  ctx,
}: {
  block: Extract<Block, { type: "tabs" }>;
  ctx: RenderContext;
}) {
  const activeTabId =
    ctx.activeTabs[block.id] ?? block.defaultTabId ?? block.tabs[0]?.id ?? "";
  const canToggle = ctx.activeTool === "select" || ctx.activeTool === "hand";

  return (
    <div className="mg-tabs">
      <div className="mg-tabs-bar" role="tablist" data-mg-ignore-text="true">
        {block.tabs.map((tab) => (
          <TabButton
            key={tab.id}
            tabsBlockId={block.id}
            tabId={tab.id}
            label={tab.label}
            isActive={tab.id === activeTabId}
            canToggle={canToggle}
            onSelectTab={ctx.onSelectTab}
          />
        ))}
      </div>

      {block.tabs.map((tab) => {
        const isTabActive = tab.id === activeTabId;
        return (
          <div
            key={tab.id}
            role="tabpanel"
            className="mg-tab-panel"
            hidden={!isTabActive}
            data-mg-collapsed-host={!isTabActive ? block.id : undefined}
          >
            {tab.children.map((child) => (
              <BlockNode key={child.id} block={child} ctx={ctx} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function BlockNode({
  block,
  ctx,
  nested = false,
}: {
  block: Block;
  ctx: RenderContext;
  nested?: boolean;
}) {
  const isHighlighted = ctx.highlightedBlockId === block.id;
  const wrapperClass = `mg-block ${isHighlighted ? "mg-block--highlighted" : ""}`;

  let inner: React.ReactNode;
  switch (block.type) {
    case "heading": {
      const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      inner = (
        <Tag
          className={`mg-heading mg-heading--${block.level}`}
          data-anchor-slug={block.anchorSlug}
        >
          <InlineList inlines={block.inlines} ctx={ctx} keyPrefix={block.id} />
        </Tag>
      );
      break;
    }

    case "paragraph":
      inner = (
        <p className="mg-paragraph">
          <InlineList inlines={block.inlines} ctx={ctx} keyPrefix={block.id} />
        </p>
      );
      break;

    case "blockquote":
      inner = (
        <blockquote className="mg-blockquote">
          {block.children.map((child) => (
            <BlockNode key={child.id} block={child} ctx={ctx} />
          ))}
          {block.citation && (
            <footer className="mg-blockquote-citation">— {block.citation}</footer>
          )}
        </blockquote>
      );
      break;

    case "divider":
      inner = <hr className="mg-divider" />;
      break;

    case "list": {
      const hasTaskItems = block.items.some((it) => typeof it.checked === "boolean");
      const ListTag = block.ordered ? "ol" : "ul";
      inner = (
        <ListTag
          className={`mg-list ${hasTaskItems ? "mg-list--tasks" : ""}`}
          start={block.ordered ? block.start : undefined}
        >
          {block.items.map((item) => {
            const isTask = typeof item.checked === "boolean";
            return (
              <li
                key={item.id}
                className={`mg-list-item ${isTask ? "mg-list-item--task" : ""}`}
              >
                {item.inlines && item.inlines.length > 0 && (
                  <div className="mg-list-item-row">
                    {isTask && (
                      <span
                        className={`mg-task-checkbox ${item.checked ? "mg-task-checkbox--checked" : ""}`}
                        role="checkbox"
                        aria-checked={item.checked}
                        aria-label={item.checked ? "Completed task" : "Incomplete task"}
                      />
                    )}
                    <span>
                      <InlineList
                        inlines={item.inlines}
                        ctx={ctx}
                        keyPrefix={`${block.id}-${item.id}`}
                      />
                    </span>
                  </div>
                )}
                {item.children.length > 0 && (
                  <div className="mg-list-item-children">
                    {item.children.map((child) => (
                      <BlockNode key={child.id} block={child} ctx={ctx} />
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ListTag>
      );
      break;
    }

    case "callout":
      inner = (
        <aside className={`mg-callout mg-callout--${block.tone}`}>
          {(block.title || block.tone) && (
            <div className="mg-callout-header">
              {renderCalloutIcon(block.tone)}
              <span>{block.title ?? block.tone.toUpperCase()}</span>
            </div>
          )}
          <div className="mg-callout-body">
            {block.children.map((child) => (
              <BlockNode key={child.id} block={child} ctx={ctx} />
            ))}
          </div>
        </aside>
      );
      break;

    case "columns": {
      const colCount = Math.min(3, Math.max(1, block.columns.length));
      inner = (
        <div className="mg-columns" data-cols={colCount}>
          {block.columns.slice(0, 3).map((col, colIdx) => (
            <div key={`${block.id}-col-${colIdx}`} className="mg-column">
              {col.map((child) => (
                <BlockNode key={child.id} block={child} ctx={ctx} />
              ))}
            </div>
          ))}
        </div>
      );
      break;
    }

    case "table":
      inner = (
        <figure className="mg-table-wrap">
          <table className="mg-table">
            {block.headers.length > 0 && (
              <thead>
                {block.headers.map((row, rIdx) => (
                  <tr key={`${block.id}-hr-${rIdx}`}>
                    {row.map((cell, cIdx) => (
                      <th key={`${block.id}-hc-${rIdx}-${cIdx}`}>
                        <InlineList
                          inlines={cell}
                          ctx={ctx}
                          keyPrefix={`${block.id}-h-${rIdx}-${cIdx}`}
                        />
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
            )}
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr key={`${block.id}-br-${rIdx}`}>
                  {row.map((cell, cIdx) => (
                    <td key={`${block.id}-bc-${rIdx}-${cIdx}`}>
                      <InlineList
                        inlines={cell}
                        ctx={ctx}
                        keyPrefix={`${block.id}-b-${rIdx}-${cIdx}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {block.caption && (
            <figcaption className="mg-figure-caption">{block.caption}</figcaption>
          )}
        </figure>
      );
      break;

    case "code": {
      const copied = ctx.copiedCodeBlockId === block.id;
      inner = (
        <figure className="mg-code-wrap">
          <div className="mg-code-header" data-mg-ignore-text="true">
            <span className="mg-code-lang">
              {block.language || block.caption || "code"}
            </span>
            {ctx.activeTool === "select" && (
              <button
                type="button"
                className="mg-code-copy"
                onClick={(e) => {
                  e.stopPropagation();
                  ctx.onCopyCode(block.id, block.code);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            )}
          </div>
          <pre className="mg-code-pre">
            <code>{block.code}</code>
          </pre>
          {block.caption && block.language && (
            <figcaption className="mg-figure-caption" style={{ padding: "0 12px 8px" }}>
              {block.caption}
            </figcaption>
          )}
        </figure>
      );
      break;
    }

    case "math": {
      const cleanMathMl = block.mathml ? sanitizeMathMl(block.mathml) : "";
      const cleanSvg = block.svgFallback ? sanitizeSvgMarkup(block.svgFallback) : "";
      inner = (
        <div className="mg-math-block">
          {cleanMathMl ? (
            <div dangerouslySetInnerHTML={{ __html: cleanMathMl }} />
          ) : cleanSvg ? (
            <div className="mg-svg-stage" dangerouslySetInnerHTML={{ __html: cleanSvg }} />
          ) : (
            <code className="mg-math-fallback">{block.tex ?? block.fallbackText}</code>
          )}
        </div>
      );
      break;
    }

    case "image": {
      const asset = ctx.blockDoc.assets[block.assetId];
      const src = asset?.dataUrl || asset?.originalUrl || "";
      inner = (
        <figure className="mg-image-wrap">
          {src ? (
            <img
              className="mg-image"
              src={src}
              alt={block.alt}
              width={block.naturalWidth ?? asset?.width}
              height={block.naturalHeight ?? asset?.height}
              draggable={false}
            />
          ) : (
            <div className="mg-image-missing">{block.alt || "Image unavailable"}</div>
          )}
          {block.caption && (
            <figcaption className="mg-figure-caption">{block.caption}</figcaption>
          )}
        </figure>
      );
      break;
    }

    case "disclosure":
      inner = <DisclosureBlockView block={block} ctx={ctx} />;
      break;

    case "tabs":
      inner = <TabsBlockView block={block} ctx={ctx} />;
      break;

    case "svg-figure": {
      const cleanSvg = sanitizeSvgMarkup(block.svgMarkup);
      inner = (
        <figure className="mg-svg-figure">
          {cleanSvg ? (
            <div
              className="mg-svg-stage"
              dangerouslySetInnerHTML={{ __html: cleanSvg }}
            />
          ) : (
            <div className="mg-image-missing">{block.fallbackText}</div>
          )}
          {block.caption && (
            <figcaption className="mg-figure-caption">{block.caption}</figcaption>
          )}
        </figure>
      );
      break;
    }

    case "raw-fragment": {
      const cleanHtml = sanitizeRawFragment(block.html);
      const canInteract = ctx.activeTool === "select";
      inner = (
        <div
          className={`mg-raw-fragment ${canInteract ? "" : "mg-raw-fragment--disabled"}`}
          style={
            !cleanHtml && block.intrinsicHeight
              ? { minHeight: block.intrinsicHeight }
              : undefined
          }
          onClick={(e) => {
            const anchor = (e.target as HTMLElement | null)?.closest("a");
            if (!anchor) return;
            e.preventDefault();
            e.stopPropagation();
            if (ctx.activeTool !== "select") return;
            const href = (anchor.getAttribute("href") ?? "").trim();
            if (isSafeHttpUrl(href)) {
              ctx.onOpenExternalUrl?.(href);
            } else if (href.startsWith("#") && href.length > 1) {
              ctx.onJumpInternalBlock?.(href.slice(1));
            }
          }}
          {...(cleanHtml
            ? { dangerouslySetInnerHTML: { __html: cleanHtml } }
            : { children: block.fallbackText })}
        />
      );
      break;
    }

    default: {
      const _exhaustive: never = block;
      void _exhaustive;
      inner = null;
    }
  }

  return (
    <div
      className={wrapperClass}
      data-mg-block-id={nested ? undefined : block.id}
      id={nested ? undefined : `mg-block-${block.id}`}
    >
      {inner}
    </div>
  );
}

export const BlockDocumentView: React.FC<BlockDocumentViewProps> = React.memo(
  ({
    pageId,
    blockDoc,
    blockIds,
    frameWidth,
    frameHeight,
    openDisclosures = {},
    activeTabs = {},
    activeTool = "select",
    isFirstPage,
    layoutRegistry,
    highlightedBlockId = null,
    onToggleDisclosure,
    onSelectTab,
    onOpenExternalUrl,
    onJumpInternalBlock,
    onMeasuredHeight,
  }) => {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const innerRef = useRef<HTMLDivElement | null>(null);
    const lastReportedHeightRef = useRef<number>(0);
    const onMeasuredHeightRef = useRef(onMeasuredHeight);
    onMeasuredHeightRef.current = onMeasuredHeight;

    const [openFootnoteKey, setOpenFootnoteKey] = useState<string | null>(null);
    const [copiedCodeBlockId, setCopiedCodeBlockId] = useState<string | null>(null);

    const visibleBlocks = useMemo(() => {
      if (!blockIds || blockIds.length === 0) return blockDoc.blocks;
      const wanted = new Set(blockIds);
      return blockDoc.blocks.filter((b) => wanted.has(b.id));
    }, [blockDoc.blocks, blockIds]);

    const showHeader = useMemo(() => {
      if (typeof isFirstPage === "boolean") return isFirstPage;
      if (!blockIds || blockIds.length === 0) return true;
      return blockDoc.blocks.length > 0 && blockIds.includes(blockDoc.blocks[0]!.id);
    }, [blockDoc.blocks, blockIds, isFirstPage]);

    // Close footnote popover when leaving select tool or pressing Escape / clicking elsewhere
    useEffect(() => {
      if (activeTool !== "select") {
        setOpenFootnoteKey(null);
      }
    }, [activeTool]);

    useEffect(() => {
      if (!openFootnoteKey) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") setOpenFootnoteKey(null);
      };
      const onDocClick = () => setOpenFootnoteKey(null);
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("click", onDocClick);
      return () => {
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("click", onDocClick);
      };
    }, [openFootnoteKey]);

    const handleCopyCode = useCallback((blockId: string, code: string) => {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(code).catch(() => {});
      }
      setCopiedCodeBlockId(blockId);
      window.setTimeout(() => {
        setCopiedCodeBlockId((cur) => (cur === blockId ? null : cur));
      }, 1400);
    }, []);

    // Keep BlockLayoutRegistry attached to .paper-frame (or rootRef fallback)
    useEffect(() => {
      if (!layoutRegistry) return;
      const rootEl = rootRef.current;
      if (!rootEl) return;
      const frameRoot =
        (rootEl.closest(".paper-frame") as HTMLElement | null) ?? rootEl;
      return layoutRegistry.observePage(pageId, frameRoot);
    }, [layoutRegistry, pageId]);

    // Sync disclosure/tab visibility state & remeasure blocks synchronously + next frame on layout-affecting props
    useEffect(() => {
      if (!layoutRegistry) return;
      layoutRegistry.setPageVisibilityState(
        pageId,
        visibleBlocks,
        openDisclosures,
        activeTabs,
      );
      layoutRegistry.remeasurePage(pageId);
      const rafId =
        typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
          ? window.requestAnimationFrame(() => {
              layoutRegistry.remeasurePage(pageId);
            })
          : null;
      return () => {
        if (rafId !== null && typeof window !== "undefined") {
          window.cancelAnimationFrame(rafId);
        }
      };
    }, [activeTabs, layoutRegistry, openDisclosures, pageId, visibleBlocks]);

    // Observe intrinsic height of .mg-block-doc-inner on initial mount + every layout change
    useEffect(() => {
      const innerEl = innerRef.current;
      if (!innerEl) return;

      const reportHeight = () => {
        const nextHeight = Math.max(
          240,
          Math.ceil(Math.max(innerEl.scrollHeight, innerEl.offsetHeight)),
        );
        if (Math.abs(nextHeight - lastReportedHeightRef.current) > 1) {
          lastReportedHeightRef.current = nextHeight;
          onMeasuredHeightRef.current?.(pageId, nextHeight);
        }
      };

      reportHeight();

      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => {
        reportHeight();
      });
      ro.observe(innerEl);
      return () => {
        ro.disconnect();
      };
    }, [pageId, visibleBlocks, openDisclosures, activeTabs]);

    const ctx: RenderContext = useMemo(
      () => ({
        blockDoc,
        activeTool,
        openDisclosures,
        activeTabs,
        highlightedBlockId,
        openFootnoteKey,
        setOpenFootnoteKey,
        copiedCodeBlockId,
        onCopyCode: handleCopyCode,
        onToggleDisclosure,
        onSelectTab,
        onOpenExternalUrl,
        onJumpInternalBlock,
      }),
      [
        activeTabs,
        activeTool,
        blockDoc,
        copiedCodeBlockId,
        handleCopyCode,
        highlightedBlockId,
        onJumpInternalBlock,
        onOpenExternalUrl,
        onSelectTab,
        onToggleDisclosure,
        openDisclosures,
        openFootnoteKey,
      ],
    );

    const firstBlock = visibleBlocks[0];
    const firstHeadingMatchesTitle =
      firstBlock?.type === "heading" &&
      firstBlock.level === 1 &&
      firstBlock.inlines.some(
        (n) =>
          n.type === "text" &&
          n.text.trim().toLowerCase() === blockDoc.title.trim().toLowerCase(),
      );

    return (
      <article
        ref={rootRef}
        className="mg-block-doc"
        style={{
          width: frameWidth ? `${frameWidth}px` : undefined,
          minHeight: "240px",
        }}
      >
        <div ref={innerRef} className="mg-block-doc-inner">
          {showHeader && (
            <header className="mg-doc-header">
              {(blockDoc.siteName || blockDoc.readingTimeMin) && (
                <div className="mg-doc-kicker">
                  {blockDoc.siteName && (
                    <span className="mg-doc-kicker-accent">{blockDoc.siteName}</span>
                  )}
                  {blockDoc.siteName && blockDoc.readingTimeMin ? (
                    <span aria-hidden="true">·</span>
                  ) : null}
                  {typeof blockDoc.readingTimeMin === "number" &&
                    blockDoc.readingTimeMin > 0 && (
                      <span>{blockDoc.readingTimeMin} min read</span>
                    )}
                </div>
              )}
              {!firstHeadingMatchesTitle && (
                <h1 className="mg-doc-title">{blockDoc.title}</h1>
              )}
              {blockDoc.byline && (
                <p className="mg-doc-byline">By {blockDoc.byline}</p>
              )}
            </header>
          )}

          {visibleBlocks.map((block) => (
            <BlockNode key={block.id} block={block} ctx={ctx} />
          ))}
        </div>
      </article>
    );
  },
);
