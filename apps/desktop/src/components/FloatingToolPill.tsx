import React, { useRef, useState } from "react";
import {
  ArrowUpRight,
  Eraser,
  Feather,
  GripVertical,
  Hand,
  Highlighter,
  Keyboard,
  MousePointer2,
  Pencil,
  Redo2,
  Scissors,
  SlidersHorizontal,
  StickyNote,
  Undo2,
} from "lucide-react";
import {
  DEFAULT_HIGHLIGHTER_SIZE,
  GRID_HIGHLIGHTER_COLORS,
  GRID_PEN_COLORS,
  HIGHLIGHTER_SWATCHES,
  STATIC_PEN_COLORS,
  type ActiveTool,
  type DockEdge,
  type EraserMode,
  type PencilMode,
} from "../state/studioState";
import { ColorPickerPopover } from "./ColorPickerPopover";

interface FloatingToolPillProps {
  activeTool: ActiveTool;
  onSelectTool: (tool: ActiveTool) => void;
  pencilMode: PencilMode;
  onChangePencilMode: (mode: PencilMode) => void;
  eraserMode: EraserMode;
  onChangeEraserMode: (mode: EraserMode) => void;
  eraserSize: number;
  onChangeEraserSize: (size: number) => void;
  customColors: string[];
  onAddCustomColor: (hex: string) => void;
  strokeColor: string;
  onSelectColor: (color: string) => void;
  strokeSize: number;
  onChangeSize: (size: number) => void;
  highlighterSize?: number;
  onChangeHighlighterSize?: (size: number) => void;
  freehandHighlighter: boolean;
  onToggleFreehandHighlighter: () => void;
  freehandPen: boolean;
  onToggleFreehandPen: () => void;
  barrelAction: "erase" | "pan";
  onChangeBarrelAction: (action: "erase" | "pan") => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  dockEdge: DockEdge;
  onChangeDockEdge: (edge: DockEdge) => void;
}

export const FloatingToolPill: React.FC<FloatingToolPillProps> = ({
  activeTool,
  onSelectTool,
  pencilMode,
  onChangePencilMode,
  eraserMode,
  onChangeEraserMode,
  eraserSize,
  onChangeEraserSize,
  customColors,
  onAddCustomColor,
  strokeColor,
  onSelectColor,
  strokeSize,
  onChangeSize,
  highlighterSize,
  onChangeHighlighterSize,
  freehandHighlighter,
  onToggleFreehandHighlighter,
  freehandPen,
  onToggleFreehandPen,
  barrelAction,
  onChangeBarrelAction,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  dockEdge,
  onChangeDockEdge,
}) => {
  const [openMenu, setOpenMenu] = useState<
    "none" | "pencil" | "highlighter" | "eraser" | "color" | "settings"
  >("none");
  const [localHighlighterSize, setLocalHighlighterSize] = useState<number>(
    highlighterSize ?? DEFAULT_HIGHLIGHTER_SIZE,
  );
  const [draggingPos, setDraggingPos] = useState<{ x: number; y: number } | null>(null);
  const dragPointerId = useRef<number | null>(null);
  const hoverOpenTimer = useRef<number | null>(null);
  const hoverCloseTimer = useRef<number | null>(null);
  const longPressTimer = useRef<number | null>(null);

  const effectiveHighlighterSize = highlighterSize ?? localHighlighterSize;
  const handleHighlighterSizeChange = (nextSize: number) => {
    setLocalHighlighterSize(nextSize);
    onChangeHighlighterSize?.(nextSize);
  };

  const isHighlighter = activeTool === "highlighter";
  const quickFour = isHighlighter ? HIGHLIGHTER_SWATCHES.slice(0, 4) : STATIC_PEN_COLORS.slice(0, 4);
  const gridColors = isHighlighter ? GRID_HIGHLIGHTER_COLORS : GRID_PEN_COLORS;
  const isFifthActive = !quickFour.some(
    (c) => c.color.toLowerCase() === strokeColor.toLowerCase(),
  );
  const fifthDotColor = isFifthActive ? strokeColor : "#F7F5F0";

  const clearHoverTimers = () => {
    if (hoverOpenTimer.current) {
      window.clearTimeout(hoverOpenTimer.current);
      hoverOpenTimer.current = null;
    }
    if (hoverCloseTimer.current) {
      window.clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  };

  const clearLongPress = () => {
    if (longPressTimer.current) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const handlePencilMouseEnter = () => {
    clearHoverTimers();
    hoverOpenTimer.current = window.setTimeout(() => {
      setOpenMenu("pencil");
    }, 40);
  };

  const handlePencilMouseLeave = () => {
    clearHoverTimers();
    hoverCloseTimer.current = window.setTimeout(() => {
      setOpenMenu((curr) => (curr === "pencil" ? "none" : curr));
    }, 180);
  };

  const longPressOpenedRef = useRef(false);

  const handlePencilPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    longPressOpenedRef.current = false;
    if (e.button === 2 || (e.pointerType === "pen" && (e.buttons & 2) !== 0)) {
      e.preventDefault();
      clearLongPress();
      setOpenMenu((curr) => (curr === "pencil" ? "none" : "pencil"));
      return;
    }
    if (e.pointerType === "pen" || e.pointerType === "touch") {
      clearLongPress();
      longPressTimer.current = window.setTimeout(() => {
        longPressOpenedRef.current = true;
        setOpenMenu("pencil");
      }, 150);
    }
  };

  const handleHighlighterMouseEnter = () => {
    clearHoverTimers();
    hoverOpenTimer.current = window.setTimeout(() => {
      setOpenMenu("highlighter");
    }, 40);
  };

  const handleHighlighterMouseLeave = () => {
    clearHoverTimers();
    hoverCloseTimer.current = window.setTimeout(() => {
      setOpenMenu((curr) => (curr === "highlighter" ? "none" : curr));
    }, 180);
  };

  const handleHighlighterPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    longPressOpenedRef.current = false;
    if (e.button === 2 || (e.pointerType === "pen" && (e.buttons & 2) !== 0)) {
      e.preventDefault();
      clearLongPress();
      setOpenMenu((curr) => (curr === "highlighter" ? "none" : "highlighter"));
      return;
    }
    if (e.pointerType === "pen" || e.pointerType === "touch") {
      clearLongPress();
      longPressTimer.current = window.setTimeout(() => {
        longPressOpenedRef.current = true;
        setOpenMenu("highlighter");
      }, 150);
    }
  };

  const handleEraserMouseEnter = () => {
    clearHoverTimers();
    hoverOpenTimer.current = window.setTimeout(() => {
      setOpenMenu("eraser");
    }, 40);
  };

  const handleEraserMouseLeave = () => {
    clearHoverTimers();
    hoverCloseTimer.current = window.setTimeout(() => {
      setOpenMenu((curr) => (curr === "eraser" ? "none" : curr));
    }, 180);
  };

  const handleEraserPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    longPressOpenedRef.current = false;
    if (e.button === 2 || (e.pointerType === "pen" && (e.buttons & 2) !== 0)) {
      e.preventDefault();
      clearLongPress();
      setOpenMenu((curr) => (curr === "eraser" ? "none" : "eraser"));
      return;
    }
    if (e.pointerType === "pen" || e.pointerType === "touch") {
      clearLongPress();
      longPressTimer.current = window.setTimeout(() => {
        longPressOpenedRef.current = true;
        setOpenMenu("eraser");
      }, 150);
    }
  };

  const handleGripDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragPointerId.current = e.pointerId;
    setDraggingPos({ x: e.clientX, y: e.clientY });
    setOpenMenu("none");
  };

  const handleGripMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    setDraggingPos({ x: e.clientX, y: e.clientY });
  };

  const handleGripUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    dragPointerId.current = null;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const distLeft = e.clientX;
    const distRight = w - e.clientX;
    const distBottom = h - e.clientY;

    if (distLeft < distRight && distLeft < distBottom * 0.9) {
      onChangeDockEdge("left");
    } else if (distRight < distLeft && distRight < distBottom * 0.9) {
      onChangeDockEdge("right");
    } else {
      onChangeDockEdge("bottom");
    }
    setDraggingPos(null);
  };

  const dragStyle: React.CSSProperties | undefined = draggingPos
    ? {
        left: draggingPos.x,
        top: draggingPos.y,
        bottom: "auto",
        right: "auto",
        transform: "translate(-50%, -50%)",
      }
    : undefined;

  const selectToolAndClose = (tool: ActiveTool) => {
    onSelectTool(tool);
    setOpenMenu("none");
  };

  return (
    <aside
      className={`tool-pill tool-pill--${dockEdge} ${draggingPos ? "tool-pill--dragging" : ""}`}
      style={dragStyle}
      aria-label="Annotation tools"
    >
      <div
        className="tool-drag-grip"
        title="Drag to dock on Left, Right, or Bottom edge"
        onPointerDown={handleGripDown}
        onPointerMove={handleGripMove}
        onPointerUp={handleGripUp}
        onPointerCancel={handleGripUp}
      >
        <GripVertical size={15} />
      </div>

      <button
        type="button"
        className={`tool-btn ${activeTool === "hand" ? "tool-btn--active" : ""}`}
        title="Pan & Scroll (G / Space / Middle-click / HP Pen side button)"
        aria-pressed={activeTool === "hand"}
        onClick={() => selectToolAndClose("hand")}
      >
        <Hand size={17} />
      </button>

      <button
        type="button"
        className={`tool-btn ${activeTool === "select" ? "tool-btn--active" : ""}`}
        title="Select & Copy Text or Delete Marks (V) — Middle-click still pans"
        aria-pressed={activeTool === "select"}
        onClick={() => selectToolAndClose("select")}
      >
        <MousePointer2 size={17} />
      </button>

      {/* Single unified Pencil tool (Thin vs Graphite) */}
      <div
        className="pencil-tool-anchor"
        onMouseEnter={handlePencilMouseEnter}
        onMouseLeave={handlePencilMouseLeave}
      >
        <button
          type="button"
          className={`tool-btn ${activeTool === "pencil-tool" ? "tool-btn--active" : ""}`}
          title={`${pencilMode === "thin" ? "Thin Pencil" : "Graphite Pencil"} (P) — Tap again, hover, right-click, or hold to switch mode`}
          aria-pressed={activeTool === "pencil-tool"}
          aria-haspopup="menu"
          aria-expanded={openMenu === "pencil"}
          onClick={() => {
            if (longPressOpenedRef.current) {
              longPressOpenedRef.current = false;
              return;
            }
            if (activeTool === "pencil-tool") {
              setOpenMenu((curr) => (curr === "pencil" ? "none" : "pencil"));
            } else {
              onSelectTool("pencil-tool");
            }
          }}
          onPointerDown={handlePencilPointerDown}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenMenu((curr) => (curr === "pencil" ? "none" : "pencil"));
          }}
        >
          {pencilMode === "thin" ? <Feather size={17} /> : <Pencil size={17} />}
          <span className="tool-mode-corner-dot" />
        </button>

        {openMenu === "pencil" && (
          <div
            className="ink-popover pencil-mode-popover"
            role="menu"
            aria-label="Pencil mode"
            onMouseEnter={clearHoverTimers}
            onMouseLeave={handlePencilMouseLeave}
          >
            <div className="popover-section-label">Pencil Mode</div>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={pencilMode === "thin"}
              className={`more-tool-item ${pencilMode === "thin" ? "more-tool-item--active" : ""}`}
              onClick={() => {
                onChangePencilMode("thin");
                onSelectTool("pencil-tool");
                setOpenMenu("none");
              }}
            >
              <span className="more-tool-icon">
                <Feather size={16} />
              </span>
              <span className="more-tool-text">
                <span className="more-tool-name">Thin Pencil</span>
                <span className="more-tool-desc">Fine crisp line for neat underlining</span>
              </span>
              <kbd className="more-tool-kbd">1</kbd>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={pencilMode === "graphite"}
              className={`more-tool-item ${pencilMode === "graphite" ? "more-tool-item--active" : ""}`}
              onClick={() => {
                onChangePencilMode("graphite");
                onSelectTool("pencil-tool");
                setOpenMenu("none");
              }}
            >
              <span className="more-tool-icon">
                <Pencil size={16} />
              </span>
              <span className="more-tool-text">
                <span className="more-tool-name">Graphite Pencil</span>
                <span className="more-tool-desc">Classic pencil with HP pen tilt shading</span>
              </span>
              <kbd className="more-tool-kbd">2</kbd>
            </button>

            <div className="popover-row" style={{ marginTop: 4, padding: "2px 4px 0" }}>
              <span>Stroke Weight</span>
              <strong>{strokeSize.toFixed(1)} px</strong>
            </div>
            <input
              type="range"
              min={1.4}
              max={8}
              step={0.2}
              value={strokeSize}
              className="popover-slider"
              aria-label="Stroke weight"
              onChange={(e) => onChangeSize(Number(e.target.value))}
            />

            <label
              className="popover-toggle"
              style={{ padding: "2px 4px" }}
              title="Hold-to-snap straight underlines is ON by default. Check for raw freehand only."
            >
              <span>Disable Pencil Hold-to-Snap</span>
              <input
                type="checkbox"
                checked={freehandPen}
                onChange={onToggleFreehandPen}
              />
            </label>
          </div>
        )}
      </div>

      {/* Dedicated Highlighter tool with independent thickness & snap popover */}
      <div
        className="pencil-tool-anchor"
        onMouseEnter={handleHighlighterMouseEnter}
        onMouseLeave={handleHighlighterMouseLeave}
      >
        <button
          type="button"
          className={`tool-btn ${activeTool === "highlighter" ? "tool-btn--active" : ""}`}
          title={`${freehandHighlighter ? "Freehand Highlighter" : "Line-Aware Highlighter"} (H) — Tap again, hover, right-click, or hold for thickness & snap`}
          aria-pressed={activeTool === "highlighter"}
          aria-haspopup="menu"
          aria-expanded={openMenu === "highlighter"}
          onClick={() => {
            if (longPressOpenedRef.current) {
              longPressOpenedRef.current = false;
              return;
            }
            if (activeTool === "highlighter") {
              setOpenMenu((curr) => (curr === "highlighter" ? "none" : "highlighter"));
            } else {
              onSelectTool("highlighter");
            }
          }}
          onPointerDown={handleHighlighterPointerDown}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenMenu((curr) => (curr === "highlighter" ? "none" : "highlighter"));
          }}
        >
          <Highlighter size={17} />
          <span className="tool-mode-corner-dot" />
        </button>

        {openMenu === "highlighter" && (
          <div
            className="ink-popover pencil-mode-popover"
            role="menu"
            aria-label="Highlighter settings"
            onMouseEnter={clearHoverTimers}
            onMouseLeave={handleHighlighterMouseLeave}
          >
            <div className="popover-section-label">Highlighter</div>

            <div className="popover-row" style={{ marginTop: 2, padding: "2px 4px 0" }}>
              <span>Highlighter Thickness</span>
              <strong>{Math.round(effectiveHighlighterSize)} px</strong>
            </div>
            <input
              type="range"
              min={12}
              max={34}
              step={1}
              value={effectiveHighlighterSize}
              className="popover-slider"
              aria-label="Highlighter thickness"
              onChange={(e) => handleHighlighterSizeChange(Number(e.target.value))}
            />

            <label
              className="popover-toggle"
              style={{ padding: "2px 4px" }}
              title="Line-aware word snapping is ON by default. Check to draw freehand highlighter instead."
            >
              <span>Freehand Highlighter (no snap)</span>
              <input
                type="checkbox"
                checked={freehandHighlighter}
                onChange={onToggleFreehandHighlighter}
              />
            </label>
          </div>
        )}
      </div>

      <button
        type="button"
        className={`tool-btn ${activeTool === "arrow" ? "tool-btn--active" : ""}`}
        title="Pointer Arrow (A)"
        aria-pressed={activeTool === "arrow"}
        onClick={() => selectToolAndClose("arrow")}
      >
        <ArrowUpRight size={18} />
      </button>

      <button
        type="button"
        className={`tool-btn ${activeTool === "sticky" ? "tool-btn--active" : ""}`}
        title="Sticky Note (S) — standalone or linked with arrows"
        aria-pressed={activeTool === "sticky"}
        onClick={() => selectToolAndClose("sticky")}
      >
        <StickyNote size={17} />
      </button>

      {/* Global Text Box / Pen-to-Text (Keyboard icon) */}
      <button
        type="button"
        className={`tool-btn ${activeTool === "textbox" ? "tool-btn--active" : ""}`}
        title="Text Box & Pen-to-Text (T) — tap anywhere on the page or margin to write with handwriting-to-text or type"
        aria-pressed={activeTool === "textbox"}
        onClick={() => selectToolAndClose("textbox")}
      >
        <Keyboard size={17} />
      </button>

      {/* Unified Global Eraser (Whole Stroke vs Partial Eraser — works on canvas AND sticky notes!) */}
      <div
        className="pencil-tool-anchor"
        onMouseEnter={handleEraserMouseEnter}
        onMouseLeave={handleEraserMouseLeave}
      >
        <button
          type="button"
          className={`tool-btn ${activeTool === "eraser" ? "tool-btn--active" : ""}`}
          title={`${eraserMode === "stroke" ? "Stroke Eraser" : "Partial Eraser"} (E) — works on pages & sticky notes · Tap again, hover, right-click, or hold to switch mode`}
          aria-pressed={activeTool === "eraser"}
          aria-haspopup="menu"
          aria-expanded={openMenu === "eraser"}
          onClick={() => {
            if (longPressOpenedRef.current) {
              longPressOpenedRef.current = false;
              return;
            }
            if (activeTool === "eraser") {
              setOpenMenu((curr) => (curr === "eraser" ? "none" : "eraser"));
            } else {
              onSelectTool("eraser");
            }
          }}
          onPointerDown={handleEraserPointerDown}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenMenu((curr) => (curr === "eraser" ? "none" : "eraser"));
          }}
        >
          <Eraser size={17} />
          <span className="tool-mode-corner-dot" />
        </button>

        {openMenu === "eraser" && (
          <div
            className="ink-popover pencil-mode-popover"
            role="menu"
            aria-label="Eraser mode"
            onMouseEnter={clearHoverTimers}
            onMouseLeave={handleEraserMouseLeave}
          >
            <div className="popover-section-label">Eraser Mode</div>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={eraserMode === "stroke"}
              className={`more-tool-item ${eraserMode === "stroke" ? "more-tool-item--active" : ""}`}
              onClick={() => {
                onChangeEraserMode("stroke");
                onSelectTool("eraser");
                setOpenMenu("none");
              }}
            >
              <span className="more-tool-icon">
                <Eraser size={16} />
              </span>
              <span className="more-tool-text">
                <span className="more-tool-name">Whole Stroke</span>
                <span className="more-tool-desc">Erases the entire continuous drawing (default)</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={eraserMode === "partial"}
              className={`more-tool-item ${eraserMode === "partial" ? "more-tool-item--active" : ""}`}
              onClick={() => {
                onChangeEraserMode("partial");
                onSelectTool("eraser");
                setOpenMenu("none");
              }}
            >
              <span className="more-tool-icon">
                <Scissors size={16} />
              </span>
              <span className="more-tool-text">
                <span className="more-tool-name">Partial Eraser</span>
                <span className="more-tool-desc">Erases only touched parts like a real eraser</span>
              </span>
            </button>

            <div className="popover-row" style={{ marginTop: 4, padding: "2px 4px 0" }}>
              <span>Eraser Tip Size</span>
              <strong>{Math.round(eraserSize)} px</strong>
            </div>
            <input
              type="range"
              min={8}
              max={36}
              step={2}
              value={eraserSize}
              className="popover-slider"
              aria-label="Eraser tip size"
              onChange={(e) => onChangeEraserSize(Number(e.target.value))}
            />
          </div>
        )}
      </div>

      <div className="tool-divider" />

      {/* 4 static colors + 5th color circle (White / active custom) opening the Color Grid + `+` picker */}
      <div className="swatch-group" role="radiogroup" aria-label="Ink color">
        {quickFour.map((preset) => (
          <button
            key={preset.color}
            type="button"
            className={`swatch-dot ${strokeColor.toLowerCase() === preset.color.toLowerCase() ? "swatch-dot--active" : ""}`}
            style={{ backgroundColor: preset.color }}
            title={preset.label}
            aria-label={preset.label}
            onClick={() => onSelectColor(preset.color)}
          />
        ))}
        <button
          type="button"
          className={`swatch-dot swatch-dot--fifth ${isFifthActive || openMenu === "color" ? "swatch-dot--active" : ""}`}
          style={{ backgroundColor: fifthDotColor }}
          title="White & More Colors (opens color grid + custom picker)"
          aria-label="More colors and custom picker"
          aria-expanded={openMenu === "color"}
          onClick={() => setOpenMenu((m) => (m === "color" ? "none" : "color"))}
        />
      </div>

      <button
        type="button"
        className={`tool-btn ${openMenu === "settings" ? "tool-btn--active" : ""}`}
        title="HP Pen & input settings"
        aria-expanded={openMenu === "settings"}
        onClick={() => setOpenMenu((m) => (m === "settings" ? "none" : "settings"))}
      >
        <SlidersHorizontal size={16} />
      </button>

      <div className="tool-divider" />

      <button
        type="button"
        className="tool-btn"
        title="Undo (Ctrl+Z)"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <Undo2 size={17} />
      </button>

      <button
        type="button"
        className="tool-btn"
        title="Redo (Ctrl+Y)"
        disabled={!canRedo}
        onClick={onRedo}
      >
        <Redo2 size={17} />
      </button>

      {openMenu === "color" && (
        <ColorPickerPopover
          color={strokeColor}
          onChangeColor={onSelectColor}
          gridColors={gridColors}
          customColors={customColors}
          onAddCustomColor={onAddCustomColor}
        />
      )}

      {openMenu === "settings" && (
        <div className="ink-popover" role="dialog" aria-label="HP Pen & Input Settings">
          <div className="popover-row">
            <span>HP Pen Side Button</span>
            <button
              type="button"
              className="chrome-btn"
              style={{ height: 24, padding: "0 8px", border: "1px solid var(--chrome-border)" }}
              onClick={() => onChangeBarrelAction(barrelAction === "pan" ? "erase" : "pan")}
            >
              {barrelAction === "pan" ? "Pan" : "Erase"}
            </button>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--chrome-muted)", lineHeight: 1.35 }}>
            Tail / Eraser button always erases. Hold Space, middle-click, or use Pan (G) to scroll anywhere.
          </div>
        </div>
      )}
    </aside>
  );
};
