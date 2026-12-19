import React, { useCallback, useRef } from "react";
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
 * When `selectable` is true, native mouse text selection and Ctrl+C work directly on the page.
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

  const measureAndExtract = useCallback(() => {
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!doc || !doc.body) return;

    // Measure full unlocked vertical height including deep SPA containers
    let maxChildBottom = 0;
    const bodyRectTop = doc.body.getBoundingClientRect().top;
    for (const child of Array.from(doc.body.children)) {
      const b = child.getBoundingClientRect().bottom - bodyRectTop;
      if (b > maxChildBottom) maxChildBottom = b;
    }

    const measured = Math.max(
      900,
      Math.min(
        32000,
        Math.ceil(
          Math.max(
            doc.documentElement.scrollHeight,
            doc.body.scrollHeight,
            maxChildBottom + 48,
          ),
        ),
      ),
    );
    if (Math.abs(measured - frameHeight) > 8) {
      onMeasuredHeight(pageId, measured);
    }

    const spans = extractDomWordSpans(doc.body, 1);
    if (spans.length > 0) {
      onWordSpansExtracted(pageId, spans);
    }
  }, [frameHeight, onMeasuredHeight, onWordSpansExtracted, pageId]);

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
        onLoad={() => {
          measureAndExtract();
          window.setTimeout(measureAndExtract, 350);
          window.setTimeout(measureAndExtract, 1100);
        }}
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
