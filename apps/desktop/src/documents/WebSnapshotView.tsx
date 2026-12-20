import React, { useCallback, useEffect, useRef } from "react";
import { extractDomWordSpans, type TextWordSpan } from "../ink/UnderlineTextMatcher";

interface WebSnapshotViewProps {
  pageId: string;
  html: string;
  frozenWidth: number;
  frameHeight: number;
  zoomScale: number;
  selectable: boolean;
  onMeasuredHeight: (pageId: string, height: number) => void;
  onWordSpansExtracted: (pageId: string, spans: TextWordSpan[]) => void;
  onIframeRef?: (pageId: string, iframe: HTMLIFrameElement | null) => void;
}

/**
 * Renders a clipped Chrome webpage inside a script-disabled, CSS-isolated sandboxed iframe
 * at its exact frozen width so typography never reflows and ink stays anchored permanently.
 * Waits for iframe fonts to settle and extracts word geometry from viewport origin (0, 0)
 * normalized to `frozenWidth`, guaranteeing sub-pixel-exact highlight and underline alignment.
 */
export const WebSnapshotView: React.FC<WebSnapshotViewProps> = ({
  pageId,
  html,
  frozenWidth,
  frameHeight,
  zoomScale,
  selectable,
  onMeasuredHeight,
  onWordSpansExtracted,
  onIframeRef,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const loadedRef = useRef(false);

  const measureAndExtract = useCallback(() => {
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!doc || !doc.body) return;

    // Normalize against actual iframe CSS coordinate scale (handles Chromium zoom cleanly)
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
    if (Math.abs(measured - frameHeight) > 8) {
      onMeasuredHeight(pageId, measured);
    }

    const spans = extractDomWordSpans(doc.body, effectiveScale, true);
    if (spans.length > 0) {
      onWordSpansExtracted(pageId, spans);
    }
  }, [frameHeight, frozenWidth, onMeasuredHeight, onWordSpansExtracted, pageId]);

  // Re-extract cleanly after zoom settles in case Chromium alters inner subpixel metrics
  useEffect(() => {
    if (!loadedRef.current) return;
    const id = window.setTimeout(measureAndExtract, 120);
    return () => window.clearTimeout(id);
  }, [zoomScale, measureAndExtract]);

  const handleLoad = () => {
    loadedRef.current = true;
    measureAndExtract();
    const doc = iframeRef.current?.contentDocument;
    if (doc?.fonts?.ready) {
      void doc.fonts.ready.then(() => {
        measureAndExtract();
      });
    }
    window.setTimeout(measureAndExtract, 300);
    window.setTimeout(measureAndExtract, 950);
  };

  return (
    <div
      style={{
        width: frozenWidth,
        height: frameHeight,
        zoom: zoomScale,
        overflow: "hidden",
        pointerEvents: selectable ? "auto" : "none",
      }}
    >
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
        style={{
          width: frozenWidth,
          height: frameHeight,
          border: "none",
          display: "block",
          pointerEvents: selectable ? "auto" : "none",
          background: "#ffffff",
        }}
      />
    </div>
  );
};
