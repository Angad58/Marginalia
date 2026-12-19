import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookMarked,
  BookOpen,
  FileUp,
  LayoutGrid,
  Maximize2,
  Moon,
  Rows3,
  Sun,
  Trash2,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  computeReadingWidthCamera,
  screenToWorld,
  zoomCameraAtScreenPoint,
  type CameraState,
  type DocumentMeta,
  type InkStroke,
  type PageFrame,
  type TextHighlight,
} from "@marginalia/shared";
import { ReadingCanvas } from "./canvas/ReadingCanvas";
import { FloatingToolPill } from "./components/FloatingToolPill";
import { HighlightsDrawer } from "./components/HighlightsDrawer";
import { INITIAL_DEMO_FRAMES } from "./documents/DemoBookPages";
import { loadPdfFromBytes } from "./documents/PdfDocumentEngine";
import {
  createEmptyHistory,
  HIGHLIGHTER_SWATCHES,
  PEN_SWATCHES_DARK,
  PEN_SWATCHES_LIGHT,
  pushHistory,
  redoHistory,
  resetContinuousLayout,
  undoHistory,
  type ActiveTool,
  type BoardMode,
  type DockEdge,
  type HistoryState,
  type ThemeMode,
} from "./state/studioState";
import {
  getDeviceId,
  getLastOpenedDocId,
  loadDocumentBundle,
  saveDocumentBundle,
  setLastOpenedDocId,
} from "./storage/libraryBridge";

const DEMO_DOC_ID = "demo-on-reading";
const STORAGE_KEY_PREFS = "marginalia.prefs.v2";

function loadInitialPrefs(): { theme: ThemeMode; dockEdge: DockEdge } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) return { theme: "light", dockEdge: "bottom" };
    const parsed = JSON.parse(raw) as Partial<{ theme: ThemeMode; dockEdge: DockEdge }>;
    return {
      theme: parsed.theme === "dark" ? "dark" : "light",
      dockEdge:
        parsed.dockEdge === "left" || parsed.dockEdge === "right" ? parsed.dockEdge : "bottom",
    };
  } catch {
    return { theme: "light", dockEdge: "bottom" };
  }
}

function makeDemoMeta(): DocumentMeta {
  const now = new Date().toISOString();
  return {
    id: DEMO_DOC_ID,
    title: "On Reading with a Pen in Hand",
    source: "demo",
    pageCount: INITIAL_DEMO_FRAMES.length,
    tags: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function App() {
  const initialPrefs = loadInitialPrefs();
  const [theme, setTheme] = useState<ThemeMode>(initialPrefs.theme);
  const [dockEdge, setDockEdge] = useState<DockEdge>(initialPrefs.dockEdge);
  const [boardMode, setBoardMode] = useState<BoardMode>("continuous");

  const [docMeta, setDocMeta] = useState<DocumentMeta>(makeDemoMeta);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | undefined>(undefined);
  const [pdfPageBaseScales, setPdfPageBaseScales] = useState<Record<string, number>>({});
  const [frames, setFrames] = useState<PageFrame[]>(INITIAL_DEMO_FRAMES);
  const [savedFreeformFrames, setSavedFreeformFrames] = useState<PageFrame[] | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [camera, setCamera] = useState<CameraState>(() =>
    computeReadingWidthCamera(INITIAL_DEMO_FRAMES, window.innerWidth, window.innerHeight, 0.26),
  );

  const [activeTool, setActiveTool] = useState<ActiveTool>("pen");
  const [penColor, setPenColor] = useState<string>(
    initialPrefs.theme === "dark" ? PEN_SWATCHES_DARK[1]!.color : PEN_SWATCHES_LIGHT[1]!.color,
  );
  const [highlighterColor, setHighlighterColor] = useState<string>(HIGHLIGHTER_SWATCHES[0]!.color);
  const [strokeSize, setStrokeSize] = useState<number>(3.0);

  // Reversed snap toggles: false = smart snapping ON by default; checking reverses to raw freehand
  const [freehandHighlighter, setFreehandHighlighter] = useState<boolean>(false);
  const [freehandPen, setFreehandPen] = useState<boolean>(false);
  const [barrelAction, setBarrelAction] = useState<"erase" | "pan">("erase");
  const [penDetected, setPenDetected] = useState<boolean>(false);
  const [statusHint, setStatusHint] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [pulsingHighlightId, setPulsingHighlightId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  const [history, setHistory] = useState<HistoryState>(() => createEmptyHistory());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pulseTimerRef = useRef<number | null>(null);

  // Apply theme attribute & preferences
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify({ theme, dockEdge }));
  }, [theme, dockEdge]);

  // Hydrate last opened document (PDF or Demo Essay) + annotations + exact last camera position
  useEffect(() => {
    let cancelled = false;
    const targetDocId = getLastOpenedDocId() ?? DEMO_DOC_ID;

    loadDocumentBundle(targetDocId)
      .then(async (bundle) => {
        if (cancelled) return;
        if (!bundle) {
          setHydrated(true);
          return;
        }

        if (bundle.meta.source === "pdf" && bundle.pdfBytes) {
          const loaded = await loadPdfFromBytes(bundle.meta.id, bundle.pdfBytes);
          if (cancelled) return;
          setPdfDoc(loaded.pdf);
          setPdfBytes(bundle.pdfBytes);
          setPdfPageBaseScales(loaded.pageBaseScales);
          setFrames(bundle.frames.length === loaded.frames.length ? bundle.frames : loaded.frames);
        } else {
          setPdfDoc(null);
          setPdfBytes(undefined);
          setPdfPageBaseScales({});
          setFrames(bundle.frames.length > 0 ? bundle.frames : INITIAL_DEMO_FRAMES);
        }

        setDocMeta(bundle.meta);
        setHistory(
          createEmptyHistory({
            strokes: bundle.strokes ?? [],
            highlights: bundle.highlights ?? [],
          }),
        );

        if (bundle.viewState) {
          setCamera({
            x: bundle.viewState.cameraX,
            y: bundle.viewState.cameraY,
            scale: bundle.viewState.scale,
          });
          setBoardMode(bundle.viewState.boardMode);
        }
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced atomic auto-save to local-first library bundle
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      const now = new Date().toISOString();
      saveDocumentBundle({
        meta: { ...docMeta, pageCount: frames.length, updatedAt: now },
        frames,
        strokes: history.present.strokes,
        highlights: history.present.highlights,
        viewState: {
          deviceId: getDeviceId(),
          cameraX: camera.x,
          cameraY: camera.y,
          scale: camera.scale,
          boardMode,
          updatedAt: now,
        },
        pdfBytes,
      }).catch(() => {
        // Ignore transient write errors
      });
    }, 420);

    return () => window.clearTimeout(timer);
  }, [boardMode, camera, docMeta, frames, history.present, hydrated, pdfBytes]);

  const activeColor = activeTool === "highlighter" ? highlighterColor : penColor;

  const openPdfFile = useCallback(async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setStatusHint("Please drop or choose a .pdf document");
      window.setTimeout(() => setStatusHint(null), 2400);
      return;
    }

    try {
      setStatusHint(`Opening ${file.name}…`);
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const docId = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const loaded = await loadPdfFromBytes(docId, bytes);
      const cleanTitle = file.name.replace(/\.pdf$/i, "");
      const now = new Date().toISOString();

      const nextMeta: DocumentMeta = {
        id: docId,
        title: cleanTitle,
        source: "pdf",
        pageCount: loaded.frames.length,
        tags: [],
        createdAt: now,
        updatedAt: now,
      };

      setPdfDoc((prev) => {
        void prev?.cleanup();
        return loaded.pdf;
      });
      setPdfBytes(bytes);
      setPdfPageBaseScales(loaded.pageBaseScales);
      setDocMeta(nextMeta);
      setFrames(loaded.frames);
      setSavedFreeformFrames(null);
      setBoardMode("continuous");
      setHistory(createEmptyHistory());
      setCamera(
        computeReadingWidthCamera(loaded.frames, window.innerWidth, window.innerHeight, 0.26),
      );
      setLastOpenedDocId(docId);
      setStatusHint(`Loaded ${cleanTitle} (${loaded.frames.length} pages)`);
      window.setTimeout(() => setStatusHint(null), 2200);
    } catch (err) {
      console.error("Failed opening PDF:", err);
      setStatusHint("Could not open PDF — file may be encrypted or invalid");
      window.setTimeout(() => setStatusHint(null), 3200);
    }
  }, []);

  const openDemoEssay = useCallback(async () => {
    setPdfDoc((prev) => {
      void prev?.cleanup();
      return null;
    });
    setPdfBytes(undefined);
    setPdfPageBaseScales({});
    setLastOpenedDocId(DEMO_DOC_ID);

    const saved = await loadDocumentBundle(DEMO_DOC_ID);
    if (saved) {
      setDocMeta(saved.meta);
      setFrames(saved.frames.length > 0 ? saved.frames : INITIAL_DEMO_FRAMES);
      setHistory(createEmptyHistory({ strokes: saved.strokes, highlights: saved.highlights }));
      if (saved.viewState) {
        setCamera({
          x: saved.viewState.cameraX,
          y: saved.viewState.cameraY,
          scale: saved.viewState.scale,
        });
      } else {
        setCamera(
          computeReadingWidthCamera(
            INITIAL_DEMO_FRAMES,
            window.innerWidth,
            window.innerHeight,
            0.26,
          ),
        );
      }
    } else {
      setDocMeta(makeDemoMeta());
      setFrames(INITIAL_DEMO_FRAMES);
      setHistory(createEmptyHistory());
      setCamera(
        computeReadingWidthCamera(INITIAL_DEMO_FRAMES, window.innerWidth, window.innerHeight, 0.26),
      );
    }
  }, []);

  const handleSelectColor = useCallback(
    (color: string) => {
      if (activeTool === "highlighter") {
        setHighlighterColor(color);
      } else {
        setPenColor(color);
        if (activeTool === "eraser" || activeTool === "hand") {
          setActiveTool("pen");
        }
      }
    },
    [activeTool],
  );

  const handleSnapReadingWidth = useCallback(() => {
    const centerWorld = screenToWorld(window.innerWidth / 2, window.innerHeight * 0.35, camera);
    const next = computeReadingWidthCamera(
      frames,
      window.innerWidth,
      window.innerHeight,
      0.26,
      Math.max(0, centerWorld.y),
    );
    setCamera(next);
  }, [camera, frames]);

  const handleToggleBoardMode = useCallback(() => {
    setBoardMode((prev) => {
      if (prev === "continuous") {
        if (savedFreeformFrames) {
          setFrames(savedFreeformFrames);
        } else {
          setFrames((curr) => curr.map((f) => ({ ...f, locked: false })));
        }
        return "freeform";
      } else {
        setSavedFreeformFrames(frames);
        setFrames((curr) => resetContinuousLayout(curr));
        return "continuous";
      }
    });
  }, [frames, savedFreeformFrames]);

  const handleMoveFrame = useCallback((frameId: string, x: number, y: number) => {
    setFrames((prev) => prev.map((f) => (f.id === frameId ? { ...f, x, y } : f)));
  }, []);

  const handleCommitInkAndHighlight = useCallback(
    (stroke: InkStroke | null, highlight: TextHighlight | null) => {
      setHistory((prev) =>
        pushHistory(prev, {
          strokes: stroke ? [...prev.present.strokes, stroke] : prev.present.strokes,
          highlights: highlight ? [...prev.present.highlights, highlight] : prev.present.highlights,
        }),
      );
    },
    [],
  );

  const handleEraseItems = useCallback(
    (erasedStrokeIds: Set<string>, erasedHighlightIds: Set<string>) => {
      setHistory((prev) =>
        pushHistory(prev, {
          strokes: prev.present.strokes.filter((s) => !erasedStrokeIds.has(s.id)),
          highlights: prev.present.highlights.filter((h) => !erasedHighlightIds.has(h.id)),
        }),
      );
    },
    [],
  );

  const handleDeleteHighlight = useCallback((highlightId: string) => {
    setHistory((prev) => {
      const target = prev.present.highlights.find((h) => h.id === highlightId);
      const linkedIds = new Set(target?.linkedStrokeIds ?? []);
      return pushHistory(prev, {
        strokes: prev.present.strokes.filter((s) => !linkedIds.has(s.id)),
        highlights: prev.present.highlights.filter((h) => h.id !== highlightId),
      });
    });
  }, []);

  const handleJumpToHighlight = useCallback(
    (hl: TextHighlight) => {
      const frame = frames.find((f) => f.id === hl.pageId);
      const firstRect = hl.rects[0];
      if (!frame || !firstRect) return;

      const worldCenterX = frame.x + firstRect.x + firstRect.width / 2;
      const worldCenterY = frame.y + firstRect.y + firstRect.height / 2;
      const targetScale = Math.max(camera.scale, 1.05);
      const usableCenterX = drawerOpen ? (window.innerWidth - 340) / 2 : window.innerWidth / 2;

      setCamera({
        x: usableCenterX - worldCenterX * targetScale,
        y: window.innerHeight * 0.4 - worldCenterY * targetScale,
        scale: targetScale,
      });

      setPulsingHighlightId(hl.id);
      if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = window.setTimeout(() => setPulsingHighlightId(null), 1650);
    },
    [camera.scale, drawerOpen, frames],
  );

  const handleUndo = useCallback(() => setHistory((prev) => undoHistory(prev)), []);
  const handleRedo = useCallback(() => setHistory((prev) => redoHistory(prev)), []);

  const handleClearCanvas = useCallback(() => {
    if (history.present.strokes.length === 0 && history.present.highlights.length === 0) return;
    setHistory((prev) => pushHistory(prev, { strokes: [], highlights: [] }));
  }, [history.present.highlights.length, history.present.strokes.length]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      if (prev === "light" && penColor === PEN_SWATCHES_LIGHT[0]!.color) {
        setPenColor(PEN_SWATCHES_DARK[0]!.color);
      } else if (prev === "dark" && penColor === PEN_SWATCHES_DARK[0]!.color) {
        setPenColor(PEN_SWATCHES_LIGHT[0]!.color);
      }
      return next;
    });
  }, [penColor]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        fileInputRef.current?.click();
        return;
      }
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        setCamera((cam) =>
          zoomCameraAtScreenPoint(
            cam,
            cam.scale * 1.18,
            window.innerWidth / 2,
            window.innerHeight / 2,
          ),
        );
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setCamera((cam) =>
          zoomCameraAtScreenPoint(
            cam,
            cam.scale / 1.18,
            window.innerWidth / 2,
            window.innerHeight / 2,
          ),
        );
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      switch (e.key.toLowerCase()) {
        case "p":
          setActiveTool("pen");
          break;
        case "n":
          setActiveTool("fine-pen");
          break;
        case "c":
          setActiveTool("pencil");
          break;
        case "h":
          setActiveTool("highlighter");
          break;
        case "a":
          setActiveTool("arrow");
          break;
        case "e":
          setActiveTool("eraser");
          break;
        case "v":
          setActiveTool("hand");
          break;
        case "l":
          setDrawerOpen((v) => !v);
          break;
        case "0":
          handleSnapReadingWidth();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRedo, handleSnapReadingWidth, handleUndo]);

  const totalAnnotations = history.present.strokes.length + history.present.highlights.length;

  return (
    <main
      className="studio-root"
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes("Files")) setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files[0];
        if (file) void openPdfFile(file);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void openPdfFile(file);
          e.target.value = "";
        }}
      />

      {/* Quiet Top-Left Brand, Open PDF & Document Title Pill */}
      <header className="corner-bar corner-bar--left">
        <div className="brand-mark">
          <span className="brand-nib">M</span>
          <span>Marginalia</span>
        </div>
        <span className="doc-title-divider" />
        <button
          type="button"
          className="chrome-btn"
          title="Open a PDF file (Ctrl+O) — or drag & drop any PDF onto the desk"
          onClick={() => fileInputRef.current?.click()}
        >
          <FileUp size={14} />
          <span>Open PDF</span>
        </button>
        {docMeta.source === "pdf" && (
          <button
            type="button"
            className="chrome-btn"
            title="Return to sample essay"
            onClick={() => void openDemoEssay()}
          >
            <BookOpen size={14} />
          </button>
        )}
        <span className="doc-title-divider" />
        <span className="doc-title" title={docMeta.title}>
          {docMeta.title}
        </span>
      </header>

      {/* Quiet Top-Right View, Highlights Drawer & Studio Controls */}
      <div className="corner-bar corner-bar--right">
        {penDetected && (
          <span
            className="pen-status-pill"
            title="Windows Ink / HP Pen detected — Palm rejection active"
          >
            <span className="pen-status-dot" />
            Pen Active
          </span>
        )}

        <button
          type="button"
          className={`chrome-btn ${drawerOpen ? "chrome-btn--active" : ""}`}
          title="Toggle Underlines & Highlights drawer (L)"
          onClick={() => setDrawerOpen((v) => !v)}
        >
          <BookMarked size={14} />
          <span>Notes</span>
          {history.present.highlights.length > 0 && (
            <span className="badge-count">{history.present.highlights.length}</span>
          )}
        </button>

        <button
          type="button"
          className={`chrome-btn ${boardMode === "freeform" ? "chrome-btn--active" : ""}`}
          title="Toggle between Continuous Vertical Reading and Freeform 2D Board"
          onClick={handleToggleBoardMode}
        >
          {boardMode === "freeform" ? <LayoutGrid size={14} /> : <Rows3 size={14} />}
          <span>{boardMode === "freeform" ? "Freeform" : "Scroll"}</span>
        </button>

        <button
          type="button"
          className="chrome-btn"
          title="Snap back to centered reading width (0)"
          onClick={handleSnapReadingWidth}
        >
          <Maximize2 size={14} />
          <span className="zoom-readout">{Math.round(camera.scale * 100)}%</span>
        </button>

        <button
          type="button"
          className="chrome-btn"
          title="Clear ink & highlights (undoable)"
          disabled={totalAnnotations === 0}
          onClick={handleClearCanvas}
        >
          <Trash2 size={14} />
        </button>

        <button
          type="button"
          className="chrome-btn"
          title={
            theme === "light"
              ? "Switch to Soft Slate Dark Studio"
              : "Switch to Warm Paper Light Studio"
          }
          onClick={handleToggleTheme}
        >
          {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
        </button>
      </div>

      {/* Expandable 2D Reading Canvas & Dual-Layer HP Pen Engine */}
      <ReadingCanvas
        docSource={docMeta.source === "pdf" ? "pdf" : "demo"}
        pdfDoc={pdfDoc}
        pdfPageBaseScales={pdfPageBaseScales}
        frames={frames}
        onMoveFrame={handleMoveFrame}
        strokes={history.present.strokes}
        highlights={history.present.highlights}
        pulsingHighlightId={pulsingHighlightId}
        onCommitInkAndHighlight={handleCommitInkAndHighlight}
        onEraseItems={handleEraseItems}
        camera={camera}
        onCameraChange={setCamera}
        activeTool={activeTool}
        strokeColor={activeColor}
        strokeSize={strokeSize}
        freehandHighlighter={freehandHighlighter}
        freehandPen={freehandPen}
        barrelAction={barrelAction}
        theme={theme}
        boardMode={boardMode}
        onPenDetected={() => setPenDetected(true)}
        onStatusHint={setStatusHint}
      />

      {/* Collapsible Highlights & Underlines Drawer */}
      <HighlightsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        highlights={history.present.highlights}
        frames={frames}
        onJumpToHighlight={handleJumpToHighlight}
        onDeleteHighlight={handleDeleteHighlight}
      />

      {/* Movable Floating Art-App Tool Pill */}
      <FloatingToolPill
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        strokeColor={activeColor}
        onSelectColor={handleSelectColor}
        strokeSize={strokeSize}
        onChangeSize={setStrokeSize}
        freehandHighlighter={freehandHighlighter}
        onToggleFreehandHighlighter={() => setFreehandHighlighter((v) => !v)}
        freehandPen={freehandPen}
        onToggleFreehandPen={() => setFreehandPen((v) => !v)}
        barrelAction={barrelAction}
        onChangeBarrelAction={setBarrelAction}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        dockEdge={dockEdge}
        onChangeDockEdge={setDockEdge}
        theme={theme}
      />

      {statusHint && (
        <div className="status-toast" role="status">
          <strong>{statusHint}</strong>
        </div>
      )}

      {isDraggingFile && (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <h3>Drop PDF onto your Reading Desk</h3>
            <p>Opens immediately with high-DPI text and permanent ink anchoring</p>
          </div>
        </div>
      )}
    </main>
  );
}
export default App;
