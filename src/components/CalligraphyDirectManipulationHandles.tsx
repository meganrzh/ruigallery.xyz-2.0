import React, { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { CALLIGRAPHY_ARTWORK_BOUNDS } from '../config/homepageCalligraphy';
import {
  CalligraphyBreakpointKey,
  clampRotation,
  clampWidthPx,
  cssLengthToPx,
  EditableBreakpointPlacement,
  formatCssLength,
  HorizontalUnit,
  parseCssLength,
  roundTo,
} from '../utils/calligraphyCompositionUtils';

export interface CalligraphyDirectManipulationHandlesProps {
  layoutVars: React.CSSProperties;
  containerRef: React.RefObject<HTMLDivElement | null>;
  markRef: React.RefObject<HTMLDivElement | null>;
  activeBreakpoint: CalligraphyBreakpointKey;
  placement: EditableBreakpointPlacement;
  hideGuides: boolean;
  onChangePlacement: (next: EditableBreakpointPlacement, commitHistory: boolean) => void;
  onMetricsChange?: (metrics: {
    viewportWidth: number;
    containerWidth: number;
    hasHorizontalOverflow: boolean;
  }) => void;
  onNudgeKey?: (dx: number, dy: number, dRot: number) => void;
  onUndoRedoKey?: (direction: 'undo' | 'redo') => void;
  onToggleGuidesKey?: () => void;
}

type CornerId = 'nw' | 'ne' | 'sw' | 'se';

type DragInteraction =
  | {
      mode: 'move';
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startRightPx: number;
      startTopPx: number;
      rightUnit: HorizontalUnit;
      containerWidth: number;
      basePlacement: EditableBreakpointPlacement;
      moved: boolean;
    }
  | {
      mode: 'resize';
      corner: CornerId;
      pointerId: number;
      sx: -1 | 1;
      sy: -1 | 1;
      anchorX: number;
      anchorY: number;
      cos: number;
      sin: number;
      containerLeft: number;
      containerTop: number;
      containerWidth: number;
      rightUnit: HorizontalUnit;
      basePlacement: EditableBreakpointPlacement;
      moved: boolean;
    }
  | {
      mode: 'rotate';
      pointerId: number;
      centerClientX: number;
      centerClientY: number;
      startAngleRad: number;
      startRotationDeg: number;
      basePlacement: EditableBreakpointPlacement;
      moved: boolean;
    };

const CORNER_SPECS: Array<{
  id: CornerId;
  sx: -1 | 1;
  sy: -1 | 1;
  posClass: string;
  cursor: string;
  label: string;
}> = [
  { id: 'nw', sx: -1, sy: -1, posClass: '-top-1.5 -left-1.5', cursor: 'nwse-resize', label: 'Resize top-left corner' },
  { id: 'ne', sx: 1, sy: -1, posClass: '-top-1.5 -right-1.5', cursor: 'nesw-resize', label: 'Resize top-right corner' },
  { id: 'sw', sx: -1, sy: 1, posClass: '-bottom-1.5 -left-1.5', cursor: 'nesw-resize', label: 'Resize bottom-left corner' },
  { id: 'se', sx: 1, sy: 1, posClass: '-bottom-1.5 -right-1.5', cursor: 'nwse-resize', label: 'Resize bottom-right corner' },
];

const ASPECT_RATIO = CALLIGRAPHY_ARTWORK_BOUNDS.aspectRatio;

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export const CalligraphyDirectManipulationHandles: React.FC<
  CalligraphyDirectManipulationHandlesProps
> = ({
  layoutVars,
  containerRef,
  markRef,
  activeBreakpoint,
  placement,
  hideGuides,
  onChangePlacement,
  onMetricsChange,
  onNudgeKey,
  onUndoRedoKey,
  onToggleGuidesKey,
}) => {
  const dragRef = useRef<DragInteraction | null>(null);
  const latestPlacementRef = useRef<EditableBreakpointPlacement>(placement);
  latestPlacementRef.current = placement;

  const [activeMode, setActiveMode] = useState<'idle' | 'move' | 'resize' | 'rotate'>('idle');

  // Report live container width and horizontal overflow status whenever viewport or placement changes
  useEffect(() => {
    if (!onMetricsChange) return;
    const report = () => {
      const containerEl = containerRef.current;
      const containerWidth = containerEl
        ? containerEl.clientWidth || containerEl.getBoundingClientRect().width
        : window.innerWidth;
      const viewportWidth = window.innerWidth;
      const hasHorizontalOverflow = document.documentElement.scrollWidth > viewportWidth + 1;
      onMetricsChange({
        viewportWidth: Math.round(viewportWidth),
        containerWidth: Math.round(containerWidth),
        hasHorizontalOverflow,
      });
    };

    report();
    const ro =
      typeof ResizeObserver !== 'undefined' && containerRef.current
        ? new ResizeObserver(report)
        : null;
    if (ro && containerRef.current) {
      ro.observe(containerRef.current);
    }
    window.addEventListener('resize', report);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', report);
    };
  }, [containerRef, onMetricsChange, placement.width, placement.right, placement.top, placement.rotationDeg]);

  // Keyboard nudging & shortcuts (Arrow keys, Shift+Arrow, [ / ], G, Undo/Redo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingElement(e.target)) return;

      const isMod = e.metaKey || e.ctrlKey;
      if (isMod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        onUndoRedoKey?.(e.shiftKey ? 'redo' : 'undo');
        return;
      }
      if (isMod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        onUndoRedoKey?.('redo');
        return;
      }
      if (!isMod && !e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        onToggleGuidesKey?.();
        return;
      }

      const step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onNudgeKey?.(-step, 0, 0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onNudgeKey?.(step, 0, 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        onNudgeKey?.(0, -step, 0);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onNudgeKey?.(0, step, 0);
      } else if (e.key === '[') {
        e.preventDefault();
        onNudgeKey?.(0, 0, e.shiftKey ? -5 : -0.5);
      } else if (e.key === ']') {
        e.preventDefault();
        onNudgeKey?.(0, 0, e.shiftKey ? 5 : 0.5);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onNudgeKey, onToggleGuidesKey, onUndoRedoKey]);

  // Global pointermove / pointerup listeners during active drag
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      e.preventDefault();

      if (drag.mode === 'move') {
        const dx = e.clientX - drag.startClientX;
        const dy = e.clientY - drag.startClientY;
        const nextRightPx = drag.startRightPx - dx;
        const nextTopPx = drag.startTopPx + dy;

        const nextRight =
          drag.rightUnit === '%'
            ? formatCssLength((nextRightPx / Math.max(1, drag.containerWidth)) * 100, '%')
            : formatCssLength(nextRightPx, 'px');
        const nextTop = formatCssLength(nextTopPx, 'px');

        drag.moved = true;
        const next: EditableBreakpointPlacement = {
          ...drag.basePlacement,
          right: nextRight,
          top: nextTop,
        };
        latestPlacementRef.current = next;
        onChangePlacement(next, false);
        return;
      }

      if (drag.mode === 'resize') {
        const px = e.clientX - drag.containerLeft;
        const py = e.clientY - drag.containerTop;
        const vx = px - drag.anchorX;
        const vy = py - drag.anchorY;

        // Project pointer vector onto rotated artwork local axes u=(cos,sin), v=(-sin,cos)
        const projX = drag.sx * (vx * drag.cos + vy * drag.sin);
        const projY = drag.sy * (-vx * drag.sin + vy * drag.cos);

        // Aspect-ratio locked diagonal projection so height = width / ASPECT_RATIO
        const k = 1 / ASPECT_RATIO;
        const rawW = (projX + k * projY) / (1 + k * k);
        const nextW = clampWidthPx(rawW);
        const nextH = nextW / ASPECT_RATIO;

        // Keep opposite corner mathematically anchored at (anchorX, anchorY)
        const newCx =
          drag.anchorX + drag.sx * (nextW / 2) * drag.cos - drag.sy * (nextH / 2) * drag.sin;
        const newCy =
          drag.anchorY + drag.sx * (nextW / 2) * drag.sin + drag.sy * (nextH / 2) * drag.cos;

        const nextRightPx = drag.containerWidth - (newCx + nextW / 2);
        const nextTopPx = newCy - nextH / 2;

        const nextRight =
          drag.rightUnit === '%'
            ? formatCssLength((nextRightPx / Math.max(1, drag.containerWidth)) * 100, '%')
            : formatCssLength(nextRightPx, 'px');

        drag.moved = true;
        const next: EditableBreakpointPlacement = {
          ...drag.basePlacement,
          width: `${nextW}px`,
          right: nextRight,
          top: formatCssLength(nextTopPx, 'px'),
        };
        latestPlacementRef.current = next;
        onChangePlacement(next, false);
        return;
      }

      if (drag.mode === 'rotate') {
        const angleRad = Math.atan2(e.clientY - drag.centerClientY, e.clientX - drag.centerClientX);
        const deltaDeg = ((angleRad - drag.startAngleRad) * 180) / Math.PI;
        const rawDeg = drag.startRotationDeg + deltaDeg;
        const snapped = e.shiftKey ? Math.round(rawDeg / 5) * 5 : Math.round(rawDeg * 2) / 2;
        const nextRot = clampRotation(snapped);

        drag.moved = true;
        const next: EditableBreakpointPlacement = {
          ...drag.basePlacement,
          rotationDeg: nextRot,
        };
        latestPlacementRef.current = next;
        onChangePlacement(next, false);
      }
    };

    const finishDrag = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const didMove = drag.moved;
      dragRef.current = null;
      setActiveMode('idle');
      if (didMove) {
        onChangePlacement(latestPlacementRef.current, true);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [onChangePlacement]);

  if (hideGuides) {
    return null;
  }

  const getContainerMetrics = () => {
    const containerEl = containerRef.current;
    const rect = containerEl?.getBoundingClientRect();
    const containerWidth = containerEl
      ? containerEl.clientWidth || rect?.width || window.innerWidth
      : window.innerWidth;
    return {
      containerWidth,
      containerLeft: rect?.left ?? 0,
      containerTop: rect?.top ?? 0,
    };
  };

  const handleBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }

    const { containerWidth } = getContainerMetrics();
    const rightParsed = parseCssLength(placement.right);
    const startRightPx = cssLengthToPx(placement.right, containerWidth);
    const startTopPx = cssLengthToPx(placement.top, containerWidth);

    dragRef.current = {
      mode: 'move',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRightPx,
      startTopPx,
      rightUnit: rightParsed.unit,
      containerWidth,
      basePlacement: { ...placement },
      moved: false,
    };
    setActiveMode('move');
  };

  const handleCornerPointerDown = (
    corner: CornerId,
    sx: -1 | 1,
    sy: -1 | 1,
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }

    const { containerWidth, containerLeft, containerTop } = getContainerMetrics();
    const rightParsed = parseCssLength(placement.right);
    const startW = cssLengthToPx(placement.width, containerWidth);
    const startH = startW / ASPECT_RATIO;
    const startRightPx = cssLengthToPx(placement.right, containerWidth);
    const startTopPx = cssLengthToPx(placement.top, containerWidth);

    const cx = containerWidth - startRightPx - startW / 2;
    const cy = startTopPx + startH / 2;
    const rad = (placement.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    // Opposite corner (-sx, -sy) stays pinned
    const anchorX = cx - sx * (startW / 2) * cos + sy * (startH / 2) * sin;
    const anchorY = cy - sx * (startW / 2) * sin - sy * (startH / 2) * cos;

    dragRef.current = {
      mode: 'resize',
      corner,
      pointerId: e.pointerId,
      sx,
      sy,
      anchorX,
      anchorY,
      cos,
      sin,
      containerLeft,
      containerTop,
      containerWidth,
      rightUnit: rightParsed.unit,
      basePlacement: { ...placement },
      moved: false,
    };
    setActiveMode('resize');
  };

  const handleRotatePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }

    const targetEl = markRef.current ?? (e.currentTarget.offsetParent as HTMLElement | null);
    const rect = targetEl?.getBoundingClientRect();
    const centerClientX = rect ? rect.left + rect.width / 2 : e.clientX;
    const centerClientY = rect ? rect.top + rect.height / 2 : e.clientY + 120;
    const startAngleRad = Math.atan2(e.clientY - centerClientY, e.clientX - centerClientX);

    dragRef.current = {
      mode: 'rotate',
      pointerId: e.pointerId,
      centerClientX,
      centerClientY,
      startAngleRad,
      startRotationDeg: placement.rotationDeg,
      basePlacement: { ...placement },
      moved: false,
    };
    setActiveMode('rotate');
  };

  const widthNum = Math.round(parseCssLength(placement.width).value);
  const heightNum = Math.round(widthNum / ASPECT_RATIO);

  return (
    <div
      id="calligraphy-composition-handles"
      data-breakpoint={activeBreakpoint}
      data-interaction-mode={activeMode}
      className="rui-calligraphy-mark-box pointer-events-auto select-none touch-none"
      style={{
        ...layoutVars,
        aspectRatio: String(ASPECT_RATIO),
        zIndex: 35,
      }}
    >
      {/* Draggable Artwork Bounding Box */}
      <div
        role="application"
        aria-label="Drag calligraphy artwork to reposition"
        onPointerDown={handleBodyPointerDown}
        className={`relative w-full h-full border border-dashed transition-colors ${
          activeMode !== 'idle'
            ? 'border-[#9E2A2B] bg-[#9E2A2B]/[0.04]'
            : 'border-[#9E2A2B]/75 hover:border-[#9E2A2B] hover:bg-[#9E2A2B]/[0.02]'
        } ${activeMode === 'move' ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        {/* Subtle center registration crosshair */}
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 opacity-60"
          aria-hidden="true"
        >
          <span className="absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 bg-[#9E2A2B]" />
          <span className="absolute top-1/2 left-0 right-0 h-px -translate-y-1/2 bg-[#9E2A2B]" />
        </div>

        {/* Top Rotation Stem & Draggable Rotation Handle */}
        <div className="absolute left-1/2 -top-8 -translate-x-1/2 flex flex-col items-center pointer-events-none">
          <button
            type="button"
            data-handle="rotate"
            aria-label="Drag to rotate calligraphy artwork"
            title="Drag to rotate (Hold Shift for 5° snap)"
            onPointerDown={handleRotatePointerDown}
            className={`pointer-events-auto w-6 h-6 rounded-full flex items-center justify-center border shadow-xs transition-transform cursor-grab active:cursor-grabbing ${
              activeMode === 'rotate'
                ? 'bg-[#9E2A2B] text-[#FBFBFA] border-[#801C1D] scale-110'
                : 'bg-[#FBFBFA] text-[#9E2A2B] border-[#9E2A2B] hover:bg-[#9E2A2B] hover:text-[#FBFBFA]'
            }`}
          >
            <RotateCw className="w-3 h-3" />
          </button>
          <div className="w-px h-2 bg-[#9E2A2B]/80" />
        </div>

        {/* 4 Proportional Corner Resize Handles */}
        {CORNER_SPECS.map((corner) => (
          <button
            key={corner.id}
            type="button"
            data-handle={`resize-${corner.id}`}
            aria-label={corner.label}
            title="Drag corner to resize proportionally"
            onPointerDown={(e) => handleCornerPointerDown(corner.id, corner.sx, corner.sy, e)}
            style={{ cursor: corner.cursor }}
            className={`absolute ${corner.posClass} w-3 h-3 bg-[#FBFBFA] border-[1.5px] border-[#9E2A2B] shadow-xs hover:bg-[#9E2A2B] transition-colors`}
          />
        ))}

        {/* Compact Live Coordinate Readout Chip */}
        <div
          className={`pointer-events-none absolute -bottom-7 px-2 py-0.5 bg-[#141413]/90 text-[#FBFBFA] font-mono-archival text-[10px] tracking-[0.04em] whitespace-nowrap shadow-xs ${
            widthNum < 240 ? 'right-0' : 'left-1/2'
          }`}
          style={{
            transform:
              widthNum < 240
                ? `rotate(${-placement.rotationDeg}deg)`
                : `translateX(-50%) rotate(${-placement.rotationDeg}deg)`,
          }}
        >
          {widthNum}×{heightNum} · R:{placement.right} · T:{placement.top} ·{' '}
          {roundTo(placement.rotationDeg, 1)}° · {Math.round(placement.opacity * 100)}%
        </div>
      </div>
    </div>
  );
};
