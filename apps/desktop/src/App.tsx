import React, { useCallback, useEffect, useState } from "react";
import { LayoutGrid, Maximize2, Moon, Rows3, Sun, Trash2 } from "lucide-react";
import {
  computeReadingWidthCamera,
  screenToWorld,
  type CameraState,
  type InkStroke,
  type PageFrame,
} from "@marginalia/shared";
import { ReadingCanvas } from "./canvas/ReadingCanvas";
import { FloatingToolPill } from "./components/FloatingToolPill";
import { INITIAL_DEMO_FRAMES } from "./documents/DemoBookPages";
import {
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

const STORAGE_KEY_STROKES = "marginalia.pass1.demoStrokes.v1";
const STORAGE_KEY_PREFS = "marginalia.pass1.prefs.v1";

function loadInitialStrokes(): InkStroke[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_STROKES);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as InkStroke[]) : [];
  } catch {
    return [];
  }
}

function loadInitialPrefs(): { theme: ThemeMode; dockEdge: DockEdge } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) return { theme: "light", dockEdge: "bottom" };
    const parsed = JSON.parse(raw) as Partial<{ theme: ThemeMode; dockEdge: DockEdge }>;
    return {
      theme: parsed.theme === "dark" ? "dark" : "light",
      dockEdge: parsed.dockEdge === "left" || parsed.dockEdge === "right" ? parsed.dockEdge : "bottom",
    };
  } catch {
    return { theme: "light", dockEdge: "bottom" };
  }
}

export function App() {
  const initialPrefs = loadInitialPrefs();
  const [theme, setTheme] = useState<ThemeMode>(initialPrefs.theme);
  const [dockEdge, setDockEdge] = useState<DockEdge>(initialPrefs.dockEdge);
  const [boardMode, setBoardMode] = useState<BoardMode>("continuous");
  const [frames, setFrames] = useState<PageFrame[]>(INITIAL_DEMO_FRAMES);
  const [savedFreeformFrames, setSavedFreeformFrames] = useState<PageFrame[] | null>(null);

  const [camera, setCamera] = useState<CameraState>(() =>
    computeReadingWidthCamera(INITIAL_DEMO_FRAMES, window.innerWidth, window.innerHeight, 0.24),
  );

  const [activeTool, setActiveTool] = useState<ActiveTool>("pen");
  const [penColor, setPenColor] = useState<string>(
    initialPrefs.theme === "dark" ? PEN_SWATCHES_DARK[1]!.color : PEN_SWATCHES_LIGHT[1]!.color,
  );
  const [highlighterColor, setHighlighterColor] = useState<string>(HIGHLIGHTER_SWATCHES[0]!.color);
  const [strokeSize, setStrokeSize] = useState<number>(3.2);
  const [quickShapeEnabled, setQuickShapeEnabled] = useState<boolean>(true);
  const [barrelAction, setBarrelAction] = useState<"erase" | "pan">("erase");
  const [penDetected, setPenDetected] = useState<boolean>(false);
  const [statusHint, setStatusHint] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoryState>(() => ({
    past: [],
    present: loadInitialStrokes(),
    future: [],
  }));

  // Apply theme attribute to root
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify({ theme, dockEdge }));
  }, [theme, dockEdge]);

  // Persist Pass 1 strokes cleanly
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_STROKES, JSON.stringify(history.present));
    } catch {
      // Ignore quota issues in demo storage
    }
  }, [history.present]);

  const activeColor = activeTool === "highlighter" ? highlighterColor : penColor;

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
      0.24,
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

  const handleCommitStroke = useCallback((stroke: InkStroke) => {
    setHistory((prev) => pushHistory(prev, [...prev.present, stroke]));
  }, []);

  const handleEraseStrokes = useCallback((erasedIds: Set<string>) => {
    setHistory((prev) =>
      pushHistory(
        prev,
        prev.present.filter((s) => !erasedIds.has(s.id)),
      ),
    );
  }, []);

  const handleUndo = useCallback(() => setHistory((prev) => undoHistory(prev)), []);
  const handleRedo = useCallback(() => setHistory((prev) => redoHistory(prev)), []);

  const handleClearCanvas = useCallback(() => {
    if (history.present.length === 0) return;
    setHistory((prev) => pushHistory(prev, []));
  }, [history.present.length]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      // Swap default deep black/chalk ink automatically if user is on default primary ink
      if (prev === "light" && penColor === PEN_SWATCHES_LIGHT[0]!.color) {
        setPenColor(PEN_SWATCHES_DARK[0]!.color);
      } else if (prev === "dark" && penColor === PEN_SWATCHES_DARK[0]!.color) {
        setPenColor(PEN_SWATCHES_LIGHT[0]!.color);
      }
      return next;
    });
  }, [penColor]);

  // Global keyboard shortcuts for fast PC workflow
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
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      switch (e.key.toLowerCase()) {
        case "p":
          setActiveTool("pen");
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
        case "0":
          handleSnapReadingWidth();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRedo, handleSnapReadingWidth, handleUndo]);

  return (
    <main className="studio-root">
      {/* Quiet Top-Left Brand & Document Title Pill */}
      <header className="corner-bar corner-bar--left">
        <div className="brand-mark">
          <span className="brand-nib">M</span>
          <span>Marginalia</span>
        </div>
        <span className="doc-title-divider" />
        <span className="doc-title" title="On Reading with a Pen in Hand">
          On Reading with a Pen in Hand
        </span>
      </header>

      {/* Quiet Top-Right View & Studio Controls */}
      <div className="corner-bar corner-bar--right">
        {penDetected && (
          <span className="pen-status-pill" title="Windows Ink / HP Pen detected — Palm rejection active">
            <span className="pen-status-dot" />
            Pen Active
          </span>
        )}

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
          title="Clear ink strokes (undoable)"
          disabled={history.present.length === 0}
          onClick={handleClearCanvas}
        >
          <Trash2 size={14} />
        </button>

        <button
          type="button"
          className="chrome-btn"
          title={theme === "light" ? "Switch to Soft Slate Dark Studio" : "Switch to Warm Paper Light Studio"}
          onClick={handleToggleTheme}
        >
          {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
        </button>
      </div>

      {/* Expandable 2D Reading Canvas & Dual-Layer HP Pen Engine */}
      <ReadingCanvas
        frames={frames}
        onMoveFrame={handleMoveFrame}
        strokes={history.present}
        onCommitStroke={handleCommitStroke}
        onEraseStrokes={handleEraseStrokes}
        camera={camera}
        onCameraChange={setCamera}
        activeTool={activeTool}
        strokeColor={activeColor}
        strokeSize={strokeSize}
        quickShapeEnabled={quickShapeEnabled}
        barrelAction={barrelAction}
        theme={theme}
        boardMode={boardMode}
        onPenDetected={() => setPenDetected(true)}
        onStatusHint={setStatusHint}
      />

      {/* Movable Floating Art-App Tool Pill */}
      <FloatingToolPill
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        strokeColor={activeColor}
        onSelectColor={handleSelectColor}
        strokeSize={strokeSize}
        onChangeSize={setStrokeSize}
        quickShapeEnabled={quickShapeEnabled}
        onToggleQuickShape={() => setQuickShapeEnabled((v) => !v)}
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
    </main>
  );
}
export default App;
