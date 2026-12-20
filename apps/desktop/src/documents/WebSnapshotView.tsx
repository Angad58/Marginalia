import React, { useCallback, useEffect, useRef } from "react";
import { extractDomWordSpans, type TextWordSpan } from "../ink/UnderlineTextMatcher";

interface WebSnapshotViewProps {
  pageId: string;
  html: string;
  frozenWidth: number;
  frameHeight: number;
  zoomScale: number;
  selectable: boolean;
  sliceOffsetY?: number;
  onMeasuredHeight: (pageId: string, height: number) => void;
  onWordSpansExtracted: (pageId: string, spans: TextWordSpan[]) => void;
  onIframeRef?: (pageId: string, iframe: HTMLIFrameElement | null) => void;
  onIframeWheel?: (clientX: number, clientY: number, deltaX: number, deltaY: number, ctrlKey: boolean, shiftKey: boolean) => void;
  onIframeMiddlePanStart?: (clientX: number, clientY: number) => void;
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
  sliceOffsetY = 0,
  onMeasuredHeight,
  onWordSpansExtracted,
  onIframeRef,
  onIframeWheel,
  onIframeMiddlePanStart,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const loadedRef = useRef(false);
  const [innerDocHeight, setInnerDocHeight] = React.useState<number>(() =>
    Math.max(frameHeight, sliceOffsetY + frameHeight),
  );
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const onWheelRef = useRef(onIframeWheel);
  const onMiddlePanRef = useRef(onIframeMiddlePanStart);
  onWheelRef.current = onIframeWheel;
  onMiddlePanRef.current = onIframeMiddlePanStart;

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
      // Iframe may sit inside a zoomed wrapper; compute scale ratio accurately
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
      onWheelRef.current(pt.clientX, pt.clientY, e.deltaX, e.deltaY, e.ctrlKey || e.metaKey, e.shiftKey);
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
    setInnerDocHeight(measured);

    // Only auto-resize height for single continuous frames (never mutate sliced page heights!)
    if (sliceOffsetY === 0 && Math.abs(measured - frameHeight) > 8) {
      onMeasuredHeight(pageId, measured);
    }

    const spans = extractDomWordSpans(doc.body, effectiveScale, true);
    if (spans.length > 0) {
      const shifted =
        sliceOffsetY > 0
          ? spans
              .map((s) => ({
                ...s,
                rect: { ...s.rect, y: s.rect.y - sliceOffsetY },
              }))
              .filter((s) => s.rect.y + s.rect.height >= 0 && s.rect.y <= frameHeight)
          : spans;
      onWordSpansExtracted(pageId, shifted);
    }
  }, [frameHeight, frozenWidth, onMeasuredHeight, onWordSpansExtracted, pageId, sliceOffsetY]);

  // Re-extract cleanly after zoom settles in case Chromium alters inner subpixel metrics
  useEffect(() => {
    if (!loadedRef.current) return;
    const id = window.setTimeout(measureAndExtract, 120);
    return () => window.clearTimeout(id);
  }, [zoomScale, measureAndExtract]);

  const handleLoad = () => {
    loadedRef.current = true;
    attachIframeInteractionBridges();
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

  const renderedIframeH = Math.max(frameHeight + sliceOffsetY, innerDocHeight);

  return (
    <div
      style={{
        width: frozenWidth,
        height: frameHeight,
        zoom: zoomScale,
        overflow: "hidden",
        position: "relative",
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
          height: renderedIframeH,
          marginTop: sliceOffsetY > 0 ? -sliceOffsetY : 0,
          border: "none",
          display: "block",
          pointerEvents: selectable ? "auto" : "none",
          background: "#ffffff",
        }}
      />
    </div>
  );
};
