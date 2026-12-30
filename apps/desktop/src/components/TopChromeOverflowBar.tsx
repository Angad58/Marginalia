import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Check, Settings } from "lucide-react";
import "../styles/overflowBar.css";

export interface OverflowActionItem {
  id: string;
  label: string;
  title?: string;
  /** Higher numeric priority stays inline longer; ties preserve original item order. */
  priority: number;
  /** When true, item always lives inside the Gear settings popover rather than inline. */
  alwaysOverflow?: boolean;
  /** Optional section header when rendered inside the Gear popover (e.g. "Reading & Input"). */
  group?: string;
  /** When true, clicking this toggle inside the popover keeps the menu open for quick adjustments. */
  keepOpenOnClick?: boolean;
  /** Controls whether an active state shows the subtle dot on the Gear trigger button. */
  highlightTriggerDot?: boolean;
  active?: boolean;
  badge?: string | number;
  disabled?: boolean;
  danger?: boolean;
  icon: React.ReactNode;
  onClick: () => void;
  renderCustomInline?: () => React.ReactNode;
}

export interface PartitionableOverflowItem {
  id: string;
  priority: number;
  alwaysOverflow?: boolean;
}

export interface OverflowPartitionResult<
  T extends PartitionableOverflowItem = OverflowActionItem,
> {
  inlineItems: T[];
  overflowItems: T[];
}

export const DEFAULT_OVERFLOW_ITEM_WIDTH_PX = 40;
export const DEFAULT_OVERFLOW_TRIGGER_WIDTH_PX = 34;

function resolveItemWidth(
  item: PartitionableOverflowItem,
  index: number,
  itemWidthsPx: Readonly<Record<string, number>> | readonly number[],
): number {
  const raw = Array.isArray(itemWidthsPx)
    ? itemWidthsPx[index]
    : (itemWidthsPx as Readonly<Record<string, number>>)[item.id];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    return DEFAULT_OVERFLOW_ITEM_WIDTH_PX;
  }
  return raw;
}

/**
 * Pure partitioning helper for `TopChromeOverflowBar`.
 *
 * Keeps the highest-priority items inline on ONE single row without exceeding
 * `availableWidthPx`, and moves overflowing items into `overflowItems` while
 * preserving original relative order in both lists.
 *
 * - If all items fit without an overflow trigger, `overflowItems` is empty and
 *   `overflowTriggerWidthPx` is not reserved.
 * - Otherwise `overflowTriggerWidthPx` (plus inter-item gaps) is reserved so the
 *   `MoreHorizontal` (`…`) button always fits on the same single row.
 */
export function partitionOverflowItems<T extends PartitionableOverflowItem>(
  items: readonly T[],
  availableWidthPx: number,
  itemWidthsPx: Readonly<Record<string, number>> | readonly number[],
  overflowTriggerWidthPx: number,
  gapPx = 0,
): OverflowPartitionResult<T> {
  if (items.length === 0) {
    return { inlineItems: [], overflowItems: [] };
  }

  const safeAvailable = Number.isFinite(availableWidthPx) ? Math.max(0, availableWidthPx) : 0;
  const safeTrigger = Number.isFinite(overflowTriggerWidthPx)
    ? Math.max(0, overflowTriggerWidthPx)
    : DEFAULT_OVERFLOW_TRIGGER_WIDTH_PX;
  const safeGap = Number.isFinite(gapPx) ? Math.max(0, gapPx) : 0;

  const widths = items.map((item, idx) => resolveItemWidth(item, idx, itemWidthsPx));
  const hasAlwaysOverflow = items.some((item) => Boolean(item.alwaysOverflow));

  // Fast path: check if every candidate inline item fits without needing overflow
  if (!hasAlwaysOverflow) {
    let totalAllWidth = 0;
    for (let i = 0; i < widths.length; i += 1) {
      totalAllWidth += widths[i]!;
    }
    if (widths.length > 1) {
      totalAllWidth += (widths.length - 1) * safeGap;
    }

    if (totalAllWidth <= safeAvailable) {
      return {
        inlineItems: [...items],
        overflowItems: [],
      };
    }
  }

  // Trigger button is required (either alwaysOverflow items exist or inline candidates overflow):
  // rank non-alwaysOverflow items by priority DESC (ties keep earlier items first)
  const rankedIndices = items
    .map((_, index) => index)
    .filter((index) => !items[index]!.alwaysOverflow);
  rankedIndices.sort((a, b) => {
    const priorityDiff = items[b]!.priority - items[a]!.priority;
    if (priorityDiff !== 0) return priorityDiff;
    return a - b;
  });

  const inlineIndexSet = new Set<number>();
  let usedWidth = safeTrigger;

  for (const index of rankedIndices) {
    const itemWidth = widths[index]!;
    // Each inline item adds its own width plus one gap (either to the next item or to the trigger)
    const nextWidth = usedWidth + itemWidth + safeGap;
    if (nextWidth <= safeAvailable) {
      inlineIndexSet.add(index);
      usedWidth = nextWidth;
    }
  }

  const inlineItems: T[] = [];
  const overflowItems: T[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (inlineIndexSet.has(i)) {
      inlineItems.push(item);
    } else {
      overflowItems.push(item);
    }
  }

  return { inlineItems, overflowItems };
}

export interface TopChromeOverflowBarProps {
  items: readonly OverflowActionItem[];
  /** Optional leading content pinned before inline actions (e.g. Pen Active pill). */
  leading?: React.ReactNode;
  /** Optional trailing content pinned after the overflow trigger. */
  trailing?: React.ReactNode;
  /** Optional additional class name on the bar container. */
  className?: string;
  /** Accessible label for the toolbar container. */
  ariaLabel?: string;
  /** Accessible label for the overflow popover menu. */
  overflowMenuLabel?: string;
  /** Gap in px between inline toolbar slots (matches `.mg-overflow-bar` CSS gap). */
  gapPx?: number;
  /** Optional explicit max width budget in px for constrained layouts. */
  maxWidthPx?: number;
}

function estimateFallbackWidth(item: OverflowActionItem): number {
  if (item.renderCustomInline) return 88;
  const labelChars = item.label ? item.label.length : 0;
  const badgeBonus = item.badge !== undefined && item.badge !== "" ? 24 : 0;
  return Math.max(34, 34 + labelChars * 7 + badgeBonus);
}

function measureAvailableBarBudget(
  barEl: HTMLElement,
  leadingEl: HTMLElement | null,
  trailingEl: HTMLElement | null,
  gapPx: number,
  maxWidthPx?: number,
): number {
  const barStyle = window.getComputedStyle(barEl);
  const padX =
    (parseFloat(barStyle.paddingLeft) || 0) +
    (parseFloat(barStyle.paddingRight) || 0) +
    (parseFloat(barStyle.borderLeftWidth) || 0) +
    (parseFloat(barStyle.borderRightWidth) || 0);

  let outerBudget: number;
  if (typeof maxWidthPx === "number" && Number.isFinite(maxWidthPx)) {
    outerBudget = Math.max(0, maxWidthPx);
  } else {
    const parent = barEl.parentElement;
    // Only honor pixel max-width values; `parseFloat("100%")` would erroneously clamp to 100px!
    const rawMaxWidth = barStyle.maxWidth?.trim() ?? "";
    const cssMaxWidth = rawMaxWidth.endsWith("px") ? parseFloat(rawMaxWidth) : NaN;
    const maxCap = Number.isFinite(cssMaxWidth) && cssMaxWidth > 0 ? cssMaxWidth : Infinity;

    if (parent) {
      const parentStyle = window.getComputedStyle(parent);
      const parentPadX =
        (parseFloat(parentStyle.paddingLeft) || 0) +
        (parseFloat(parentStyle.paddingRight) || 0);
      const parentGap = parseFloat(parentStyle.columnGap) || parseFloat(parentStyle.gap) || 0;
      let siblingTotalWidth = 0;
      let visibleSiblingCount = 0;

      for (const child of Array.from(parent.children)) {
        if (child === barEl || !(child instanceof HTMLElement)) continue;
        const childStyle = window.getComputedStyle(child);
        if (
          childStyle.display === "none" ||
          childStyle.position === "absolute" ||
          childStyle.position === "fixed"
        ) {
          continue;
        }
        siblingTotalWidth += child.getBoundingClientRect().width;
        visibleSiblingCount += 1;
      }

      const parentInnerWidth = Math.max(0, parent.clientWidth - parentPadX);
      const siblingGaps = visibleSiblingCount * parentGap;
      outerBudget = Math.min(maxCap, Math.max(0, parentInnerWidth - siblingTotalWidth - siblingGaps));
    } else {
      outerBudget = Math.min(maxCap, barEl.getBoundingClientRect().width);
    }
  }

  let reserved = padX;
  if (leadingEl) {
    const lw = leadingEl.getBoundingClientRect().width;
    if (lw > 0) reserved += lw + gapPx;
  }
  if (trailingEl) {
    const tw = trailingEl.getBoundingClientRect().width;
    if (tw > 0) reserved += tw + gapPx;
  }

  return Math.max(0, Math.floor(outerBudget - reserved));
}

export const TopChromeOverflowBar: React.FC<TopChromeOverflowBarProps> = ({
  items,
  leading,
  trailing,
  className = "",
  ariaLabel = "Document controls",
  overflowMenuLabel = "Settings & more",
  gapPx = 6,
  maxWidthPx,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const leadingRef = useRef<HTMLDivElement | null>(null);
  const trailingRef = useRef<HTMLDivElement | null>(null);
  const triggerWrapRef = useRef<HTMLDivElement | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);

  const measuredWidthsRef = useRef<Record<string, number>>({});
  const [availableWidthPx, setAvailableWidthPx] = useState<number>(Infinity);
  const [triggerWidthPx, setTriggerWidthPx] = useState<number>(DEFAULT_OVERFLOW_TRIGGER_WIDTH_PX);
  const [widthVersion, setWidthVersion] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  const recomputeLayout = useCallback(() => {
    const barEl = barRef.current;
    if (!barEl) return;

    // Cache measured widths of all currently rendered inline slots
    let widthsChanged = false;
    const slotNodes = barEl.querySelectorAll<HTMLElement>("[data-overflow-item-id]");
    slotNodes.forEach((node) => {
      const id = node.dataset.overflowItemId;
      if (!id) return;
      const w = Math.ceil(node.getBoundingClientRect().width);
      if (w > 0 && measuredWidthsRef.current[id] !== w) {
        measuredWidthsRef.current[id] = w;
        widthsChanged = true;
      }
    });

    if (triggerBtnRef.current) {
      const tw = Math.ceil(triggerBtnRef.current.getBoundingClientRect().width);
      if (tw > 0) {
        setTriggerWidthPx((prev) => (prev === tw ? prev : tw));
      }
    }

    const nextBudget = measureAvailableBarBudget(
      barEl,
      leadingRef.current,
      trailingRef.current,
      gapPx,
      maxWidthPx,
    );
    setAvailableWidthPx((prev) => (prev === nextBudget ? prev : nextBudget));
    if (widthsChanged) {
      setWidthVersion((v) => v + 1);
    }
  }, [gapPx, maxWidthPx]);

  const hasLeading = Boolean(leading);
  const hasTrailing = Boolean(trailing);

  // Single ResizeObserver on the bar container (+ parent so expanding viewports restore items)
  // plus a window resize listener fallback.
  useLayoutEffect(() => {
    recomputeLayout();
    const barEl = barRef.current;
    if (!barEl) return;

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        recomputeLayout();
      });
      observer.observe(barEl);
      if (barEl.parentElement) {
        observer.observe(barEl.parentElement);
      }
      if (leadingRef.current) {
        observer.observe(leadingRef.current);
      }
      if (trailingRef.current) {
        observer.observe(trailingRef.current);
      }
    }

    const onWindowResize = () => {
      recomputeLayout();
    };
    window.addEventListener("resize", onWindowResize);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onWindowResize);
    };
  }, [recomputeLayout, items.length, hasLeading, hasTrailing]);

  const effectiveWidths = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of items) {
      map[item.id] = measuredWidthsRef.current[item.id] ?? estimateFallbackWidth(item);
    }
    return map;
    // widthVersion triggers recalculation whenever cached DOM slot widths update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, widthVersion]);

  const { inlineItems, overflowItems } = useMemo(
    () =>
      partitionOverflowItems(
        items,
        availableWidthPx,
        effectiveWidths,
        triggerWidthPx,
        gapPx,
      ),
    [availableWidthPx, effectiveWidths, gapPx, items, triggerWidthPx],
  );

  // Close popover automatically if all items fit inline again
  useEffect(() => {
    if (overflowItems.length === 0 && menuOpen) {
      setMenuOpen(false);
    }
  }, [menuOpen, overflowItems.length]);

  // Close popover on outside pointerdown or Escape key
  useEffect(() => {
    if (!menuOpen) return;

    const onPointerDown = (event: PointerEvent) => {
      if (
        triggerWrapRef.current &&
        !triggerWrapRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const hasActiveOverflowItem = useMemo(
    () =>
      overflowItems.some((item) =>
        item.highlightTriggerDot !== undefined
          ? Boolean(item.highlightTriggerDot)
          : !item.alwaysOverflow && Boolean(item.active),
      ),
    [overflowItems],
  );

  // Organize overflow popover into clean groups:
  // 1) Dynamically spilled primary actions first (when narrow/portrait)
  // 2) Always-overflow settings grouped by their `group` heading
  const groupedOverflowSections = useMemo(() => {
    const spilled = overflowItems.filter((item) => !item.alwaysOverflow);
    const pinned = overflowItems.filter((item) => Boolean(item.alwaysOverflow));
    const sections: Array<{ label: string | null; items: OverflowActionItem[] }> = [];

    if (spilled.length > 0) {
      sections.push({
        label: pinned.length > 0 ? "Quick Actions" : null,
        items: spilled,
      });
    }

    const pinnedGroupOrder: string[] = [];
    const pinnedByGroup = new Map<string, OverflowActionItem[]>();
    for (const item of pinned) {
      const key = item.group ?? "";
      if (!pinnedByGroup.has(key)) {
        pinnedGroupOrder.push(key);
        pinnedByGroup.set(key, []);
      }
      pinnedByGroup.get(key)!.push(item);
    }

    for (const key of pinnedGroupOrder) {
      const groupItems = pinnedByGroup.get(key)!;
      sections.push({
        label: key || (sections.length > 0 ? "Settings" : null),
        items: groupItems,
      });
    }

    return sections;
  }, [overflowItems]);

  return (
    <div
      ref={barRef}
      className={`mg-overflow-bar ${className}`.trim()}
      role="toolbar"
      aria-label={ariaLabel}
    >
      {leading && (
        <div ref={leadingRef} className="mg-overflow-leading">
          {leading}
        </div>
      )}

      <div className="mg-overflow-inline" style={{ gap: `${gapPx}px` }}>
        {inlineItems.map((item) => {
          const hasBadge = item.badge !== undefined && item.badge !== "";
          return (
            <div
              key={item.id}
              className="mg-overflow-slot"
              data-overflow-item-id={item.id}
            >
              {item.renderCustomInline ? (
                item.renderCustomInline()
              ) : (
                <button
                  type="button"
                  className={[
                    "mg-overflow-btn",
                    item.active ? "mg-overflow-btn--active" : "",
                    item.danger ? "mg-overflow-btn--danger" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  title={item.title ?? item.label}
                  aria-label={item.label}
                  aria-pressed={item.active}
                  disabled={item.disabled}
                  onClick={item.onClick}
                >
                  <span className="mg-overflow-btn-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="mg-overflow-btn-label">{item.label}</span>
                  {hasBadge && <span className="mg-overflow-badge">{item.badge}</span>}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {overflowItems.length > 0 && (
        <div ref={triggerWrapRef} className="mg-overflow-trigger-wrap">
          <button
            ref={triggerBtnRef}
            type="button"
            className={[
              "mg-overflow-btn",
              "mg-overflow-trigger",
              menuOpen ? "mg-overflow-btn--active" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            title={overflowMenuLabel}
            aria-label={overflowMenuLabel}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            <Settings size={15} aria-hidden="true" />
            {hasActiveOverflowItem && !menuOpen && (
              <span className="mg-overflow-trigger-dot" aria-hidden="true" />
            )}
          </button>

          {menuOpen && (
            <div
              className="mg-overflow-popover"
              role="menu"
              aria-label={overflowMenuLabel}
            >
              {groupedOverflowSections.map((section, sectionIdx) => (
                <React.Fragment key={section.label ?? `section-${sectionIdx}`}>
                  {sectionIdx > 0 && <div className="mg-overflow-divider" role="separator" />}
                  {section.label && (
                    <div className="mg-overflow-group-label" role="presentation">
                      {section.label}
                    </div>
                  )}
                  {section.items.map((item) => {
                    const hasBadge = item.badge !== undefined && item.badge !== "";
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role={item.active !== undefined ? "menuitemcheckbox" : "menuitem"}
                        aria-checked={item.active !== undefined ? item.active : undefined}
                        className={[
                          "mg-overflow-menu-item",
                          item.active ? "mg-overflow-menu-item--active" : "",
                          item.danger ? "mg-overflow-menu-item--danger" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        title={item.title ?? item.label}
                        disabled={item.disabled}
                        onClick={() => {
                          if (item.disabled) return;
                          item.onClick();
                          if (!item.keepOpenOnClick) {
                            setMenuOpen(false);
                          }
                        }}
                      >
                        <span className="mg-overflow-menu-icon" aria-hidden="true">
                          {item.icon}
                        </span>
                        <span className="mg-overflow-menu-label">{item.label}</span>
                        {(hasBadge || item.active) && (
                          <span className="mg-overflow-menu-meta">
                            {hasBadge && (
                              <span className="mg-overflow-badge">{item.badge}</span>
                            )}
                            {item.active && (
                              <Check
                                size={14}
                                className="mg-overflow-menu-check"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
          )}
        </div>
      )}

      {trailing && (
        <div ref={trailingRef} className="mg-overflow-trailing">
          {trailing}
        </div>
      )}
    </div>
  );
};
