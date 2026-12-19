import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Move, SlidersHorizontal } from 'lucide-react';
import { HomepageCalligraphyOverlay } from './HomepageCalligraphyOverlay';
import { CalligraphyDirectManipulationHandles } from './CalligraphyDirectManipulationHandles';
import { CalligraphyCompositionEditor } from './CalligraphyCompositionEditor';
import {
  CalligraphyBreakpointKey,
  clampRotation,
  clearStoredCompositionDraft,
  cloneEditableLayout,
  COMPOSITION_FRAME_MESSAGE_SOURCE,
  CompositionBridgeMessage,
  createBaselineEditableLayout,
  cssLengthToPx,
  detectBreakpointForWidth,
  EditableBreakpointPlacement,
  EditableCalligraphyLayoutConfig,
  formatCssLength,
  getModifiedBreakpoints,
  parseCssLength,
  readStoredCompositionDraft,
  StoredCompositionDraft,
  writeStoredCompositionDraft,
} from '../utils/calligraphyCompositionUtils';

const LazyStrokeInspector = React.lazy(() => import('./CalligraphyStrokeInspector'));

const MAX_HISTORY_STEPS = 80;

function isCompositionPreviewFrameWindow(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('devCompositionFrame') === '1';
  } catch {
    return false;
  }
}

function hasStrokeInspectorSavedDraft(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.localStorage.getItem('rui-calligraphy-inspector-draft-v1'));
  } catch {
    return false;
  }
}

/**
 * Lightweight bridge mounted inside the ?devCompositionFrame=1 representative
 * viewport preview iframe so all Tailwind responsive breakpoints and real
 * .rui-calligraphy-mark media queries render authentically with live handles.
 */
const DevCompositionFrameBridge: React.FC = () => {
  const [layout, setLayout] = useState<EditableCalligraphyLayoutConfig>(() =>
    createBaselineEditableLayout()
  );
  const [activeBreakpoint, setActiveBreakpoint] = useState<CalligraphyBreakpointKey>(() =>
    detectBreakpointForWidth(typeof window !== 'undefined' ? window.innerWidth : 1280)
  );
  const [hideGuides, setHideGuides] = useState<boolean>(false);
  const [frameReplayToken, setFrameReplayToken] = useState<number>(0);

  const prevParentReplayTokenRef = useRef<number | null>(null);
  const activeBreakpointRef = useRef<CalligraphyBreakpointKey>(activeBreakpoint);
  activeBreakpointRef.current = activeBreakpoint;

  const postToParent = useCallback((message: CompositionBridgeMessage) => {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
    window.parent.postMessage(message, window.location.origin);
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as CompositionBridgeMessage | undefined;
      if (!data || data.source !== COMPOSITION_FRAME_MESSAGE_SOURCE) return;

      if (data.type === 'SYNC_STATE') {
        setLayout(data.layout);
        setActiveBreakpoint(data.activeBreakpoint);
        setHideGuides(data.hideGuides);

        if (prevParentReplayTokenRef.current === null) {
          // Record initial token without auto-replaying when opening frame preview
          prevParentReplayTokenRef.current = data.replayToken;
        } else if (data.replayToken !== prevParentReplayTokenRef.current) {
          prevParentReplayTokenRef.current = data.replayToken;
          setFrameReplayToken((t) => t + 1);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    postToParent({
      source: COMPOSITION_FRAME_MESSAGE_SOURCE,
      type: 'FRAME_READY',
      viewportWidth: Math.round(window.innerWidth),
      containerWidth: Math.round(Math.min(1280, window.innerWidth)),
    });

    return () => window.removeEventListener('message', handleMessage);
  }, [postToParent]);

  const handleMetricsChange = useCallback(
    (metrics: { viewportWidth: number; containerWidth: number; hasHorizontalOverflow: boolean }) => {
      postToParent({
        source: COMPOSITION_FRAME_MESSAGE_SOURCE,
        type: 'CONTAINER_METRICS',
        viewportWidth: metrics.viewportWidth,
        containerWidth: metrics.containerWidth,
        hasHorizontalOverflow: metrics.hasHorizontalOverflow,
      });
    },
    [postToParent]
  );

  const handleRevealStateChange = useCallback(
    (state: 'loading' | 'animating' | 'complete') => {
      postToParent({
        source: COMPOSITION_FRAME_MESSAGE_SOURCE,
        type: 'REVEAL_STATE',
        state,
      });
    },
    [postToParent]
  );

  const handlePlacementChange = useCallback(
    (next: EditableBreakpointPlacement, commitHistory: boolean) => {
      const bp = activeBreakpointRef.current;
      setLayout((prev) => {
        const updated = cloneEditableLayout(prev);
        updated.breakpoints[bp] = { ...next };
        return updated;
      });
      postToParent({
        source: COMPOSITION_FRAME_MESSAGE_SOURCE,
        type: 'UPDATE_PLACEMENT',
        breakpoint: bp,
        placement: next,
        commitHistory,
      });
    },
    [postToParent]
  );

  const handleNudgeKey = useCallback(
    (dx: number, dy: number, dRot: number) => {
      postToParent({
        source: COMPOSITION_FRAME_MESSAGE_SOURCE,
        type: 'NUDGE_KEY',
        dx,
        dy,
        dRot,
      });
    },
    [postToParent]
  );

  const handleUndoRedoKey = useCallback(
    (direction: 'undo' | 'redo') => {
      postToParent({
        source: COMPOSITION_FRAME_MESSAGE_SOURCE,
        type: 'UNDO_REDO_KEY',
        direction,
      });
    },
    [postToParent]
  );

  const handleToggleGuidesKey = useCallback(() => {
    postToParent({
      source: COMPOSITION_FRAME_MESSAGE_SOURCE,
      type: 'TOGGLE_GUIDES_KEY',
    });
  }, [postToParent]);

  const detectedBp = detectBreakpointForWidth(
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const currentBp = detectedBp;

  return (
    <HomepageCalligraphyOverlay
      devLayoutOverride={layout}
      devShowCompletedByDefault={true}
      devReplayToken={frameReplayToken}
      onDevRevealStateChange={handleRevealStateChange}
      devRenderInteractiveLayer={({ layoutVars, containerRef, markRef }) => (
        <CalligraphyDirectManipulationHandles
          layoutVars={layoutVars}
          containerRef={containerRef}
          markRef={markRef}
          activeBreakpoint={currentBp}
          placement={layout.breakpoints[currentBp]}
          hideGuides={hideGuides}
          onChangePlacement={handlePlacementChange}
          onMetricsChange={handleMetricsChange}
          onNudgeKey={handleNudgeKey}
          onUndoRedoKey={handleUndoRedoKey}
          onToggleGuidesKey={handleToggleGuidesKey}
        />
      )}
    />
  );
};

/**
 * Development-only orchestrator hosting both the direct-manipulation
 * Composition Editor and the existing Calligraphy Stroke Inspector behind a
 * single unified DEV PREVIEW launcher bar. Excluded from production builds.
 */
const DevHomepageCalligraphyStudio: React.FC = () => {
  const isFrameModeWindow = useMemo(() => isCompositionPreviewFrameWindow(), []);
  if (isFrameModeWindow) {
    return <DevCompositionFrameBridge />;
  }

  return <DevHomepageStudioMain />;
};

const DevHomepageStudioMain: React.FC = () => {
  const baseline = useMemo(() => createBaselineEditableLayout(), []);
  const [isCompositionOpen, setIsCompositionOpen] = useState<boolean>(false);
  const [isStrokeInspectorOpen, setIsStrokeInspectorOpen] = useState<boolean>(false);
  const [isFramePreviewActive, setIsFramePreviewActive] = useState<boolean>(false);

  const [layout, setLayout] = useState<EditableCalligraphyLayoutConfig>(() =>
    createBaselineEditableLayout()
  );
  const [undoStack, setUndoStack] = useState<EditableCalligraphyLayoutConfig[]>([]);
  const [redoStack, setRedoStack] = useState<EditableCalligraphyLayoutConfig[]>([]);
  const [hasEditedInSession, setHasEditedInSession] = useState<boolean>(false);
  const [storedDraft, setStoredDraft] = useState<StoredCompositionDraft | null>(() =>
    readStoredCompositionDraft()
  );
  const [strokeDraftExists, setStrokeDraftExists] = useState<boolean>(() =>
    hasStrokeInspectorSavedDraft()
  );

  const [activeBreakpoint, setActiveBreakpoint] = useState<CalligraphyBreakpointKey>(() =>
    detectBreakpointForWidth(typeof window !== 'undefined' ? window.innerWidth : 1280)
  );
  const [hideGuides, setHideGuides] = useState<boolean>(false);
  const [liveReplayToken, setLiveReplayToken] = useState<number>(0);
  const [frameReplayToken, setFrameReplayToken] = useState<number>(0);
  const [revealState, setRevealState] = useState<'loading' | 'animating' | 'complete'>('complete');
  const [liveMetrics, setLiveMetrics] = useState<{
    viewportWidth: number;
    containerWidth: number;
    hasHorizontalOverflow: boolean;
  }>(() => ({
    viewportWidth: typeof window !== 'undefined' ? Math.round(window.innerWidth) : 1280,
    containerWidth: typeof window !== 'undefined' ? Math.round(Math.min(1280, window.innerWidth)) : 1280,
    hasHorizontalOverflow: false,
  }));

  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const activeBreakpointRef = useRef(activeBreakpoint);
  activeBreakpointRef.current = activeBreakpoint;
  const dragStartSnapshotRef = useRef<EditableCalligraphyLayoutConfig | null>(null);

  // Sync active breakpoint automatically with browser resize when in Live Mode
  useEffect(() => {
    const handleResize = () => {
      const vw = Math.round(window.innerWidth);
      setLiveMetrics((prev) => ({
        ...prev,
        viewportWidth: vw,
        hasHorizontalOverflow: document.documentElement.scrollWidth > vw + 1,
      }));
      if (!isFramePreviewActive) {
        setActiveBreakpoint(detectBreakpointForWidth(vw));
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isFramePreviewActive]);

  // Refresh stroke draft indicator when Stroke Inspector closes
  useEffect(() => {
    if (!isStrokeInspectorOpen) {
      setStrokeDraftExists(hasStrokeInspectorSavedDraft());
    }
  }, [isStrokeInspectorOpen]);

  const modifiedBreakpoints = useMemo(
    () => getModifiedBreakpoints(layout, baseline),
    [layout, baseline]
  );

  const handleLayoutChange = useCallback(
    (
      next: EditableCalligraphyLayoutConfig,
      options: { commitHistory?: boolean; persistDraft?: boolean } = {}
    ) => {
      const commitHistory = options.commitHistory ?? true;
      const persistDraft = options.persistDraft ?? true;
      const prev = layoutRef.current;

      if (!commitHistory) {
        if (!dragStartSnapshotRef.current) {
          dragStartSnapshotRef.current = cloneEditableLayout(prev);
        }
        setLayout(next);
        setHasEditedInSession(true);
        return;
      }

      const snapshotToPush = dragStartSnapshotRef.current ?? cloneEditableLayout(prev);
      dragStartSnapshotRef.current = null;

      setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY_STEPS - 1)), snapshotToPush]);
      setRedoStack([]);
      setLayout(next);
      setHasEditedInSession(true);

      if (persistDraft) {
        const saved = writeStoredCompositionDraft(next, activeBreakpointRef.current);
        if (saved) {
          setStoredDraft(saved);
        }
      }
    },
    []
  );

  const handleLivePlacementChange = useCallback(
    (nextPlacement: EditableBreakpointPlacement, commitHistory: boolean) => {
      const bp = activeBreakpointRef.current;
      const nextLayout = cloneEditableLayout(layoutRef.current);
      nextLayout.breakpoints[bp] = { ...nextPlacement };
      handleLayoutChange(nextLayout, { commitHistory, persistDraft: commitHistory });
    },
    [handleLayoutChange]
  );

  const handleLiveNudgeKey = useCallback(
    (dx: number, dy: number, dRot: number) => {
      const bp = activeBreakpointRef.current;
      const prev = layoutRef.current.breakpoints[bp];
      const containerWidth = Math.max(1, liveMetrics.containerWidth);
      const rightParsed = parseCssLength(prev.right);
      const curRightPx = cssLengthToPx(prev.right, containerWidth);
      const curTopPx = cssLengthToPx(prev.top, containerWidth);
      const nextRightPx = curRightPx - dx;
      const nextTopPx = curTopPx + dy;

      const nextRight =
        rightParsed.unit === '%'
          ? formatCssLength((nextRightPx / containerWidth) * 100, '%')
          : formatCssLength(nextRightPx, 'px');

      handleLivePlacementChange(
        {
          ...prev,
          right: dx !== 0 ? nextRight : prev.right,
          top: dy !== 0 ? formatCssLength(nextTopPx, 'px') : prev.top,
          rotationDeg: dRot !== 0 ? clampRotation(prev.rotationDeg + dRot) : prev.rotationDeg,
        },
        true
      );
    },
    [liveMetrics.containerWidth, handleLivePlacementChange]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      const current = cloneEditableLayout(layoutRef.current);
      setRedoStack((r) => [...r.slice(-(MAX_HISTORY_STEPS - 1)), current]);
      setLayout(previous);
      setHasEditedInSession(true);
      const saved = writeStoredCompositionDraft(previous, activeBreakpointRef.current);
      if (saved) setStoredDraft(saved);
      return stack.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1];
      const current = cloneEditableLayout(layoutRef.current);
      setUndoStack((u) => [...u.slice(-(MAX_HISTORY_STEPS - 1)), current]);
      setLayout(next);
      setHasEditedInSession(true);
      const saved = writeStoredCompositionDraft(next, activeBreakpointRef.current);
      if (saved) setStoredDraft(saved);
      return stack.slice(0, -1);
    });
  }, []);

  const handleRestoreDraft = useCallback(() => {
    const draft = readStoredCompositionDraft();
    if (!draft) return;
    handleLayoutChange(cloneEditableLayout(draft.layout), {
      commitHistory: true,
      persistDraft: false,
    });
    setStoredDraft(draft);
  }, [handleLayoutChange]);

  const handleClearDraft = useCallback(() => {
    clearStoredCompositionDraft();
    setStoredDraft(null);
  }, []);

  const handleReplayAnimation = useCallback(() => {
    if (isFramePreviewActive) {
      setFrameReplayToken((t) => t + 1);
    } else {
      setLiveReplayToken((t) => t + 1);
    }
  }, [isFramePreviewActive]);

  const handleOpenComposition = () => {
    setIsStrokeInspectorOpen(false);
    setActiveBreakpoint(detectBreakpointForWidth(window.innerWidth));
    setStoredDraft(readStoredCompositionDraft());
    setIsCompositionOpen(true);
  };

  const handleOpenStrokeInspector = () => {
    setIsCompositionOpen(false);
    setIsStrokeInspectorOpen(true);
  };

  const shouldApplyOverride = isCompositionOpen || hasEditedInSession;
  const liveDetectedBp = detectBreakpointForWidth(liveMetrics.viewportWidth);

  return (
    <>
      <HomepageCalligraphyOverlay
        devLayoutOverride={shouldApplyOverride ? layout : null}
        devShowCompletedByDefault={isCompositionOpen}
        devReplayToken={liveReplayToken}
        onDevRevealStateChange={setRevealState}
        devRenderInteractiveLayer={
          isCompositionOpen && !isFramePreviewActive
            ? ({ layoutVars, containerRef, markRef }) => (
                <CalligraphyDirectManipulationHandles
                  layoutVars={layoutVars}
                  containerRef={containerRef}
                  markRef={markRef}
                  activeBreakpoint={liveDetectedBp}
                  placement={layout.breakpoints[liveDetectedBp]}
                  hideGuides={hideGuides}
                  onChangePlacement={handleLivePlacementChange}
                  onMetricsChange={setLiveMetrics}
                  onNudgeKey={handleLiveNudgeKey}
                  onUndoRedoKey={(dir) => (dir === 'undo' ? handleUndo() : handleRedo())}
                  onToggleGuidesKey={() => setHideGuides((v) => !v)}
                />
              )
            : undefined
        }
      />

      {/* Unified bottom-right DEV PREVIEW bar (hidden while either studio tool is open) */}
      {!isCompositionOpen && !isStrokeInspectorOpen && (
        <div
          id="dev-calligraphy-inspector-launcher"
          className="fixed bottom-4 right-4 z-40 flex items-center gap-2 bg-[#FBFBFA]/95 border border-[#D8D5CB] shadow-sm px-3 py-2 backdrop-blur-xs"
        >
          <span className="font-mono-archival text-[10px] uppercase tracking-[0.14em] text-[#7A7872] whitespace-nowrap">
            Dev Preview
          </span>
          <span className="text-[#D8D5CB]" aria-hidden="true">
            |
          </span>
          <button
            type="button"
            id="dev-open-composition-btn"
            onClick={handleOpenComposition}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#141413] hover:text-[#9E2A2B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Move className="w-3.5 h-3.5" />
            <span>Composition</span>
            {modifiedBreakpoints.length > 0 ? (
              <span className="font-mono-archival text-[10px] text-[#9E2A2B] tabular-nums">
                · {modifiedBreakpoints.length}
              </span>
            ) : storedDraft ? (
              <span className="font-mono-archival text-[10px] text-[#B45309]">· draft</span>
            ) : null}
          </button>
          <span className="text-[#D8D5CB]" aria-hidden="true">
            |
          </span>
          <button
            type="button"
            id="dev-open-stroke-inspector-btn"
            onClick={handleOpenStrokeInspector}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#141413] hover:text-[#9E2A2B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Stroke Inspector</span>
            {strokeDraftExists && (
              <span className="font-mono-archival text-[10px] text-[#B45309]">· draft</span>
            )}
          </button>
        </div>
      )}

      {/* Direct-Manipulation Composition Editor */}
      <CalligraphyCompositionEditor
        isOpen={isCompositionOpen}
        onClose={() => setIsCompositionOpen(false)}
        layout={layout}
        activeBreakpoint={activeBreakpoint}
        hideGuides={hideGuides}
        revealState={revealState}
        liveMetrics={liveMetrics}
        onLayoutChange={handleLayoutChange}
        onActiveBreakpointChange={setActiveBreakpoint}
        onHideGuidesChange={setHideGuides}
        onReplayAnimation={handleReplayAnimation}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        storedDraft={storedDraft}
        hasEditedInSession={hasEditedInSession}
        onRestoreDraft={handleRestoreDraft}
        onClearDraft={handleClearDraft}
        onFrameModeChange={setIsFramePreviewActive}
        replayToken={frameReplayToken}
      />

      {/* Existing Calligraphy Stroke Inspector (preserved intact, lazy-loaded when opened) */}
      {isStrokeInspectorOpen && (
        <Suspense fallback={null}>
          <LazyStrokeInspector
            externalIsOpen={isStrokeInspectorOpen}
            onExternalOpenChange={setIsStrokeInspectorOpen}
            hideLauncher={true}
          />
        </Suspense>
      )}
    </>
  );
};

export default DevHomepageCalligraphyStudio;
