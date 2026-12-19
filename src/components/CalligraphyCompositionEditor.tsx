import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  History,
  Maximize2,
  Monitor,
  Move,
  Play,
  Redo2,
  RotateCcw,
  Smartphone,
  Tablet,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { CALLIGRAPHY_ARTWORK_BOUNDS } from '../config/homepageCalligraphy';
import {
  BREAKPOINT_META,
  BREAKPOINT_ORDER,
  CalligraphyBreakpointKey,
  clampOpacity,
  clampRotation,
  clampWidthPx,
  clearStoredCompositionDraft,
  cloneEditableLayout,
  COMPOSITION_FRAME_MESSAGE_SOURCE,
  CompositionBridgeMessage,
  convertHorizontalUnit,
  createBaselineEditableLayout,
  cssLengthToPx,
  detectBreakpointForWidth,
  EditableBreakpointPlacement,
  EditableCalligraphyLayoutConfig,
  formatCompositionJsonExport,
  formatCompositionTsExport,
  formatCssLength,
  getModifiedBreakpoints,
  HorizontalUnit,
  isBreakpointPlacementEqual,
  parseCssLength,
  readStoredCompositionDraft,
  roundTo,
  StoredCompositionDraft,
  writeStoredCompositionDraft,
} from '../utils/calligraphyCompositionUtils';

const ASPECT_RATIO = CALLIGRAPHY_ARTWORK_BOUNDS.aspectRatio;
const MAX_HISTORY_STEPS = 80;

export interface CalligraphyCompositionEditorProps {
  isOpen: boolean;
  onClose: () => void;
  layout: EditableCalligraphyLayoutConfig;
  activeBreakpoint: CalligraphyBreakpointKey;
  hideGuides: boolean;
  revealState: 'loading' | 'animating' | 'complete';
  liveMetrics: {
    viewportWidth: number;
    containerWidth: number;
    hasHorizontalOverflow: boolean;
  };
  onLayoutChange: (
    next: EditableCalligraphyLayoutConfig,
    options?: { commitHistory?: boolean; persistDraft?: boolean }
  ) => void;
  onActiveBreakpointChange: (bp: CalligraphyBreakpointKey) => void;
  onHideGuidesChange: (hide: boolean) => void;
  onReplayAnimation: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  storedDraft: StoredCompositionDraft | null;
  hasEditedInSession: boolean;
  onRestoreDraft: () => void;
  onClearDraft: () => void;
  onFrameModeChange: (isFrameMode: boolean) => void;
  replayToken: number;
}

type ExportFormat = 'ts' | 'json';

function formatDraftTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const CalligraphyCompositionEditor: React.FC<CalligraphyCompositionEditorProps> = ({
  isOpen,
  onClose,
  layout,
  activeBreakpoint,
  hideGuides,
  revealState,
  liveMetrics,
  onLayoutChange,
  onActiveBreakpointChange,
  onHideGuidesChange,
  onReplayAnimation,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  storedDraft,
  hasEditedInSession,
  onRestoreDraft,
  onClearDraft,
  onFrameModeChange,
  replayToken,
}) => {
  const baseline = useMemo(() => createBaselineEditableLayout(), []);
  const modifiedBreakpoints = useMemo(
    () => getModifiedBreakpoints(layout, baseline),
    [layout, baseline]
  );

  // 'live' edits directly on the actual homepage; 'frame' opens the authentic representative viewport iframe
  const [viewportMode, setViewportMode] = useState<'live' | 'frame'>('live');
  const [previewWidth, setPreviewWidth] = useState<number>(
    BREAKPOINT_META[activeBreakpoint].representativeWidth
  );
  const [frameMetrics, setFrameMetrics] = useState<{
    viewportWidth: number;
    containerWidth: number;
    hasHorizontalOverflow: boolean;
  }>({
    viewportWidth: BREAKPOINT_META[activeBreakpoint].representativeWidth,
    containerWidth: Math.min(1280, BREAKPOINT_META[activeBreakpoint].representativeWidth),
    hasHorizontalOverflow: false,
  });
  const [frameRevealState, setFrameRevealState] = useState<'loading' | 'animating' | 'complete'>(
    'complete'
  );
  const [frameReady, setFrameReady] = useState<boolean>(false);

  const [panelCollapsed, setPanelCollapsed] = useState<boolean>(false);
  const [panelSide, setPanelSide] = useState<'right' | 'left'>('left');
  const [showExportDrawer, setShowExportDrawer] = useState<boolean>(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('ts');
  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied' | 'selected'>('idle');
  const [copySourceBp, setCopySourceBp] = useState<CalligraphyBreakpointKey>(() =>
    activeBreakpoint === 'wideDesktop' ? 'desktop' : 'wideDesktop'
  );

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const exportTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [stageBounds, setStageBounds] = useState<{ width: number; height: number }>({
    width: 1000,
    height: 760,
  });

  // Keep latest state in refs for iframe message handlers
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const activeBreakpointRef = useRef(activeBreakpoint);
  activeBreakpointRef.current = activeBreakpoint;
  const hideGuidesRef = useRef(hideGuides);
  hideGuidesRef.current = hideGuides;
  const replayTokenRef = useRef(replayToken);
  replayTokenRef.current = replayToken;

  // Notify host whenever framed preview mode toggles so host suppresses live handles when iframe is active
  useEffect(() => {
    onFrameModeChange(isOpen && viewportMode === 'frame');
    return () => {
      onFrameModeChange(false);
    };
  }, [isOpen, viewportMode, onFrameModeChange]);

  // Reset to live mode on close so reopening always starts directly on the live page
  useEffect(() => {
    if (!isOpen) {
      setViewportMode('live');
      setFrameReady(false);
    }
  }, [isOpen]);

  // Keep copySourceBp valid (never equal to activeBreakpoint)
  useEffect(() => {
    if (copySourceBp === activeBreakpoint) {
      const fallback = BREAKPOINT_ORDER.find((bp) => bp !== activeBreakpoint) ?? 'desktop';
      setCopySourceBp(fallback);
    }
  }, [activeBreakpoint, copySourceBp]);

  // Measure framed stage dimensions so wide desktop (1440px) scales smoothly on narrower screens
  useEffect(() => {
    if (!isOpen || viewportMode !== 'frame') return;
    const measure = () => {
      const el = stageAreaRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setStageBounds({
        width: Math.max(320, Math.floor(rect.width - 32)),
        height: Math.max(360, Math.floor(rect.height - 32)),
      });
    };
    measure();
    const ro =
      typeof ResizeObserver !== 'undefined' && stageAreaRef.current
        ? new ResizeObserver(measure)
        : null;
    if (ro && stageAreaRef.current) ro.observe(stageAreaRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isOpen, viewportMode, panelCollapsed]);

  const sendStateToFrame = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const message: CompositionBridgeMessage = {
      source: COMPOSITION_FRAME_MESSAGE_SOURCE,
      type: 'SYNC_STATE',
      layout: layoutRef.current,
      activeBreakpoint: activeBreakpointRef.current,
      hideGuides: hideGuidesRef.current,
      replayToken: replayTokenRef.current,
    };
    win.postMessage(message, window.location.origin);
  }, []);

  // Push live state to preview iframe whenever layout, breakpoint, guides, or replayToken change
  useEffect(() => {
    if (!isOpen || viewportMode !== 'frame' || !frameReady) return;
    sendStateToFrame();
  }, [isOpen, viewportMode, frameReady, layout, activeBreakpoint, hideGuides, replayToken, sendStateToFrame]);

  // Listen for messages coming back from the representative viewport preview iframe
  const activeMetrics = viewportMode === 'frame' ? frameMetrics : liveMetrics;
  const activeRevealState = viewportMode === 'frame' ? frameRevealState : revealState;

  const updateBreakpointPlacement = useCallback(
    (
      bp: CalligraphyBreakpointKey,
      updater:
        | EditableBreakpointPlacement
        | ((prev: EditableBreakpointPlacement) => EditableBreakpointPlacement),
      commitHistory = true
    ) => {
      const current = layoutRef.current;
      const prevPlacement = current.breakpoints[bp];
      const nextPlacement =
        typeof updater === 'function' ? updater(prevPlacement) : { ...updater };
      const nextLayout = cloneEditableLayout(current);
      nextLayout.breakpoints[bp] = nextPlacement;
      onLayoutChange(nextLayout, { commitHistory, persistDraft: true });
    },
    [onLayoutChange]
  );

  const nudgeActiveBreakpoint = useCallback(
    (dx: number, dy: number, dRot: number) => {
      const bp = activeBreakpointRef.current;
      const containerWidth = Math.max(
        1,
        viewportMode === 'frame' ? frameMetrics.containerWidth : liveMetrics.containerWidth
      );
      updateBreakpointPlacement(
        bp,
        (prev) => {
          const rightParsed = parseCssLength(prev.right);
          const curRightPx = cssLengthToPx(prev.right, containerWidth);
          const curTopPx = cssLengthToPx(prev.top, containerWidth);
          const nextRightPx = curRightPx - dx;
          const nextTopPx = curTopPx + dy;
          const nextRight =
            rightParsed.unit === '%'
              ? formatCssLength((nextRightPx / containerWidth) * 100, '%')
              : formatCssLength(nextRightPx, 'px');
          return {
            ...prev,
            right: dx !== 0 ? nextRight : prev.right,
            top: dy !== 0 ? formatCssLength(nextTopPx, 'px') : prev.top,
            rotationDeg: dRot !== 0 ? clampRotation(prev.rotationDeg + dRot) : prev.rotationDeg,
          };
        },
        true
      );
    },
    [viewportMode, frameMetrics.containerWidth, liveMetrics.containerWidth, updateBreakpointPlacement]
  );

  useEffect(() => {
    if (!isOpen || viewportMode !== 'frame') return;

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as CompositionBridgeMessage | undefined;
      if (!data || data.source !== COMPOSITION_FRAME_MESSAGE_SOURCE) return;

      if (data.type === 'FRAME_READY') {
        setFrameReady(true);
        setFrameMetrics((prev) => ({
          ...prev,
          viewportWidth: data.viewportWidth,
          containerWidth: data.containerWidth,
        }));
        sendStateToFrame();
      } else if (data.type === 'CONTAINER_METRICS') {
        setFrameMetrics({
          viewportWidth: data.viewportWidth,
          containerWidth: data.containerWidth,
          hasHorizontalOverflow: data.hasHorizontalOverflow,
        });
      } else if (data.type === 'UPDATE_PLACEMENT') {
        updateBreakpointPlacement(data.breakpoint, data.placement, data.commitHistory);
      } else if (data.type === 'REVEAL_STATE') {
        setFrameRevealState(data.state);
      } else if (data.type === 'NUDGE_KEY') {
        nudgeActiveBreakpoint(data.dx, data.dy, data.dRot);
      } else if (data.type === 'UNDO_REDO_KEY') {
        if (data.direction === 'undo') onUndo();
        else onRedo();
      } else if (data.type === 'TOGGLE_GUIDES_KEY') {
        onHideGuidesChange(!hideGuidesRef.current);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    isOpen,
    viewportMode,
    sendStateToFrame,
    updateBreakpointPlacement,
    nudgeActiveBreakpoint,
    onUndo,
    onRedo,
    onHideGuidesChange,
  ]);

  const handleSelectBreakpoint = (bp: CalligraphyBreakpointKey) => {
    onActiveBreakpointChange(bp);
    const liveBp = detectBreakpointForWidth(liveMetrics.viewportWidth);
    if (viewportMode === 'frame') {
      setPreviewWidth(BREAKPOINT_META[bp].representativeWidth);
    } else if (bp !== liveBp) {
      // Automatically open representative viewport frame when picking a breakpoint that differs from the live browser width
      setPreviewWidth(BREAKPOINT_META[bp].representativeWidth);
      setViewportMode('frame');
    }
  };

  const handleSwitchToLive = () => {
    const liveBp = detectBreakpointForWidth(liveMetrics.viewportWidth);
    onActiveBreakpointChange(liveBp);
    setViewportMode('live');
  };

  const handleSelectPreviewWidth = (width: number) => {
    const bp = detectBreakpointForWidth(width);
    onActiveBreakpointChange(bp);
    setPreviewWidth(width);
    setViewportMode('frame');
  };

  const placement = layout.breakpoints[activeBreakpoint];
  const widthParsed = parseCssLength(placement.width, 'px');
  const rightParsed = parseCssLength(placement.right, 'px');
  const topParsed = parseCssLength(placement.top, 'px');
  const computedHeightPx = Math.round(widthParsed.value / ASPECT_RATIO);
  const isActiveModified = !isBreakpointPlacementEqual(
    placement,
    baseline.breakpoints[activeBreakpoint]
  );

  const handleToggleRightUnit = (targetUnit: HorizontalUnit) => {
    if (rightParsed.unit === targetUnit) return;
    const containerWidth = Math.max(1, activeMetrics.containerWidth);
    const converted = convertHorizontalUnit(placement.right, targetUnit, containerWidth);
    updateBreakpointPlacement(activeBreakpoint, { ...placement, right: converted }, true);
  };

  const handleCopyFromBreakpoint = () => {
    if (copySourceBp === activeBreakpoint) return;
    const sourcePlacement = layout.breakpoints[copySourceBp];
    updateBreakpointPlacement(activeBreakpoint, { ...sourcePlacement }, true);
  };

  const handleResetActiveBreakpoint = () => {
    updateBreakpointPlacement(activeBreakpoint, { ...baseline.breakpoints[activeBreakpoint] }, true);
  };

  const handleResetAll = () => {
    onLayoutChange(createBaselineEditableLayout(), { commitHistory: true, persistDraft: true });
  };

  const exportText = useMemo(() => {
    if (!showExportDrawer) return '';
    return exportFormat === 'ts'
      ? formatCompositionTsExport(layout, baseline)
      : formatCompositionJsonExport(layout, baseline);
  }, [showExportDrawer, exportFormat, layout, baseline]);

  const handleDownloadJson = () => {
    const json = formatCompositionJsonExport(layout, baseline);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'rui-calligraphy-composition.json';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSelectExportText = () => {
    const el = exportTextareaRef.current;
    if (!el) return;
    el.focus();
    el.select();
    setCopyFeedback('selected');
    window.setTimeout(() => setCopyFeedback('idle'), 2200);
  };

  const handleCopyExportText = async () => {
    const text = exportText;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        setCopyFeedback('copied');
        window.setTimeout(() => setCopyFeedback('idle'), 2200);
        return;
      }
    } catch {
      // Embedded iframe clipboard permission blocked: select plain-text field cleanly for Cmd+C
    }
    handleSelectExportText();
  };

  if (!isOpen || !import.meta.env.DEV) {
    return null;
  }

  const iframeSrc = `${window.location.origin}${window.location.pathname}?devCompositionFrame=1#/`;
  const frameScale =
    viewportMode === 'frame' ? Math.min(1, stageBounds.width / Math.max(1, previewWidth)) : 1;
  const unscaledIframeHeight = Math.max(640, Math.floor(stageBounds.height / frameScale));

  const showRestoreBanner = Boolean(storedDraft) && !hasEditedInSession;

  const renderControlSections = () => (
    <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5 text-[#141413]">
      {/* Unsaved Draft Restore Banner */}
      {showRestoreBanner && storedDraft && (
        <div
          id="composition-draft-restore-banner"
          className="border border-[#D97706]/40 bg-[#FEF3C7]/60 px-2.5 py-2 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-mono-archival text-[10px] uppercase tracking-[0.08em] text-[#92400E] font-medium">
              <History className="w-3 h-3" />
              Unsaved Draft ({formatDraftTime(storedDraft.savedAt)})
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRestoreDraft}
              className="flex-1 px-2 py-1 text-[11px] font-medium bg-[#141413] text-[#FBFBFA] hover:bg-[#9E2A2B] transition-colors cursor-pointer"
            >
              Restore Unsaved Draft
            </button>
            <button
              type="button"
              onClick={onClearDraft}
              className="px-2 py-1 text-[11px] border border-[#D8D5CB] bg-[#FBFBFA] text-[#4A4A44] hover:text-[#9E2A2B] hover:border-[#9E2A2B]/50 transition-colors cursor-pointer"
            >
              Clear Draft
            </button>
          </div>
        </div>
      )}

      {/* Responsive Breakpoints */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-mono-archival text-[10px] uppercase tracking-[0.12em] text-[#7A7872]">
            Breakpoint
          </span>
          <span className="font-mono-archival text-[10px] text-[#7A7872] tabular-nums">
            {viewportMode === 'live'
              ? `Live ${activeMetrics.viewportWidth}px`
              : `Preview ${previewWidth}px`}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1">
          {BREAKPOINT_ORDER.map((bp) => {
            const meta = BREAKPOINT_META[bp];
            const isSelected = bp === activeBreakpoint;
            const isMod = modifiedBreakpoints.includes(bp);
            return (
              <button
                key={bp}
                type="button"
                data-bp-tab={bp}
                onClick={() => handleSelectBreakpoint(bp)}
                className={`relative px-1.5 py-1.5 text-center border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                    : 'bg-[#FBFBFA] text-[#4A4A44] border-[#E6E4DD] hover:border-[#141413]/40'
                }`}
              >
                <div className="text-[11px] font-medium leading-tight flex items-center justify-center gap-1">
                  <span>{meta.shortLabel}</span>
                  {isMod && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isSelected ? 'bg-[#F87171]' : 'bg-[#9E2A2B]'
                      }`}
                      title="Modified from baseline"
                    />
                  )}
                </div>
                <div
                  className={`font-mono-archival text-[9px] mt-0.5 tabular-nums ${
                    isSelected ? 'text-[#D8D5CB]' : 'text-[#8C8C82]'
                  }`}
                >
                  {meta.rangeLabel}
                </div>
              </button>
            );
          })}
        </div>

        {/* Viewport Preview Switcher */}
        <div className="flex items-center justify-between gap-1 pt-0.5">
          <button
            type="button"
            onClick={handleSwitchToLive}
            className={`px-2 py-1 text-[10px] font-mono-archival border transition-colors cursor-pointer ${
              viewportMode === 'live'
                ? 'bg-[#9E2A2B] text-[#FBFBFA] border-[#9E2A2B]'
                : 'bg-[#FBFBFA] text-[#4A4A44] border-[#E6E4DD] hover:border-[#141413]/40'
            }`}
          >
            Live Page
          </button>
          <div className="flex items-center gap-1">
            {BREAKPOINT_META[activeBreakpoint].presetWidths.map((w) => {
              const isSelected = viewportMode === 'frame' && previewWidth === w;
              return (
                <button
                  key={w}
                  type="button"
                  data-preview-width={w}
                  onClick={() => handleSelectPreviewWidth(w)}
                  className={`px-1.5 py-1 text-[10px] font-mono-archival tabular-nums border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                      : 'bg-[#FBFBFA] text-[#6B6A64] border-[#E6E4DD] hover:border-[#141413]/40'
                  }`}
                  title={`Preview homepage at ${w}px viewport width`}
                >
                  {w}px
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Quick Action Bar: Replay Animation, Hide Guides, Undo/Redo */}
      <div className="grid grid-cols-2 gap-1.5 pt-0.5 border-t border-[#EFEFEA]">
        <button
          type="button"
          id="composition-replay-btn"
          onClick={onReplayAnimation}
          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#141413] text-[#FBFBFA] hover:bg-[#9E2A2B] transition-colors cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{activeRevealState === 'animating' ? 'Replaying…' : 'Replay Animation'}</span>
        </button>
        <button
          type="button"
          id="composition-hide-guides-btn"
          onClick={() => onHideGuidesChange(!hideGuides)}
          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
            hideGuides
              ? 'bg-[#9E2A2B] text-[#FBFBFA] border-[#9E2A2B]'
              : 'bg-[#FBFBFA] text-[#141413] border-[#D8D5CB] hover:border-[#141413]'
          }`}
          title="Toggle editing handles and guides (Shortcut: G)"
        >
          {hideGuides ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          <span>{hideGuides ? 'Show Guides' : 'Hide Guides'}</span>
        </button>
      </div>

      {/* Numerical & Slider Geometry Controls */}
      <div className="space-y-2.5 pt-2 border-t border-[#EFEFEA]">
        <div className="flex items-center justify-between">
          <span className="font-mono-archival text-[10px] uppercase tracking-[0.12em] text-[#7A7872]">
            {BREAKPOINT_META[activeBreakpoint].label} Geometry
          </span>
          <span className="font-mono-archival text-[10px] text-[#8C8C82] tabular-nums">
            Frame {activeMetrics.containerWidth}px · H {computedHeightPx}px
          </span>
        </div>

        {/* Width */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="comp-input-width"
              className="text-[11px] font-medium text-[#4A4A44]"
            >
              Width (px)
            </label>
            <div className="flex items-center gap-1">
              <input
                id="comp-input-width"
                type="number"
                min={60}
                max={1200}
                step={1}
                value={Math.round(widthParsed.value)}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (!Number.isFinite(val)) return;
                  updateBreakpointPlacement(
                    activeBreakpoint,
                    { ...placement, width: `${clampWidthPx(val)}px` },
                    true
                  );
                }}
                className="w-20 px-2 py-0.5 text-right font-mono-archival text-xs bg-[#FBFBFA] border border-[#D8D5CB] focus:outline-none focus:border-[#9E2A2B] tabular-nums"
              />
              <span className="font-mono-archival text-[10px] text-[#8C8C82] w-4">px</span>
            </div>
          </div>
          <input
            type="range"
            aria-label="Width slider"
            min={80}
            max={720}
            step={1}
            value={Math.min(720, Math.max(80, Math.round(widthParsed.value)))}
            onChange={(e) => {
              const val = Number.parseFloat(e.target.value);
              updateBreakpointPlacement(
                activeBreakpoint,
                { ...placement, width: `${clampWidthPx(val)}px` },
                false
              );
            }}
            onPointerUp={() =>
              updateBreakpointPlacement(activeBreakpoint, { ...placement }, true)
            }
            className="w-full accent-[#9E2A2B] h-1.5 cursor-pointer"
          />
        </div>

        {/* Horizontal Offset (right) + px / % unit toggle */}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="comp-input-right"
                className="text-[11px] font-medium text-[#4A4A44]"
              >
                Right Offset
              </label>
              <div className="inline-flex border border-[#D8D5CB] overflow-hidden">
                {(['px', '%'] as const).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    data-right-unit={unit}
                    onClick={() => handleToggleRightUnit(unit)}
                    className={`px-1.5 py-0 font-mono-archival text-[10px] leading-4 cursor-pointer transition-colors ${
                      rightParsed.unit === unit
                        ? 'bg-[#141413] text-[#FBFBFA]'
                        : 'bg-[#FBFBFA] text-[#6B6A64] hover:text-[#141413]'
                    }`}
                  >
                    {unit}
                  </button>
                ))}
              </div>
            </div>
            <input
              id="comp-input-right"
              type="number"
              step={rightParsed.unit === '%' ? 0.5 : 1}
              value={rightParsed.value}
              onChange={(e) => {
                const val = Number.parseFloat(e.target.value);
                if (!Number.isFinite(val)) return;
                updateBreakpointPlacement(
                  activeBreakpoint,
                  { ...placement, right: formatCssLength(val, rightParsed.unit) },
                  true
                );
              }}
              className="w-full px-2 py-1 text-right font-mono-archival text-xs bg-[#FBFBFA] border border-[#D8D5CB] focus:outline-none focus:border-[#9E2A2B] tabular-nums"
            />
          </div>

          {/* Vertical Offset (top) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="comp-input-top"
                className="text-[11px] font-medium text-[#4A4A44]"
              >
                Top Offset
              </label>
              <span className="font-mono-archival text-[10px] text-[#8C8C82]">px</span>
            </div>
            <input
              id="comp-input-top"
              type="number"
              step={1}
              value={Math.round(topParsed.value)}
              onChange={(e) => {
                const val = Number.parseFloat(e.target.value);
                if (!Number.isFinite(val)) return;
                updateBreakpointPlacement(
                  activeBreakpoint,
                  { ...placement, top: formatCssLength(val, 'px') },
                  true
                );
              }}
              className="w-full px-2 py-1 text-right font-mono-archival text-xs bg-[#FBFBFA] border border-[#D8D5CB] focus:outline-none focus:border-[#9E2A2B] tabular-nums"
            />
          </div>
        </div>

        {/* Rotation */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="comp-input-rotation"
              className="text-[11px] font-medium text-[#4A4A44]"
            >
              Rotation (°)
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  updateBreakpointPlacement(activeBreakpoint, { ...placement, rotationDeg: 0 }, true)
                }
                className="px-1.5 py-0.5 font-mono-archival text-[10px] border border-[#E6E4DD] text-[#6B6A64] hover:border-[#141413] hover:text-[#141413] cursor-pointer"
                title="Set upright (0°)"
              >
                0°
              </button>
              <input
                id="comp-input-rotation"
                type="number"
                min={-180}
                max={180}
                step={0.5}
                value={placement.rotationDeg}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (!Number.isFinite(val)) return;
                  updateBreakpointPlacement(
                    activeBreakpoint,
                    { ...placement, rotationDeg: clampRotation(val) },
                    true
                  );
                }}
                className="w-16 px-2 py-0.5 text-right font-mono-archival text-xs bg-[#FBFBFA] border border-[#D8D5CB] focus:outline-none focus:border-[#9E2A2B] tabular-nums"
              />
              <span className="font-mono-archival text-[10px] text-[#8C8C82] w-4">°</span>
            </div>
          </div>
          <input
            type="range"
            aria-label="Rotation slider"
            min={-30}
            max={30}
            step={0.5}
            value={Math.min(30, Math.max(-30, placement.rotationDeg))}
            onChange={(e) => {
              const val = Number.parseFloat(e.target.value);
              updateBreakpointPlacement(
                activeBreakpoint,
                { ...placement, rotationDeg: clampRotation(val) },
                false
              );
            }}
            onPointerUp={() =>
              updateBreakpointPlacement(activeBreakpoint, { ...placement }, true)
            }
            className="w-full accent-[#9E2A2B] h-1.5 cursor-pointer"
          />
        </div>

        {/* Opacity */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="comp-input-opacity"
              className="text-[11px] font-medium text-[#4A4A44]"
            >
              Opacity (%)
            </label>
            <div className="flex items-center gap-1">
              <input
                id="comp-input-opacity"
                type="number"
                min={0}
                max={100}
                step={1}
                value={Math.round(placement.opacity * 100)}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  if (!Number.isFinite(val)) return;
                  updateBreakpointPlacement(
                    activeBreakpoint,
                    { ...placement, opacity: clampOpacity(val / 100) },
                    true
                  );
                }}
                className="w-16 px-2 py-0.5 text-right font-mono-archival text-xs bg-[#FBFBFA] border border-[#D8D5CB] focus:outline-none focus:border-[#9E2A2B] tabular-nums"
              />
              <span className="font-mono-archival text-[10px] text-[#8C8C82] w-4">%</span>
            </div>
          </div>
          <input
            type="range"
            aria-label="Opacity slider"
            min={0}
            max={100}
            step={1}
            value={Math.round(placement.opacity * 100)}
            onChange={(e) => {
              const val = Number.parseFloat(e.target.value);
              updateBreakpointPlacement(
                activeBreakpoint,
                { ...placement, opacity: clampOpacity(val / 100) },
                false
              );
            }}
            onPointerUp={() =>
              updateBreakpointPlacement(activeBreakpoint, { ...placement }, true)
            }
            className="w-full accent-[#9E2A2B] h-1.5 cursor-pointer"
          />
        </div>

        <p className="font-mono-archival text-[9.5px] text-[#8C8C82] leading-relaxed">
          Drag artwork to move · Corners resize proportionally · Top stem rotates · Arrows nudge 1px
          (Shift: 10px) · G hides guides
        </p>
      </div>

      {/* Copy From Another Breakpoint */}
      <div className="space-y-1.5 pt-2 border-t border-[#EFEFEA]">
        <span className="font-mono-archival text-[10px] uppercase tracking-[0.12em] text-[#7A7872]">
          Copy Into {BREAKPOINT_META[activeBreakpoint].shortLabel}
        </span>
        <div className="flex items-center gap-1.5">
          <select
            id="comp-copy-source-select"
            aria-label="Source breakpoint to copy from"
            value={copySourceBp}
            onChange={(e) => setCopySourceBp(e.target.value as CalligraphyBreakpointKey)}
            className="flex-1 px-2 py-1 text-xs bg-[#FBFBFA] border border-[#D8D5CB] text-[#141413] focus:outline-none focus:border-[#9E2A2B]"
          >
            {BREAKPOINT_ORDER.filter((bp) => bp !== activeBreakpoint).map((bp) => (
              <option key={bp} value={bp}>
                From {BREAKPOINT_META[bp].label} ({BREAKPOINT_META[bp].rangeLabel})
              </option>
            ))}
          </select>
          <button
            type="button"
            id="comp-copy-from-btn"
            onClick={handleCopyFromBreakpoint}
            className="px-2.5 py-1 text-xs font-medium border border-[#D8D5CB] bg-[#FBFBFA] text-[#141413] hover:border-[#9E2A2B] hover:text-[#9E2A2B] transition-colors cursor-pointer shrink-0"
          >
            Apply
          </button>
        </div>
      </div>

      {/* Undo / Redo / Reset Controls */}
      <div className="space-y-1.5 pt-2 border-t border-[#EFEFEA]">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            id="comp-undo-btn"
            disabled={!canUndo}
            onClick={onUndo}
            className="inline-flex items-center justify-center gap-1 px-2 py-1 text-xs border border-[#D8D5CB] bg-[#FBFBFA] text-[#141413] disabled:opacity-40 disabled:cursor-not-allowed hover:border-[#141413] cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            id="comp-redo-btn"
            disabled={!canRedo}
            onClick={onRedo}
            className="inline-flex items-center justify-center gap-1 px-2 py-1 text-xs border border-[#D8D5CB] bg-[#FBFBFA] text-[#141413] disabled:opacity-40 disabled:cursor-not-allowed hover:border-[#141413] cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
            <span>Redo</span>
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            id="comp-reset-bp-btn"
            disabled={!isActiveModified}
            onClick={handleResetActiveBreakpoint}
            className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] border border-[#E6E4DD] bg-[#FBFBFA] text-[#4A4A44] disabled:opacity-40 disabled:cursor-not-allowed hover:border-[#9E2A2B] hover:text-[#9E2A2B] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset {BREAKPOINT_META[activeBreakpoint].shortLabel}</span>
          </button>
          <button
            type="button"
            id="comp-reset-all-btn"
            disabled={modifiedBreakpoints.length === 0}
            onClick={handleResetAll}
            className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] border border-[#E6E4DD] bg-[#FBFBFA] text-[#4A4A44] disabled:opacity-40 disabled:cursor-not-allowed hover:border-[#9E2A2B] hover:text-[#9E2A2B] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset All</span>
          </button>
        </div>
      </div>

      {/* Export Revised Configuration (Clipboard-Independent) */}
      <div className="space-y-2 pt-2 border-t border-[#EFEFEA]">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            id="comp-toggle-export-btn"
            onClick={() => setShowExportDrawer((v) => !v)}
            className="inline-flex items-center gap-1 font-mono-archival text-[10px] uppercase tracking-[0.12em] text-[#141413] hover:text-[#9E2A2B] cursor-pointer"
          >
            {showExportDrawer ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            <span>Export Configuration</span>
          </button>
          <button
            type="button"
            id="comp-download-json-btn"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#141413] text-[#FBFBFA] hover:bg-[#9E2A2B] transition-colors cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>JSON</span>
          </button>
        </div>

        {showExportDrawer && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <div className="inline-flex border border-[#D8D5CB]">
                <button
                  type="button"
                  onClick={() => setExportFormat('ts')}
                  className={`px-2 py-0.5 font-mono-archival text-[10px] cursor-pointer ${
                    exportFormat === 'ts'
                      ? 'bg-[#141413] text-[#FBFBFA]'
                      : 'bg-[#FBFBFA] text-[#6B6A64]'
                  }`}
                >
                  TS Config
                </button>
                <button
                  type="button"
                  onClick={() => setExportFormat('json')}
                  className={`px-2 py-0.5 font-mono-archival text-[10px] cursor-pointer ${
                    exportFormat === 'json'
                      ? 'bg-[#141413] text-[#FBFBFA]'
                      : 'bg-[#FBFBFA] text-[#6B6A64]'
                  }`}
                >
                  JSON
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  id="comp-select-text-btn"
                  onClick={handleSelectExportText}
                  className="px-2 py-0.5 text-[10px] font-mono-archival border border-[#D8D5CB] bg-[#FBFBFA] text-[#141413] hover:border-[#9E2A2B] cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  id="comp-copy-text-btn"
                  onClick={handleCopyExportText}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono-archival border border-[#D8D5CB] bg-[#FBFBFA] text-[#141413] hover:border-[#9E2A2B] cursor-pointer"
                >
                  {copyFeedback === 'copied' ? (
                    <>
                      <Check className="w-3 h-3 text-[#15803D]" />
                      <span>Copied</span>
                    </>
                  ) : copyFeedback === 'selected' ? (
                    <span>Cmd+C</span>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <textarea
              ref={exportTextareaRef}
              id="composition-export-textarea"
              readOnly
              value={exportText}
              rows={9}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full p-2 font-mono-archival text-[10px] leading-relaxed bg-[#F4F3EE] border border-[#D8D5CB] text-[#141413] resize-y focus:outline-none focus:border-[#9E2A2B]"
            />
          </div>
        )}
      </div>

      {/* Footer Draft Status & Overflow Indicator */}
      <div className="pt-2 border-t border-[#EFEFEA] flex items-center justify-between gap-2 font-mono-archival text-[10px] text-[#7A7872]">
        <div className="flex items-center gap-1.5 min-w-0">
          {activeMetrics.hasHorizontalOverflow ? (
            <span className="text-[#9E2A2B] font-medium">Horizontal overflow detected</span>
          ) : (
            <span className="truncate">
              {storedDraft
                ? `Draft saved · ${modifiedBreakpoints.length}/4 edited`
                : 'Dev override only · Prod unchanged'}
            </span>
          )}
        </div>
        {storedDraft && (
          <button
            type="button"
            id="comp-clear-draft-footer-btn"
            onClick={onClearDraft}
            className="inline-flex items-center gap-1 text-[#7A7872] hover:text-[#9E2A2B] shrink-0 cursor-pointer"
            title="Clear saved local draft"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear Draft</span>
          </button>
        )}
      </div>
    </div>
  );

  // FRAMED RESPONSIVE VIEWPORT PREVIEW MODE
  if (viewportMode === 'frame') {
    return (
      <div
        id="calligraphy-composition-frame-studio"
        className="fixed inset-0 z-50 bg-[#E9E7E0] flex flex-col text-[#141413]"
        role="dialog"
        aria-label="Calligraphy Responsive Composition Preview"
      >
        {/* Top Studio Toolbar */}
        <header className="h-12 px-4 bg-[#FBFBFA] border-b border-[#D8D5CB] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-serif-body text-base font-medium tracking-tight whitespace-nowrap">
              Composition Editor
            </span>
            <span className="font-mono-archival text-[10px] uppercase tracking-[0.12em] text-[#9E2A2B] bg-[#9E2A2B]/8 px-1.5 py-0.5 whitespace-nowrap">
              Responsive Preview
            </span>
            <div className="hidden md:flex items-center gap-1 pl-2 border-l border-[#E6E4DD]">
              {BREAKPOINT_ORDER.map((bp) => {
                const meta = BREAKPOINT_META[bp];
                const isSelected = bp === activeBreakpoint;
                const Icon =
                  bp === 'mobile' ? Smartphone : bp === 'tablet' ? Tablet : Monitor;
                return (
                  <button
                    key={bp}
                    type="button"
                    onClick={() => handleSelectBreakpoint(bp)}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-xs border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                        : 'bg-[#FBFBFA] text-[#4A4A44] border-[#E6E4DD] hover:border-[#141413]/40'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    <span>{meta.shortLabel}</span>
                    <span className="font-mono-archival text-[10px] opacity-75">
                      {meta.representativeWidth}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden lg:inline-block font-mono-archival text-[10px] text-[#6B6A64] tabular-nums">
              {previewWidth}px
              {frameScale < 0.999 ? ` (${Math.round(frameScale * 100)}% fit)` : ' (100%)'}
              {frameMetrics.hasHorizontalOverflow ? ' · OVERFLOW' : ' · 0px x-scroll'}
            </span>
            <button
              type="button"
              onClick={handleSwitchToLive}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#D8D5CB] bg-[#FBFBFA] text-[#141413] hover:border-[#9E2A2B] hover:text-[#9E2A2B] cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Live Page</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#4A4A44] hover:text-[#9E2A2B] cursor-pointer"
              aria-label="Close Composition Editor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main Workspace: Representative Viewport Frame + Docked Control Drawer */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Centered Authentic Viewport Iframe Stage */}
          <div
            ref={stageAreaRef}
            className="flex-1 min-w-0 overflow-hidden flex items-start justify-center p-4"
          >
            <div
              className="relative bg-[#FBFBFA] shadow-xl border border-[#C9C6BC] overflow-hidden"
              style={{
                width: `${Math.round(previewWidth * frameScale)}px`,
                height: `${Math.round(stageBounds.height)}px`,
              }}
            >
              <iframe
                ref={iframeRef}
                title={`RUI Homepage Preview (${previewWidth}px)`}
                src={iframeSrc}
                className="block border-0 bg-[#FBFBFA]"
                style={{
                  width: `${previewWidth}px`,
                  height: `${unscaledIframeHeight}px`,
                  transform: frameScale < 0.999 ? `scale(${frameScale})` : undefined,
                  transformOrigin: 'top left',
                }}
              />
            </div>
          </div>

          {/* Right Docked Controls */}
          <aside className="w-[330px] shrink-0 bg-[#FBFBFA] border-l border-[#D8D5CB] flex flex-col min-h-0">
            {renderControlSections()}
          </aside>
        </div>
      </div>
    );
  }

  // LIVE HOMEPAGE FLOATING DOCKED PANEL MODE
  return (
    <div
      id="calligraphy-composition-panel"
      className={`fixed bottom-4 ${
        panelSide === 'right' ? 'right-4' : 'left-4'
      } z-50 w-[332px] max-w-[calc(100vw-2rem)] bg-[#FBFBFA]/96 backdrop-blur-xs border border-[#D8D5CB] shadow-xl flex flex-col text-[#141413] ${
        panelCollapsed ? '' : 'max-h-[calc(100vh-5.5rem)]'
      }`}
    >
      {/* Compact Header Bar */}
      <div className="px-3.5 py-2.5 bg-[#F7F6F1] border-b border-[#E6E4DD] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Move className="w-3.5 h-3.5 text-[#9E2A2B] shrink-0" />
          <span className="font-serif-body text-sm font-medium tracking-tight truncate">
            Composition Editor
          </span>
          {modifiedBreakpoints.length > 0 && (
            <span className="font-mono-archival text-[10px] text-[#9E2A2B] tabular-nums shrink-0">
              · {modifiedBreakpoints.length} edited
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setPanelSide((s) => (s === 'right' ? 'left' : 'right'))}
            className="px-1.5 py-0.5 font-mono-archival text-[10px] text-[#6B6A64] hover:text-[#141413] border border-transparent hover:border-[#D8D5CB] cursor-pointer"
            title={`Dock panel on the ${panelSide === 'right' ? 'left' : 'right'}`}
          >
            {panelSide === 'right' ? '←L' : 'R→'}
          </button>
          <button
            type="button"
            onClick={() => setPanelCollapsed((v) => !v)}
            className="p-1 text-[#4A4A44] hover:text-[#141413] cursor-pointer"
            aria-label={panelCollapsed ? 'Expand composition controls' : 'Collapse composition controls'}
            title={panelCollapsed ? 'Expand controls' : 'Collapse controls'}
          >
            {panelCollapsed ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            id="comp-close-btn"
            onClick={onClose}
            className="p-1 text-[#4A4A44] hover:text-[#9E2A2B] cursor-pointer"
            aria-label="Close Composition Editor"
            title="Close Composition Editor"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsed Quick Bar vs Full Control Body */}
      {panelCollapsed ? (
        <div className="px-3 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onReplayAnimation}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#141413] text-[#FBFBFA] hover:bg-[#9E2A2B] cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>Replay</span>
          </button>
          <button
            type="button"
            onClick={() => onHideGuidesChange(!hideGuides)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] border cursor-pointer ${
              hideGuides
                ? 'bg-[#9E2A2B] text-[#FBFBFA] border-[#9E2A2B]'
                : 'bg-[#FBFBFA] text-[#141413] border-[#D8D5CB]'
            }`}
          >
            {hideGuides ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            <span>{hideGuides ? 'Show Guides' : 'Hide Guides'}</span>
          </button>
          <span className="font-mono-archival text-[10px] text-[#6B6A64] tabular-nums">
            {BREAKPOINT_META[activeBreakpoint].shortLabel} · {roundTo(placement.rotationDeg, 1)}°
          </span>
        </div>
      ) : (
        renderControlSections()
      )}
    </div>
  );
};
