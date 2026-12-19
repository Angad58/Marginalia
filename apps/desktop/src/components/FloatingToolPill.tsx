import React, { useRef, useState } from "react";
import {
  ArrowUpRight,
  Eraser,
  Feather,
  GripVertical,
  Hand,
  Highlighter,
  MoreHorizontal,
  PenTool,
  Pencil,
  Redo2,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import {
  HIGHLIGHTER_SWATCHES,
  PEN_SWATCHES_DARK,
  PEN_SWATCHES_LIGHT,
  type ActiveTool,
  type DockEdge,
  type ThemeMode,
} from "../state/studioState";

interface FloatingToolPillProps {
  activeTool: ActiveTool;
  onSelectTool: (tool: ActiveTool) => void;
  strokeColor: string;
  onSelectColor: (color: string) => void;
  strokeSize: number;
  onChangeSize: (size: number) => void;
  /** Default false = Line-Aware Highlight Snap is ON; checking reverses to freehand */
  freehandHighlighter: boolean;
  onToggleFreehandHighlighter: () => void;
  /** Default false = QuickShape Hold-to-Snap is ON; checking reverses to raw freehand */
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
  theme: ThemeMode;
}

const SECONDARY_TOOLS: ActiveTool[] = ["fine-pen", "pencil", "hand"];

export const FloatingToolPill: React.FC<FloatingToolPillProps> = ({
  activeTool,
  onSelectTool,
  strokeColor,
  onSelectColor,
  strokeSize,
  onChangeSize,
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
  theme,
}) => {
  const [openMenu, setOpenMenu] = useState<"none" | "more" | "settings">("none");
  const [draggingPos, setDraggingPos] = useState<{ x: number; y: number } | null>(null);
  const dragPointerId = useRef<number | null>(null);

  const swatches =
    activeTool === "highlighter"
      ? HIGHLIGHTER_SWATCHES
      : theme === "dark"
        ? PEN_SWATCHES_DARK
        : PEN_SWATCHES_LIGHT;

  const isSecondaryActive = SECONDARY_TOOLS.includes(activeTool);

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

  const primaryTools: Array<{ id: ActiveTool; label: string; shortcut: string; icon: React.ReactNode }> = [
    { id: "pen", label: "Pen & Underline", shortcut: "P", icon: <PenTool size={17} /> },
    { id: "highlighter", label: "Line-Aware Highlighter", shortcut: "H", icon: <Highlighter size={17} /> },
    { id: "arrow", label: "Pointer Arrow", shortcut: "A", icon: <ArrowUpRight size={18} /> },
    { id: "eraser", label: "Stroke & Highlight Eraser", shortcut: "E", icon: <Eraser size={17} /> },
  ];

  const moreTools: Array<{
    id: ActiveTool;
    label: string;
    desc: string;
    shortcut: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "fine-pen",
      label: "Fine Nib Pen",
      desc: "Thin precision ink for compact notes",
      shortcut: "N",
      icon: <Feather size={16} />,
    },
    {
      id: "pencil",
      label: "Graphite Pencil",
      desc: "Textured stroke with HP pen tilt shading",
      shortcut: "C",
      icon: <Pencil size={16} />,
    },
    {
      id: "hand",
      label: "Pan Desk",
      desc: "Drag canvas with mouse (or hold Space)",
      shortcut: "V",
      icon: <Hand size={16} />,
    },
  ];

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

      {primaryTools.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`tool-btn ${activeTool === item.id ? "tool-btn--active" : ""}`}
          title={`${item.label} (${item.shortcut})`}
          aria-pressed={activeTool === item.id}
          onClick={() => selectToolAndClose(item.id)}
        >
          {item.icon}
        </button>
      ))}

      {/* Three-dots More Tools popup trigger */}
      <button
        type="button"
        className={`tool-btn ${isSecondaryActive || openMenu === "more" ? "tool-btn--active" : ""}`}
        title="More tools (Fine Pen, Graphite Pencil, Pan)"
        aria-expanded={openMenu === "more"}
        onClick={() => setOpenMenu((m) => (m === "more" ? "none" : "more"))}
      >
        <MoreHorizontal size={17} />
      </button>

      <div className="tool-divider" />

      <div className="swatch-group" role="radiogroup" aria-label="Ink color">
        {swatches.map((swatch) => (
          <button
            key={swatch.color}
            type="button"
            className={`swatch-dot ${strokeColor.toLowerCase() === swatch.color.toLowerCase() ? "swatch-dot--active" : ""}`}
            style={{ backgroundColor: swatch.color }}
            title={swatch.label}
            aria-label={swatch.label}
            onClick={() => onSelectColor(swatch.color)}
          />
        ))}
      </div>

      <button
        type="button"
        className={`tool-btn ${openMenu === "settings" ? "tool-btn--active" : ""}`}
        title="Stroke thickness & snap settings"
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

      {/* Compact More Tools Popup */}
      {openMenu === "more" && (
        <div className="ink-popover more-tools-popover" role="menu" aria-label="More tools">
          <div className="popover-section-label">More Tools</div>
          {moreTools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              role="menuitem"
              className={`more-tool-item ${activeTool === tool.id ? "more-tool-item--active" : ""}`}
              onClick={() => selectToolAndClose(tool.id)}
            >
              <span className="more-tool-icon">{tool.icon}</span>
              <span className="more-tool-text">
                <span className="more-tool-name">{tool.label}</span>
                <span className="more-tool-desc">{tool.desc}</span>
              </span>
              <kbd className="more-tool-kbd">{tool.shortcut}</kbd>
            </button>
          ))}
        </div>
      )}

      {/* Stroke Weight & Snap Settings Popover */}
      {openMenu === "settings" && (
        <div className="ink-popover" role="dialog" aria-label="Ink & HP Pen Settings">
          <div className="popover-row">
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
            onChange={(e) => onChangeSize(Number(e.target.value))}
          />

          <label className="popover-toggle" title="Line-aware word snapping is ON by default. Check to draw freehand highlighter instead.">
            <span>Freehand Highlighter (no snap)</span>
            <input
              type="checkbox"
              checked={freehandHighlighter}
              onChange={onToggleFreehandHighlighter}
            />
          </label>

          <label className="popover-toggle" title="Hold-to-snap straight underlines is ON by default. Check for raw freehand only.">
            <span>Disable Pen Hold-to-Snap</span>
            <input
              type="checkbox"
              checked={freehandPen}
              onChange={onToggleFreehandPen}
            />
          </label>

          <div className="popover-row">
            <span>HP Pen Barrel Button</span>
            <button
              type="button"
              className="chrome-btn"
              style={{ height: 24, padding: "0 8px", border: "1px solid var(--chrome-border)" }}
              onClick={() => onChangeBarrelAction(barrelAction === "erase" ? "pan" : "erase")}
            >
              {barrelAction === "erase" ? "Erase" : "Pan"}
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
