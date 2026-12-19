import React, { useCallback, useRef } from "react";
import { extractDomWordSpans, type TextWordSpan } from "../ink/UnderlineTextMatcher";

interface WebSnapshotViewProps {
  pageId: string;
  html: string;
  frozenWidth: number;
  frameHeight: number;
  zoomScale: number;
  onMeasuredHeight: (pageId: string, height: number) => void;
  onWordSpansExtracted: (pageId: string, spans: TextWordSpan[]) => void;
}

/**
 * Renders a clipped Chrome webpage inside a script-disabled, CSS-isolated sandboxed iframe
 * at its exact frozen width so typography never reflows and ink stays anchored permanently.
 */
export const WebSnapshotView: React.FC<WebSnapshotViewProps> = ({
  pageId,
  html,
  frozenWidth,
  frameHeight,
  zoomScale,
  onMeasuredHeight,
  onWordSpansExtracted,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const measureAndExtract = useCallback(() => {
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!doc || !doc.body) return;

    const measured = Math.max(
      900,
      Math.min(26000, Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight))),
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
        pointerEvents: "none",
      }}
    >
      <iframe
        ref={iframeRef}
        title="Clipped Chrome Webpage Snapshot"
        srcDoc={html}
        sandbox="allow-same-origin"
        scrolling="no"
        onLoad={() => {
          measureAndExtract();
          // Re-measure once after images/fonts settle
          window.setTimeout(measureAndExtract, 350);
        }}
        style={{
          width: frozenWidth,
          height: frameHeight,
          border: "none",
          display: "block",
          pointerEvents: "none",
          background: "#ffffff",
        }}
      />
    </div>
  );
};
