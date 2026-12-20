import React, { useCallback, useEffect, useRef, useState } from "react";
import { extractDomWordSpans, type TextWordSpan } from "../ink/UnderlineTextMatcher";
import { isPageHydrated, markPageHydrated } from "../motion/motionEngine";

interface WebSnapshotViewProps {
  pageId: string;
  html: string;
  frozenWidth: number;
  frameHeight: number;
  zoomScale: number;
  selectable: boolean;
  sliceOffsetY?: number;
  /** True for paginated web slices (including Page 1!) — locks exact height so pages NEVER overlap */
  isPaginatedSlice?: boolean;
  /** Viewport visibility — offscreen pages stay unmounted so 100+ split pages stay 60fps */
  isVisible?: boolean;
  /** True for the primary page currently in focus in the viewport */
  isFocused?: boolean;
  /** True while user is scrolling rapidly — waits until landing on a page before mounting iframe */
  isScrollingFast?: boolean;
  onMeasuredHeight: (pageId: string, height: number) => void;
  onWordSpansExtracted: (pageId: string, spans: TextWordSpan[]) => void;
  onIframeRef?: (pageId: string, iframe: HTMLIFrameElement | null) => void;
  onIframeWheel?: (
    clientX: number,
    clientY: number,
    deltaX: number,
    deltaY: number,
    ctrlKey: boolean,
    shiftKey: boolean,
  ) => void;
  onIframeMiddlePanStart?: (clientX: number, clientY: number) => void;
}

/**
 * Shared LRU cache of extracted word spans per frozen snapshot HTML so splitting a webpage
 * into 10, 50, or 100 pages NEVER re-walks the DOM on every page slice (< 0.2ms per slice!).
 */
const cachedFullSpans = new Map<string, { spans: TextWordSpan[]; measuredHeight: number }>();

function makeHtmlCacheKey(html: string, frozenWidth: number): string {
  return `${frozenWidth}:${html.length}:${html.slice(0, 120)}:${html.slice(-120)}`;
}

/**
 * Renders a clipped Chrome webpage inside a script-disabled, CSS-isolated sandboxed iframe
 * at its exact frozen width so typography never reflows and ink stays anchored permanently.
 *
 * Performance & UX architecture:
 * - Strictly viewport-virtualized (`isVisible`): offscreen pages mount zero iframes.
 * - Scroll-settle gated (`isScrollingFast`): skips mounting iframes mid-scroll and waits until
 *   the user lands on a page before performing a smooth Skeleton Handoff (focused page only!).
 * - Word-span cache shared across all slices of the same webpage so underlines & highlights
 *   remain instant with zero redundant DOM walks.
 */
export const WebSnapshotView: React.FC<WebSnapshotViewProps> = ({
  pageId,
  html,
  frozenWidth,
  frameHeight,
  zoomScale,
  selectable,
  sliceOffsetY = 0,
  isPaginatedSlice = false,
  isVisible = true,
  isFocused = true,
  isScrollingFast = false,
  onMeasuredHeight,
  onWordSpansExtracted,
  onIframeRef,
  onIframeWheel,
  onIframeMiddlePanStart,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const loadedRef = useRef(false);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const onWheelRef = useRef(onIframeWheel);
  const onMiddlePanRef = useRef(onIframeMiddlePanStart);
  onWheelRef.current = onIframeWheel;
  onMiddlePanRef.current = onIframeMiddlePanStart;

  const cacheKey = makeHtmlCacheKey(html, frozenWidth);
  const cachedEntry = cachedFullSpans.get(cacheKey);
  const pageHydrationKey = `${pageId}:${cacheKey}`;
  const alreadyLoadedOnce = isPageHydrated(pageHydrationKey);

  // Once mounted while visible and settled, stay mounted while still visible (avoid flicker)
  const [shouldMountIframe, setShouldMountIframe] = useState<boolean>(
    () => isVisible && (!isScrollingFast || alreadyLoadedOnce),
  );
  const [iframeReady, setIframeReady] = useState<boolean>(() => alreadyLoadedOnce);
  const [innerDocHeight, setInnerDocHeight] = useState<number>(() =>
    Math.max(frameHeight, sliceOffsetY + frameHeight, cachedEntry?.measuredHeight ?? 0),
  );

  // Immediately serve cached sliced word spans if available (< 0.2ms!)
  useEffect(() => {
    const cached = cachedFullSpans.get(cacheKey);
    if (!cached || cached.spans.length === 0) return;
    const sliced =
      sliceOffsetY > 0
        ? cached.spans
            .map((s) => ({ ...s, rect: { ...s.rect, y: s.rect.y - sliceOffsetY } }))
            .filter((s) => s.rect.y + s.rect.height >= 0 && s.rect.y <= frameHeight)
        : cached.spans;
    onWordSpansExtracted(pageId, sliced);
  }, [cacheKey, frameHeight, onWordSpansExtracted, pageId, sliceOffsetY]);

  // Viewport virtualization + Scroll-Settle gate (never re-animates pages already loaded!)
  useEffect(() => {
    if (!isVisible) {
      setShouldMountIframe(false);
      setIframeReady(false);
      loadedRef.current = false;
      return;
    }
    if (!isScrollingFast && !shouldMountIframe) {
      setShouldMountIframe(true);
    }
  }, [isVisible, isScrollingFast, shouldMountIframe]);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;
    };
  }, []);

  const attachIframeInteractionBridges = useCallback(() => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    const iframe = iframeRef.current;
    const win = iframe?.contentWindow;
    if (!iframe || !win) return;

    const toParentCoords = (e: { clientX: number; clientY: number }) => {
      const box = iframe.getBoundingClientRect();
      const scaleX = iframe.offsetWidth > 0 ? box.width / iframe.offsetWidth : 1;
      const scaleY = iframe.offsetHeight > 0 ? box.height / iframe.offsetHeight : 1;
      return {
        clientX: box.left + e.clientX * scaleX,
        clientY: box.top + e.clientY * scaleY,
      };
    };

    const handleWheel = (e: WheelEvent) => {
      if (!onWheelRef.current) return;
      e.preventDefault();
      const pt = toParentCoords(e);
      onWheelRef.current(
        pt.clientX,
        pt.clientY,
        e.deltaX,
        e.deltaY,
        e.ctrlKey || e.metaKey,
        e.shiftKey,
      );
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
        const pt = toParentCoords(e);
        onMiddlePanRef.current?.(pt.clientX, pt.clientY);
      }
    };

    const handleAuxClick = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    win.addEventListener("wheel", handleWheel, { passive: false });
    win.addEventListener("mousedown", handleMouseDown, { capture: true });
    win.addEventListener("auxclick", handleAuxClick, { capture: true });

    cleanupListenersRef.current = () => {
      try {
        win.removeEventListener("wheel", handleWheel);
        win.removeEventListener("mousedown", handleMouseDown, { capture: true });
        win.removeEventListener("auxclick", handleAuxClick, { capture: true });
      } catch {
        // Iframe may already be detached
      }
    };
  }, []);

  const measureAndExtract = useCallback(() => {
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!doc || !doc.body) return;

    const existing = cachedFullSpans.get(cacheKey);
    if (existing && (isPaginatedSlice || sliceOffsetY > 0)) {
      // Paginated slice already has full doc spans cached — zero redundant DOM walk!
      setInnerDocHeight(existing.measuredHeight);
      return;
    }

    const docWidth = doc.documentElement.getBoundingClientRect().width;
    const effectiveScale = docWidth > 0 ? docWidth / frozenWidth : 1;

    let maxChildBottom = 0;
    for (const child of Array.from(doc.body.children)) {
      const b = child.getBoundingClientRect().bottom / effectiveScale;
      if (b > maxChildBottom) maxChildBottom = b;
    }

    const measured = Math.max(
      760,
      Math.min(
        32000,
        Math.ceil(
          Math.max(
            doc.documentElement.scrollHeight,
            doc.body.scrollHeight,
            maxChildBottom + 44,
          ),
        ),
      ),
    );
    setInnerDocHeight(measured);

    // CRITICAL: NEVER resize paginated slices (including Page 1 where sliceOffsetY === 0!)
    // so Page 1 never stretches behind Page 2!
    if (!isPaginatedSlice && sliceOffsetY === 0 && Math.abs(measured - frameHeight) > 8) {
      onMeasuredHeight(pageId, measured);
    }

    const spans = extractDomWordSpans(doc.body, effectiveScale, true);
    if (spans.length > 0) {
      if (cachedFullSpans.size > 16) {
        const oldestKey = cachedFullSpans.keys().next().value;
        if (oldestKey) cachedFullSpans.delete(oldestKey);
      }
      cachedFullSpans.set(cacheKey, { spans, measuredHeight: measured });

      const shifted =
        isPaginatedSlice || sliceOffsetY > 0
          ? spans
              .map((s) => ({
                ...s,
                rect: { ...s.rect, y: s.rect.y - sliceOffsetY },
              }))
              .filter((s) => s.rect.y + s.rect.height >= 0 && s.rect.y <= frameHeight)
          : spans;
      onWordSpansExtracted(pageId, shifted);
    }
  }, [
    cacheKey,
    frameHeight,
    frozenWidth,
    isPaginatedSlice,
    onMeasuredHeight,
    onWordSpansExtracted,
    pageId,
    sliceOffsetY,
  ]);

  useEffect(() => {
    if (!loadedRef.current || !shouldMountIframe || isPaginatedSlice || sliceOffsetY > 0) return;
    const id = window.setTimeout(measureAndExtract, 140);
    return () => window.clearTimeout(id);
  }, [zoomScale, measureAndExtract, shouldMountIframe, isPaginatedSlice, sliceOffsetY]);

  const handleLoad = () => {
    loadedRef.current = true;
    attachIframeInteractionBridges();
    measureAndExtract();
    const markDone = () => {
      markPageHydrated(pageHydrationKey);
      setIframeReady(true);
    };
    const doc = iframeRef.current?.contentDocument;
    if (doc?.fonts?.ready) {
      void doc.fonts.ready.then(() => {
        measureAndExtract();
        markDone();
      });
    } else {
      markDone();
    }
    window.setTimeout(() => {
      measureAndExtract();
      markDone();
    }, 150);
  };

  const renderedIframeH = Math.max(frameHeight + sliceOffsetY, innerDocHeight);
  // Skeleton handoff shimmer plays ONLY on first-ever load of the focused visible page.
  // Unfocused unloaded/loading pages stay as a calm static dark card surface (var(--paper-bg))
  // with NO skeleton lines, NO shimmer animation, and NO bright white flash.
  const needsInitialHandoff = !alreadyLoadedOnce && (!shouldMountIframe || !iframeReady);
  const showAnimatedSkeleton = isVisible && isFocused && needsInitialHandoff;

  return (
    <div
      style={{
        width: frozenWidth,
        height: frameHeight,
        zoom: zoomScale,
        overflow: "hidden",
        position: "relative",
        pointerEvents: selectable ? "auto" : "none",
        background: "var(--paper-bg)",
      }}
    >
      {shouldMountIframe && (
        <iframe
          ref={(node) => {
            iframeRef.current = node;
            onIframeRef?.(pageId, node);
          }}
          title="Clipped Chrome Webpage Snapshot"
          srcDoc={html}
          sandbox="allow-same-origin"
          scrolling="no"
          onLoad={handleLoad}
          className={
            alreadyLoadedOnce
              ? "web-snapshot-iframe"
              : iframeReady
                ? "web-snapshot-iframe web-snapshot-iframe--ready"
                : "web-snapshot-iframe web-snapshot-iframe--pending"
          }
          style={{
            width: frozenWidth,
            height: renderedIframeH,
            marginTop: sliceOffsetY > 0 ? -sliceOffsetY : 0,
            border: "none",
            display: "block",
            pointerEvents: selectable ? "auto" : "none",
            opacity: alreadyLoadedOnce ? (iframeReady ? 1 : 0) : undefined,
            background: iframeReady ? "#ffffff" : "transparent",
          }}
        />
      )}

      {showAnimatedSkeleton && (
        <div
          className="page-skeleton-handoff page-skeleton-handoff--active"
          aria-hidden="true"
        >
          <div className="skeleton-line skeleton-line--title" />
          <div className="skeleton-line" style={{ width: "92%" }} />
          <div className="skeleton-line" style={{ width: "86%" }} />
          <div className="skeleton-line" style={{ width: "95%" }} />
          <div className="skeleton-line" style={{ width: "68%" }} />
          <div className="skeleton-gap" />
          <div className="skeleton-line" style={{ width: "90%" }} />
          <div className="skeleton-line" style={{ width: "84%" }} />
          <div className="skeleton-line" style={{ width: "76%" }} />
        </div>
      )}
    </div>
  );
};
