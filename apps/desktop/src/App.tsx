import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  FileUp,
  Globe,
  LayoutGrid,
  Library,
  Maximize2,
  Rows3,
  Search,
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
  type PageFrame,
  type Rect,
  type StickyAnchor,
  type StickyNote,
  type TextHighlight,
} from "@marginalia/shared";
import { ReadingCanvas } from "./canvas/ReadingCanvas";
import { FloatingToolPill } from "./components/FloatingToolPill";
import { HighlightsDrawer } from "./components/HighlightsDrawer";
import { ThemePicker } from "./components/ThemePicker";
import { INITIAL_DEMO_FRAMES } from "./documents/DemoBookPages";
import { loadPdfFromBytes } from "./documents/PdfDocumentEngine";
import { BookshelfView, type DocumentJumpTarget } from "./library/BookshelfView";
import {
  createEmptyHistory,
  HIGHLIGHTER_SWATCHES,
  pushHistory,
  redoHistory,
  resetContinuousLayout,
  STATIC_PEN_COLORS,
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
  deleteDocumentBundle,
  getDeviceId,
  getLastOpenedDocId,
  listAllDocumentBundles,
  loadDocumentBundle,
  saveDocumentBundle,
  setLastOpenedDocId,
  subscribeToIncomingClips,
  updateStoredDocumentMeta,
  type IncomingPdfClip,
  type StoredDocumentBundle,
} from "./storage/libraryBridge";
import type { ThemeAppearance, ThemeFamilyId } from "./styles/themes";

const DEMO_DOC_ID = "demo-on-reading";
const STORAGE_KEY_PREFS = "marginalia.prefs.v4";
const STORAGE_KEY_INK = "marginalia.inkColors.v1";
const STORAGE_KEY_CUSTOM_COLORS = "marginalia.customColors.v1";

function loadInitialPrefs(): StoredThemePrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) return { family: "studio-paper", appearance: "light", dockEdge: "bottom" };
    const parsed = JSON.parse(raw) as Partial<StoredThemePrefs>;
    const validFamilies: ThemeFamilyId[] = [
      "studio-paper",
      "olive-chestnut",
      "harbor-persimmon",
      "walnut-verdigris",
      "vellum-crimson",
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

function loadSavedInkColors(): { penColor: string; highlighterColor: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_INK);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<{ penColor: string; highlighterColor: string }>;
      return {
        penColor: parsed.penColor || STATIC_PEN_COLORS[1]!.color,
        highlighterColor: parsed.highlighterColor || HIGHLIGHTER_SWATCHES[0]!.color,
      };
    }
  } catch {
    // Use defaults
  }
  return {
    penColor: STATIC_PEN_COLORS[1]!.color,
    highlighterColor: HIGHLIGHTER_SWATCHES[0]!.color,
  };
}

function loadSavedCustomColors(): { pen: string[]; highlighter: string[] } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_COLORS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<{ pen: string[]; highlighter: string[] }>;
      return {
        pen: Array.isArray(parsed.pen) ? parsed.pen : [],
        highlighter: Array.isArray(parsed.highlighter) ? parsed.highlighter : [],
      };
    }
  } catch {
    // Use empty custom grids
  }
  return { pen: [], highlighter: [] };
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

function formatSwitcherTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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

  const [libraryBundles, setLibraryBundles] = useState<StoredDocumentBundle[]>([]);
  const [bookshelfOpen, setBookshelfOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");

  const [camera, setCamera] = useState<CameraState>(() =>
    computeReadingWidthCamera(INITIAL_DEMO_FRAMES, window.innerWidth, window.innerHeight, 0.26),
  );

  const [activeTool, setActiveTool] = useState<ActiveTool>("pencil-tool");
  const [pencilMode, setPencilMode] = useState<PencilMode>("thin");

  const initialInks = loadSavedInkColors();
  const initialCustom = loadSavedCustomColors();

  // Ink colors and custom color grids are completely independent of the active theme
  const [penColor, setPenColor] = useState<string>(initialInks.penColor);
  const [highlighterColor, setHighlighterColor] = useState<string>(initialInks.highlighterColor);
  const [customPenColors, setCustomPenColors] = useState<string[]>(initialCustom.pen);
  const [customHighlightColors, setCustomHighlightColors] = useState<string[]>(
    initialCustom.highlighter,
  );
  const [strokeSize, setStrokeSize] = useState<number>(3.0);

  const [freehandHighlighter, setFreehandHighlighter] = useState<boolean>(false);
  const [freehandPen, setFreehandPen] = useState<boolean>(false);
  const [barrelAction, setBarrelAction] = useState<"erase" | "pan">("erase");
  const [penDetected, setPenDetected] = useState<boolean>(false);
  const [statusHint, setStatusHint] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [pulsingHighlightId, setPulsingHighlightId] = useState<string | null>(null);
  const [linkingStickyId, setLinkingStickyId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  const [history, setHistory] = useState<HistoryState>(() => createEmptyHistory());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  // Live refs so flushCurrentDocumentNow() always captures the exact current document before switching or clipping
  const docMetaRef = useRef(docMeta);
  const framesRef = useRef(frames);
  const historyPresentRef = useRef(history.present);
  const cameraRef = useRef(camera);
  const boardModeRef = useRef(boardMode);
  const pdfBytesRef = useRef(pdfBytes);
  const snapshotHtmlRef = useRef(snapshotHtml);
  const hydratedRef = useRef(hydrated);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const clipQueueRef = useRef<Promise<void>>(Promise.resolve());

  docMetaRef.current = docMeta;
  framesRef.current = frames;
  historyPresentRef.current = history.present;
  cameraRef.current = camera;
  boardModeRef.current = boardMode;
  pdfBytesRef.current = pdfBytes;
  snapshotHtmlRef.current = snapshotHtml;
  hydratedRef.current = hydrated;

  // Sync paired theme family & appearance attributes onto <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme-family", themeFamily);
    document.documentElement.setAttribute("data-theme", appearance);
    localStorage.setItem(
      STORAGE_KEY_PREFS,
      JSON.stringify({ family: themeFamily, appearance, dockEdge }),
    );
  }, [appearance, dockEdge, themeFamily]);

  // Persist user's independent ink colors separately from theme preferences
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_INK, JSON.stringify({ penColor, highlighterColor }));
    } catch {
      // Ignore storage errors
    }
  }, [highlighterColor, penColor]);

  // Persist user's saved custom grid colors
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY_CUSTOM_COLORS,
        JSON.stringify({ pen: customPenColors, highlighter: customHighlightColors }),
      );
    } catch {
      // Ignore storage errors
    }
  }, [customHighlightColors, customPenColors]);

  // Close Quick Switcher popover on outside pointer down
  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [switcherOpen]);

  // Safety guard: never allow Link Mode to hang if the linking sticky is deleted, undone, or cleared
  useEffect(() => {
    if (!linkingStickyId) return;
    const stillExists = history.present.stickies.some((s) => s.id === linkingStickyId);
    if (!stillExists) {
      setLinkingStickyId(null);
      setStatusHint(null);
    }
  }, [history.present.stickies, linkingStickyId]);

  const handleChangeThemeFamily = useCallback((nextFamily: ThemeFamilyId) => {
    setThemeFamily(nextFamily);
  }, []);

  const handleChangeAppearance = useCallback((nextAppearance: ThemeAppearance) => {
    setAppearance(nextAppearance);
  }, []);

  const refreshLibraryList = useCallback(async () => {
    const all = await listAllDocumentBundles();
    setLibraryBundles(all);
    return all;
  }, []);

  const upsertBundleInLibraryList = useCallback((bundle: StoredDocumentBundle) => {
    const light: StoredDocumentBundle = { ...bundle, pdfBytes: undefined };
    setLibraryBundles((prev) => {
      const rest = prev.filter((b) => b.meta.id !== light.meta.id);
      return [light, ...rest].sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));
    });
  }, []);

  /**
   * Immediately flushes the currently open document (all ink strokes, underlines,
   * highlights, sticky notes, page frames, and camera viewState) to local storage.
   * Always awaited BEFORE switching documents, opening a PDF, or receiving a Chrome clip.
   */
  const flushCurrentDocumentNow = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!hydratedRef.current) return;

    const now = new Date().toISOString();
    const curMeta = docMetaRef.current;
    const curFrames = framesRef.current;
    const curPresent = historyPresentRef.current;
    const curCam = cameraRef.current;

    const snapshot: StoredDocumentBundle = {
      meta: { ...curMeta, pageCount: curFrames.length, updatedAt: now },
      frames: curFrames,
      strokes: curPresent.strokes,
      highlights: curPresent.highlights,
      callouts: [],
      stickies: curPresent.stickies,
      viewState: {
        deviceId: getDeviceId(),
        cameraX: curCam.x,
        cameraY: curCam.y,
        scale: curCam.scale,
        boardMode: boardModeRef.current,
        updatedAt: now,
      },
      pdfBytes: pdfBytesRef.current,
      snapshotHtml: snapshotHtmlRef.current,
    };

    setSaveState("saving");
    try {
      await saveDocumentBundle(snapshot);
      dirtyRef.current = false;
      upsertBundleInLibraryList(snapshot);
      setSaveState("saved");
    } catch {
      setSaveState("saved");
    }
  }, [upsertBundleInLibraryList]);

  // Hydrate last opened document & populate Visual Bookshelf library
  useEffect(() => {
    let cancelled = false;
    const targetDocId = getLastOpenedDocId() ?? DEMO_DOC_ID;

    loadDocumentBundle(targetDocId)
      .then(async (bundle) => {
        if (cancelled) return;
        if (!bundle) {
          // Seed initial demo essay locally so the library & Quick Switcher always start populated
          const demoMeta = makeDemoMeta();
          const initialCam = computeReadingWidthCamera(
            INITIAL_DEMO_FRAMES,
            window.innerWidth,
            window.innerHeight,
            0.26,
          );
          const seedBundle: StoredDocumentBundle = {
            meta: demoMeta,
            frames: INITIAL_DEMO_FRAMES,
            strokes: [],
            highlights: [],
            callouts: [],
            stickies: [],
            viewState: {
              deviceId: getDeviceId(),
              cameraX: initialCam.x,
              cameraY: initialCam.y,
              scale: initialCam.scale,
              boardMode: "continuous",
              updatedAt: demoMeta.updatedAt,
            },
          };
          await saveDocumentBundle(seedBundle).catch(() => {});
          setLastOpenedDocId(DEMO_DOC_ID);
          if (!cancelled) {
            setDocMeta(demoMeta);
            setFrames(INITIAL_DEMO_FRAMES);
            setCamera(initialCam);
            hydratedRef.current = true;
            setHydrated(true);
            await refreshLibraryList();
          }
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
        hydratedRef.current = true;
        setHydrated(true);
        await refreshLibraryList();
      })
      .catch(() => {
        if (!cancelled) {
          hydratedRef.current = true;
          setHydrated(true);
          void refreshLibraryList();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [refreshLibraryList]);

  // Automatic local debounced persistence on every edit or camera move
  useEffect(() => {
    if (!hydrated) return;
    dirtyRef.current = true;
    setSaveState("saving");

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushCurrentDocumentNow();
    }, 360);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [
    boardMode,
    camera,
    docMeta,
    flushCurrentDocumentNow,
    frames,
    history.present,
    hydrated,
    pdfBytes,
    snapshotHtml,
  ]);

  // Flush immediately if user hides/closes tab or window
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden" && dirtyRef.current) {
        void flushCurrentDocumentNow();
      }
    };
    const onBeforeUnload = () => {
      if (dirtyRef.current) {
        void flushCurrentDocumentNow();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [flushCurrentDocumentNow]);

  const activeColor = activeTool === "highlighter" ? highlighterColor : penColor;
  const activeCustomColors =
    activeTool === "highlighter" ? customHighlightColors : customPenColors;

  const handleAddCustomColor = useCallback(
    (hex: string) => {
      const normalized = hex.trim().toUpperCase();
      if (activeTool === "highlighter") {
        setCustomHighlightColors((prev) =>
          prev.some((c) => c.toUpperCase() === normalized)
            ? prev
            : [...prev.slice(-15), normalized],
        );
      } else {
        setCustomPenColors((prev) =>
          prev.some((c) => c.toUpperCase() === normalized)
            ? prev
            : [...prev.slice(-15), normalized],
        );
      }
    },
    [activeTool],
  );

  const computeJumpCameraForHighlight = useCallback(
    (
      hl: TextHighlight,
      targetFrames: PageFrame[],
      baseScale: number,
      isDrawerOpen: boolean,
    ): CameraState | null => {
      const frame = targetFrames.find((f) => f.id === hl.pageId);
      const firstRect = hl.rects[0];
      if (!frame || !firstRect) return null;
      const worldCenterX = frame.x + firstRect.x + firstRect.width / 2;
      const worldCenterY = frame.y + firstRect.y + firstRect.height / 2;
      const targetScale = Math.max(baseScale, 1.05);
      const usableCenterX = isDrawerOpen ? (window.innerWidth - 340) / 2 : window.innerWidth / 2;
      return {
        x: usableCenterX - worldCenterX * targetScale,
        y: window.innerHeight * 0.4 - worldCenterY * targetScale,
        scale: targetScale,
      };
    },
    [],
  );

  const computeJumpCameraForSticky = useCallback(
    (
      s: StickyNote,
      targetFrames: PageFrame[],
      baseScale: number,
      isDrawerOpen: boolean,
    ): CameraState => {
      let wx = s.x + s.width / 2;
      let wy = s.y + s.height / 2;
      if (s.space === "page" && s.pageId) {
        const frame = targetFrames.find((f) => f.id === s.pageId);
        if (frame) {
          wx += frame.x;
          wy += frame.y;
        }
      }
      const usableCenterX = isDrawerOpen ? (window.innerWidth - 340) / 2 : window.innerWidth / 2;
      return {
        x: usableCenterX - wx * baseScale,
        y: window.innerHeight * 0.42 - wy * baseScale,
        scale: baseScale,
      };
    },
    [],
  );

  const triggerHighlightPulse = useCallback((highlightId: string) => {
    setPulsingHighlightId(highlightId);
    if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => setPulsingHighlightId(null), 1850);
  }, []);

  /**
   * Opens any saved document by ID from the Quick Switcher or Visual Bookshelf/Global Search.
   * Always flushes the currently open document first so zero edits are ever lost.
   */
  const openDocumentById = useCallback(
    async (docId: string, jumpTarget?: DocumentJumpTarget) => {
      setBookshelfOpen(false);
      setSwitcherOpen(false);

      // Same document: jump immediately without reloading
      if (docId === docMetaRef.current.id) {
        if (jumpTarget?.highlightId) {
          const hl = historyPresentRef.current.highlights.find(
            (h) => h.id === jumpTarget.highlightId,
          );
          if (hl) {
            const nextCam = computeJumpCameraForHighlight(
              hl,
              framesRef.current,
              cameraRef.current.scale,
              drawerOpen,
            );
            if (nextCam) setCamera(nextCam);
            triggerHighlightPulse(hl.id);
          }
        } else if (jumpTarget?.stickyId) {
          const st = historyPresentRef.current.stickies.find((s) => s.id === jumpTarget.stickyId);
          if (st) {
            setCamera(
              computeJumpCameraForSticky(
                st,
                framesRef.current,
                cameraRef.current.scale,
                drawerOpen,
              ),
            );
          }
        }
        return;
      }

      // 1. Flush & save current document BEFORE switching
      await flushCurrentDocumentNow();

      // 2. Load target bundle from local storage
      const bundle = await loadDocumentBundle(docId);
      if (!bundle) {
        setStatusHint("Could not find that document in local library");
        window.setTimeout(() => setStatusHint(null), 2400);
        return;
      }

      let nextFrames: PageFrame[] = bundle.frames;

      if (bundle.meta.source === "pdf" && bundle.pdfBytes) {
        const loaded = await loadPdfFromBytes(bundle.meta.id, bundle.pdfBytes);
        setPdfDoc((prev) => {
          void prev?.cleanup();
          return loaded.pdf;
        });
        setPdfBytes(bundle.pdfBytes);
        pdfBytesRef.current = bundle.pdfBytes;
        setPdfPageBaseScales(loaded.pageBaseScales);
        setSnapshotHtml(undefined);
        snapshotHtmlRef.current = undefined;
        nextFrames = bundle.frames.length === loaded.frames.length ? bundle.frames : loaded.frames;
      } else if (bundle.meta.source === "web" && bundle.snapshotHtml) {
        setPdfDoc((prev) => {
          void prev?.cleanup();
          return null;
        });
        setPdfBytes(undefined);
        pdfBytesRef.current = undefined;
        setPdfPageBaseScales({});
        setSnapshotHtml(bundle.snapshotHtml);
        snapshotHtmlRef.current = bundle.snapshotHtml;
        nextFrames = bundle.frames.length > 0 ? bundle.frames : INITIAL_DEMO_FRAMES;
      } else {
        setPdfDoc((prev) => {
          void prev?.cleanup();
          return null;
        });
        setPdfBytes(undefined);
        pdfBytesRef.current = undefined;
        setPdfPageBaseScales({});
        setSnapshotHtml(undefined);
        snapshotHtmlRef.current = undefined;
        nextFrames = bundle.frames.length > 0 ? bundle.frames : INITIAL_DEMO_FRAMES;
      }

      const nextPresent = {
        strokes: bundle.strokes ?? [],
        highlights: bundle.highlights ?? [],
        stickies: bundle.stickies ?? [],
      };
      const nextBoardMode: BoardMode = bundle.viewState?.boardMode ?? "continuous";
      const baseCamera: CameraState = bundle.viewState
        ? {
            x: bundle.viewState.cameraX,
            y: bundle.viewState.cameraY,
            scale: bundle.viewState.scale,
          }
        : computeReadingWidthCamera(nextFrames, window.innerWidth, window.innerHeight, 0.26);

      let nextCamera = baseCamera;
      if (jumpTarget?.highlightId) {
        const hl = nextPresent.highlights.find((h) => h.id === jumpTarget.highlightId);
        if (hl) {
          const jumped = computeJumpCameraForHighlight(
            hl,
            nextFrames,
            baseCamera.scale,
            drawerOpen,
          );
          if (jumped) nextCamera = jumped;
          triggerHighlightPulse(hl.id);
        }
      } else if (jumpTarget?.stickyId) {
        const st = nextPresent.stickies.find((s) => s.id === jumpTarget.stickyId);
        if (st) {
          nextCamera = computeJumpCameraForSticky(st, nextFrames, baseCamera.scale, drawerOpen);
        }
      }

      docMetaRef.current = bundle.meta;
      framesRef.current = nextFrames;
      historyPresentRef.current = nextPresent;
      cameraRef.current = nextCamera;
      boardModeRef.current = nextBoardMode;

      setDocMeta(bundle.meta);
      setFrames(nextFrames);
      setSavedFreeformFrames(null);
      setBoardMode(nextBoardMode);
      setLinkingStickyId(null);
      setHistory(createEmptyHistory(nextPresent));
      setCamera(nextCamera);
      setLastOpenedDocId(docId);
      void refreshLibraryList();
    },
    [
      computeJumpCameraForHighlight,
      computeJumpCameraForSticky,
      drawerOpen,
      flushCurrentDocumentNow,
      refreshLibraryList,
      triggerHighlightPulse,
    ],
  );

  const openPdfFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
        setStatusHint("Please drop or choose a .pdf document");
        window.setTimeout(() => setStatusHint(null), 2400);
        return;
      }

      try {
        setStatusHint(`Saving current note & opening ${file.name}…`);
        // Flush current document first so it is never overwritten
        await flushCurrentDocumentNow();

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
        const nextCam = computeReadingWidthCamera(
          loaded.frames,
          window.innerWidth,
          window.innerHeight,
          0.26,
        );

        const newBundle: StoredDocumentBundle = {
          meta: nextMeta,
          frames: loaded.frames,
          strokes: [],
          highlights: [],
          callouts: [],
          stickies: [],
          viewState: {
            deviceId: getDeviceId(),
            cameraX: nextCam.x,
            cameraY: nextCam.y,
            scale: nextCam.scale,
            boardMode: "continuous",
            updatedAt: now,
          },
          pdfBytes: bytes,
        };

        await saveDocumentBundle(newBundle);
        upsertBundleInLibraryList(newBundle);

        docMetaRef.current = nextMeta;
        framesRef.current = loaded.frames;
        historyPresentRef.current = { strokes: [], highlights: [], stickies: [] };
        cameraRef.current = nextCam;
        boardModeRef.current = "continuous";
        pdfBytesRef.current = bytes;
        snapshotHtmlRef.current = undefined;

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
        setLinkingStickyId(null);
        setBookshelfOpen(false);
        setSwitcherOpen(false);
        setHistory(createEmptyHistory());
        setCamera(nextCam);
        setLastOpenedDocId(docId);
        setStatusHint(`Saved previous note & opened ${cleanTitle} (${loaded.frames.length} pages)`);
        window.setTimeout(() => setStatusHint(null), 2400);
      } catch (err) {
        console.error("Failed opening PDF:", err);
        setStatusHint("Could not open PDF — file may be encrypted or invalid");
        window.setTimeout(() => setStatusHint(null), 3200);
      }
    },
    [flushCurrentDocumentNow, upsertBundleInLibraryList],
  );

  const handleIncomingHtmlClip = useCallback(
    (payload: ClipPayload) => {
      clipQueueRef.current = clipQueueRef.current.then(async () => {
        // 1. Always flush & save the currently open note BEFORE opening the newly clipped page
        await flushCurrentDocumentNow();

        const docId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const now = new Date().toISOString();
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
        const nextCam = computeReadingWidthCamera(
          initialFrames,
          window.innerWidth,
          window.innerHeight,
          0.24,
        );

        const newBundle: StoredDocumentBundle = {
          meta: nextMeta,
          frames: initialFrames,
          strokes: [],
          highlights: [],
          callouts: [],
          stickies: [],
          viewState: {
            deviceId: getDeviceId(),
            cameraX: nextCam.x,
            cameraY: nextCam.y,
            scale: nextCam.scale,
            boardMode: "continuous",
            updatedAt: now,
          },
          snapshotHtml: payload.html,
        };

        // 2. Persist the new clip immediately under its own ID (never overwriting previous note)
        await saveDocumentBundle(newBundle);
        upsertBundleInLibraryList(newBundle);

        docMetaRef.current = nextMeta;
        framesRef.current = initialFrames;
        historyPresentRef.current = { strokes: [], highlights: [], stickies: [] };
        cameraRef.current = nextCam;
        boardModeRef.current = "continuous";
        pdfBytesRef.current = undefined;
        snapshotHtmlRef.current = payload.html;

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
        setLinkingStickyId(null);
        setBookshelfOpen(false);
        setSwitcherOpen(false);
        setHistory(createEmptyHistory());
        setCamera(nextCam);
        setLastOpenedDocId(docId);
        setStatusHint(`Saved previous note & opened “${nextMeta.title}”`);
        window.setTimeout(() => setStatusHint(null), 2800);
      });
    },
    [flushCurrentDocumentNow, upsertBundleInLibraryList],
  );

  const handleIncomingPdfClip = useCallback(
    (payload: IncomingPdfClip) => {
      clipQueueRef.current = clipQueueRef.current.then(async () => {
        try {
          await flushCurrentDocumentNow();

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
          const nextCam = computeReadingWidthCamera(
            loaded.frames,
            window.innerWidth,
            window.innerHeight,
            0.26,
          );

          const newBundle: StoredDocumentBundle = {
            meta: nextMeta,
            frames: loaded.frames,
            strokes: [],
            highlights: [],
            callouts: [],
            stickies: [],
            viewState: {
              deviceId: getDeviceId(),
              cameraX: nextCam.x,
              cameraY: nextCam.y,
              scale: nextCam.scale,
              boardMode: "continuous",
              updatedAt: now,
            },
            pdfBytes: bytes,
          };

          await saveDocumentBundle(newBundle);
          upsertBundleInLibraryList(newBundle);

          docMetaRef.current = nextMeta;
          framesRef.current = loaded.frames;
          historyPresentRef.current = { strokes: [], highlights: [], stickies: [] };
          cameraRef.current = nextCam;
          boardModeRef.current = "continuous";
          pdfBytesRef.current = bytes;
          snapshotHtmlRef.current = undefined;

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
          setLinkingStickyId(null);
          setBookshelfOpen(false);
          setSwitcherOpen(false);
          setHistory(createEmptyHistory());
          setCamera(nextCam);
          setLastOpenedDocId(docId);
          setStatusHint(`Saved previous note & opened PDF “${nextMeta.title}”`);
          window.setTimeout(() => setStatusHint(null), 2800);
        } catch {
          setStatusHint("Could not load clipped PDF from Chrome");
          window.setTimeout(() => setStatusHint(null), 3000);
        }
      });
    },
    [flushCurrentDocumentNow, upsertBundleInLibraryList],
  );

  // Listen for live Chrome Extension clips (Tauri bridge OR Vite dev bridge)
  useEffect(() => {
    return subscribeToIncomingClips(handleIncomingHtmlClip, handleIncomingPdfClip);
  }, [handleIncomingHtmlClip, handleIncomingPdfClip]);

  const handleRenameDocument = useCallback(
    async (docId: string, nextTitle: string) => {
      if (docId === docMetaRef.current.id) {
        setDocMeta((prev) => ({ ...prev, title: nextTitle, updatedAt: new Date().toISOString() }));
      }
      await updateStoredDocumentMeta(docId, { title: nextTitle });
      await refreshLibraryList();
    },
    [refreshLibraryList],
  );

  const handleUpdateDocumentTags = useCallback(
    async (docId: string, nextTags: string[]) => {
      if (docId === docMetaRef.current.id) {
        setDocMeta((prev) => ({ ...prev, tags: nextTags, updatedAt: new Date().toISOString() }));
      }
      await updateStoredDocumentMeta(docId, { tags: nextTags });
      await refreshLibraryList();
    },
    [refreshLibraryList],
  );

  const handleDeleteDocument = useCallback(
    async (docId: string) => {
      const deletingActive = docId === docMetaRef.current.id;
      if (deletingActive && saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      await deleteDocumentBundle(docId);
      const remaining = await refreshLibraryList();

      if (deletingActive) {
        const fallback = remaining[0];
        if (fallback) {
          // Open next available saved document without flushing the deleted one
          docMetaRef.current = { ...docMetaRef.current, id: "__deleted__" };
          hydratedRef.current = false;
          await openDocumentById(fallback.meta.id);
          hydratedRef.current = true;
        } else {
          // Recreate fresh sample essay if the library became completely empty
          const demoMeta = makeDemoMeta();
          const nextCam = computeReadingWidthCamera(
            INITIAL_DEMO_FRAMES,
            window.innerWidth,
            window.innerHeight,
            0.26,
          );
          setPdfDoc((prev) => {
            void prev?.cleanup();
            return null;
          });
          setPdfBytes(undefined);
          setPdfPageBaseScales({});
          setSnapshotHtml(undefined);
          setDocMeta(demoMeta);
          setFrames(INITIAL_DEMO_FRAMES);
          setHistory(createEmptyHistory());
          setCamera(nextCam);
          setLastOpenedDocId(DEMO_DOC_ID);
          await saveDocumentBundle({
            meta: demoMeta,
            frames: INITIAL_DEMO_FRAMES,
            strokes: [],
            highlights: [],
            callouts: [],
            stickies: [],
          });
          await refreshLibraryList();
        }
      }
    },
    [openDocumentById, refreshLibraryList],
  );

  const handleResizeFrameHeight = useCallback((frameId: string, height: number) => {
    setFrames((prev) =>
      prev.map((f) => (f.id === frameId && Math.abs(f.height - height) > 6 ? { ...f, height } : f)),
    );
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

  const spawnLinkedSticky = useCallback(
    (pageId: string, anchorRect: Rect, highlightId?: string) => {
      const frame = frames.find((f) => f.id === pageId);
      if (!frame) return;

      const anchorX = anchorRect.x + anchorRect.width / 2;
      const anchorY = anchorRect.y + anchorRect.height / 2;
      const side: "left" | "right" = anchorX < frame.width * 0.25 ? "left" : "right";
      const width = 224;
      const height = 160;

      setHistory((prev) => {
        const marginX = side === "right" ? frame.x + frame.width + 38 : frame.x - width - 38;
        const existingInColumn = prev.present.stickies
          .filter((s) => s.space === "world" && Math.abs(s.x - marginX) < 120)
          .map((s) => ({ y: s.y, height: s.folded ? 34 : s.height }));

        const desiredY = Math.max(frame.y + 12, frame.y + anchorY - height * 0.35);
        const solvedY = solveMarginSlot(desiredY, height, existingInColumn, 16);
        const now = new Date().toISOString();

        const anchor: StickyAnchor = {
          id: makeEntityId("anc"),
          pageId,
          highlightId,
          point: { x: anchorX, y: anchorY },
        };

        const sticky: StickyNote = {
          id: makeEntityId("sticky"),
          space: "world",
          x: marginX,
          y: solvedY,
          width,
          height,
          color: "butter",
          folded: false,
          typedText: "",
          inkStrokes: [],
          anchors: [anchor],
          createdAt: now,
          updatedAt: now,
        };

        return pushHistory(prev, {
          ...prev.present,
          stickies: [...prev.present.stickies, sticky],
        });
      });

      const targetScreenX =
        (side === "right" ? frame.x + frame.width + 280 : frame.x - 280) * camera.scale + camera.x;
      if (side === "right" && targetScreenX > window.innerWidth - 20) {
        setCamera((cam) => ({ ...cam, x: cam.x - (targetScreenX - (window.innerWidth - 28)) }));
      } else if (side === "left" && targetScreenX < 20) {
        setCamera((cam) => ({ ...cam, x: cam.x + (28 - targetScreenX) }));
      }
    },
    [camera.scale, camera.x, frames],
  );

  const handleCreateStickyForHighlight = useCallback(
    (hl: TextHighlight) => {
      const first = hl.rects[0];
      if (!first) return;
      spawnLinkedSticky(hl.pageId, first, hl.id);
    },
    [spawnLinkedSticky],
  );

  const handleCreateStickyForPoint = useCallback(
    (pageId: string, anchorRect: Rect) => {
      spawnLinkedSticky(pageId, anchorRect);
    },
    [spawnLinkedSticky],
  );

  // One-click Link mode: connect additional underlines, highlights, or lines to an existing sticky
  const handleToggleLinkMode = useCallback((stickyId: string) => {
    setLinkingStickyId((curr) => {
      if (curr === stickyId) {
        setStatusHint(null);
        return null;
      }
      setStatusHint("Hover & click any line or underline to connect it (Esc to cancel)");
      return stickyId;
    });
  }, []);

  const handleLinkLineToSticky = useCallback(
    (
      stickyId: string,
      pageId: string,
      localX: number,
      localY: number,
      highlightId?: string,
      autoHighlight?: TextHighlight,
    ) => {
      const nextAnchor: StickyAnchor = {
        id: makeEntityId("anc"),
        pageId,
        highlightId,
        point: { x: localX, y: localY },
      };

      setHistory((prev) =>
        pushHistory(prev, {
          ...prev.present,
          highlights: autoHighlight
            ? [...prev.present.highlights, autoHighlight]
            : prev.present.highlights,
          stickies: prev.present.stickies.map((s) => {
            if (s.id !== stickyId) return s;
            const currentAnchors = s.anchors ?? [];
            if (highlightId && currentAnchors.some((a) => a.highlightId === highlightId)) {
              return s;
            }
            return {
              ...s,
              anchors: [...currentAnchors, nextAnchor],
              updatedAt: new Date().toISOString(),
            };
          }),
        }),
      );

      setLinkingStickyId(null);
      setStatusHint("Connected line to sticky note");
      window.setTimeout(() => setStatusHint(null), 1800);
    },
    [],
  );

  // Standalone Sticky Note drop anywhere on text or margins
  const handleCreateStickyAtWorld = useCallback(
    (worldX: number, worldY: number) => {
      const hitPage = findPageAtWorldPoint(worldX, worldY, frames, 0);
      const now = new Date().toISOString();
      const width = 220;
      const height = 164;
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
        anchors: [],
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
    setLinkingStickyId((curr) => {
      if (curr === id) {
        setStatusHint(null);
        return null;
      }
      return curr;
    });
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
      const nextCam = computeJumpCameraForHighlight(hl, frames, camera.scale, drawerOpen);
      if (nextCam) setCamera(nextCam);
      triggerHighlightPulse(hl.id);
    },
    [camera.scale, computeJumpCameraForHighlight, drawerOpen, frames, triggerHighlightPulse],
  );

  const handleJumpToSticky = useCallback(
    (s: StickyNote) => {
      setCamera(computeJumpCameraForSticky(s, frames, camera.scale, drawerOpen));
    },
    [camera.scale, computeJumpCameraForSticky, drawerOpen, frames],
  );

  const handleUndo = useCallback(() => setHistory((prev) => undoHistory(prev)), []);
  const handleRedo = useCallback(() => setHistory((prev) => redoHistory(prev)), []);

  const handleClearCanvas = useCallback(() => {
    const p = history.present;
    if (p.strokes.length === 0 && p.highlights.length === 0 && p.stickies.length === 0) {
      return;
    }
    setLinkingStickyId(null);
    setHistory((prev) => pushHistory(prev, { strokes: [], highlights: [], stickies: [] }));
  }, [history.present]);

  const handleOpenBookshelf = useCallback(() => {
    setSwitcherOpen(false);
    void flushCurrentDocumentNow().then(() => refreshLibraryList());
    setBookshelfOpen(true);
  }, [flushCurrentDocumentNow, refreshLibraryList]);

  const handleToggleSwitcher = useCallback(() => {
    setSwitcherOpen((open) => {
      const next = !open;
      if (next) {
        void flushCurrentDocumentNow().then(() => refreshLibraryList());
      }
      return next;
    });
  }, [flushCurrentDocumentNow, refreshLibraryList]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        handleOpenBookshelf();
        return;
      }

      if (bookshelfOpen) return;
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
        case "escape":
          setLinkingStickyId(null);
          setSwitcherOpen(false);
          setStatusHint(null);
          break;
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
  }, [bookshelfOpen, handleOpenBookshelf, handleRedo, handleSnapReadingWidth, handleUndo]);

  const drawerCount = history.present.highlights.length + history.present.stickies.length;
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

      {/* Quiet Top-Left Brand, Visual Bookshelf, Open PDF & Quick Notes Switcher */}
      <header className="corner-bar corner-bar--left">
        <div className="brand-mark">
          <span className="brand-nib">M</span>
          <span>Marginalia</span>
        </div>
        <span className="doc-title-divider" />

        <button
          type="button"
          className={`chrome-btn ${bookshelfOpen ? "chrome-btn--active" : ""}`}
          title="Open Visual Bookshelf & Global Search (Ctrl+K)"
          onClick={handleOpenBookshelf}
        >
          <Library size={14} />
          <span>Library</span>
          {libraryBundles.length > 0 && (
            <span className="badge-count">{libraryBundles.length}</span>
          )}
        </button>

        <button
          type="button"
          className="chrome-btn"
          title="Open a PDF file (Ctrl+O) — or drag & drop any PDF onto the desk"
          onClick={() => fileInputRef.current?.click()}
        >
          <FileUp size={14} />
          <span>Open PDF</span>
        </button>

        <span className="doc-title-divider" />

        {/* Quick Notes Switcher Menu */}
        <div className="doc-switcher-anchor" ref={switcherRef}>
          <button
            type="button"
            className={`doc-switcher-trigger ${switcherOpen ? "doc-switcher-trigger--open" : ""}`}
            title={`Switch between saved notes (${docMeta.title})`}
            aria-expanded={switcherOpen}
            aria-haspopup="menu"
            onClick={handleToggleSwitcher}
          >
            <span className="doc-title">{docMeta.title}</span>
            <span
              className={`save-state-dot ${saveState === "saving" ? "save-state-dot--saving" : ""}`}
              title={saveState === "saving" ? "Saving locally…" : "All changes auto-saved locally"}
            />
            <ChevronDown size={13} className="doc-switcher-chevron" />
          </button>

          {switcherOpen && (
            <div className="doc-switcher-popover" role="menu" aria-label="Saved notes and documents">
              <div className="doc-switcher-header">
                <span>Saved Notes ({libraryBundles.length})</span>
                <span className="doc-switcher-status">
                  {saveState === "saving" ? "Saving…" : "Auto-saved"}
                </span>
              </div>

              <div className="doc-switcher-list">
                {libraryBundles.map((bundle) => {
                  const isActive = bundle.meta.id === docMeta.id;
                  const hlCount = bundle.highlights?.length ?? 0;
                  const stickyCount = bundle.stickies?.length ?? 0;
                  return (
                    <button
                      key={bundle.meta.id}
                      type="button"
                      role="menuitem"
                      className={`doc-switcher-item ${isActive ? "doc-switcher-item--active" : ""}`}
                      onClick={() => void openDocumentById(bundle.meta.id)}
                    >
                      <span className="doc-switcher-icon">
                        {bundle.meta.source === "pdf" ? (
                          <FileText size={14} />
                        ) : bundle.meta.source === "web" ? (
                          <Globe size={14} />
                        ) : (
                          <BookOpen size={14} />
                        )}
                      </span>
                      <span className="doc-switcher-info">
                        <span className="doc-switcher-name">{bundle.meta.title}</span>
                        <span className="doc-switcher-meta">
                          {hlCount} {hlCount === 1 ? "mark" : "marks"} · {stickyCount}{" "}
                          {stickyCount === 1 ? "note" : "notes"} ·{" "}
                          {formatSwitcherTime(bundle.meta.updatedAt)}
                        </span>
                      </span>
                      {isActive && <Check size={14} className="doc-switcher-check" />}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="doc-switcher-footer-btn"
                onClick={handleOpenBookshelf}
              >
                <Search size={13} />
                <span>Search all notes & open Visual Bookshelf…</span>
              </button>
            </div>
          )}
        </div>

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

      {/* Expandable 2D Reading Canvas, HP Pen Engine & Multi-Anchor Sticky Notes */}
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
        stickies={history.present.stickies}
        linkingStickyId={linkingStickyId}
        pulsingHighlightId={pulsingHighlightId}
        onCommitInkAndHighlight={handleCommitInkAndHighlight}
        onEraseItems={handleEraseItems}
        onCreateStickyForHighlight={handleCreateStickyForHighlight}
        onCreateStickyForPoint={handleCreateStickyForPoint}
        onCreateStickyAtWorld={handleCreateStickyAtWorld}
        onToggleLinkMode={handleToggleLinkMode}
        onLinkLineToSticky={handleLinkLineToSticky}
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
        stickies={history.present.stickies}
        frames={frames}
        onJumpToHighlight={handleJumpToHighlight}
        onJumpToSticky={handleJumpToSticky}
        onCreateStickyForHighlight={handleCreateStickyForHighlight}
        onDeleteHighlight={handleDeleteHighlight}
        onDeleteSticky={handleDeleteSticky}
      />

      {/* Movable Floating Art-App Tool Pill */}
      <FloatingToolPill
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        pencilMode={pencilMode}
        onChangePencilMode={setPencilMode}
        customColors={activeCustomColors}
        onAddCustomColor={handleAddCustomColor}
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

      {/* Visual Bookshelf & Global Search Overlay */}
      <BookshelfView
        open={bookshelfOpen}
        bundles={libraryBundles}
        activeDocId={docMeta.id}
        onClose={() => setBookshelfOpen(false)}
        onOpenDocument={(docId, jumpTarget) => void openDocumentById(docId, jumpTarget)}
        onOpenPdfPicker={() => fileInputRef.current?.click()}
        onRenameDocument={handleRenameDocument}
        onUpdateDocumentTags={handleUpdateDocumentTags}
        onDeleteDocument={handleDeleteDocument}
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
            <p>Saves your current note first, then opens with high-DPI text and permanent ink</p>
          </div>
        </div>
      )}
    </main>
  );
}
export default App;
