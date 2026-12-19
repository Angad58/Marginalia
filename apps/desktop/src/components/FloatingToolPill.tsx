import React, { useRef, useState } from "react";
import {
  ArrowUpRight,
  Eraser,
  GripVertical,
  Hand,
  Highlighter,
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
  quickShapeEnabled: boolean;
  onToggleQuickShape: () => void;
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

export const FloatingToolPill: React.FC<FloatingToolPillProps> = ({
  activeTool,
  onSelectTool,
  strokeColor,
  onSelectColor,
  strokeSize,
  onChangeSize,
  quickShapeEnabled,
  onToggleQuickShape,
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
  const [showPopover, setShowPopover] = useState(false);
  const [draggingPos, setDraggingPos] = useState<{ x: number; y: number } | null>(null);
  const dragPointerId = useRef<number | null>(null);

  const swatches =
    activeTool === "highlighter"
      ? HIGHLIGHTER_SWATCHES
      : theme === "dark"
        ? PEN_SWATCHES_DARK
        : PEN_SWATCHES_LIGHT;

  const handleGripDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragPointerId.current = e.pointerId;
    setDraggingPos({ x: e.clientX, y: e.clientY });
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

  const toolItems: Array<{ id: ActiveTool; label: string; shortcut: string; icon: React.ReactNode }> = [
    { id: "pen", label: "Fountain Pen", shortcut: "P", icon: <PenTool size={17} /> },
    { id: "pencil", label: "Graphite Pencil", shortcut: "C", icon: <Pencil size={17} /> },
    { id: "highlighter", label: "Chisel Highlighter", shortcut: "H", icon: <Highlighter size={17} /> },
    { id: "arrow", label: "Pointer Arrow", shortcut: "A", icon: <ArrowUpRight size={18} /> },
    { id: "eraser", label: "Stroke Eraser", shortcut: "E", icon: <Eraser size={17} /> },
    { id: "hand", label: "Pan Desk", shortcut: "V", icon: <Hand size={17} /> },
  ];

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

      {toolItems.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`tool-btn ${activeTool === item.id ? "tool-btn--active" : ""}`}
          title={`${item.label} (${item.shortcut})`}
          aria-pressed={activeTool === item.id}
          onClick={() => onSelectTool(item.id)}
        >
          {item.icon}
        </button>
      ))}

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
        className={`tool-btn ${showPopover ? "tool-btn--active" : ""}`}
        title="Stroke thickness & HP Pen settings"
        onClick={() => setShowPopover((prev) => !prev)}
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

      {showPopover && (
        <div className="ink-popover" role="dialog" aria-label="Ink & HP Pen Settings">
          <div className="popover-row">
            <span>Stroke Weight</span>
            <strong>{strokeSize.toFixed(1)} px</strong>
          </div>
          <input
            type="range"
            min={1.4}
            max={9}
            step={0.2}
            value={strokeSize}
            className="popover-slider"
            onChange={(e) => onChangeSize(Number(e.target.value))}
          />

          <label className="popover-toggle">
            <span>QuickShape Hold-to-Snap</span>
            <input
              type="checkbox"
              checked={quickShapeEnabled}
              onChange={onToggleQuickShape}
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
