import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookMarked,
  BookOpen,
  ExternalLink,
  FileUp,
  LayoutGrid,
  Maximize2,
  Rows3,
  Trash2,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  computeReadingWidthCamera,
  findPageAtWorldPoint,
  screenToWorld,
  solveMarginSlot,
  zoomCameraAtScreenPoint,
  type CameraState,
  type ClipPayload,
  type DocumentMeta,
  type InkStroke,
  type MarginCallout,
  type PageFrame,
  type StickyNote,
  type TextHighlight,
} from "@marginalia/shared";
import { ReadingCanvas } from "./canvas/ReadingCanvas";
import { FloatingToolPill } from "./components/FloatingToolPill";
import { HighlightsDrawer } from "./components/HighlightsDrawer";
import { ThemePicker } from "./components/ThemePicker";
import { INITIAL_DEMO_FRAMES } from "./documents/DemoBookPages";
import { loadPdfFromBytes } from "./documents/PdfDocumentEngine";
import {
  createEmptyHistory,
  HIGHLIGHTER_SWATCHES,
  pushHistory,
  redoHistory,
  resetContinuousLayout,
  undoHistory,
  type ActiveTool,
  type BoardMode,
  type DockEdge,
  type HistoryState,
  type PencilMode,
  type StoredThemePrefs,
} from "./state/studioState";
import {
  base64ToUint8Array,
  getDeviceId,
  getLastOpenedDocId,
  loadDocumentBundle,
  saveDocumentBundle,
  setLastOpenedDocId,
  subscribeToIncomingClips,
  type IncomingPdfClip,
} from "./storage/libraryBridge";
import {
  getThemeFamily,
  type ThemeAppearance,
  type ThemeFamilyId,
} from "./styles/themes";

const DEMO_DOC_ID = "demo-on-reading";
const STORAGE_KEY_PREFS = "marginalia.prefs.v3";

function loadInitialPrefs(): StoredThemePrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) return { family: "studio-paper", appearance: "light", dockEdge: "bottom" };
    const parsed = JSON.parse(raw) as Partial<StoredThemePrefs>;
    const validFamilies: ThemeFamilyId[] = [
      "studio-paper",
      "celadon-ochre",
      "pine-parchment",
      "indigo-sand",
      "plum-linen",
    ];
    return {
      family: parsed.family && validFamilies.includes(parsed.family) ? parsed.family : "studio-paper",
      appearance: parsed.appearance === "dark" ? "dark" : "light",
      dockEdge:
        parsed.dockEdge === "left" || parsed.dockEdge === "right" ? parsed.dockEdge : "bottom",
    };
  } catch {
    return { family: "studio-paper", appearance: "light", dockEdge: "bottom" };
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

function makeEntityId(prefix: string): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function App() {
  const initialPrefs = loadInitialPrefs();
  const [themeFamily, setThemeFamily] = useState<ThemeFamilyId>(initialPrefs.family);
  const [appearance, setAppearance] = useState<ThemeAppearance>(initialPrefs.appearance);
  const [dockEdge, setDockEdge] = useState<DockEdge>(initialPrefs.dockEdge);
  const [boardMode, setBoardMode] = useState<BoardMode>("continuous");

  const [docMeta, setDocMeta] = useState<DocumentMeta>(makeDemoMeta);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | undefined>(undefined);
  const [pdfPageBaseScales, setPdfPageBaseScales] = useState<Record<string, number>>({});
  const [snapshotHtml, setSnapshotHtml] = useState<string | undefined>(undefined);
  const [frames, setFrames] = useState<PageFrame[]>(INITIAL_DEMO_FRAMES);
  const [savedFreeformFrames, setSavedFreeformFrames] = useState<PageFrame[] | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [camera, setCamera] = useState<CameraState>(() =>
    computeReadingWidthCamera(INITIAL_DEMO_FRAMES, window.innerWidth, window.innerHeight, 0.26),
  );

  const [activeTool, setActiveTool] = useState<ActiveTool>("pencil-tool");
  const [pencilMode, setPencilMode] = useState<PencilMode>("thin");

  const activeFamilyMeta = getThemeFamily(themeFamily);
  const familyInkPresets =
    appearance === "dark" ? activeFamilyMeta.darkInkDefaults : activeFamilyMeta.lightInkDefaults;

  const [penColor, setPenColor] = useState<string>(() => familyInkPresets[1]!.color);
  const [highlighterColor, setHighlighterColor] = useState<string>(HIGHLIGHTER_SWATCHES[0]!.color);
  const [strokeSize, setStrokeSize] = useState<number>(3.0);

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

  // Sync paired theme family & appearance attributes onto <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme-family", themeFamily);
    document.documentElement.setAttribute("data-theme", appearance);
    localStorage.setItem(
      STORAGE_KEY_PREFS,
      JSON.stringify({ family: themeFamily, appearance, dockEdge }),
    );
  }, [appearance, dockEdge, themeFamily]);

  const handleChangeThemeFamily = useCallback(
    (nextFamily: ThemeFamilyId) => {
      setThemeFamily(nextFamily);
      const nextMeta = getThemeFamily(nextFamily);
      const nextPresets =
        appearance === "dark" ? nextMeta.darkInkDefaults : nextMeta.lightInkDefaults;
      setPenColor(nextPresets[1]!.color);
    },
    [appearance],
  );

  const handleChangeAppearance = useCallback(
    (nextAppearance: ThemeAppearance) => {
      setAppearance(nextAppearance);
      const meta = getThemeFamily(themeFamily);
      const prevPresets =
        appearance === "dark" ? meta.darkInkDefaults : meta.lightInkDefaults;
      const nextPresets =
        nextAppearance === "dark" ? meta.darkInkDefaults : meta.lightInkDefaults;
      const matchedIndex = prevPresets.findIndex(
        (p) => p.color.toLowerCase() === penColor.toLowerCase(),
      );
      setPenColor(nextPresets[matchedIndex >= 0 ? matchedIndex : 1]!.color);
    },
    [appearance, penColor, themeFamily],
  );

  // Hydrate last opened document & full Pass 2 + Pass 3 annotations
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
          setSnapshotHtml(undefined);
          setFrames(bundle.frames.length === loaded.frames.length ? bundle.frames : loaded.frames);
        } else if (bundle.meta.source === "web" && bundle.snapshotHtml) {
          setPdfDoc(null);
          setPdfBytes(undefined);
          setPdfPageBaseScales({});
          setSnapshotHtml(bundle.snapshotHtml);
          setFrames(bundle.frames.length > 0 ? bundle.frames : INITIAL_DEMO_FRAMES);
        } else {
          setPdfDoc(null);
          setPdfBytes(undefined);
          setPdfPageBaseScales({});
          setSnapshotHtml(undefined);
          setFrames(bundle.frames.length > 0 ? bundle.frames : INITIAL_DEMO_FRAMES);
        }

        setDocMeta(bundle.meta);
        setHistory(
          createEmptyHistory({
            strokes: bundle.strokes ?? [],
            highlights: bundle.highlights ?? [],
            callouts: bundle.callouts ?? [],
            stickies: bundle.stickies ?? [],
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
        callouts: history.present.callouts,
        stickies: history.present.stickies,
        viewState: {
          deviceId: getDeviceId(),
          cameraX: camera.x,
          cameraY: camera.y,
          scale: camera.scale,
          boardMode,
          updatedAt: now,
        },
        pdfBytes,
        snapshotHtml,
      }).catch(() => {
        // Ignore transient write errors
      });
    }, 420);

    return () => window.clearTimeout(timer);
  }, [boardMode, camera, docMeta, frames, history.present, hydrated, pdfBytes, snapshotHtml]);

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
      setSnapshotHtml(undefined);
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

  const handleIncomingHtmlClip = useCallback((payload: ClipPayload) => {
    const docId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    // Preserve full rendered viewport width (up to 2400px) so wide Chrome layouts never clip on the right
    const frozenWidth = Math.max(680, Math.min(2400, Math.round(payload.frozenWidth || 960)));
    const initialFrames: PageFrame[] = [
      {
        id: `${docId}-p1`,
        index: 0,
        x: 0,
        y: 0,
        width: frozenWidth,
        height: 1600,
        locked: true,
      },
    ];
    const nextMeta: DocumentMeta = {
      id: docId,
      title: payload.title || "Clipped Article",
      source: "web",
      sourceUrl: payload.sourceUrl,
      captureMode: payload.captureMode,
      pageCount: 1,
      tags: [],
      createdAt: now,
      updatedAt: now,
    };

    setPdfDoc((prev) => {
      void prev?.cleanup();
      return null;
    });
    setPdfBytes(undefined);
    setPdfPageBaseScales({});
    setSnapshotHtml(payload.html);
    setDocMeta(nextMeta);
    setFrames(initialFrames);
    setSavedFreeformFrames(null);
    setBoardMode("continuous");
    setHistory(createEmptyHistory());
    setCamera(
      computeReadingWidthCamera(initialFrames, window.innerWidth, window.innerHeight, 0.24),
    );
    setLastOpenedDocId(docId);
    setStatusHint(`Clipped “${nextMeta.title}” from Chrome`);
    window.setTimeout(() => setStatusHint(null), 2600);
  }, []);

  const handleIncomingPdfClip = useCallback(async (payload: IncomingPdfClip) => {
    try {
      const bytes = base64ToUint8Array(payload.pdfBase64);
      const docId = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const loaded = await loadPdfFromBytes(docId, bytes);
      const now = new Date().toISOString();
      const nextMeta: DocumentMeta = {
        id: docId,
        title: payload.title || "Clipped PDF",
        source: "pdf",
        sourceUrl: payload.sourceUrl,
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
      setSnapshotHtml(undefined);
      setDocMeta(nextMeta);
      setFrames(loaded.frames);
      setSavedFreeformFrames(null);
      setBoardMode("continuous");
      setHistory(createEmptyHistory());
      setCamera(
        computeReadingWidthCamera(loaded.frames, window.innerWidth, window.innerHeight, 0.26),
      );
      setLastOpenedDocId(docId);
      setStatusHint(`Clipped PDF “${nextMeta.title}” (${loaded.frames.length} pages)`);
      window.setTimeout(() => setStatusHint(null), 2600);
    } catch {
      setStatusHint("Could not load clipped PDF from Chrome");
      window.setTimeout(() => setStatusHint(null), 3000);
    }
  }, []);

  // Listen for live Chrome Extension clips (Tauri bridge OR Vite dev bridge)
  useEffect(() => {
    return subscribeToIncomingClips(handleIncomingHtmlClip, (pdfClip) => {
      void handleIncomingPdfClip(pdfClip);
    });
  }, [handleIncomingHtmlClip, handleIncomingPdfClip]);

  const handleResizeFrameHeight = useCallback((frameId: string, height: number) => {
    setFrames((prev) =>
      prev.map((f) => (f.id === frameId && Math.abs(f.height - height) > 6 ? { ...f, height } : f)),
    );
  }, []);

  const openDemoEssay = useCallback(async () => {
    setPdfDoc((prev) => {
      void prev?.cleanup();
      return null;
    });
    setPdfBytes(undefined);
    setPdfPageBaseScales({});
    setSnapshotHtml(undefined);
    setLastOpenedDocId(DEMO_DOC_ID);

    const saved = await loadDocumentBundle(DEMO_DOC_ID);
    if (saved) {
      setDocMeta(saved.meta);
      setFrames(saved.frames.length > 0 ? saved.frames : INITIAL_DEMO_FRAMES);
      setHistory(
        createEmptyHistory({
          strokes: saved.strokes,
          highlights: saved.highlights,
          callouts: saved.callouts ?? [],
          stickies: saved.stickies ?? [],
        }),
      );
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
          setActiveTool("pencil-tool");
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
          ...prev.present,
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
          ...prev.present,
          strokes: prev.present.strokes.filter((s) => !erasedStrokeIds.has(s.id)),
          highlights: prev.present.highlights.filter((h) => !erasedHighlightIds.has(h.id)),
        }),
      );
    },
    [],
  );

  // Pass 3: Collision-free Margin Callout creation
  const spawnMarginCallout = useCallback(
    (
      pageId: string,
      anchorType: "highlight" | "point",
      anchorX: number,
      anchorY: number,
      anchorId?: string,
    ) => {
      const frame = frames.find((f) => f.id === pageId);
      if (!frame) return;

      const side: "left" | "right" = anchorX < frame.width * 0.32 ? "left" : "right";
      const cardWidth = 228;
      const cardHeight = 116;

      setHistory((prev) => {
        const sameColumnSlots = prev.present.callouts
          .filter((c) => c.pageId === pageId && c.side === side)
          .map((c) => ({ y: c.cardOffset.y, height: c.height }));

        const desiredY = Math.max(12, anchorY - cardHeight * 0.35);
        const solvedY = solveMarginSlot(desiredY, cardHeight, sameColumnSlots, 16);
        const now = new Date().toISOString();

        const nextCallout: MarginCallout = {
          id: makeEntityId("callout"),
          anchorType,
          anchorId,
          pageId,
          anchorPoint: { x: anchorX, y: anchorY },
          side,
          cardOffset: { x: 42, y: solvedY },
          width: cardWidth,
          height: cardHeight,
          typedText: "",
          inkStrokes: [],
          color: "var(--callout-bg)",
          createdAt: now,
          updatedAt: now,
        };

        return pushHistory(prev, {
          ...prev.present,
          callouts: [...prev.present.callouts, nextCallout],
        });
      });

      // Gently nudge camera sideways if the margin note would be off-screen on a tight zoom
      const marginWorldX = side === "right" ? frame.x + frame.width + 290 : frame.x - 290;
      const marginScreenX = marginWorldX * camera.scale + camera.x;
      if (side === "right" && marginScreenX > window.innerWidth - 20) {
        const shift = marginScreenX - (window.innerWidth - 28);
        setCamera((cam) => ({ ...cam, x: cam.x - shift }));
      } else if (side === "left" && marginScreenX < 20) {
        const shift = 28 - marginScreenX;
        setCamera((cam) => ({ ...cam, x: cam.x + shift }));
      }
    },
    [camera.scale, camera.x, frames],
  );

  const handleCreateCalloutAtHighlight = useCallback(
    (hl: TextHighlight) => {
      const first = hl.rects[0];
      if (!first) return;
      spawnMarginCallout(
        hl.pageId,
        "highlight",
        first.x + first.width / 2,
        first.y + first.height / 2,
        hl.id,
      );
    },
    [spawnMarginCallout],
  );

  const handleCreateCalloutAtPoint = useCallback(
    (pageId: string, localX: number, localY: number) => {
      spawnMarginCallout(pageId, "point", localX, localY);
    },
    [spawnMarginCallout],
  );

  const handleUpdateCallout = useCallback((id: string, patch: Partial<MarginCallout>) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        callouts: prev.present.callouts.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      },
    }));
  }, []);

  const handleDeleteCallout = useCallback((id: string) => {
    setHistory((prev) =>
      pushHistory(prev, {
        ...prev.present,
        callouts: prev.present.callouts.filter((c) => c.id !== id),
      }),
    );
  }, []);

  // Pass 3: Tactile Foldable Sticky Note creation
  const handleCreateStickyAtWorld = useCallback(
    (worldX: number, worldY: number) => {
      const hitPage = findPageAtWorldPoint(worldX, worldY, frames, 0);
      const now = new Date().toISOString();
      const width = 216;
      const height = 168;
      const dropX = worldX - width * 0.25;
      const dropY = worldY - 24;

      const sticky: StickyNote = {
        id: makeEntityId("sticky"),
        space: hitPage ? "page" : "world",
        pageId: hitPage?.id,
        x: hitPage ? dropX - hitPage.x : dropX,
        y: hitPage ? dropY - hitPage.y : dropY,
        width,
        height,
        color: "butter",
        folded: false,
        typedText: "",
        inkStrokes: [],
        createdAt: now,
        updatedAt: now,
      };

      setHistory((prev) =>
        pushHistory(prev, {
          ...prev.present,
          stickies: [...prev.present.stickies, sticky],
        }),
      );
      setActiveTool("pencil-tool");
    },
    [frames],
  );

  const handleUpdateSticky = useCallback((id: string, patch: Partial<StickyNote>) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        stickies: prev.present.stickies.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      },
    }));
  }, []);

  const handleDeleteSticky = useCallback((id: string) => {
    setHistory((prev) =>
      pushHistory(prev, {
        ...prev.present,
        stickies: prev.present.stickies.filter((s) => s.id !== id),
      }),
    );
  }, []);

  const handleDeleteHighlight = useCallback((highlightId: string) => {
    setHistory((prev) => {
      const target = prev.present.highlights.find((h) => h.id === highlightId);
      const linkedIds = new Set(target?.linkedStrokeIds ?? []);
      return pushHistory(prev, {
        ...prev.present,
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

  const handleJumpToCallout = useCallback(
    (c: MarginCallout) => {
      const frame = frames.find((f) => f.id === c.pageId);
      if (!frame) return;
      const cardWorldX =
        c.side === "right"
          ? frame.x + frame.width + c.cardOffset.x + c.width / 2
          : frame.x - c.cardOffset.x - c.width / 2;
      const cardWorldY = frame.y + c.cardOffset.y + c.height / 2;
      const usableCenterX = drawerOpen ? (window.innerWidth - 340) / 2 : window.innerWidth / 2;
      setCamera((cam) => ({
        ...cam,
        x: usableCenterX - cardWorldX * cam.scale,
        y: window.innerHeight * 0.42 - cardWorldY * cam.scale,
      }));
    },
    [drawerOpen, frames],
  );

  const handleJumpToSticky = useCallback(
    (s: StickyNote) => {
      let wx = s.x + s.width / 2;
      let wy = s.y + s.height / 2;
      if (s.space === "page" && s.pageId) {
        const frame = frames.find((f) => f.id === s.pageId);
        if (frame) {
          wx += frame.x;
          wy += frame.y;
        }
      }
      const usableCenterX = drawerOpen ? (window.innerWidth - 340) / 2 : window.innerWidth / 2;
      setCamera((cam) => ({
        ...cam,
        x: usableCenterX - wx * cam.scale,
        y: window.innerHeight * 0.42 - wy * cam.scale,
      }));
    },
    [drawerOpen, frames],
  );

  const handleUndo = useCallback(() => setHistory((prev) => undoHistory(prev)), []);
  const handleRedo = useCallback(() => setHistory((prev) => redoHistory(prev)), []);

  const handleClearCanvas = useCallback(() => {
    const p = history.present;
    if (
      p.strokes.length === 0 &&
      p.highlights.length === 0 &&
      p.callouts.length === 0 &&
      p.stickies.length === 0
    ) {
      return;
    }
    setHistory((prev) =>
      pushHistory(prev, { strokes: [], highlights: [], callouts: [], stickies: [] }),
    );
  }, [history.present]);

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
          setActiveTool("pencil-tool");
          break;
        case "1":
          setPencilMode("thin");
          setActiveTool("pencil-tool");
          break;
        case "2":
          setPencilMode("graphite");
          setActiveTool("pencil-tool");
          break;
        case "h":
          setActiveTool("highlighter");
          break;
        case "a":
          setActiveTool("arrow");
          break;
        case "m":
          setActiveTool("callout");
          break;
        case "s":
          setActiveTool("sticky");
          break;
        case "e":
          setActiveTool("eraser");
          break;
        case "v":
          setActiveTool("select");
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

  const drawerCount =
    history.present.highlights.length +
    history.present.callouts.length +
    history.present.stickies.length;
  const totalAnnotations = history.present.strokes.length + drawerCount;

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
        {docMeta.source !== "demo" && (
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
        {docMeta.sourceUrl && (
          <a
            href={docMeta.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="chrome-btn"
            style={{ padding: "0 6px" }}
            title={`Original source: ${docMeta.sourceUrl}`}
          >
            <ExternalLink size={13} />
          </a>
        )}
      </header>

      {/* Quiet Top-Right Controls & Clean Paired Theme Picker */}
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
          title="Toggle Highlights & Notes drawer (L)"
          onClick={() => setDrawerOpen((v) => !v)}
        >
          <BookMarked size={14} />
          <span>Notes</span>
          {drawerCount > 0 && <span className="badge-count">{drawerCount}</span>}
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
          title="Clear annotations (undoable)"
          disabled={totalAnnotations === 0}
          onClick={handleClearCanvas}
        >
          <Trash2 size={14} />
        </button>

        <ThemePicker
          family={themeFamily}
          appearance={appearance}
          onChangeFamily={handleChangeThemeFamily}
          onChangeAppearance={handleChangeAppearance}
        />
      </div>

      {/* Expandable 2D Reading Canvas, HP Pen Engine, Margin Callouts & Foldable Stickies */}
      <ReadingCanvas
        docSource={docMeta.source}
        pdfDoc={pdfDoc}
        pdfPageBaseScales={pdfPageBaseScales}
        snapshotHtml={snapshotHtml}
        onResizeFrameHeight={handleResizeFrameHeight}
        frames={frames}
        onMoveFrame={handleMoveFrame}
        strokes={history.present.strokes}
        highlights={history.present.highlights}
        callouts={history.present.callouts}
        stickies={history.present.stickies}
        pulsingHighlightId={pulsingHighlightId}
        onCommitInkAndHighlight={handleCommitInkAndHighlight}
        onEraseItems={handleEraseItems}
        onCreateCalloutAtHighlight={handleCreateCalloutAtHighlight}
        onCreateCalloutAtPoint={handleCreateCalloutAtPoint}
        onUpdateCallout={handleUpdateCallout}
        onDeleteCallout={handleDeleteCallout}
        onCreateStickyAtWorld={handleCreateStickyAtWorld}
        onUpdateSticky={handleUpdateSticky}
        onDeleteSticky={handleDeleteSticky}
        camera={camera}
        onCameraChange={setCamera}
        activeTool={activeTool}
        pencilMode={pencilMode}
        strokeColor={activeColor}
        noteInkColor={penColor}
        strokeSize={strokeSize}
        freehandHighlighter={freehandHighlighter}
        freehandPen={freehandPen}
        barrelAction={barrelAction}
        theme={appearance}
        boardMode={boardMode}
        onPenDetected={() => setPenDetected(true)}
        onStatusHint={setStatusHint}
      />

      {/* Collapsible Highlights & Notes Drawer */}
      <HighlightsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        highlights={history.present.highlights}
        callouts={history.present.callouts}
        stickies={history.present.stickies}
        frames={frames}
        onJumpToHighlight={handleJumpToHighlight}
        onJumpToCallout={handleJumpToCallout}
        onJumpToSticky={handleJumpToSticky}
        onAttachCalloutToHighlight={handleCreateCalloutAtHighlight}
        onDeleteHighlight={handleDeleteHighlight}
        onDeleteCallout={handleDeleteCallout}
        onDeleteSticky={handleDeleteSticky}
      />

      {/* Movable Floating Art-App Tool Pill */}
      <FloatingToolPill
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        pencilMode={pencilMode}
        onChangePencilMode={setPencilMode}
        inkPresets={familyInkPresets}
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
