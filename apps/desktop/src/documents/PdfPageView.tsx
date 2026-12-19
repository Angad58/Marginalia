import React, { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { extractPdfPageWordSpans } from "./PdfDocumentEngine";
import type { TextWordSpan } from "../ink/UnderlineTextMatcher";

interface PdfPageViewProps {
  pdf: PDFDocumentProxy;
  pageNumber: number; // 1-based
  pageId: string;
  baseScale: number;
  frameWidth: number;
  frameHeight: number;
  zoomScale: number;
  renderZoom: number;
  isVisible: boolean;
  selectable: boolean;
  onWordSpansExtracted: (pageId: string, spans: TextWordSpan[]) => void;
}

export const PdfPageView: React.FC<PdfPageViewProps> = ({
  pdf,
  pageNumber,
  pageId,
  baseScale,
  frameWidth,
  frameHeight,
  zoomScale,
  renderZoom,
  isVisible,
  selectable,
  onWordSpansExtracted,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const extractedRef = useRef(false);
  const [rendered, setRendered] = useState(false);
  const [wordSpans, setWordSpans] = useState<TextWordSpan[]>([]);

  useEffect(() => {
    if (!isVisible || extractedRef.current) return;
    let cancelled = false;

    pdf
      .getPage(pageNumber)
      .then((page) => extractPdfPageWordSpans(page, baseScale))
      .then((spans) => {
        if (!cancelled) {
          extractedRef.current = true;
          setWordSpans(spans);
          onWordSpansExtracted(pageId, spans);
        }
      })
      .catch(() => {
        // Ignore transient cancellation errors
      });

    return () => {
      cancelled = true;
    };
  }, [baseScale, isVisible, onWordSpansExtracted, pageId, pageNumber, pdf]);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let renderTask: RenderTask | null = null;

    const dpr = window.devicePixelRatio || 1;
    const effectiveScale = baseScale * Math.min(4.5, Math.max(1.6, renderZoom * dpr));

    pdf
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) return;
        const viewport = page.getViewport({ scale: effectiveScale });
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const offscreen = document.createElement("canvas");
        offscreen.width = Math.ceil(viewport.width);
        offscreen.height = Math.ceil(viewport.height);
        const offCtx = offscreen.getContext("2d");
        if (!offCtx) return;

        renderTask = page.render({
          canvasContext: offCtx,
          viewport,
          canvas: offscreen,
        });

        return renderTask.promise.then(() => {
          if (cancelled) return;
          canvas.width = offscreen.width;
          canvas.height = offscreen.height;
          ctx.drawImage(offscreen, 0, 0);
          setRendered(true);
        });
      })
      .catch(() => {
        // Ignore expected render cancellation when zoom changes quickly
      });

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Safe ignore
      }
    };
  }, [baseScale, isVisible, pageNumber, pdf, renderZoom]);

  return (
    <>
      <canvas ref={canvasRef} className="pdf-page-canvas" />
      {selectable && wordSpans.length > 0 && (
        <div
          className="pdf-selectable-text-layer"
          style={{
            width: frameWidth,
            height: frameHeight,
            zoom: zoomScale,
          }}
        >
          {wordSpans.map((w) => (
            <span
              key={w.index}
              className="pdf-selectable-word"
              style={{
                left: w.rect.x,
                top: w.rect.y,
                width: w.rect.width,
                height: w.rect.height,
                fontSize: Math.max(8, w.rect.height * 0.86),
                lineHeight: `${w.rect.height}px`,
              }}
            >
              {w.text}{" "}
            </span>
          ))}
        </div>
      )}
      {!rendered && <div className="pdf-page-placeholder">Rendering page {pageNumber}…</div>}
    </>
  );
};
