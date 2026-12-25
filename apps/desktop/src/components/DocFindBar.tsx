import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import {
  extractInlinesPlainText,
  type Block,
  type MarginaliaBlockDocument,
  type PageFrame,
  type Rect,
} from "@marginalia/shared";
import { mergeWordRectsByLine, type TextWordSpan } from "../ink/UnderlineTextMatcher";
import "../styles/blockDoc.css";

export interface DocFindMatch {
  id: string;
  blockId: string;
  pageId?: string;
  charStart: number;
  charEnd: number;
  matchedText: string;
  snippet: string;
  insideHiddenDisclosure: boolean;
  insideInactiveTab: boolean;
  rects?: Rect[];
}

export interface SearchBlockDocumentOptions {
  openDisclosures?: Record<string, boolean>;
  activeTabs?: Record<string, string>;
}

function buildSnippet(text: string, start: number, end: number): string {
  const pad = 28;
  const from = Math.max(0, start - pad);
  const to = Math.min(text.length, end + pad);
  const prefix = from > 0 ? "…" : "";
  const suffix = to < text.length ? "…" : "";
  return `${prefix}${text.slice(from, to).replace(/\s+/g, " ").trim()}${suffix}`;
}

function findMatchesInText(
  text: string,
  queryLower: string,
  blockId: string,
  insideHiddenDisclosure: boolean,
  insideInactiveTab: boolean,
  results: DocFindMatch[],
  idPrefix: string,
): void {
  if (!text || !queryLower) return;
  const lower = text.toLowerCase();
  let searchFrom = 0;
  let occurrence = 0;

  while (searchFrom <= lower.length - queryLower.length) {
    const idx = lower.indexOf(queryLower, searchFrom);
    if (idx === -1) break;
    const end = idx + queryLower.length;
    results.push({
      id: `${idPrefix}:${blockId}:${occurrence++}:${idx}`,
      blockId,
      charStart: idx,
      charEnd: end,
      matchedText: text.slice(idx, end),
      snippet: buildSnippet(text, idx, end),
      insideHiddenDisclosure,
      insideInactiveTab,
    });
    searchFrom = idx + Math.max(1, queryLower.length);
  }
}

function extractOwnSearchableText(block: Block): string {
  switch (block.type) {
    case "heading":
    case "paragraph":
      return extractInlinesPlainText(block.inlines);
    case "blockquote":
      return block.citation ?? "";
    case "divider":
      return "";
    case "list":
      return block.items
        .map((item) => (item.inlines ? extractInlinesPlainText(item.inlines) : ""))
        .filter((s) => s.length > 0)
        .join("\n");
    case "callout":
      return block.title ?? "";
    case "columns":
      return "";
    case "table": {
      const lines: string[] = [];
      if (block.caption) lines.push(block.caption);
      for (const row of block.headers) {
        lines.push(row.map((cell) => extractInlinesPlainText(cell)).join(" "));
      }
      for (const row of block.rows) {
        lines.push(row.map((cell) => extractInlinesPlainText(cell)).join(" "));
      }
      return lines.filter((s) => s.trim().length > 0).join("\n");
    }
    case "code":
      return [block.caption, block.code]
        .filter((s): s is string => Boolean(s && s.length > 0))
        .join("\n");
    case "math":
      return block.fallbackText || block.tex || "";
    case "image":
      return [block.alt, block.caption]
        .filter((s): s is string => Boolean(s && s.length > 0))
        .join("\n");
    case "disclosure":
      return extractInlinesPlainText(block.summary);
    case "tabs":
      return "";
    case "svg-figure":
      return [block.caption, block.fallbackText]
        .filter((s): s is string => Boolean(s && s.length > 0))
        .join("\n");
    case "raw-fragment":
      return block.fallbackText;
    default: {
      const _exhaustive: never = block;
      void _exhaustive;
      return "";
    }
  }
}

export function searchBlockDocument(
  doc: MarginaliaBlockDocument,
  query: string,
  options: SearchBlockDocumentOptions = {},
): DocFindMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const queryLower = trimmed.toLowerCase();
  const matches: DocFindMatch[] = [];
  const openDisclosures = options.openDisclosures ?? {};
  const activeTabs = options.activeTabs ?? {};

  function walk(
    blocks: Block[],
    insideHiddenDisclosure: boolean,
    insideInactiveTab: boolean,
    idPrefix = "blk",
  ): void {
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i]!;
      const ownText = extractOwnSearchableText(block);
      if (ownText) {
        findMatchesInText(
          ownText,
          queryLower,
          block.id,
          insideHiddenDisclosure,
          insideInactiveTab,
          matches,
          idPrefix,
        );
      }

      switch (block.type) {
        case "disclosure": {
          const isOpen = openDisclosures[block.id] ?? block.defaultOpen;
          walk(
            block.children,
            insideHiddenDisclosure || !isOpen,
            insideInactiveTab,
            idPrefix,
          );
          break;
        }
        case "tabs": {
          const activeTabId =
            activeTabs[block.id] ?? block.defaultTabId ?? block.tabs[0]?.id ?? "";
          for (const tab of block.tabs) {
            const tabInactive = insideInactiveTab || tab.id !== activeTabId;
            if (tab.label) {
              findMatchesInText(
                tab.label,
                queryLower,
                block.id,
                insideHiddenDisclosure,
                tabInactive,
                matches,
                `${idPrefix}:tab-${tab.id}`,
              );
            }
            walk(
              tab.children,
              insideHiddenDisclosure,
              tabInactive,
              idPrefix,
            );
          }
          break;
        }
        case "blockquote":
        case "callout":
          walk(block.children, insideHiddenDisclosure, insideInactiveTab, idPrefix);
          break;
        case "list":
          for (const item of block.items) {
            walk(item.children, insideHiddenDisclosure, insideInactiveTab, idPrefix);
          }
          break;
        case "columns":
          for (const col of block.columns) {
            walk(col, insideHiddenDisclosure, insideInactiveTab, idPrefix);
          }
          break;
        case "heading":
        case "paragraph":
        case "divider":
        case "table":
        case "code":
        case "math":
        case "image":
        case "svg-figure":
        case "raw-fragment":
          break;
        default: {
          const _exhaustive: never = block;
          void _exhaustive;
        }
      }
    }
  }

  walk(doc.blocks, false, false);

  for (const [fnId, fnBlocks] of Object.entries(doc.footnotes)) {
    walk(fnBlocks, false, false, `fn-${fnId}`);
  }

  return matches;
}

function searchWordSpansMap(
  wordSpansMap: Map<string, TextWordSpan[]>,
  query: string,
  frames?: PageFrame[],
): DocFindMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const queryLower = trimmed.toLowerCase();
  const matches: DocFindMatch[] = [];

  const orderedPageIds =
    frames && frames.length > 0
      ? [...frames].sort((a, b) => a.index - b.index).map((f) => f.id)
      : Array.from(wordSpansMap.keys());

  for (const pageId of orderedPageIds) {
    const spans = wordSpansMap.get(pageId);
    if (!spans || spans.length === 0) continue;

    let joined = "";
    const ranges: Array<{ start: number; end: number; span: TextWordSpan }> = [];
    for (let i = 0; i < spans.length; i++) {
      const span = spans[i]!;
      if (i > 0) joined += " ";
      const start = joined.length;
      joined += span.text;
      ranges.push({ start, end: joined.length, span });
    }

    const lower = joined.toLowerCase();
    let searchFrom = 0;
    let occ = 0;
    while (searchFrom <= lower.length - queryLower.length) {
      const idx = lower.indexOf(queryLower, searchFrom);
      if (idx === -1) break;
      const end = idx + queryLower.length;
      const hitSpans = ranges
        .filter((r) => r.end > idx && r.start < end)
        .map((r) => r.span);
      matches.push({
        id: `span:${pageId}:${occ++}:${idx}`,
        blockId: pageId,
        pageId,
        charStart: idx,
        charEnd: end,
        matchedText: joined.slice(idx, end),
        snippet: buildSnippet(joined, idx, end),
        insideHiddenDisclosure: false,
        insideInactiveTab: false,
        rects: mergeWordRectsByLine(hitSpans),
      });
      searchFrom = idx + Math.max(1, queryLower.length);
    }
  }

  return matches;
}

export interface DocFindBarProps {
  open: boolean;
  onClose: () => void;
  blockDoc?: MarginaliaBlockDocument | null;
  openDisclosures?: Record<string, boolean>;
  activeTabs?: Record<string, string>;
  wordSpansMap?: Map<string, TextWordSpan[]>;
  frames?: PageFrame[];
  onJumpToMatch: (match: DocFindMatch) => void;
}

export const DocFindBar: React.FC<DocFindBarProps> = ({
  open,
  onClose,
  blockDoc,
  openDisclosures,
  activeTabs,
  wordSpansMap,
  frames,
  onJumpToMatch,
}) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onJumpRef = useRef(onJumpToMatch);
  onJumpRef.current = onJumpToMatch;

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const pageIdByTopBlockId = useMemo(() => {
    const map = new Map<string, string>();
    if (!frames) return map;
    for (const frame of frames) {
      for (const bid of frame.blockIds ?? []) {
        map.set(bid, frame.id);
      }
    }
    return map;
  }, [frames]);

  const matches = useMemo<DocFindMatch[]>(() => {
    if (!query.trim()) return [];
    if (blockDoc) {
      const raw = searchBlockDocument(blockDoc, query, {
        openDisclosures,
        activeTabs,
      });
      if (pageIdByTopBlockId.size === 0) return raw;
      return raw.map((m) => ({
        ...m,
        pageId: m.pageId ?? pageIdByTopBlockId.get(m.blockId),
      }));
    }
    if (wordSpansMap) {
      return searchWordSpansMap(wordSpansMap, query, frames);
    }
    return [];
  }, [
    activeTabs,
    blockDoc,
    frames,
    openDisclosures,
    pageIdByTopBlockId,
    query,
    wordSpansMap,
  ]);

  useEffect(() => {
    setActiveIndex(0);
    if (open && matches.length > 0) {
      onJumpRef.current(matches[0]!);
    }
  }, [query, blockDoc, open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const clampedIndex =
    matches.length > 0 ? ((activeIndex % matches.length) + matches.length) % matches.length : 0;
  const activeMatch = matches[clampedIndex];

  const stepMatch = (delta: number) => {
    if (matches.length === 0) return;
    const nextIdx = (clampedIndex + delta + matches.length) % matches.length;
    setActiveIndex(nextIdx);
    const nextMatch = matches[nextIdx];
    if (nextMatch) onJumpToMatch(nextMatch);
  };

  return (
    <div className="mg-find-bar" role="search" aria-label="Find in document">
      <div className="mg-find-input-wrap">
        <Search size={13} className="mg-find-icon" />
        <input
          ref={inputRef}
          type="text"
          className="mg-find-input"
          placeholder="Find in document…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if (e.key === "Enter") {
              e.preventDefault();
              stepMatch(e.shiftKey ? -1 : 1);
            }
          }}
        />
      </div>

      <span className="mg-find-count">
        {query.trim()
          ? matches.length > 0
            ? `${clampedIndex + 1} / ${matches.length}`
            : "0 / 0"
          : ""}
      </span>

      {activeMatch?.insideHiddenDisclosure && (
        <span className="mg-find-hidden-badge" title="Match inside collapsed disclosure">
          Collapsed
        </span>
      )}
      {!activeMatch?.insideHiddenDisclosure && activeMatch?.insideInactiveTab && (
        <span className="mg-find-hidden-badge" title="Match inside inactive tab">
          Inactive tab
        </span>
      )}

      <button
        type="button"
        className="mg-find-btn"
        title="Previous match (Shift+Enter)"
        aria-label="Previous match"
        disabled={matches.length === 0}
        onClick={() => stepMatch(-1)}
      >
        <ChevronUp size={15} />
      </button>
      <button
        type="button"
        className="mg-find-btn"
        title="Next match (Enter)"
        aria-label="Next match"
        disabled={matches.length === 0}
        onClick={() => stepMatch(1)}
      >
        <ChevronDown size={15} />
      </button>
      <button
        type="button"
        className="mg-find-btn"
        title="Close find bar (Esc)"
        aria-label="Close find bar"
        onClick={onClose}
      >
        <X size={14} />
      </button>
    </div>
  );
};
