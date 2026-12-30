import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  FileUp,
  Globe,
  HardDrive,
  ImagePlus,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Minus,
  PenTool,
  Plus,
  Rows3,
  Scissors,
  Search,
  Trash2,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  BlockClipPayloadSchema,
  chooseOptimalStickySide,
  computeReadingWidthCamera,
  findAncestorRevealPath,
  findPageAtWorldPoint,
  screenToWorld,
  solveMarginSlot,
  walkBlocks,
  zoomCameraAtScreenPoint,
  type AnchorRef,
  type BlockAnchor,
  type BlockClipPayload,
  type BookmarkEntry,
  type CameraState,
  type ClipPayload,
  type DocumentMeta,
  type InkStroke,
  type MarginaliaBlockDocument,
  type PageFrame,
  type Rect,
  type StickyAnchor,
  type StickyNote,
  type TextBoxNote,
  type TextHighlight,
} from "@marginalia/shared";
import { ReadingCanvas } from "./canvas/ReadingCanvas";
import { BookmarkPopover } from "./components/BookmarkPopover";
import { DocFindBar, type DocFindMatch } from "./components/DocFindBar";
import { DocumentMinimap } from "./components/DocumentMinimap";
import { FloatingToolPill } from "./components/FloatingToolPill";
import { HighlightsDrawer } from "./components/HighlightsDrawer";
import { OutlinePopover } from "./components/OutlinePopover";
import { ThemePicker } from "./components/ThemePicker";
import {
  TopChromeOverflowBar,
  type OverflowActionItem,
} from "./components/TopChromeOverflowBar";
import { BlockLayoutRegistry } from "./documents/blockLayoutMap";
import {
  READING_LINE_VIEWPORT_RATIO,
  buildBookmarkFromHighlight,
  captureReadingLineSpot,
  formatBookmarkLocation,
  resolveBookmarkWorldPosition,
} from "./documents/bookmarkAnchors";
import { INITIAL_DEMO_FRAMES } from "./documents/DemoBookPages";
import {
  computeBlockAwarePageSplits,
  computeParagraphAwarePageBreaksAsync,
  extractDocumentBlocks,
  splitBlockDocumentFrames,
  splitFrameAndAnnotations,
} from "./documents/pageSplitter";
import { loadPdfFromBytes } from "./documents/PdfDocumentEngine";
import {
  exportDocumentToPdf,
  triggerBinaryDownload,
  type PdfExportMode,
} from "./export/pdfExporter";
import type { TextWordSpan } from "./ink/UnderlineTextMatcher";
import { BackupImportModal } from "./library/BackupImportModal";
import { BookshelfView, type DocumentJumpTarget } from "./library/BookshelfView";
import {
  createEmptyHistory,
  DEFAULT_HIGHLIGHTER_SIZE,
  HIGHLIGHTER_SWATCHES,
  pushHistory,
  redoHistory,
  resetContinuousLayout,
  STATIC_PEN_COLORS,
  undoHistory,
  type ActiveTool,
  type AnnotationSnapshot,
  type BoardMode,
  type DockEdge,
  type EraserMode,
  type HistoryState,
  type PencilMode,
  type StoredThemePrefs,
} from "./state/studioState";
import {
  applyPaperBackgroundToRoot,
  BOOK_FIT_MARGIN_RATIO,
  DEFAULT_PAPER_BG_CONFIG,
  type PaperBgConfig,
} from "./styles/paperBackground";
import type { RestoreResult } from "./storage/backupRestore";
import {
  base64ToUint8Array,
  deleteDocumentBundle,
  deleteDocumentBundles,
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

function extractInitialBlockUiState(doc?: MarginaliaBlockDocument): {
  disclosures: Record<string, boolean>;
  tabs: Record<string, string>;
} {
  const disclosures: Record<string, boolean> = {};
  const tabs: Record<string, string> = {};
  if (!doc) return { disclosures, tabs };
  walkBlocks(doc.blocks, (block) => {
    if (block.type === "disclosure") {
      disclosures[block.id] = block.defaultOpen;
    } else if (block.type === "tabs") {
      tabs[block.id] = block.defaultTabId ?? block.tabs[0]?.id ?? "";
    }
  });
  return { disclosures, tabs };
}

function safePdfFileName(title: string, suffix = ""): string {
  const slug = title
    .replace(/[<>:"/\\|?*]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
  return `${slug || "Marginalia-Document"}${suffix}.pdf`;
}

function isSafeHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function App() {
  const initialPrefs = loadInitialPrefs();
  const [themeFamily, setThemeFamily] = useState<ThemeFamilyId>(initialPrefs.family);
  const [appearance, setAppearance] = useState<ThemeAppearance>(initialPrefs.appearance);
  const [dockEdge, setDockEdge] = useState<DockEdge>(initialPrefs.dockEdge);
  const [boardMode, setBoardMode] = useState<BoardMode>("continuous");

  // Home (Library) is the main page; clicking Marginalia on the top-left returns here anytime
  const [activeView, setActiveView] = useState<"home" | "reader">("home");
  const [hasActiveSession, setHasActiveSession] = useState(false);

  const [docMeta, setDocMeta] = useState<DocumentMeta>(makeDemoMeta);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | undefined>(undefined);
  const [pdfPageBaseScales, setPdfPageBaseScales] = useState<Record<string, number>>({});
  const [snapshotHtml, setSnapshotHtml] = useState<string | undefined>(undefined);
  const [blockDoc, setBlockDoc] = useState<MarginaliaBlockDocument | undefined>(undefined);
  const [openDisclosures, setOpenDisclosures] = useState<Record<string, boolean>>({});
  const [activeTabs, setActiveTabs] = useState<Record<string, string>>({});
  const [findBarOpen, setFindBarOpen] = useState<boolean>(false);
  const [pulsingBlockId, setPulsingBlockId] = useState<string | null>(null);
  const [frames, setFrames] = useState<PageFrame[]>(INITIAL_DEMO_FRAMES);
  const [savedFreeformFrames, setSavedFreeformFrames] = useState<PageFrame[] | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [libraryBundles, setLibraryBundles] = useState<StoredDocumentBundle[]>([]);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");

  const [camera, setCamera] = useState<CameraState>(() =>
    computeReadingWidthCamera(INITIAL_DEMO_FRAMES, window.innerWidth, window.innerHeight, 0.26),
  );

  const [activeTool, setActiveTool] = useState<ActiveTool>("pencil-tool");
  const [pencilMode, setPencilMode] = useState<PencilMode>("thin");
  const [eraserMode, setEraserMode] = useState<EraserMode>(() => {
    try {
      return localStorage.getItem("marginalia.eraserMode.v1") === "partial" ? "partial" : "stroke";
    } catch {
      return "stroke";
    }
  });
  const [eraserSize, setEraserSize] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("marginalia.eraserSize.v1"));
      return Number.isFinite(saved) && saved >= 8 && saved <= 36 ? saved : 14;
    } catch {
      return 14;
    }
  });
  const [focusedTextBoxId, setFocusedTextBoxId] = useState<string | null>(null);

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
  const [highlighterSize, setHighlighterSize] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("marginalia.highlighterSize.v1"));
      return Number.isFinite(saved) && saved >= 12 && saved <= 34
        ? saved
        : DEFAULT_HIGHLIGHTER_SIZE;
    } catch {
      return DEFAULT_HIGHLIGHTER_SIZE;
    }
  });
  const [verticalPanLock, setVerticalPanLock] = useState<boolean>(() => {
    try {
      return localStorage.getItem("marginalia.verticalPanLock.v1") === "true";
    } catch {
      return false;
    }
  });
  const [paperBg, setPaperBg] = useState<PaperBgConfig>(() => {
    try {
      const raw = localStorage.getItem("marginalia.paperBg.v1");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PaperBgConfig>;
        return {
          preset: parsed.preset ?? "theme",
          customHex: parsed.customHex,
          tintPdfs: Boolean(parsed.tintPdfs),
        };
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_PAPER_BG_CONFIG;
  });
  const [minimapUserOverride, setMinimapUserOverride] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem("marginalia.minimapOverride.v1");
      if (saved === "true") return true;
      if (saved === "false") return false;
    } catch {
      // Ignore
    }
    return null;
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1440,
  );
  const minimapOpen = minimapUserOverride !== null ? minimapUserOverride : viewportWidth >= 1200;
  const toggleMinimapOpen = useCallback(() => {
    const next = !minimapOpen;
    setMinimapUserOverride(next);
    try {
      localStorage.setItem("marginalia.minimapOverride.v1", String(next));
    } catch {
      // Ignore storage errors
    }
  }, [minimapOpen]);
  const [bookmarkMenuOpen, setBookmarkMenuOpen] = useState<boolean>(false);
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>([]);
  const bookmarksRef = useRef<BookmarkEntry[]>(bookmarks);
  bookmarksRef.current = bookmarks;

  const [freehandHighlighter, setFreehandHighlighter] = useState<boolean>(false);
  const [freehandPen, setFreehandPen] = useState<boolean>(false);
  const [barrelAction, setBarrelAction] = useState<"erase" | "pan">(() => {
    try {
      const saved = localStorage.getItem("marginalia.barrelAction.v1");
      return saved === "erase" ? "erase" : "pan";
    } catch {
      return "pan";
    }
  });
  const [pencilOnly, setPencilOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem("marginalia.pencilOnly.v1") === "true";
    } catch {
      return false;
    }
  });
  const [dismissNoteSignal, setDismissNoteSignal] = useState<number>(0);
  const [zoomMenuOpen, setZoomMenuOpen] = useState<boolean>(false);
  const [addMenuOpen, setAddMenuOpen] = useState<boolean>(false);
  const [isOpeningPdf, setIsOpeningPdf] = useState<boolean>(false);
  const [handoffState, setHandoffState] = useState<{ label: string; detail: string } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem("marginalia.barrelAction.v1", barrelAction);
    } catch {
      // Ignore storage errors
    }
  }, [barrelAction]);

  useEffect(() => {
    try {
      localStorage.setItem("marginalia.pencilOnly.v1", String(pencilOnly));
    } catch {
      // Ignore storage errors
    }
  }, [pencilOnly]);

  useEffect(() => {
    try {
      localStorage.setItem("marginalia.eraserMode.v1", eraserMode);
    } catch {
      // Ignore storage errors
    }
  }, [eraserMode]);

  useEffect(() => {
    try {
      localStorage.setItem("marginalia.eraserSize.v1", String(eraserSize));
    } catch {
      // Ignore storage errors
    }
  }, [eraserSize]);

  useEffect(() => {
    try {
      localStorage.setItem("marginalia.highlighterSize.v1", String(highlighterSize));
    } catch {
      // Ignore storage errors
    }
  }, [highlighterSize]);

  useEffect(() => {
    try {
      localStorage.setItem("marginalia.verticalPanLock.v1", String(verticalPanLock));
    } catch {
      // Ignore storage errors
    }
  }, [verticalPanLock]);

  useEffect(() => {
    applyPaperBackgroundToRoot(paperBg);
    try {
      localStorage.setItem("marginalia.paperBg.v1", JSON.stringify(paperBg));
    } catch {
      // Ignore storage errors
    }
  }, [paperBg, themeFamily, appearance]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [penDetected, setPenDetected] = useState<boolean>(false);
  const [statusHint, setStatusHint] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [pulsingHighlightId, setPulsingHighlightId] = useState<string | null>(null);
  const [linkingStickyId, setLinkingStickyId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  const [history, setHistory] = useState<HistoryState>(() => createEmptyHistory());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const pulsingBlockTimerRef = useRef<number | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const zoomMenuRef = useRef<HTMLDivElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const wordSpansMapRef = useRef<Map<string, TextWordSpan[]>>(new Map());
  const iframeRefsMapRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const blockLayoutRegistryRef = useRef<BlockLayoutRegistry | null>(null);
  if (!blockLayoutRegistryRef.current) {
    blockLayoutRegistryRef.current = new BlockLayoutRegistry();
  }
  const pendingAutoPaginateRef = useRef<boolean>(false);
  const pendingAutoPaginateDocIdRef = useRef<string | null>(null);
  const splitPagesRef = useRef<() => void>(() => {});

  // Live refs so flushCurrentDocumentNow() always captures the exact current document before switching or clipping
  const docMetaRef = useRef(docMeta);
  const framesRef = useRef(frames);
  const historyRef = useRef(history);
  const historyPresentRef = useRef(history.present);
  const cameraRef = useRef(camera);
  const boardModeRef = useRef(boardMode);
  const pdfBytesRef = useRef(pdfBytes);
  const snapshotHtmlRef = useRef(snapshotHtml);
  const blockDocRef = useRef(blockDoc);
  const hydratedRef = useRef(hydrated);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const clipQueueRef = useRef<Promise<void>>(Promise.resolve());

  docMetaRef.current = docMeta;
  framesRef.current = frames;
  historyRef.current = history;
  historyPresentRef.current = history.present;
  cameraRef.current = camera;
  boardModeRef.current = boardMode;
  pdfBytesRef.current = pdfBytes;
  snapshotHtmlRef.current = snapshotHtml;
  blockDocRef.current = blockDoc;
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

  // Close Quick Switcher, Export, Zoom Slider, or Add menus on outside pointer down
  useEffect(() => {
    if (!switcherOpen && !exportMenuOpen && !zoomMenuOpen && !addMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (switcherOpen && switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
      if (
        exportMenuOpen &&
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setExportMenuOpen(false);
      }
      if (zoomMenuOpen && zoomMenuRef.current && !zoomMenuRef.current.contains(e.target as Node)) {
        setZoomMenuOpen(false);
      }
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [addMenuOpen, exportMenuOpen, switcherOpen, zoomMenuOpen]);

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

  const buildCurrentBundleSnapshot = useCallback((): StoredDocumentBundle => {
    const now = new Date().toISOString();
    const curMeta = docMetaRef.current;
    const curFrames = framesRef.current;
    const curPresent = historyPresentRef.current;
    const curCam = cameraRef.current;

    return {
      meta: { ...curMeta, pageCount: curFrames.length, updatedAt: now },
      frames: curFrames,
      strokes: curPresent.strokes,
      highlights: curPresent.highlights,
      callouts: [],
      stickies: curPresent.stickies,
      textBoxes: curPresent.textBoxes,
      bookmarks: bookmarksRef.current,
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
      blockDoc: blockDocRef.current,
    };
  }, []);

  /**
   * Immediately flushes the currently open document (all ink strokes, underlines,
   * highlights, sticky notes, page frames, and camera viewState) to local storage.
   * Always awaited BEFORE switching documents, returning Home, backing up, or receiving a Chrome clip.
   */
  const flushCurrentDocumentNow = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!hydratedRef.current || docMetaRef.current.id === "__deleted__") return;

    const snapshot = buildCurrentBundleSnapshot();
    setSaveState("saving");
    try {
      await saveDocumentBundle(snapshot);
      dirtyRef.current = false;
      upsertBundleInLibraryList(snapshot);
      setSaveState("saved");
    } catch {
      setSaveState("saved");
    }
  }, [buildCurrentBundleSnapshot, upsertBundleInLibraryList]);

  const hydrateDocumentIntoReader = useCallback(async (bundle: StoredDocumentBundle) => {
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
      setBlockDoc(undefined);
      blockDocRef.current = undefined;
      setOpenDisclosures({});
      setActiveTabs({});
      nextFrames = bundle.frames.length === loaded.frames.length ? bundle.frames : loaded.frames;
    } else if (bundle.blockDoc) {
      setPdfDoc((prev) => {
        void prev?.cleanup();
        return null;
      });
      setPdfBytes(undefined);
      pdfBytesRef.current = undefined;
      setPdfPageBaseScales({});
      setSnapshotHtml(undefined);
      snapshotHtmlRef.current = undefined;
      setBlockDoc(bundle.blockDoc);
      blockDocRef.current = bundle.blockDoc;
      const initialUi = extractInitialBlockUiState(bundle.blockDoc);
      setOpenDisclosures(initialUi.disclosures);
      setActiveTabs(initialUi.tabs);
      nextFrames =
        bundle.frames.length > 0
          ? bundle.frames.map((f) => ({ ...f }))
          : [
              {
                id: "p-1",
                index: 0,
                x: 0,
                y: 0,
                width: 794,
                height: 1123,
                locked: true,
                contentKind: "block-ir",
              },
            ];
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
      setBlockDoc(undefined);
      blockDocRef.current = undefined;
      setOpenDisclosures({});
      setActiveTabs({});
      nextFrames = bundle.frames.length > 0 ? bundle.frames.map((f) => ({ ...f })) : INITIAL_DEMO_FRAMES;
      // Self-heal any previously saved web-slice whose height stretched over the next page slice
      for (let i = 0; i < nextFrames.length - 1; i++) {
        const cur = nextFrames[i]!;
        const nxt = nextFrames[i + 1]!;
        if (
          cur.contentKind === "web-slice" &&
          nxt.contentKind === "web-slice" &&
          typeof cur.sliceOffsetY === "number" &&
          typeof nxt.sliceOffsetY === "number" &&
          nxt.sliceOffsetY > cur.sliceOffsetY &&
          cur.height > nxt.sliceOffsetY - cur.sliceOffsetY + 24
        ) {
          cur.height = Math.max(180, Math.round(nxt.sliceOffsetY - cur.sliceOffsetY));
        }
      }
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
      setBlockDoc(undefined);
      blockDocRef.current = undefined;
      setOpenDisclosures({});
      setActiveTabs({});
      nextFrames = bundle.frames.length > 0 ? bundle.frames : INITIAL_DEMO_FRAMES;
    }

    setFindBarOpen(false);
    setPulsingBlockId(null);
    pendingAutoPaginateDocIdRef.current = null;

    const nextPresent = {
      strokes: bundle.strokes ?? [],
      highlights: bundle.highlights ?? [],
      stickies: bundle.stickies ?? [],
      textBoxes: bundle.textBoxes ?? [],
    };
    const nextBookmarks: BookmarkEntry[] = Array.isArray(bundle.bookmarks) ? bundle.bookmarks : [];
    const autoBookmark = nextBookmarks.find((b) => b.kind === "auto");
    const nextBoardMode: BoardMode = bundle.viewState?.boardMode ?? "continuous";
    const nextCamera: CameraState = autoBookmark
      ? {
          x: autoBookmark.cameraX,
          y: autoBookmark.cameraY,
          scale: autoBookmark.scale,
        }
      : bundle.viewState
        ? {
            x: bundle.viewState.cameraX,
            y: bundle.viewState.cameraY,
            scale: bundle.viewState.scale,
          }
        : computeReadingWidthCamera(
            nextFrames,
            window.innerWidth,
            window.innerHeight,
            BOOK_FIT_MARGIN_RATIO,
          );

    docMetaRef.current = bundle.meta;
    framesRef.current = nextFrames;
    historyPresentRef.current = nextPresent;
    cameraRef.current = nextCamera;
    boardModeRef.current = nextBoardMode;
    bookmarksRef.current = nextBookmarks;

    setDocMeta(bundle.meta);
    setFrames(nextFrames);
    setBookmarks(nextBookmarks);
    setSavedFreeformFrames(null);
    setBoardMode(nextBoardMode);
    setLinkingStickyId(null);
    setHistory(createEmptyHistory(nextPresent));
    setCamera(nextCamera);
    return { nextFrames, nextPresent, nextCamera };
  }, []);

  // Hydrate library & last opened document on startup (lands on Home Library page!)
  useEffect(() => {
    let cancelled = false;
    const targetDocId = getLastOpenedDocId() ?? DEMO_DOC_ID;

    (async () => {
      try {
        let all = await listAllDocumentBundles();
        let targetBundle = await loadDocumentBundle(targetDocId);

        if (!targetBundle && all.length > 0) {
          targetBundle = await loadDocumentBundle(all[0]!.meta.id);
        }

        if (!targetBundle) {
          // Very first launch: seed sample essay locally so the Home Library is welcoming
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
          targetBundle = seedBundle;
          all = [seedBundle];
        }

        if (cancelled) return;
        await hydrateDocumentIntoReader(targetBundle);
        if (cancelled) return;
        setHasActiveSession(true);
        hydratedRef.current = true;
        setHydrated(true);
        setLibraryBundles(all);
      } catch {
        if (!cancelled) {
          hydratedRef.current = true;
          setHydrated(true);
          void refreshLibraryList();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrateDocumentIntoReader, refreshLibraryList]);

  // 1. Debounced local save when document content or annotations actually change
  useEffect(() => {
    if (!hydrated || activeView !== "reader") return;
    dirtyRef.current = true;
    setSaveState("saving");

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushCurrentDocumentNow();
    }, 420);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [
    activeView,
    blockDoc,
    boardMode,
    docMeta,
    flushCurrentDocumentNow,
    frames,
    history.present,
    hydrated,
    pdfBytes,
    snapshotHtml,
  ]);

  // 2. Silent background camera persistence — NEVER triggers setSaveState/re-renders during scrolling!
  useEffect(() => {
    if (!hydrated || activeView !== "reader") return;
    dirtyRef.current = true;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushCurrentDocumentNow();
    }, 950);
  }, [activeView, camera, flushCurrentDocumentNow, hydrated]);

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

  const triggerBlockPulse = useCallback((blockId: string) => {
    setPulsingBlockId(blockId);
    if (pulsingBlockTimerRef.current !== null) {
      window.clearTimeout(pulsingBlockTimerRef.current);
    }
    pulsingBlockTimerRef.current = window.setTimeout(() => {
      pulsingBlockTimerRef.current = null;
      setPulsingBlockId(null);
    }, 1400);
  }, []);

  const revealBlockAncestors = useCallback((targetBlockId: string): boolean => {
    const doc = blockDocRef.current;
    if (!doc || !targetBlockId) return false;
    const reveal = findAncestorRevealPath(doc.blocks, targetBlockId);
    let needsReflow = false;

    if (reveal.disclosureIds.length > 0) {
      setOpenDisclosures((prev) => {
        let next: Record<string, boolean> | null = null;
        for (const did of reveal.disclosureIds) {
          if (!prev[did]) {
            if (!next) next = { ...prev };
            next[did] = true;
            needsReflow = true;
          }
        }
        return next ?? prev;
      });
    }

    if (reveal.tabSelections.length > 0) {
      setActiveTabs((prev) => {
        let next: Record<string, string> | null = null;
        for (const sel of reveal.tabSelections) {
          if (prev[sel.tabsBlockId] !== sel.tabId) {
            if (!next) next = { ...prev };
            next[sel.tabsBlockId] = sel.tabId;
            needsReflow = true;
          }
        }
        return next ?? prev;
      });
    }

    return needsReflow;
  }, []);

  const jumpToBlockOrMatch = useCallback(
    (
      targetBlockId: string,
      matchOpts?: {
        pageId?: string;
        charStart?: number;
        charEnd?: number;
        exactText?: string;
        rects?: Rect[];
      },
    ) => {
      const doc = blockDocRef.current;
      if (doc && targetBlockId) {
        revealBlockAncestors(targetBlockId);
      }

      const attemptJump = (retriesRemaining: number) => {
        const registry = blockLayoutRegistryRef.current;
        const curFrames = framesRef.current;
        const curCam = cameraRef.current;
        const usableCenterX = drawerOpen ? (window.innerWidth - 340) / 2 : window.innerWidth / 2;

        if (doc && registry && targetBlockId) {
          const candidateFrames = matchOpts?.pageId
            ? [
                ...curFrames.filter((f) => f.id === matchOpts.pageId),
                ...curFrames.filter(
                  (f) => f.id !== matchOpts.pageId && f.contentKind === "block-ir",
                ),
              ]
            : curFrames.filter((f) => f.contentKind === "block-ir");

          let targetFrame: PageFrame | undefined;
          let targetBox: { x: number; y: number; width: number; height: number; visible: boolean } | null =
            null;

          for (const f of candidateFrames) {
            const box = registry.getBlockBox(f.id, targetBlockId);
            if (box && box.visible) {
              targetFrame = f;
              targetBox = box;
              break;
            }
          }

          if (!targetBox && retriesRemaining > 0) {
            window.requestAnimationFrame(() => attemptJump(retriesRemaining - 1));
            return;
          }

          if (targetFrame && targetBox) {
            let localRect: Rect = {
              x: targetBox.x,
              y: targetBox.y,
              width: targetBox.width,
              height: Math.min(targetBox.height, 140),
            };
            if (
              typeof matchOpts?.charStart === "number" &&
              typeof matchOpts?.charEnd === "number" &&
              typeof matchOpts?.exactText === "string"
            ) {
              const matchRects = registry.getTextRangeRects(
                targetFrame.id,
                targetBlockId,
                matchOpts.charStart,
                matchOpts.charEnd,
                matchOpts.exactText,
              );
              if (matchRects && matchRects.length > 0) {
                localRect = matchRects[0]!;
              }
            }

            const targetScale = Math.max(curCam.scale, 1.0);
            const worldCenterX = targetFrame.x + localRect.x + localRect.width / 2;
            const worldCenterY = targetFrame.y + localRect.y + localRect.height / 2;
            setCamera({
              x: usableCenterX - worldCenterX * targetScale,
              y: window.innerHeight * 0.38 - worldCenterY * targetScale,
              scale: targetScale,
            });
            triggerBlockPulse(targetBlockId);
            return;
          }
        }

        if (matchOpts?.pageId && matchOpts.rects && matchOpts.rects.length > 0) {
          const frame = curFrames.find((f) => f.id === matchOpts.pageId);
          const r = matchOpts.rects[0]!;
          if (frame) {
            const targetScale = Math.max(curCam.scale, 1.05);
            const worldCenterX = frame.x + r.x + r.width / 2;
            const worldCenterY = frame.y + r.y + r.height / 2;
            setCamera({
              x: usableCenterX - worldCenterX * targetScale,
              y: window.innerHeight * 0.38 - worldCenterY * targetScale,
              scale: targetScale,
            });
          }
        }
      };

      window.requestAnimationFrame(() => attemptJump(2));
    },
    [drawerOpen, revealBlockAncestors, triggerBlockPulse],
  );

  const handleJumpToOutlineBlock = useCallback(
    (blockId: string) => {
      jumpToBlockOrMatch(blockId);
    },
    [jumpToBlockOrMatch],
  );

  const handleJumpToFindMatch = useCallback(
    (match: DocFindMatch) => {
      jumpToBlockOrMatch(match.blockId, {
        pageId: match.pageId,
        charStart: match.charStart,
        charEnd: match.charEnd,
        exactText: match.matchedText,
        rects: match.rects,
      });
    },
    [jumpToBlockOrMatch],
  );

  /**
   * Clicking "Marginalia" on the top-left flushes & auto-saves the active document
   * and returns cleanly to the Home Library page.
   */
  const handleGoHome = useCallback(() => {
    setSwitcherOpen(false);
    setExportMenuOpen(false);
    setZoomMenuOpen(false);
    setAddMenuOpen(false);
    setLinkingStickyId(null);
    setDismissNoteSignal((n) => n + 1);
    void flushCurrentDocumentNow().then(() => refreshLibraryList());
    setActiveView("home");
  }, [flushCurrentDocumentNow, refreshLibraryList]);

  /**
   * Opens any saved document by ID from Home Library, Global Search, or Quick Switcher.
   * Always flushes the currently open document first so zero edits are ever lost.
   */
  const openDocumentById = useCallback(
    async (docId: string, jumpTarget?: DocumentJumpTarget) => {
      setSwitcherOpen(false);
      setExportMenuOpen(false);
      setZoomMenuOpen(false);
      setAddMenuOpen(false);
      setDismissNoteSignal((n) => n + 1);

      // Same document already hydrated: switch to reader and jump if needed
      if (docId === docMetaRef.current.id && hasActiveSession) {
        setActiveView("reader");
        if (jumpTarget?.blockId) {
          jumpToBlockOrMatch(jumpTarget.blockId);
        } else if (jumpTarget?.highlightId) {
          const hl = historyPresentRef.current.highlights.find(
            (h) => h.id === jumpTarget.highlightId,
          );
          if (hl) {
            if (hl.anchor?.kind === "text-range" || hl.anchor?.kind === "block") {
              revealBlockAncestors(hl.anchor.blockId);
            }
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
            if (st.anchor?.kind === "text-range" || st.anchor?.kind === "block") {
              revealBlockAncestors(st.anchor.blockId);
            }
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
      if (activeView === "reader") {
        await flushCurrentDocumentNow();
      }

      // 2. Load target bundle from local storage
      const bundle = await loadDocumentBundle(docId);
      if (!bundle) {
        setStatusHint("Could not find that document in local library");
        window.setTimeout(() => setStatusHint(null), 2400);
        return;
      }

      const { nextFrames, nextPresent, nextCamera: baseCamera } =
        await hydrateDocumentIntoReader(bundle);

      if (jumpTarget?.blockId) {
        jumpToBlockOrMatch(jumpTarget.blockId);
      } else if (jumpTarget?.highlightId) {
        const hl = nextPresent.highlights.find((h) => h.id === jumpTarget.highlightId);
        if (hl) {
          if (hl.anchor?.kind === "text-range" || hl.anchor?.kind === "block") {
            revealBlockAncestors(hl.anchor.blockId);
          }
          const jumped = computeJumpCameraForHighlight(
            hl,
            nextFrames,
            baseCamera.scale,
            drawerOpen,
          );
          if (jumped) {
            cameraRef.current = jumped;
            setCamera(jumped);
          }
          triggerHighlightPulse(hl.id);
        }
      } else if (jumpTarget?.stickyId) {
        const st = nextPresent.stickies.find((s) => s.id === jumpTarget.stickyId);
        if (st) {
          if (st.anchor?.kind === "text-range" || st.anchor?.kind === "block") {
            revealBlockAncestors(st.anchor.blockId);
          }
          const jumped = computeJumpCameraForSticky(st, nextFrames, baseCamera.scale, drawerOpen);
          cameraRef.current = jumped;
          setCamera(jumped);
        }
      }

      setLastOpenedDocId(docId);
      setHasActiveSession(true);
      setActiveView("reader");
      void refreshLibraryList();
    },
    [
      activeView,
      computeJumpCameraForHighlight,
      computeJumpCameraForSticky,
      drawerOpen,
      flushCurrentDocumentNow,
      hasActiveSession,
      hydrateDocumentIntoReader,
      jumpToBlockOrMatch,
      refreshLibraryList,
      revealBlockAncestors,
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
        setIsOpeningPdf(true);
        setHandoffState({ label: `Opening ${file.name}`, detail: "Preparing high-DPI pages…" });
        setStatusHint(`Saving current note & opening ${file.name}…`);
        if (activeView === "reader") {
          await flushCurrentDocumentNow();
        }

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
        historyPresentRef.current = { strokes: [], highlights: [], stickies: [], textBoxes: [] };
        cameraRef.current = nextCam;
        boardModeRef.current = "continuous";
        pdfBytesRef.current = bytes;
        snapshotHtmlRef.current = undefined;
        blockDocRef.current = undefined;
        pendingAutoPaginateDocIdRef.current = null;

        setPdfDoc((prev) => {
          void prev?.cleanup();
          return loaded.pdf;
        });
        setPdfBytes(bytes);
        setPdfPageBaseScales(loaded.pageBaseScales);
        setSnapshotHtml(undefined);
        setBlockDoc(undefined);
        setOpenDisclosures({});
        setActiveTabs({});
        setFindBarOpen(false);
        setPulsingBlockId(null);
        setDocMeta(nextMeta);
        setFrames(loaded.frames);
        setSavedFreeformFrames(null);
        setBoardMode("continuous");
        setLinkingStickyId(null);
        setSwitcherOpen(false);
        setExportMenuOpen(false);
        setHistory(createEmptyHistory());
        setCamera(nextCam);
        setLastOpenedDocId(docId);
        setHasActiveSession(true);
        setActiveView("reader");
        setStatusHint(`Opened ${cleanTitle} (${loaded.frames.length} pages)`);
        window.setTimeout(() => setStatusHint(null), 2400);
      } catch (err) {
        console.error("Failed opening PDF:", err);
        setStatusHint("Could not open PDF — file may be encrypted or invalid");
        window.setTimeout(() => setStatusHint(null), 3200);
      } finally {
        setIsOpeningPdf(false);
        setHandoffState(null);
      }
    },
    [activeView, flushCurrentDocumentNow, upsertBundleInLibraryList],
  );

  const handleIncomingHtmlClip = useCallback(
    (payload: ClipPayload) => {
      clipQueueRef.current = clipQueueRef.current.then(async () => {
        // 1. Always flush & save the currently open note BEFORE opening the newly clipped page
        await flushCurrentDocumentNow();

        const docId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const now = new Date().toISOString();
        const frozenWidth = Math.max(540, Math.min(2000, Math.round(payload.frozenWidth || 720)));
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
        historyPresentRef.current = { strokes: [], highlights: [], stickies: [], textBoxes: [] };
        cameraRef.current = nextCam;
        boardModeRef.current = "continuous";
        pdfBytesRef.current = undefined;
        snapshotHtmlRef.current = payload.html;
        blockDocRef.current = undefined;
        pendingAutoPaginateDocIdRef.current = null;

        setPdfDoc((prev) => {
          void prev?.cleanup();
          return null;
        });
        setPdfBytes(undefined);
        setPdfPageBaseScales({});
        setSnapshotHtml(payload.html);
        setBlockDoc(undefined);
        setOpenDisclosures({});
        setActiveTabs({});
        setFindBarOpen(false);
        setPulsingBlockId(null);
        setDocMeta(nextMeta);
        setFrames(initialFrames);
        setSavedFreeformFrames(null);
        setBoardMode("continuous");
        setLinkingStickyId(null);
        setSwitcherOpen(false);
        setExportMenuOpen(false);
        setHistory(createEmptyHistory());
        setCamera(nextCam);
        setLastOpenedDocId(docId);
        setHasActiveSession(true);
        setActiveView("reader");
        setHandoffState(null);
        if (payload.autoPaginate) {
          pendingAutoPaginateRef.current = true;
          window.setTimeout(() => {
            if (pendingAutoPaginateRef.current) {
              pendingAutoPaginateRef.current = false;
              splitPagesRef.current();
            }
          }, 820);
        }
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
          historyPresentRef.current = { strokes: [], highlights: [], stickies: [], textBoxes: [] };
          cameraRef.current = nextCam;
          boardModeRef.current = "continuous";
          pdfBytesRef.current = bytes;
          snapshotHtmlRef.current = undefined;
          blockDocRef.current = undefined;
          pendingAutoPaginateDocIdRef.current = null;

          setPdfDoc((prev) => {
            void prev?.cleanup();
            return loaded.pdf;
          });
          setPdfBytes(bytes);
          setPdfPageBaseScales(loaded.pageBaseScales);
          setSnapshotHtml(undefined);
          setBlockDoc(undefined);
          setOpenDisclosures({});
          setActiveTabs({});
          setFindBarOpen(false);
          setPulsingBlockId(null);
          setDocMeta(nextMeta);
          setFrames(loaded.frames);
          setSavedFreeformFrames(null);
          setBoardMode("continuous");
          setLinkingStickyId(null);
          setSwitcherOpen(false);
          setExportMenuOpen(false);
          setHistory(createEmptyHistory());
          setCamera(nextCam);
          setLastOpenedDocId(docId);
          setHasActiveSession(true);
          setActiveView("reader");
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

  const handleIncomingBlockClip = useCallback(
    (payload: BlockClipPayload) => {
      const parsed = BlockClipPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        console.error("Invalid incoming block-ir clip payload:", parsed.error);
        setHandoffState(null);
        setStatusHint("Could not load clipped article — invalid block payload");
        window.setTimeout(() => setStatusHint(null), 3000);
        return;
      }
      const validPayload = parsed.data;
      clipQueueRef.current = clipQueueRef.current.then(async () => {
        await flushCurrentDocumentNow();

        const docId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const now = new Date().toISOString();
        const initialFrames: PageFrame[] = [
          {
            id: "p-1",
            index: 0,
            x: 0,
            y: 0,
            width: 794,
            height: 1123,
            locked: true,
            contentKind: "block-ir",
          },
        ];
        const nextMeta: DocumentMeta = {
          id: docId,
          title: validPayload.title || validPayload.blockDoc.title || "Clipped Article",
          source: "web",
          sourceUrl: validPayload.sourceUrl,
          captureMode: "block-ir",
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
        const initialUi = extractInitialBlockUiState(validPayload.blockDoc);

        const newBundle: StoredDocumentBundle = {
          meta: nextMeta,
          frames: initialFrames,
          strokes: [],
          highlights: [],
          callouts: [],
          stickies: [],
          textBoxes: [],
          viewState: {
            deviceId: getDeviceId(),
            cameraX: nextCam.x,
            cameraY: nextCam.y,
            scale: nextCam.scale,
            boardMode: "continuous",
            updatedAt: now,
          },
          blockDoc: validPayload.blockDoc,
        };

        await saveDocumentBundle(newBundle);
        upsertBundleInLibraryList(newBundle);

        docMetaRef.current = nextMeta;
        framesRef.current = initialFrames;
        historyPresentRef.current = { strokes: [], highlights: [], stickies: [], textBoxes: [] };
        cameraRef.current = nextCam;
        boardModeRef.current = "continuous";
        pdfBytesRef.current = undefined;
        snapshotHtmlRef.current = undefined;
        blockDocRef.current = validPayload.blockDoc;
        pendingAutoPaginateDocIdRef.current = validPayload.autoPaginate ? docId : null;

        setPdfDoc((prev) => {
          void prev?.cleanup();
          return null;
        });
        setPdfBytes(undefined);
        setPdfPageBaseScales({});
        setSnapshotHtml(undefined);
        setBlockDoc(validPayload.blockDoc);
        setOpenDisclosures(initialUi.disclosures);
        setActiveTabs(initialUi.tabs);
        setDocMeta(nextMeta);
        setFrames(initialFrames);
        setSavedFreeformFrames(null);
        setBoardMode("continuous");
        setLinkingStickyId(null);
        setSwitcherOpen(false);
        setExportMenuOpen(false);
        setFindBarOpen(false);
        setPulsingBlockId(null);
        setHistory(createEmptyHistory());
        setCamera(nextCam);
        setLastOpenedDocId(docId);
        setHasActiveSession(true);
        setActiveView("reader");
        setHandoffState(null);
        setStatusHint(`Saved previous note & opened “${nextMeta.title}”`);
        window.setTimeout(() => setStatusHint(null), 2800);
      });
    },
    [flushCurrentDocumentNow, upsertBundleInLibraryList],
  );

  // Listen for live Chrome Extension clips & two-way clip status handshake (Tauri bridge OR Vite dev bridge)
  useEffect(() => {
    return subscribeToIncomingClips(
      handleIncomingHtmlClip,
      handleIncomingPdfClip,
      (status) => {
        if (status.phase === "extracting") {
          setHandoffState({
            label: status.title || "Active Chrome Tab",
            detail: "Focusing active section in Chrome…",
          });
        } else if (status.phase === "sending") {
          setHandoffState({
            label: status.title || "Active Chrome Tab",
            detail: "Receiving snapshot & preparing paper…",
          });
        } else {
          setHandoffState(null);
        }
      },
      handleIncomingBlockClip,
    );
  }, [handleIncomingBlockClip, handleIncomingHtmlClip, handleIncomingPdfClip]);

  // Export currently open document (or any library document by ID) as PDF
  const handleExportActivePdf = useCallback(
    async (mode: PdfExportMode) => {
      setExportMenuOpen(false);
      try {
        setStatusHint("Generating PDF export…");
        await flushCurrentDocumentNow();
        const snapshot = buildCurrentBundleSnapshot();
        const layoutCtx = blockLayoutRegistryRef.current?.toBlockLayoutContext(
          new Map(snapshot.frames.map((f) => [f.id, f])),
        );
        const bytes = await exportDocumentToPdf(snapshot, {
          mode,
          wordSpansByPage: wordSpansMapRef.current,
          layoutCtx,
          openDisclosures,
          activeTabs,
        });
        const suffix =
          mode === "notes-summary"
            ? " - Notes"
            : mode === "annotated-with-notes"
              ? " - Annotated + Notes"
              : " - Annotated";
        triggerBinaryDownload(bytes, safePdfFileName(snapshot.meta.title, suffix), "application/pdf");
        setStatusHint(`Exported PDF: ${safePdfFileName(snapshot.meta.title, suffix)}`);
        window.setTimeout(() => setStatusHint(null), 2600);
      } catch (err) {
        console.error("PDF export failed:", err);
        setStatusHint("Could not export PDF");
        window.setTimeout(() => setStatusHint(null), 3000);
      }
    },
    [activeTabs, buildCurrentBundleSnapshot, flushCurrentDocumentNow, openDisclosures],
  );

  const handleExportDocumentByIdPdf = useCallback(
    async (docId: string) => {
      try {
        setStatusHint("Generating PDF export…");
        const isCurrent = docId === docMetaRef.current.id;
        if (isCurrent) {
          await flushCurrentDocumentNow();
        }
        const fullBundle = isCurrent
          ? buildCurrentBundleSnapshot()
          : await loadDocumentBundle(docId);
        if (!fullBundle) {
          setStatusHint("Document not found for export");
          window.setTimeout(() => setStatusHint(null), 2400);
          return;
        }
        const layoutCtx = isCurrent
          ? blockLayoutRegistryRef.current?.toBlockLayoutContext(
              new Map(fullBundle.frames.map((f) => [f.id, f])),
            )
          : undefined;
        const bytes = await exportDocumentToPdf(fullBundle, {
          mode: "annotated-with-notes",
          wordSpansByPage: isCurrent ? wordSpansMapRef.current : undefined,
          layoutCtx,
          openDisclosures: isCurrent ? openDisclosures : undefined,
          activeTabs: isCurrent ? activeTabs : undefined,
        });
        const fileName = safePdfFileName(fullBundle.meta.title, " - Annotated + Notes");
        triggerBinaryDownload(bytes, fileName, "application/pdf");
        setStatusHint(`Exported PDF: ${fileName}`);
        window.setTimeout(() => setStatusHint(null), 2600);
      } catch (err) {
        console.error("PDF export failed:", err);
        setStatusHint("Could not export PDF");
        window.setTimeout(() => setStatusHint(null), 3000);
      }
    },
    [activeTabs, buildCurrentBundleSnapshot, flushCurrentDocumentNow, openDisclosures],
  );

  // Sync live React state immediately after a 100% full backup import
  const handleRestoreComplete = useCallback(
    async (result: RestoreResult) => {
      const prefs = result.preferences;
      if (prefs.themePrefs) {
        setThemeFamily(prefs.themePrefs.family);
        setAppearance(prefs.themePrefs.appearance);
        setDockEdge(prefs.themePrefs.dockEdge);
      }
      if (prefs.inkColors) {
        setPenColor(prefs.inkColors.penColor);
        setHighlighterColor(prefs.inkColors.highlighterColor);
      }
      if (prefs.customColors) {
        setCustomPenColors(prefs.customColors.pen);
        setCustomHighlightColors(prefs.customColors.highlighter);
      }

      const refreshed = await refreshLibraryList();
      const targetId = prefs.lastOpenedDocId ?? refreshed[0]?.meta.id;
      if (targetId) {
        const loaded = await loadDocumentBundle(targetId);
        if (loaded) {
          await hydrateDocumentIntoReader(loaded);
          setHasActiveSession(true);
        }
      } else {
        setHasActiveSession(false);
      }

      setStatusHint(
        `Restored 100% (${result.restoredDocuments} docs, ${result.restoredHighlights} marks, ${result.restoredStickies} notes)`,
      );
      window.setTimeout(() => setStatusHint(null), 3200);
    },
    [hydrateDocumentIntoReader, refreshLibraryList],
  );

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

  const reconcileAfterDeletion = useCallback(
    async (deletedIds: Set<string>) => {
      const remaining = await refreshLibraryList();
      if (!deletedIds.has(docMetaRef.current.id)) return;

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const fallback = remaining[0];
      if (fallback) {
        const loaded = await loadDocumentBundle(fallback.meta.id);
        if (loaded) {
          await hydrateDocumentIntoReader(loaded);
          setLastOpenedDocId(fallback.meta.id);
          setHasActiveSession(true);
          return;
        }
      }

      // Library became empty -> stay cleanly on Home with no active session
      docMetaRef.current = { ...makeDemoMeta(), id: "__deleted__" };
      setHasActiveSession(false);
      setActiveView("home");
    },
    [hydrateDocumentIntoReader, refreshLibraryList],
  );

  const handleDeleteDocument = useCallback(
    async (docId: string) => {
      await deleteDocumentBundle(docId);
      await reconcileAfterDeletion(new Set([docId]));
    },
    [reconcileAfterDeletion],
  );

  const handleDeleteDocuments = useCallback(
    async (docIds: string[]) => {
      if (docIds.length === 0) return;
      await deleteDocumentBundles(docIds);
      await reconcileAfterDeletion(new Set(docIds));
      setStatusHint(`Deleted ${docIds.length} ${docIds.length === 1 ? "document" : "documents"}`);
      window.setTimeout(() => setStatusHint(null), 2200);
    },
    [reconcileAfterDeletion],
  );

  const handleResizeFrameHeight = useCallback((frameId: string, height: number) => {
    setFrames((prev) =>
      prev.map((f) => (f.id === frameId && Math.abs(f.height - height) > 6 ? { ...f, height } : f)),
    );
  }, []);

  const handleToggleDisclosure = useCallback((blockId: string) => {
    setOpenDisclosures((prev) => {
      const doc = blockDocRef.current;
      let defaultOpen = false;
      if (doc) {
        walkBlocks(doc.blocks, (b) => {
          if (b.id === blockId && b.type === "disclosure") {
            defaultOpen = b.defaultOpen;
          }
        });
      }
      const current = prev[blockId] ?? defaultOpen;
      return { ...prev, [blockId]: !current };
    });
  }, []);

  const handleSelectTab = useCallback((tabsBlockId: string, tabId: string) => {
    setActiveTabs((prev) => ({ ...prev, [tabsBlockId]: tabId }));
  }, []);

  const handleOpenExternalUrl = useCallback(async (url: string) => {
    const trimmed = url.trim();
    if (!isSafeHttpUrl(trimmed)) return;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("open_external_url", { url: trimmed });
      } catch (err) {
        console.error("Failed invoking open_external_url:", err);
      }
      return;
    }
    window.open(trimmed, "_blank", "noopener,noreferrer");
  }, []);

  const runAutoPaginateForPage = useCallback((expectedDocId: string, pageId: string) => {
    if (pendingAutoPaginateDocIdRef.current !== expectedDocId) return;
    const curBlockDoc = blockDocRef.current;
    const candidateFrame = framesRef.current.find(
      (f) => f.id === pageId && f.contentKind === "block-ir" && !f.blockIds?.length,
    );
    const boxes = blockLayoutRegistryRef.current?.getAllBlockBoxes(pageId);
    if (
      !curBlockDoc ||
      !candidateFrame ||
      !boxes ||
      boxes.size === 0 ||
      !curBlockDoc.blocks.some((b) => boxes.has(b.id))
    ) {
      return;
    }

    pendingAutoPaginateDocIdRef.current = null;
    window.requestAnimationFrame(() => {
      if (docMetaRef.current.id !== expectedDocId || blockDocRef.current !== curBlockDoc) return;
      const targetFrame = framesRef.current.find(
        (f) => f.id === pageId && f.contentKind === "block-ir" && !f.blockIds?.length,
      );
      if (!targetFrame) return;
      const latestBoxes = blockLayoutRegistryRef.current?.getAllBlockBoxes(pageId) ?? new Map();
      if (!curBlockDoc.blocks.some((b) => latestBoxes.has(b.id))) return;

      const splits = computeBlockAwarePageSplits(curBlockDoc, latestBoxes, 1040);
      if (splits.length <= 1) return;

      const otherFrames = framesRef.current.filter((f) => f.id !== targetFrame.id);
      const res = splitBlockDocumentFrames(
        targetFrame,
        otherFrames,
        splits,
        latestBoxes,
        historyPresentRef.current.strokes,
        historyPresentRef.current.highlights,
        historyPresentRef.current.stickies,
        historyPresentRef.current.textBoxes,
        curBlockDoc,
      );

      framesRef.current = res.frames;
      setFrames(res.frames);
      setDocMeta((prev) => ({
        ...prev,
        pageCount: res.frames.length,
        updatedAt: new Date().toISOString(),
      }));
      setHistory(
        createEmptyHistory({
          strokes: res.strokes,
          highlights: res.highlights,
          stickies: res.stickies,
          textBoxes: res.textBoxes,
        }),
      );
      setStatusHint(`Divided cleanly into ${splits.length} pages`);
      window.setTimeout(() => setStatusHint(null), 2400);
    });
  }, []);

  const handleBlockPageHeightChange = useCallback(
    (pageId: string, nextHeight: number) => {
      const clampedHeight = Math.max(240, Math.round(nextHeight));
      setFrames((prev) => {
        const idx = prev.findIndex((f) => f.id === pageId);
        if (idx === -1) return prev;
        const target = prev[idx]!;
        const deltaH = clampedHeight - target.height;
        if (Math.abs(deltaH) <= 1) return prev;

        return prev.map((f) => {
          if (f.id === pageId) {
            return { ...f, height: clampedHeight };
          }
          if (boardModeRef.current === "continuous" && f.index > target.index) {
            return { ...f, y: f.y + deltaH };
          }
          return f;
        });
      });

      const activeId = docMetaRef.current.id;
      if (pendingAutoPaginateDocIdRef.current === activeId) {
        runAutoPaginateForPage(activeId, pageId);
      }
    },
    [runAutoPaginateForPage],
  );

  useEffect(() => {
    if (!blockDoc || pendingAutoPaginateDocIdRef.current !== docMeta.id) return;
    const unsplitFrame = framesRef.current.find(
      (f) => f.contentKind === "block-ir" && !f.blockIds?.length,
    );
    if (!unsplitFrame) return;

    const targetDocId = docMeta.id;
    const targetPageId = unsplitFrame.id;
    const rafId = window.requestAnimationFrame(() => {
      runAutoPaginateForPage(targetDocId, targetPageId);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [docMeta.id, blockDoc, frames.length, runAutoPaginateForPage]);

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
      BOOK_FIT_MARGIN_RATIO,
      Math.max(0, centerWorld.y),
    );
    setCamera(next);
  }, [camera, frames]);

  const currentReadingLine = useMemo(
    () =>
      captureReadingLineSpot({
        frames,
        camera,
        viewportHeight: typeof window !== "undefined" ? window.innerHeight : 900,
        blockLayoutRegistry: blockLayoutRegistryRef.current,
        wordSpansByPage: wordSpansMapRef.current,
        blockDoc,
      }),
    [blockDoc, camera, frames],
  );

  const currentReadingPage = useMemo(() => {
    if (currentReadingLine) {
      return { frame: currentReadingLine.frame, pageNumber: currentReadingLine.pageIndex + 1 };
    }
    if (frames.length === 0) return { frame: undefined as PageFrame | undefined, pageNumber: 1 };
    return { frame: frames[0], pageNumber: frames[0]!.index + 1 };
  }, [currentReadingLine, frames]);

  // Auto-save the "auto" line-anchored reading-spot bookmark whenever camera settles
  useEffect(() => {
    if (!hydrated || activeView !== "reader" || frames.length === 0) return;
    const timer = window.setTimeout(() => {
      const spot = captureReadingLineSpot({
        frames: framesRef.current,
        camera: cameraRef.current,
        viewportHeight: window.innerHeight,
        blockLayoutRegistry: blockLayoutRegistryRef.current,
        wordSpansByPage: wordSpansMapRef.current,
        blockDoc: blockDocRef.current,
      });
      if (!spot) return;
      const now = new Date().toISOString();
      const loc = formatBookmarkLocation(
        { pageIndex: spot.pageIndex, scrollPercent: spot.scrollPercent },
        framesRef.current.length,
      );
      setBookmarks((prev) => {
        const existing = prev.find((b) => b.kind === "auto");
        if (
          existing &&
          existing.pageId === spot.pageId &&
          existing.blockId === spot.blockId &&
          Math.abs((existing.lineY ?? 0) - spot.lineY) < 4 &&
          Math.abs(existing.cameraX - cameraRef.current.x) < 4 &&
          Math.abs(existing.cameraY - cameraRef.current.y) < 4 &&
          Math.abs(existing.scale - cameraRef.current.scale) < 0.01
        ) {
          return prev;
        }
        const autoEntry: BookmarkEntry = {
          id: existing?.id ?? "bm-auto",
          pageId: spot.pageId,
          pageIndex: spot.pageIndex,
          cameraX: cameraRef.current.x,
          cameraY: cameraRef.current.y,
          scale: cameraRef.current.scale,
          label: spot.excerpt ? `Last read · ${spot.excerpt}` : `Last read (${loc})`,
          note: "",
          kind: "auto",
          blockId: spot.blockId,
          anchor: spot.anchor,
          lineY: spot.lineY,
          excerpt: spot.excerpt,
          scrollPercent: spot.scrollPercent,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        dirtyRef.current = true;
        return [autoEntry, ...prev.filter((b) => b.kind !== "auto")];
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [activeView, camera.scale, camera.x, camera.y, frames, hydrated]);

  const handleSaveManualBookmark = useCallback((label: string, note: string) => {
    const spot = captureReadingLineSpot({
      frames: framesRef.current,
      camera: cameraRef.current,
      viewportHeight: window.innerHeight,
      blockLayoutRegistry: blockLayoutRegistryRef.current,
      wordSpansByPage: wordSpansMapRef.current,
      blockDoc: blockDocRef.current,
    });
    if (!spot) return;
    const now = new Date().toISOString();
    const loc = formatBookmarkLocation(
      { pageIndex: spot.pageIndex, scrollPercent: spot.scrollPercent },
      framesRef.current.length,
    );
    const entry: BookmarkEntry = {
      id: makeEntityId("bm"),
      pageId: spot.pageId,
      pageIndex: spot.pageIndex,
      cameraX: cameraRef.current.x,
      cameraY: cameraRef.current.y,
      scale: cameraRef.current.scale,
      label: label.trim() || spot.excerpt || loc,
      note,
      kind: "manual",
      blockId: spot.blockId,
      anchor: spot.anchor,
      lineY: spot.lineY,
      excerpt: spot.excerpt,
      scrollPercent: spot.scrollPercent,
      createdAt: now,
      updatedAt: now,
    };
    dirtyRef.current = true;
    setBookmarks((prev) => [entry, ...prev]);
    setStatusHint(`Bookmarked line “${entry.label}” (${loc})`);
    window.setTimeout(() => setStatusHint(null), 2200);
  }, []);

  const handleBookmarkHighlight = useCallback((highlight: TextHighlight) => {
    const entry = buildBookmarkFromHighlight({
      id: makeEntityId("bm"),
      highlight,
      frames: framesRef.current,
      camera: cameraRef.current,
    });
    if (!entry) return;
    dirtyRef.current = true;
    setBookmarks((prev) => [entry, ...prev]);
    const loc = formatBookmarkLocation(entry, framesRef.current.length);
    setStatusHint(`Bookmarked line “${entry.label}” (${loc})`);
    window.setTimeout(() => setStatusHint(null), 2200);
  }, []);

  const resolveMinimapBookmarkY = useCallback(
    (bm: BookmarkEntry): number | null => {
      const reg = blockLayoutRegistryRef.current;
      const layoutCtx = reg
        ? reg.toBlockLayoutContext(new Map(frames.map((f) => [f.id, f])))
        : null;
      const resolved = resolveBookmarkWorldPosition(bm, frames, layoutCtx);
      return resolved.hiddenByBlockId ? null : resolved.worldY;
    },
    [frames],
  );

  const handleJumpToBookmark = useCallback(
    (bm: BookmarkEntry) => {
      const applyJump = () => {
        const currentFrames = framesRef.current;
        const reg = blockLayoutRegistryRef.current;
        const layoutCtx = reg
          ? reg.toBlockLayoutContext(new Map(currentFrames.map((f) => [f.id, f])))
          : null;
        const resolved = resolveBookmarkWorldPosition(bm, currentFrames, layoutCtx);
        const hasLineAnchor =
          Boolean(bm.anchor && bm.anchor.kind !== "page" && bm.anchor.kind !== "world") ||
          typeof bm.lineY === "number";

        if (hasLineAnchor) {
          const targetScale = Math.max(0.25, cameraRef.current.scale || bm.scale || 1);
          const targetY = window.innerHeight * READING_LINE_VIEWPORT_RATIO - resolved.worldY * targetScale;
          const targetX = resolved.frame
            ? window.innerWidth * 0.5 - (resolved.frame.x + resolved.frame.width * 0.5) * targetScale
            : bm.cameraX;
          setCamera({
            x: Number.isFinite(targetX) ? targetX : cameraRef.current.x,
            y: targetY,
            scale: targetScale,
          });
        } else {
          setCamera({
            x: bm.cameraX,
            y: bm.cameraY,
            scale: bm.scale,
          });
        }

        if (bm.blockId) {
          triggerBlockPulse(bm.blockId);
        }
        const loc = formatBookmarkLocation(bm, currentFrames.length);
        setStatusHint(`Jumped to ${bm.label || bm.excerpt || loc}`);
        window.setTimeout(() => setStatusHint(null), 1600);
      };

      // If this line bookmark sits inside a collapsed dropdown/tab, auto-expand first!
      const blockId =
        bm.blockId ??
        (bm.anchor && (bm.anchor.kind === "text-range" || bm.anchor.kind === "block")
          ? bm.anchor.blockId
          : undefined);
      if (blockId && revealBlockAncestors(blockId)) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(applyJump);
        });
        return;
      }

      applyJump();
    },
    [revealBlockAncestors, triggerBlockPulse],
  );

  const handleDeleteBookmark = useCallback((id: string) => {
    dirtyRef.current = true;
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  }, []);

  const handleScrubMinimapWorldY = useCallback((worldY: number) => {
    setCamera((cam) => ({
      ...cam,
      y: window.innerHeight * 0.5 - worldY * cam.scale,
    }));
  }, []);

  const handleToggleBoardMode = useCallback(() => {
    if (boardMode === "continuous") {
      if (savedFreeformFrames) {
        setFrames((curr) => {
          const liveById = new Map(curr.map((f) => [f.id, f]));
          return savedFreeformFrames.map((f) => {
            if (f.contentKind === "block-ir") {
              const live = liveById.get(f.id);
              if (live && Math.abs(live.height - f.height) > 1) {
                return { ...f, height: live.height };
              }
            }
            return f;
          });
        });
      } else {
        setFrames((curr) => curr.map((f) => ({ ...f, locked: false })));
      }
      setBoardMode("freeform");
    } else {
      setSavedFreeformFrames(framesRef.current);
      setFrames((curr) => resetContinuousLayout(curr));
      setBoardMode("continuous");
    }
  }, [boardMode, savedFreeformFrames]);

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

  const handleReplaceAnnotations = useCallback(
    (nextStrokes: InkStroke[], nextHighlights: TextHighlight[]) => {
      setHistory((prev) =>
        pushHistory(prev, {
          ...prev.present,
          strokes: nextStrokes,
          highlights: nextHighlights,
        }),
      );
    },
    [],
  );

  const buildBlockAnchorForWorldPoint = useCallback(
    (
      worldX: number,
      worldY: number,
      itemOriginX: number,
      itemOriginY: number,
    ): BlockAnchor | undefined => {
      const registry = blockLayoutRegistryRef.current;
      if (!registry || !blockDocRef.current) return undefined;
      const blockFrames = framesRef.current.filter((f) => f.contentKind === "block-ir");
      if (blockFrames.length === 0) return undefined;

      let targetFrame = findPageAtWorldPoint(worldX, worldY, blockFrames, 0);
      if (!targetFrame) {
        let bestDist = Infinity;
        for (const f of blockFrames) {
          if (
            worldY >= f.y - 40 &&
            worldY <= f.y + f.height + 40 &&
            worldX >= f.x - 320 &&
            worldX <= f.x + f.width + 320
          ) {
            const hDist =
              worldX < f.x
                ? f.x - worldX
                : worldX > f.x + f.width
                  ? worldX - (f.x + f.width)
                  : 0;
            if (hDist < bestDist) {
              bestDist = hDist;
              targetFrame = f;
            }
          }
        }
      }
      if (!targetFrame) return undefined;

      const lx = worldX - targetFrame.x;
      const ly = worldY - targetFrame.y;
      let hit = registry.findBlockAtLocalPoint(targetFrame.id, lx, ly);
      if (!hit) {
        let bestDy = Infinity;
        for (const [blockId, box] of registry.getAllBlockBoxes(targetFrame.id)) {
          if (!box.visible) continue;
          const dy =
            ly < box.y
              ? box.y - ly
              : ly > box.y + box.height
                ? ly - (box.y + box.height)
                : 0;
          if (dy < bestDy) {
            bestDy = dy;
            hit = { blockId, box };
          }
        }
      }
      if (!hit) return undefined;

      const edge: BlockAnchor["edge"] =
        lx < hit.box.x
          ? "left-margin"
          : lx > hit.box.x + hit.box.width
            ? "right-margin"
            : "body";
      const originX = edge === "right-margin" ? hit.box.x + hit.box.width : hit.box.x;
      const originY = hit.box.y;
      return {
        kind: "block",
        pageId: targetFrame.id,
        blockId: hit.blockId,
        edge,
        dx: itemOriginX - targetFrame.x - originX,
        dy: itemOriginY - targetFrame.y - originY,
        commitOriginX: originX,
        commitOriginY: originY,
        refWidth: hit.box.width,
        refHeight: hit.box.height,
      };
    },
    [],
  );

  const spawnLinkedSticky = useCallback(
    (
      pageId: string,
      anchorRect: Rect,
      highlightId?: string,
      strokeId?: string,
      shapeKind?: "underline" | "circle" | "highlight" | "point",
    ) => {
      const frame = frames.find((f) => f.id === pageId);
      if (!frame) return;

      const anchorX = anchorRect.x + anchorRect.width / 2;
      const anchorY = anchorRect.y + anchorRect.height / 2;
      const width = 224;
      const height = 160;
      const rightMarginX = frame.x + frame.width + 38;
      const leftMarginX = frame.x - width - 38;
      const desiredWorldY = frame.y + anchorY;

      const curStickies = historyPresentRef.current.stickies;
      const rightLoad = curStickies.filter(
        (s) =>
          s.space === "world" &&
          Math.abs(s.x - rightMarginX) < 130 &&
          Math.abs(s.y - desiredWorldY) < 220,
      ).length;
      const leftLoad = curStickies.filter(
        (s) =>
          s.space === "world" &&
          Math.abs(s.x - leftMarginX) < 130 &&
          Math.abs(s.y - desiredWorldY) < 220,
      ).length;

      const side: "left" | "right" = chooseOptimalStickySide(anchorRect, frame.width, {
        shapeKind,
        leftLoad,
        rightLoad,
      });

      setHistory((prev) => {
        const marginX = side === "right" ? rightMarginX : leftMarginX;
        const existingInColumn = prev.present.stickies
          .filter((s) => s.space === "world" && Math.abs(s.x - marginX) < 120)
          .map((s) => ({ y: s.y, height: s.folded ? 34 : s.height }));

        const desiredY = Math.max(frame.y + 12, frame.y + anchorY - height * 0.35);
        const solvedY = solveMarginSlot(desiredY, height, existingInColumn, 16);
        const now = new Date().toISOString();

        const linkedHl = highlightId
          ? prev.present.highlights.find((h) => h.id === highlightId)
          : undefined;

        const anchor: StickyAnchor = {
          id: makeEntityId("anc"),
          pageId,
          highlightId,
          strokeId: strokeId ?? linkedHl?.linkedStrokeIds?.[0],
          point: { x: anchorX, y: anchorY },
          anchor: linkedHl?.anchor,
        };

        let stickyBlockAnchor: BlockAnchor | undefined;
        if (frame.contentKind === "block-ir") {
          const registry = blockLayoutRegistryRef.current;
          let targetBlockId: string | undefined;
          if (
            linkedHl?.anchor?.kind === "text-range" ||
            linkedHl?.anchor?.kind === "block"
          ) {
            targetBlockId = linkedHl.anchor.blockId;
          } else if (registry) {
            const hit = registry.findBlockAtLocalPoint(pageId, anchorX, anchorY);
            if (hit) {
              targetBlockId = hit.blockId;
            } else {
              let bestDist = Infinity;
              for (const [bid, b] of registry.getAllBlockBoxes(pageId)) {
                if (!b.visible) continue;
                const dy =
                  anchorY < b.y
                    ? b.y - anchorY
                    : anchorY > b.y + b.height
                      ? anchorY - (b.y + b.height)
                      : 0;
                if (dy < bestDist) {
                  bestDist = dy;
                  targetBlockId = bid;
                }
              }
            }
          }

          if (targetBlockId && registry) {
            const box = registry.getBlockBox(pageId, targetBlockId);
            if (box && box.visible) {
              const edge: BlockAnchor["edge"] = side === "right" ? "right-margin" : "left-margin";
              const originX = edge === "right-margin" ? box.x + box.width : box.x;
              const originY = box.y;
              stickyBlockAnchor = {
                kind: "block",
                pageId,
                blockId: targetBlockId,
                edge,
                dx: marginX - frame.x - originX,
                dy: solvedY - frame.y - originY,
                commitOriginX: originX,
                commitOriginY: originY,
                refWidth: box.width,
                refHeight: box.height,
              };
            }
          }
        }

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
          anchor: stickyBlockAnchor,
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
      const shapeKind =
        hl.source === "pen-circle"
          ? "circle"
          : hl.source === "pen-underline"
            ? "underline"
            : "highlight";
      spawnLinkedSticky(hl.pageId, first, hl.id, hl.linkedStrokeIds?.[0], shapeKind);
    },
    [spawnLinkedSticky],
  );

  const handleCreateStickyForPoint = useCallback(
    (
      pageId: string,
      anchorRect: Rect,
      strokeId?: string,
      shapeKind?: "underline" | "circle" | "highlight" | "point",
    ) => {
      spawnLinkedSticky(pageId, anchorRect, undefined, strokeId, shapeKind ?? "point");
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
      setHistory((prev) => {
        const linkedHl =
          autoHighlight ??
          (highlightId
            ? prev.present.highlights.find((h) => h.id === highlightId)
            : undefined);
        const nextAnchor: StickyAnchor = {
          id: makeEntityId("anc"),
          pageId,
          highlightId,
          point: { x: localX, y: localY },
          anchor: linkedHl?.anchor,
        };
        return pushHistory(prev, {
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
        });
      });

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
      const blockAnchor = buildBlockAnchorForWorldPoint(worldX, worldY, dropX, dropY);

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
        anchor: blockAnchor,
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
    [buildBlockAnchorForWorldPoint, frames],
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

  // Global Frameless Text Box (Pen-to-Text / Keyboard tool T)
  const handleCreateTextBoxAtWorld = useCallback(
    (worldX: number, worldY: number) => {
      const hitPage = findPageAtWorldPoint(worldX, worldY, frames, 0);
      const now = new Date().toISOString();
      const originX = worldX - 6;
      const originY = worldY - 12;
      const blockAnchor = buildBlockAnchorForWorldPoint(worldX, worldY, originX, originY);
      const tb: TextBoxNote = {
        id: makeEntityId("tb"),
        space: hitPage ? "page" : "world",
        pageId: hitPage?.id,
        x: hitPage ? originX - hitPage.x : originX,
        y: hitPage ? originY - hitPage.y : originY,
        width: 240,
        text: "",
        color: penColor,
        fontSize: 15,
        anchor: blockAnchor,
        createdAt: now,
        updatedAt: now,
      };
      setHistory((prev) =>
        pushHistory(prev, {
          ...prev.present,
          textBoxes: [...prev.present.textBoxes, tb],
        }),
      );
      setFocusedTextBoxId(tb.id);
    },
    [buildBlockAnchorForWorldPoint, frames, penColor],
  );

  const handleUpdateTextBox = useCallback((id: string, patch: Partial<TextBoxNote>) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        textBoxes: prev.present.textBoxes.map((tb) => (tb.id === id ? { ...tb, ...patch } : tb)),
      },
    }));
  }, []);

  const handleDeleteTextBox = useCallback((id: string) => {
    setFocusedTextBoxId((curr) => (curr === id ? null : curr));
    setHistory((prev) =>
      pushHistory(prev, {
        ...prev.present,
        textBoxes: prev.present.textBoxes.filter((tb) => tb.id !== id),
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

  const autoExpandBlocksForChangedAnnotations = useCallback(
    (pre: AnnotationSnapshot, post: AnnotationSnapshot) => {
      const doc = blockDocRef.current;
      if (!doc) return;

      const changedBlockIds = new Set<string>();
      const collectFromAnchor = (anchor?: AnchorRef) => {
        if (!anchor) return;
        if (anchor.kind === "text-range" || anchor.kind === "block") {
          changedBlockIds.add(anchor.blockId);
        } else if (anchor.kind === "span-pair") {
          changedBlockIds.add(anchor.start.blockId);
          changedBlockIds.add(anchor.end.blockId);
        }
      };

      const preStrokes = new Map(pre.strokes.map((s) => [s.id, s]));
      const postStrokes = new Map(post.strokes.map((s) => [s.id, s]));
      for (const s of post.strokes) {
        if (preStrokes.get(s.id) !== s) {
          collectFromAnchor(s.anchor);
        }
      }
      for (const s of pre.strokes) {
        if (postStrokes.get(s.id) !== s) {
          collectFromAnchor(s.anchor);
        }
      }

      const preHighlights = new Map(pre.highlights.map((h) => [h.id, h]));
      const postHighlights = new Map(post.highlights.map((h) => [h.id, h]));
      for (const h of post.highlights) {
        if (preHighlights.get(h.id) !== h) {
          collectFromAnchor(h.anchor);
        }
      }
      for (const h of pre.highlights) {
        if (postHighlights.get(h.id) !== h) {
          collectFromAnchor(h.anchor);
        }
      }

      const preStickies = new Map(pre.stickies.map((s) => [s.id, s]));
      const postStickies = new Map(post.stickies.map((s) => [s.id, s]));
      for (const s of post.stickies) {
        if (preStickies.get(s.id) !== s) {
          collectFromAnchor(s.anchor);
          for (const a of s.anchors ?? []) {
            collectFromAnchor(a.anchor);
          }
        }
      }
      for (const s of pre.stickies) {
        if (postStickies.get(s.id) !== s) {
          collectFromAnchor(s.anchor);
          for (const a of s.anchors ?? []) {
            collectFromAnchor(a.anchor);
          }
        }
      }

      const preTextBoxes = new Map(pre.textBoxes.map((tb) => [tb.id, tb]));
      const postTextBoxes = new Map(post.textBoxes.map((tb) => [tb.id, tb]));
      for (const tb of post.textBoxes) {
        if (preTextBoxes.get(tb.id) !== tb) {
          collectFromAnchor(tb.anchor);
        }
      }
      for (const tb of pre.textBoxes) {
        if (postTextBoxes.get(tb.id) !== tb) {
          collectFromAnchor(tb.anchor);
        }
      }

      if (changedBlockIds.size === 0) return;

      const disclosuresToOpen: string[] = [];
      const tabsToSelect: Array<{ tabsBlockId: string; tabId: string }> = [];
      for (const bid of changedBlockIds) {
        const reveal = findAncestorRevealPath(doc.blocks, bid);
        disclosuresToOpen.push(...reveal.disclosureIds);
        tabsToSelect.push(...reveal.tabSelections);
      }

      if (disclosuresToOpen.length > 0) {
        setOpenDisclosures((prev) => {
          let next: Record<string, boolean> | null = null;
          for (const did of disclosuresToOpen) {
            if (!prev[did]) {
              if (!next) next = { ...prev };
              next[did] = true;
            }
          }
          return next ?? prev;
        });
      }

      if (tabsToSelect.length > 0) {
        setActiveTabs((prev) => {
          let next: Record<string, string> | null = null;
          for (const sel of tabsToSelect) {
            if (prev[sel.tabsBlockId] !== sel.tabId) {
              if (!next) next = { ...prev };
              next[sel.tabsBlockId] = sel.tabId;
            }
          }
          return next ?? prev;
        });
      }
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setDismissNoteSignal((n) => n + 1);
    const current = historyRef.current;
    const next = undoHistory(current);
    if (next === current) return;
    setHistory(next);
    autoExpandBlocksForChangedAnnotations(current.present, next.present);
  }, [autoExpandBlocksForChangedAnnotations]);

  const handleRedo = useCallback(() => {
    setDismissNoteSignal((n) => n + 1);
    const current = historyRef.current;
    const next = redoHistory(current);
    if (next === current) return;
    setHistory(next);
    autoExpandBlocksForChangedAnnotations(current.present, next.present);
  }, [autoExpandBlocksForChangedAnnotations]);

  const handleClearCanvas = useCallback(() => {
    const p = history.present;
    if (
      p.strokes.length === 0 &&
      p.highlights.length === 0 &&
      p.stickies.length === 0 &&
      p.textBoxes.length === 0
    ) {
      return;
    }
    setLinkingStickyId(null);
    setFocusedTextBoxId(null);
    setDismissNoteSignal((n) => n + 1);
    setHistory((prev) =>
      pushHistory(prev, { strokes: [], highlights: [], stickies: [], textBoxes: [] }),
    );
  }, [history.present]);

  const handleSetZoomPercent = useCallback((pct: number) => {
    const targetScale = Math.max(0.35, Math.min(3.5, pct / 100));
    setCamera((cam) =>
      zoomCameraAtScreenPoint(cam, targetScale, window.innerWidth / 2, window.innerHeight / 2),
    );
  }, []);

  // Paragraph-aware "Split into Pages" (no mid-paragraph cuts!) preserving all ink & stickies
  const handleSplitContinuousIntoPages = useCallback(() => {
    const curFrames = framesRef.current;
    const curBlockDoc = blockDocRef.current;
    const blockIrFrame = curBlockDoc
      ? curFrames.find(
          (f) => f.contentKind === "block-ir" && (!f.blockIds || f.blockIds.length === 0),
        )
      : undefined;

    if (blockIrFrame && curBlockDoc) {
      const registry = blockLayoutRegistryRef.current;
      const blockBoxes = registry ? registry.getAllBlockBoxes(blockIrFrame.id) : new Map();
      const splits = computeBlockAwarePageSplits(curBlockDoc, blockBoxes, 1040);
      if (splits.length <= 1) {
        setStatusHint("This article already fits on a single page");
        window.setTimeout(() => setStatusHint(null), 2200);
        return;
      }

      const otherFrames = curFrames.filter((f) => f.id !== blockIrFrame.id);
      const res = splitBlockDocumentFrames(
        blockIrFrame,
        otherFrames,
        splits,
        blockBoxes,
        historyPresentRef.current.strokes,
        historyPresentRef.current.highlights,
        historyPresentRef.current.stickies,
        historyPresentRef.current.textBoxes,
        curBlockDoc,
      );

      setFrames(res.frames);
      setDocMeta((prev) => ({
        ...prev,
        pageCount: res.frames.length,
        updatedAt: new Date().toISOString(),
      }));
      setHistory((prev) =>
        pushHistory(prev, {
          strokes: res.strokes,
          highlights: res.highlights,
          stickies: res.stickies,
          textBoxes: res.textBoxes,
        }),
      );
      setDismissNoteSignal((n) => n + 1);
      setStatusHint(`Divided cleanly into ${splits.length} pages (no cut blocks)`);
      window.setTimeout(() => setStatusHint(null), 2600);
      return;
    }

    const targetFrame = curFrames.find(
      (f) =>
        (docMetaRef.current.source === "web" && !f.contentKind) ||
        f.contentKind === "primary" ||
        (Boolean(f.extraSnapshotHtml) && !f.sliceOffsetY),
    );
    if (!targetFrame) {
      setStatusHint("Open a continuous web page to divide it into pages");
      window.setTimeout(() => setStatusHint(null), 2200);
      return;
    }

    const iframe = iframeRefsMapRef.current.get(targetFrame.id);
    const doc = iframe?.contentDocument;
    if (!doc || !doc.body) {
      setStatusHint("Page is still loading — try splitting again in a moment");
      window.setTimeout(() => setStatusHint(null), 2200);
      return;
    }

    setHandoffState({
      label: "Dividing into clean pages",
      detail: "Checking paragraph & heading boundaries…",
    });

    window.requestAnimationFrame(() => {
      void (async () => {
        try {
          const { blocks, totalHeight } = extractDocumentBlocks(
            doc,
            targetFrame.extraFrozenWidth ?? targetFrame.width,
          );
          const slices = await computeParagraphAwarePageBreaksAsync(
            blocks,
            totalHeight,
            1020,
            480,
          );
          if (slices.length <= 1) {
            setStatusHint("This article already fits on a single page");
            window.setTimeout(() => setStatusHint(null), 2200);
            return;
          }

          const otherFrames = curFrames.filter((f) => f.id !== targetFrame.id);
          const res = splitFrameAndAnnotations(
            targetFrame,
            otherFrames,
            slices,
            historyPresentRef.current.strokes,
            historyPresentRef.current.highlights,
            historyPresentRef.current.stickies,
            historyPresentRef.current.textBoxes,
          );

          setFrames(res.frames);
          setDocMeta((prev) => ({
            ...prev,
            pageCount: res.frames.length,
            updatedAt: new Date().toISOString(),
          }));
          setHistory((prev) =>
            pushHistory(prev, {
              strokes: res.strokes,
              highlights: res.highlights,
              stickies: res.stickies,
              textBoxes: res.textBoxes,
            }),
          );
          setDismissNoteSignal((n) => n + 1);
          setStatusHint(`Divided cleanly into ${slices.length} pages (no cut paragraphs)`);
          window.setTimeout(() => setStatusHint(null), 2600);
        } finally {
          window.setTimeout(() => setHandoffState(null), 120);
        }
      })();
    });
  }, []);
  splitPagesRef.current = handleSplitContinuousIntoPages;

  // Append an Image/Photo right into the current workspace (works in Scroll & Freeform!)
  const handleAddImageFile = useCallback((file: File) => {
    setAddMenuOpen(false);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        const targetW = Math.max(420, Math.min(920, img.naturalWidth || 720));
        const ratio = (img.naturalHeight || 540) / Math.max(1, img.naturalWidth || 720);
        const targetH = Math.max(240, Math.round(targetW * ratio));
        setFrames((prev) => {
          const maxBottom = prev.reduce((m, f) => Math.max(m, f.y + f.height), 0);
          const refX = prev[0]?.x ?? 0;
          const nextFrame: PageFrame = {
            id: makeEntityId("img"),
            index: prev.length,
            x: boardModeRef.current === "freeform" ? refX + (prev[0]?.width ?? 820) + 70 : refX,
            y: boardModeRef.current === "freeform" ? prev[0]?.y ?? 0 : maxBottom + 56,
            width: targetW,
            height: targetH,
            locked: boardModeRef.current !== "freeform",
            contentKind: "image",
            imageDataUrl: dataUrl,
            label: file.name.replace(/\.[^.]+$/, ""),
          };
          return [...prev, nextFrame];
        });
        setStatusHint(`Added image “${file.name}” — switch to Freeform to arrange pages`);
        window.setTimeout(() => setStatusHint(null), 2600);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }, []);

  // Append a blank/titled Text Note page into the current workspace
  const handleAddTextPage = useCallback(() => {
    setAddMenuOpen(false);
    setFrames((prev) => {
      const maxBottom = prev.reduce((m, f) => Math.max(m, f.y + f.height), 0);
      const refX = prev[0]?.x ?? 0;
      const nextFrame: PageFrame = {
        id: makeEntityId("txt"),
        index: prev.length,
        x: boardModeRef.current === "freeform" ? refX + (prev[0]?.width ?? 820) + 70 : refX,
        y: boardModeRef.current === "freeform" ? prev[0]?.y ?? 0 : maxBottom + 56,
        width: 780,
        height: 920,
        locked: boardModeRef.current !== "freeform",
        contentKind: "text",
        textTitle: `Notes — Page ${prev.length + 1}`,
        textBody: "",
        label: "Text Page",
      };
      return [...prev, nextFrame];
    });
    setStatusHint("Added a new Text Note page (use Select V to type, or Pencil to write)");
    window.setTimeout(() => setStatusHint(null), 2600);
  }, []);

  // Append another saved Web Article from your Library into the SAME window for Freeform comparison
  const handleAddSavedDocToWorkspace = useCallback(async (docId: string) => {
    setAddMenuOpen(false);
    const loaded = await loadDocumentBundle(docId);
    if (!loaded || !loaded.snapshotHtml) {
      setStatusHint("Choose a saved web article to add alongside this page");
      window.setTimeout(() => setStatusHint(null), 2400);
      return;
    }
    const frozenW = loaded.frames[0]?.width ?? 880;
    const estH = loaded.frames[0]?.height ?? 1400;
    setFrames((prev) => {
      const refX = prev[0]?.x ?? 0;
      const maxRight = prev.reduce((m, f) => Math.max(m, f.x + f.width), 0);
      const nextFrame: PageFrame = {
        id: makeEntityId("webadd"),
        index: prev.length,
        x: boardModeRef.current === "freeform" ? maxRight + 80 : refX,
        y: boardModeRef.current === "freeform" ? prev[0]?.y ?? 0 : prev.reduce((m, f) => Math.max(m, f.y + f.height), 0) + 60,
        width: frozenW,
        height: estH,
        locked: false,
        contentKind: "primary",
        extraSnapshotHtml: loaded.snapshotHtml,
        extraFrozenWidth: frozenW,
        label: loaded.meta.title.slice(0, 28),
      };
      return [...prev, nextFrame];
    });
    setBoardMode("freeform");
    setStatusHint(`Added “${loaded.meta.title}” side-by-side in Freeform`);
    window.setTimeout(() => setStatusHint(null), 2800);
  }, []);

  const handleUpdateFrameText = useCallback(
    (frameId: string, patch: { textTitle?: string; textBody?: string }) => {
      setFrames((prev) => prev.map((f) => (f.id === frameId ? { ...f, ...patch } : f)));
    },
    [],
  );

  const handleToggleSwitcher = useCallback(() => {
    setExportMenuOpen(false);
    setSwitcherOpen((open) => {
      const next = !open;
      if (next) {
        void flushCurrentDocumentNow().then(() => refreshLibraryList());
      }
      return next;
    });
  }, [flushCurrentDocumentNow, refreshLibraryList]);

  // Auto-fit reading width smoothly when a laptop/tablet flips between landscape and portrait
  const lastOrientationRef = useRef<boolean>(window.innerWidth < window.innerHeight);
  useEffect(() => {
    const onResize = () => {
      const isPortrait = window.innerWidth < window.innerHeight;
      if (isPortrait === lastOrientationRef.current) return;
      lastOrientationRef.current = isPortrait;
      if (activeView !== "reader" || framesRef.current.length === 0) return;

      const cam = cameraRef.current;
      const centerWorld = screenToWorld(window.innerWidth / 2, window.innerHeight * 0.35, cam);
      const next = computeReadingWidthCamera(
        framesRef.current,
        window.innerWidth,
        window.innerHeight,
        isPortrait ? 0.08 : 0.24,
        Math.max(0, centerWorld.y),
      );
      setCamera(next);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [activeView]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        handleGoHome();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (activeView === "reader" && !backupModalOpen) {
          if (
            e.target instanceof HTMLInputElement &&
            e.target.classList.contains("mg-find-input")
          ) {
            e.target.select();
          } else {
            setFindBarOpen((v) => !v);
          }
        }
        return;
      }

      if (activeView === "home" || backupModalOpen) return;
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
          setExportMenuOpen(false);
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
        case "t":
          setActiveTool("textbox");
          break;
        case "e":
          setActiveTool("eraser");
          break;
        case "v":
          setActiveTool("select");
          break;
        case "g":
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
  }, [activeView, backupModalOpen, handleGoHome, handleRedo, handleSnapReadingWidth, handleUndo]);

  const drawerCount = history.present.highlights.length + history.present.stickies.length;
  const totalAnnotations =
    history.present.strokes.length + drawerCount + history.present.textBoxes.length;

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
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleAddImageFile(file);
          e.target.value = "";
        }}
      />

      {/* Reading Desk Chrome & Canvas (visible when a book/article is open) */}
      {activeView === "reader" && (
        <>
          {/* Collision-proof Top Chrome Row: mathematically prevents left & right menus overlapping in any portrait/DPI size */}
          <div className="top-chrome-row">
            {/* Quiet Top-Left: Clicking Marginalia returns to Home Library */}
            <header className="corner-bar corner-bar--left">
            <button
              type="button"
              className="brand-mark brand-mark--btn"
              title="Go to Home Library (Ctrl+K)"
              onClick={handleGoHome}
            >
              <span className="brand-nib">M</span>
              <span>Marginalia</span>
            </button>
            <span className="doc-title-divider" />

            <button
              type="button"
              className={`chrome-btn ${isOpeningPdf ? "chrome-btn--progress" : ""}`}
              title="Open a PDF file (Ctrl+O) — or drag & drop any PDF onto the desk"
              disabled={isOpeningPdf}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp size={14} />
              <span>{isOpeningPdf ? "Opening…" : "Open PDF"}</span>
            </button>

            {blockDoc && blockDoc.outline.length > 0 && (
              <>
                <span className="doc-title-divider" />
                <OutlinePopover
                  outline={blockDoc.outline}
                  onJumpToBlock={handleJumpToOutlineBlock}
                  activeBlockId={pulsingBlockId}
                />
              </>
            )}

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
                  title={
                    saveState === "saving" ? "Saving locally…" : "All changes saved locally"
                  }
                />
                <ChevronDown size={13} className="doc-switcher-chevron" />
              </button>

              {switcherOpen && (
                <div
                  className="doc-switcher-popover"
                  role="menu"
                  aria-label="Saved notes and documents"
                >
                  <div className="doc-switcher-header">
                    <span>Saved Notes ({libraryBundles.length})</span>
                    <span className="doc-switcher-status">
                      {saveState === "saving" ? "Saving…" : "Saved locally"}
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
                    onClick={handleGoHome}
                  >
                    <Search size={13} />
                    <span>Home Library &amp; Global Search…</span>
                  </button>
                </div>
              )}
            </div>

            {docMeta.sourceUrl && isSafeHttpUrl(docMeta.sourceUrl) && (
              <a
                href={docMeta.sourceUrl.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="chrome-btn"
                style={{ padding: "0 6px" }}
                title={`Original source: ${docMeta.sourceUrl.trim()}`}
                onClick={(e) => {
                  e.preventDefault();
                  void handleOpenExternalUrl(docMeta.sourceUrl!);
                }}
              >
                <ExternalLink size={13} />
              </a>
            )}
          </header>

          {/* Single-Row Priority Top-Right Bar: overflowing actions fold cleanly into the `…` three-dots menu */}
          {(() => {
            const canSplitPages =
              docMeta.source === "web" &&
              frames.some(
                (f) =>
                  ((f.contentKind === "block-ir" && !f.blockIds?.length) ||
                    (f.contentKind !== "block-ir" &&
                      f.contentKind !== "web-slice" &&
                      !f.sliceOffsetY)) &&
                  f.height > 1250,
              );

            const manualBookmarkCount = bookmarks.filter((b) => b.kind === "manual").length;

            const rightBarItems: OverflowActionItem[] = [
              // Primary inline actions (calm 6-button bar on desktop; gracefully spill on narrow/portrait)
              {
                id: "find",
                label: "Find",
                title: "Find in document (Ctrl+F)",
                priority: 95,
                active: findBarOpen,
                icon: <Search size={14} />,
                onClick: () => setFindBarOpen((v) => !v),
              },
              {
                id: "notes",
                label: "Notes",
                title: "Toggle Marks, Highlights, Notes & Bookmarks drawer (L)",
                priority: 90,
                active: drawerOpen,
                badge: drawerCount > 0 ? drawerCount : undefined,
                icon: <BookMarked size={14} />,
                onClick: () => setDrawerOpen((v) => !v),
              },
              {
                id: "bookmark",
                label: "Bookmark",
                title: "Bookmarks — auto-saves your reading line; click to bookmark this line",
                priority: 85,
                active: bookmarkMenuOpen || manualBookmarkCount > 0,
                badge: manualBookmarkCount > 0 ? manualBookmarkCount : undefined,
                icon: <BookOpen size={14} />,
                onClick: () => setBookmarkMenuOpen((v) => !v),
              },
              {
                id: "board-mode",
                label: boardMode === "freeform" ? "Freeform" : "Scroll",
                title: "Toggle between Continuous Vertical Reading and Freeform 2D Board",
                priority: 70,
                active: boardMode === "freeform",
                icon: boardMode === "freeform" ? <LayoutGrid size={14} /> : <Rows3 size={14} />,
                onClick: handleToggleBoardMode,
              },
              // Settings & secondary controls grouped inside the Gear icon menu
              {
                id: "pan-lock",
                label: verticalPanLock ? "Y-Pan Lock (On)" : "Y-Pan Lock",
                title: verticalPanLock
                  ? "Vertical Pan Lock ON — locks normal horizontal drift while scrolling"
                  : "Vertical Pan Lock OFF — click to stabilize vertical scrolling",
                priority: 80,
                alwaysOverflow: true,
                group: "Reading & Input",
                keepOpenOnClick: true,
                highlightTriggerDot: verticalPanLock,
                active: verticalPanLock,
                icon: <ArrowUpDown size={14} />,
                onClick: () => {
                  setVerticalPanLock((v) => {
                    const next = !v;
                    setStatusHint(
                      next
                        ? "Vertical Pan Lock ON — vertical scrolling stabilized"
                        : "Vertical Pan Lock OFF — free 2D panning",
                    );
                    window.setTimeout(() => setStatusHint(null), 2000);
                    return next;
                  });
                },
              },
              {
                id: "pen-only",
                label: pencilOnly ? "Pencil-Only Mode (On)" : "Pencil-Only Mode",
                title: "Pencil-Only Mode — ignores touch/palm input and adds a pen-draggable scrollbar",
                priority: 65,
                alwaysOverflow: true,
                group: "Reading & Input",
                keepOpenOnClick: true,
                highlightTriggerDot: pencilOnly,
                active: pencilOnly,
                icon: <PenTool size={14} />,
                onClick: () => {
                  setPencilOnly((v) => {
                    const next = !v;
                    setStatusHint(
                      next
                        ? "Pencil-Only Mode ON — touch ignored, scrollbar shown"
                        : "Pencil-Only Mode OFF — touch pan & pinch enabled",
                    );
                    window.setTimeout(() => setStatusHint(null), 2200);
                    return next;
                  });
                },
              },
              {
                id: "minimap",
                label: "Document Minimap",
                title: minimapOpen ? "Hide document minimap preview" : "Show VS Code-style document minimap",
                priority: 75,
                alwaysOverflow: true,
                group: "Reading & Input",
                keepOpenOnClick: true,
                highlightTriggerDot: false,
                active: minimapOpen,
                icon: <MapIcon size={14} />,
                onClick: toggleMinimapOpen,
              },
              ...(canSplitPages
                ? [
                    {
                      id: "split-pages",
                      label: "Split Pages",
                      title: "Divide continuous webpage cleanly into numbered pages without cutting paragraphs",
                      priority: 60,
                      alwaysOverflow: true,
                      group: "Document",
                      icon: <Scissors size={14} />,
                      onClick: handleSplitContinuousIntoPages,
                    } satisfies OverflowActionItem,
                  ]
                : []),
              {
                id: "add",
                label: "Add",
                title: "Add another image, text note page, or saved article to this window",
                priority: 55,
                active: addMenuOpen,
                icon: <Plus size={14} />,
                onClick: handleAddTextPage,
                renderCustomInline: () => (
                  <div className="export-menu-anchor" ref={addMenuRef}>
                    <button
                      type="button"
                      className={`chrome-btn ${addMenuOpen ? "chrome-btn--active" : ""}`}
                      title="Add another image, text note page, or saved article to this window"
                      aria-expanded={addMenuOpen}
                      aria-haspopup="menu"
                      onClick={() => {
                        setSwitcherOpen(false);
                        setExportMenuOpen(false);
                        setZoomMenuOpen(false);
                        setAddMenuOpen((v) => !v);
                      }}
                    >
                      <Plus size={14} />
                      <span>Add</span>
                    </button>

                    {addMenuOpen && (
                      <div className="export-popover" role="menu" aria-label="Add content to workspace">
                        <div className="doc-switcher-header">
                          <span>Add to Current Window</span>
                        </div>
                        <div className="export-menu-list">
                          <button
                            type="button"
                            role="menuitem"
                            className="export-menu-item"
                            onClick={() => imageInputRef.current?.click()}
                          >
                            <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <ImagePlus size={13} /> Add Image / Photo
                            </strong>
                            <span>Insert any graphic to annotate or rearrange</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="export-menu-item"
                            onClick={handleAddTextPage}
                          >
                            <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <FilePlus2 size={13} /> Add Text Note Page
                            </strong>
                            <span>Blank paper sheet for typing or sketching</span>
                          </button>
                        </div>
                        {libraryBundles.filter((b) => b.meta.source === "web" && b.meta.id !== docMeta.id).length > 0 && (
                          <>
                            <div className="doc-switcher-header" style={{ borderTop: "1px solid var(--chrome-border)" }}>
                              <span>Combine Saved Web Page</span>
                            </div>
                            <div className="doc-switcher-list" style={{ maxHeight: 170 }}>
                              {libraryBundles
                                .filter((b) => b.meta.source === "web" && b.meta.id !== docMeta.id)
                                .slice(0, 8)
                                .map((b) => (
                                  <button
                                    key={b.meta.id}
                                    type="button"
                                    role="menuitem"
                                    className="doc-switcher-item"
                                    onClick={() => void handleAddSavedDocToWorkspace(b.meta.id)}
                                  >
                                    <span className="doc-switcher-icon">
                                      <Globe size={13} />
                                    </span>
                                    <span className="doc-switcher-info">
                                      <span className="doc-switcher-name">{b.meta.title}</span>
                                    </span>
                                  </button>
                                ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                id: "export",
                label: "Export PDF",
                title: "Export this document & all notes as PDF, or open Backup & Import",
                priority: 50,
                active: exportMenuOpen,
                icon: <Download size={14} />,
                onClick: () => void handleExportActivePdf("annotated-with-notes"),
                renderCustomInline: () => (
                  <div className="export-menu-anchor" ref={exportMenuRef}>
                    <button
                      type="button"
                      className={`chrome-btn ${exportMenuOpen ? "chrome-btn--active" : ""}`}
                      title="Export this document & all notes as PDF, or open Backup & Import"
                      aria-expanded={exportMenuOpen}
                      aria-haspopup="menu"
                      onClick={() => {
                        setSwitcherOpen(false);
                        setExportMenuOpen((v) => !v);
                      }}
                    >
                      <Download size={14} />
                      <span>Export</span>
                    </button>

                    {exportMenuOpen && (
                      <div className="export-popover" role="menu" aria-label="Export options">
                        <div className="doc-switcher-header">
                          <span>Export as PDF</span>
                        </div>
                        <div className="export-menu-list">
                          <button
                            type="button"
                            role="menuitem"
                            className="export-menu-item"
                            onClick={() => void handleExportActivePdf("annotated-with-notes")}
                          >
                            <strong>Annotated Document + Notes (PDF)</strong>
                            <span>All pages, margins, ink, stickies &amp; summary sheet</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="export-menu-item"
                            onClick={() => void handleExportActivePdf("annotated-only")}
                          >
                            <strong>Annotated Pages Only (PDF)</strong>
                            <span>Visual pages with margin sticky notes &amp; ink</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="export-menu-item"
                            onClick={() => void handleExportActivePdf("notes-summary")}
                          >
                            <strong>Notes &amp; Highlights Summary (PDF)</strong>
                            <span>Printable sheet of underlined quotes &amp; sticky notes</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          className="doc-switcher-footer-btn"
                          onClick={() => {
                            setExportMenuOpen(false);
                            setBackupModalOpen(true);
                          }}
                        >
                          <HardDrive size={13} />
                          <span>100% Full Library Backup &amp; Import…</span>
                        </button>
                      </div>
                    )}
                  </div>
                ),
              },
              {
                id: "clear",
                label: "Clear Annotations",
                title: "Clear all annotations on this document (undoable with Ctrl+Z)",
                priority: 30,
                alwaysOverflow: true,
                group: "Document",
                disabled: totalAnnotations === 0,
                danger: true,
                icon: <Trash2 size={14} />,
                onClick: () => {
                  if (totalAnnotations === 0) return;
                  handleClearCanvas();
                  setStatusHint("Cleared annotations (Ctrl+Z to undo)");
                  window.setTimeout(() => setStatusHint(null), 2200);
                },
              },
            ];

            return (
              <TopChromeOverflowBar
                className="corner-bar corner-bar--right"
                overflowMenuLabel="Settings & more"
                items={rightBarItems}
                leading={
                  penDetected ? (
                    <span
                      className="pen-status-pill"
                      title="Windows Ink / HP Pen detected — Palm rejection active"
                    >
                      <span className="pen-status-dot" />
                      Pen Active
                    </span>
                  ) : undefined
                }
                trailing={
                  <ThemePicker
                    family={themeFamily}
                    appearance={appearance}
                    paperBg={paperBg}
                    onChangeFamily={handleChangeThemeFamily}
                    onChangeAppearance={handleChangeAppearance}
                    onChangePaperBg={setPaperBg}
                  />
                }
              />
            );
          })()}
          </div>

          <DocFindBar
            open={findBarOpen}
            onClose={() => setFindBarOpen(false)}
            blockDoc={blockDoc}
            openDisclosures={openDisclosures}
            activeTabs={activeTabs}
            wordSpansMap={wordSpansMapRef.current}
            frames={frames}
            onJumpToMatch={handleJumpToFindMatch}
          />

          {/* Expandable 2D Reading Canvas, HP Pen Engine, Select & Delete & Multi-Anchor Sticky Notes */}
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
            textBoxes={history.present.textBoxes}
            focusedTextBoxId={focusedTextBoxId}
            onFocusTextBox={setFocusedTextBoxId}
            linkingStickyId={linkingStickyId}
            pulsingHighlightId={pulsingHighlightId}
            onCommitInkAndHighlight={handleCommitInkAndHighlight}
            onEraseItems={handleEraseItems}
            onReplaceAnnotations={handleReplaceAnnotations}
            onCreateStickyForHighlight={handleCreateStickyForHighlight}
            onCreateStickyForPoint={handleCreateStickyForPoint}
            onCreateStickyAtWorld={handleCreateStickyAtWorld}
            onCreateTextBoxAtWorld={handleCreateTextBoxAtWorld}
            onUpdateTextBox={handleUpdateTextBox}
            onDeleteTextBox={handleDeleteTextBox}
            onToggleLinkMode={handleToggleLinkMode}
            onLinkLineToSticky={handleLinkLineToSticky}
            onUpdateSticky={handleUpdateSticky}
            onDeleteSticky={handleDeleteSticky}
            camera={camera}
            onCameraChange={setCamera}
            activeTool={activeTool}
            pencilMode={pencilMode}
            eraserMode={eraserMode}
            eraserSize={eraserSize}
            strokeColor={activeColor}
            noteInkColor={penColor}
            strokeSize={strokeSize}
            highlighterSize={highlighterSize}
            freehandHighlighter={freehandHighlighter}
            freehandPen={freehandPen}
            barrelAction={barrelAction}
            pencilOnly={pencilOnly}
            verticalPanLock={verticalPanLock}
            tintPdfs={paperBg.tintPdfs}
            dismissNoteSignal={dismissNoteSignal}
            theme={appearance}
            boardMode={boardMode}
            onPenDetected={() => setPenDetected(true)}
            onStatusHint={setStatusHint}
            wordSpansMapRef={wordSpansMapRef}
            iframeRefsMapRef={iframeRefsMapRef}
            onUpdateFrameText={handleUpdateFrameText}
            blockDoc={blockDoc}
            openDisclosures={openDisclosures}
            activeTabs={activeTabs}
            onToggleDisclosure={handleToggleDisclosure}
            onSelectTab={handleSelectTab}
            onOpenExternalUrl={handleOpenExternalUrl}
            onJumpInternalBlock={handleJumpToOutlineBlock}
            onMeasuredBlockPageHeight={handleBlockPageHeightChange}
            blockLayoutRegistryRef={blockLayoutRegistryRef}
            pulsingBlockId={pulsingBlockId}
            bookmarks={bookmarks}
            onJumpToBookmark={handleJumpToBookmark}
            onBookmarkHighlight={handleBookmarkHighlight}
          />

          <BookmarkPopover
            dialogOnly
            open={bookmarkMenuOpen}
            onOpenChange={setBookmarkMenuOpen}
            bookmarks={bookmarks}
            currentPageNumber={currentReadingPage.pageNumber}
            totalPages={frames.length}
            currentLineExcerpt={currentReadingLine?.excerpt}
            currentScrollPercent={currentReadingLine?.scrollPercent}
            currentZoomPercent={Math.round(camera.scale * 100)}
            onSaveManualBookmark={handleSaveManualBookmark}
            onJumpToBookmark={handleJumpToBookmark}
            onDeleteBookmark={handleDeleteBookmark}
          />

          {/* VS Code-style Top-Right Document Minimap Preview Pane */}
          {minimapOpen && frames.length > 0 && !(drawerOpen && viewportWidth < 1560) && (
            <DocumentMinimap
              frames={frames}
              camera={camera}
              highlights={history.present.highlights}
              stickies={history.present.stickies}
              textBoxes={history.present.textBoxes}
              bookmarks={bookmarks}
              resolveBookmarkY={resolveMinimapBookmarkY}
              blockDoc={blockDoc}
              openDisclosures={openDisclosures}
              activeTabs={activeTabs}
              drawerOpen={drawerOpen}
              pencilOnly={pencilOnly}
              themeKey={`${themeFamily}:${appearance}:${paperBg.preset}:${paperBg.customHex ?? ""}`}
              onScrubWorldY={handleScrubMinimapWorldY}
            />
          )}

          {/* Collapsible Highlights & Notes Drawer */}
          <HighlightsDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            highlights={history.present.highlights}
            stickies={history.present.stickies}
            bookmarks={bookmarks}
            frames={frames}
            onJumpToHighlight={handleJumpToHighlight}
            onJumpToSticky={handleJumpToSticky}
            onJumpToBookmark={handleJumpToBookmark}
            onCreateStickyForHighlight={handleCreateStickyForHighlight}
            onDeleteHighlight={handleDeleteHighlight}
            onDeleteSticky={handleDeleteSticky}
            onDeleteBookmark={handleDeleteBookmark}
          />

          {/* Bottom-Left Floating Zoom Control (Pen-Friendly Vertical Slider opening upward) */}
          <div className="zoom-corner-dock" ref={zoomMenuRef}>
            {zoomMenuOpen && (
              <div
                className="zoom-slider-popover zoom-slider-popover--bottom-left"
                role="dialog"
                aria-label="Zoom slider"
              >
                <button
                  type="button"
                  className="zoom-step-btn"
                  title="Zoom in (+)"
                  onClick={() => handleSetZoomPercent(Math.round(camera.scale * 100) + 15)}
                >
                  <Plus size={14} />
                </button>
                <div className="zoom-vertical-wrap">
                  <input
                    type="range"
                    min={35}
                    max={320}
                    step={5}
                    value={Math.round(camera.scale * 100)}
                    aria-label="Zoom percentage"
                    className="zoom-vertical-slider"
                    onChange={(e) => handleSetZoomPercent(Number(e.target.value))}
                  />
                </div>
                <button
                  type="button"
                  className="zoom-step-btn"
                  title="Zoom out (-)"
                  onClick={() => handleSetZoomPercent(Math.round(camera.scale * 100) - 15)}
                >
                  <Minus size={14} />
                </button>
                <span className="zoom-popover-pct">{Math.round(camera.scale * 100)}%</span>
                <button
                  type="button"
                  className="zoom-fit-btn"
                  onClick={() => {
                    handleSnapReadingWidth();
                    setZoomMenuOpen(false);
                  }}
                >
                  Fit Width
                </button>
              </div>
            )}

            <button
              type="button"
              className={`chrome-btn zoom-corner-btn ${zoomMenuOpen ? "chrome-btn--active" : ""}`}
              title="Zoom slider (click to drag up/down with mouse or pencil)"
              aria-expanded={zoomMenuOpen}
              onClick={() => {
                setSwitcherOpen(false);
                setExportMenuOpen(false);
                setAddMenuOpen(false);
                setZoomMenuOpen((v) => !v);
              }}
            >
              <Maximize2 size={14} />
              <span className="zoom-readout">{Math.round(camera.scale * 100)}%</span>
            </button>
          </div>

          {/* Movable Floating Art-App Tool Pill */}
          <FloatingToolPill
            activeTool={activeTool}
            onSelectTool={setActiveTool}
            pencilMode={pencilMode}
            onChangePencilMode={setPencilMode}
            eraserMode={eraserMode}
            onChangeEraserMode={setEraserMode}
            eraserSize={eraserSize}
            onChangeEraserSize={setEraserSize}
            customColors={activeCustomColors}
            onAddCustomColor={handleAddCustomColor}
            strokeColor={activeColor}
            onSelectColor={handleSelectColor}
            strokeSize={strokeSize}
            onChangeSize={setStrokeSize}
            highlighterSize={highlighterSize}
            onChangeHighlighterSize={setHighlighterSize}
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
        </>
      )}

      {/* Home Page = Your Visual Library, Global Search, Select & Delete, Export & Backup/Import */}
      <BookshelfView
        open={activeView === "home"}
        bundles={libraryBundles}
        activeDocId={docMeta.id}
        hasActiveSession={hasActiveSession}
        themeFamily={themeFamily}
        appearance={appearance}
        paperBg={paperBg}
        onChangeThemeFamily={handleChangeThemeFamily}
        onChangeAppearance={handleChangeAppearance}
        onChangePaperBg={setPaperBg}
        onResumeReading={() => setActiveView("reader")}
        onOpenDocument={(docId, jumpTarget) => void openDocumentById(docId, jumpTarget)}
        onOpenPdfPicker={() => fileInputRef.current?.click()}
        onOpenBackupModal={() => setBackupModalOpen(true)}
        onExportDocumentPdf={(docId) => void handleExportDocumentByIdPdf(docId)}
        onRenameDocument={handleRenameDocument}
        onUpdateDocumentTags={handleUpdateDocumentTags}
        onDeleteDocument={handleDeleteDocument}
        onDeleteDocuments={handleDeleteDocuments}
      />

      {/* 100% Lossless Full Library Backup & Import Modal */}
      <BackupImportModal
        open={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        onBeforeBackup={flushCurrentDocumentNow}
        onRestoreComplete={handleRestoreComplete}
      />

      {/* Skeleton Handoff Overlay during active Chrome Clip import, PDF open, or Split Pages */}
      {handoffState && (
        <div className="clip-handoff-overlay" role="status" aria-live="polite">
          <div className="clip-handoff-card">
            <div className="clip-handoff-header">
              <span className="clip-handoff-dot" />
              <div>
                <strong>{handoffState.label}</strong>
                <span>{handoffState.detail}</span>
              </div>
            </div>
            <div className="clip-handoff-skeleton" aria-hidden="true">
              <div className="skeleton-line skeleton-line--title" />
              <div className="skeleton-line" style={{ width: "92%" }} />
              <div className="skeleton-line" style={{ width: "84%" }} />
              <div className="skeleton-line" style={{ width: "70%" }} />
            </div>
          </div>
        </div>
      )}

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
