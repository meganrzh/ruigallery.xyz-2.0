import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Brush,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Eraser,
  Eye,
  Hand,
  History,
  Maximize2,
  MousePointer2,
  MoveHorizontal,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CALLIGRAPHY_ANIMATION_CONFIG,
  CALLIGRAPHY_ARTWORK_BOUNDS,
  CALLIGRAPHY_ASSET_PATH,
  CalligraphyStrokeSpec,
} from '../config/homepageCalligraphy';
import {
  computeLayerDashOffsets,
  EASING_PRESETS,
  formatRevisedConfigExport,
  formatRevisedJsonExport,
  getTrajectoryArrows,
  groupStrokesByIndex,
  isSegmentModified,
  parseCubicBezier,
  STROKE_BADGE_ANCHORS,
} from '../utils/calligraphyInspectorMath';
import {
  clientToSvgCoords,
  extractPathGeometry,
  nudgePathPointById,
  updatePathPointById,
} from '../utils/calligraphyBezierPath';
import {
  applyBrushCapsule,
  computeCoverageDiagnostics,
  CoverageDiagnostics,
  initializeInkRegionResources,
  InkRegionResources,
  inspectPixelOwnership,
  isSegmentRegionModifiedInBits,
  rasterizeRegionsIntoBits,
  REGION_GRID,
  renderInkRegionOverlayCanvas,
  STROKE_OWNERSHIP_COLORS,
  traceSegmentRegionPath,
} from '../utils/calligraphyInkRegionEngine';
import {
  buildVariableWidthRibbonPath,
  buildWidthHandles,
  createDefaultWidthProfile,
  evaluateWidthScale,
  findNearestArcLengthT,
  hasCustomWidthProfile,
  InspectorStrokeSpec,
  MAX_WIDTH_SCALE,
  MIN_WIDTH_SCALE,
  sampleArcLengthTrajectory,
  StrokeWidthStop,
} from '../utils/calligraphyVariableWidth';
import {
  BrushMode,
  InkRegionControlSection,
  LocalWidthControlSection,
} from './CalligraphyRegionWidthPanels';

type InspectorMode = 'stroke' | 'sequence';
type ExportScope = 'modified-only' | 'full';
type CanvasTool = 'select' | 'region' | 'width' | 'pan';

interface RegionBitsPatch {
  indices: Uint32Array;
  before: Uint32Array;
  after: Uint32Array;
}

interface HistorySnapshot {
  sequence: InspectorStrokeSpec[];
  regionPatch: RegionBitsPatch | null;
}

interface PendingOwnershipConflict {
  targetSegIdx: number;
  targetSegmentId: string;
  targetStrokeIndex: number;
  pixelIndices: Set<number>;
  /** Conflicting owner segment index -> pixel count */
  ownerCounts: Map<number, number>;
}

const BASELINE_SEQUENCE = CALLIGRAPHY_ANIMATION_CONFIG.strokeRevealSequence;
const BASELINE_MAP = new Map<string, CalligraphyStrokeSpec>(
  BASELINE_SEQUENCE.map((seg) => [seg.id, seg])
);
const SEGMENT_INDEX_MAP = new Map<string, number>(
  BASELINE_SEQUENCE.map((seg, idx) => [seg.id, idx])
);

const PLAYBACK_SPEEDS = [0.2, 0.5, 1] as const;
const ZOOM_LEVELS = [1, 1.5, 2, 3, 4] as const;
const MAX_HISTORY = 80;
const DRAFT_STORAGE_KEY = 'rui-calligraphy-inspector-draft-v1';

interface StoredInspectorDraft {
  version: 1;
  savedAt: string;
  modifiedCount: number;
  sequence: InspectorStrokeSpec[];
}

function readStoredInspectorDraft(): StoredInspectorDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredInspectorDraft>;
    if (
      parsed &&
      parsed.version === 1 &&
      Array.isArray(parsed.sequence) &&
      parsed.sequence.length > 0 &&
      typeof parsed.savedAt === 'string'
    ) {
      return {
        version: 1,
        savedAt: parsed.savedAt,
        modifiedCount: typeof parsed.modifiedCount === 'number' ? parsed.modifiedCount : 0,
        sequence: parsed.sequence as InspectorStrokeSpec[],
      };
    }
  } catch {
    // Ignore storage read / parse failures
  }
  return null;
}

function writeStoredInspectorDraft(draft: StoredInspectorDraft): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function clearStoredInspectorDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage removal failures
  }
}

function formatDraftTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function mergeDraftWithBaseline(draftSequence: InspectorStrokeSpec[]): InspectorStrokeSpec[] {
  const byId = new Map<string, InspectorStrokeSpec>(draftSequence.map((seg) => [seg.id, seg]));
  return BASELINE_SEQUENCE.map((base) => {
    const saved = byId.get(base.id);
    if (!saved) return { ...base };
    return {
      ...base,
      d: typeof saved.d === 'string' ? saved.d : base.d,
      regionD: typeof saved.regionD === 'string' ? saved.regionD : base.regionD,
      tipWidth: typeof saved.tipWidth === 'number' ? saved.tipWidth : base.tipWidth,
      bodyWidth: typeof saved.bodyWidth === 'number' ? saved.bodyWidth : base.bodyWidth,
      envelopeWidth:
        typeof saved.envelopeWidth === 'number' ? saved.envelopeWidth : base.envelopeWidth,
      start: typeof saved.start === 'number' ? saved.start : base.start,
      end: typeof saved.end === 'number' ? saved.end : base.end,
      easing: typeof saved.easing === 'string' ? saved.easing : base.easing,
      widthProfile: Array.isArray(saved.widthProfile)
        ? saved.widthProfile.map((s) => ({ t: Number(s.t), scale: Number(s.scale) }))
        : undefined,
    };
  });
}

function cloneSequence(seq: InspectorStrokeSpec[]): InspectorStrokeSpec[] {
  return seq.map((seg) => ({
    ...seg,
    widthProfile: seg.widthProfile ? seg.widthProfile.map((s) => ({ ...s })) : undefined,
  }));
}

function buildRegionPatch(beforeBits: Uint32Array, afterBits: Uint32Array): RegionBitsPatch | null {
  let diffCount = 0;
  const n = beforeBits.length;
  for (let i = 0; i < n; i++) {
    if (beforeBits[i] !== afterBits[i]) diffCount++;
  }
  if (diffCount === 0) return null;
  const indices = new Uint32Array(diffCount);
  const before = new Uint32Array(diffCount);
  const after = new Uint32Array(diffCount);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (beforeBits[i] !== afterBits[i]) {
      indices[k] = i;
      before[k] = beforeBits[i];
      after[k] = afterBits[i];
      k++;
    }
  }
  return { indices, before, after };
}

function applyRegionPatch(bits: Uint32Array, patch: RegionBitsPatch, direction: 'before' | 'after') {
  const src = direction === 'before' ? patch.before : patch.after;
  const idx = patch.indices;
  for (let i = 0; i < idx.length; i++) {
    bits[idx[i]] = src[i];
  }
}

export interface CalligraphyStrokeInspectorProps {
  externalIsOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  hideLauncher?: boolean;
}

export const CalligraphyStrokeInspector: React.FC<CalligraphyStrokeInspectorProps> = ({
  externalIsOpen,
  onExternalOpenChange,
  hideLauncher = false,
}) => {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isOpen = externalIsOpen !== undefined ? externalIsOpen : internalIsOpen;
  const setIsOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === 'function' ? next(isOpen) : next;
      if (onExternalOpenChange) {
        onExternalOpenChange(resolved);
      } else {
        setInternalIsOpen(resolved);
      }
    },
    [isOpen, onExternalOpenChange]
  );

  // Working local copy of stroke specs + unified Undo/Redo history; never mutates production baseline
  const [sequence, setSequence] = useState<InspectorStrokeSpec[]>(() =>
    cloneSequence(BASELINE_SEQUENCE)
  );
  const [historyPast, setHistoryPast] = useState<HistorySnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<HistorySnapshot[]>([]);

  // Navigation, viewport & playback state
  const [mode, setMode] = useState<InspectorMode>('stroke');
  const [selectedStrokeIndex, setSelectedStrokeIndex] = useState<number>(1);
  /** null means inspect all sub-phases of the selected canonical stroke together */
  const [selectedSubPhaseId, setSelectedSubPhaseId] = useState<string | null>(null);
  const [progress, setProgress] = useState<number>(0.65);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(0.5);

  // Viewport Zoom / Pan & Active Canvas Tool
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [canvasTool, setCanvasTool] = useState<CanvasTool>('select');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState<boolean>(false);

  // Edit Ink Region & Stroke Ownership state
  const [isRegionReady, setIsRegionReady] = useState<boolean>(false);
  const [brushMode, setBrushMode] = useState<BrushMode>('add');
  const [brushSize, setBrushSize] = useState<number>(28);
  const [regionOverlayOpacity, setRegionOverlayOpacity] = useState<number>(0.42);
  const [showOwnershipMap, setShowOwnershipMap] = useState<boolean>(false);
  const [showCoverageDiagnostics, setShowCoverageDiagnostics] = useState<boolean>(true);
  const [cursorSvg, setCursorSvg] = useState<{ x: number; y: number } | null>(null);
  const [hoverOwnershipText, setHoverOwnershipText] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<CoverageDiagnostics | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingOwnershipConflict | null>(null);
  const [regionVersion, setRegionVersion] = useState<number>(0);

  // Local Reveal Width handle state
  const [showWidthHandles, setShowWidthHandles] = useState<boolean>(false);
  const [selectedWidthStopIndex, setSelectedWidthStopIndex] = useState<number | null>(null);
  const [draggingWidthStopIndex, setDraggingWidthStopIndex] = useState<number | null>(null);

  // Diagnostic overlay toggles
  const [showOriginalUnderlay, setShowOriginalUnderlay] = useState<boolean>(true);
  const [underlayOpacity, setUnderlayOpacity] = useState<number>(0.24);
  const [showTrajectory, setShowTrajectory] = useState<boolean>(true);
  const [showAnchorPoints, setShowAnchorPoints] = useState<boolean>(true);
  const [showCurveHandles, setShowCurveHandles] = useState<boolean>(true);
  const [showInkRegion, setShowInkRegion] = useState<boolean>(true);
  const [showActiveMask, setShowActiveMask] = useState<boolean>(false);
  const [showStrokeNumbers, setShowStrokeNumbers] = useState<boolean>(true);
  const [showPriorStrokes, setShowPriorStrokes] = useState<boolean>(false);

  // Advanced / export / local draft persistence UI state
  const [showPathEditor, setShowPathEditor] = useState<boolean>(false);
  const [showExportPreview, setShowExportPreview] = useState<boolean>(true);
  const [exportScope, setExportScope] = useState<ExportScope>('modified-only');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'manual-select'>('idle');
  const [easingDraft, setEasingDraft] = useState<string>('');
  const [storedDraft, setStoredDraft] = useState<StoredInspectorDraft | null>(() =>
    readStoredInspectorDraft()
  );
  const [showDraftBanner, setShowDraftBanner] = useState<boolean>(() =>
    Boolean(readStoredInspectorDraft())
  );
  const [draftNotice, setDraftNotice] = useState<string | null>(null);

  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const maskId = `inspector-mask-${safeId}`;
  const clipPrefix = `inspector-clip-${safeId}`;

  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const regionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Ink region bitmask resources (loaded lazily once when inspector opens)
  const regionResourcesRef = useRef<InkRegionResources | null>(null);
  const regionBitsRef = useRef<Uint32Array | null>(null);

  // Refs for smooth single-step Undo grouping during continuous pointer drags
  const dragContextRef = useRef<{
    nodeId: string;
    segmentId: string;
    startSnapshot: InspectorStrokeSpec[];
    didRecordUndo: boolean;
  } | null>(null);

  const widthDragRef = useRef<{
    stopIndex: number;
    segmentId: string;
    center: { x: number; y: number };
    normal: { x: number; y: number };
    baseEnvelopeWidth: number;
    startSnapshot: InspectorStrokeSpec[];
    didRecordUndo: boolean;
  } | null>(null);

  const brushDragRef = useRef<{
    targetSegIdx: number;
    targetSegmentId: string;
    targetStrokeIndex: number;
    lastSvgX: number;
    lastSvgY: number;
    startBits: Uint32Array;
    startSequence: InspectorStrokeSpec[];
    didMutateBits: boolean;
    lastTraceMs: number;
  } | null>(null);

  const panContextRef = useRef<{
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  const sequenceRef = useRef<InspectorStrokeSpec[]>(sequence);
  sequenceRef.current = sequence;

  const strokeGroups = useMemo(() => groupStrokesByIndex(sequence), [sequence]);

  const activeGroup = useMemo(
    () => strokeGroups.find((g) => g.strokeIndex === selectedStrokeIndex) ?? strokeGroups[0],
    [strokeGroups, selectedStrokeIndex]
  );

  /** Phases currently isolated when mode === 'stroke' */
  const isolatedSegments = useMemo(() => {
    if (!activeGroup) return [];
    if (selectedSubPhaseId) {
      const match = activeGroup.segments.find((s) => s.id === selectedSubPhaseId);
      if (match) return [match];
    }
    return activeGroup.segments;
  }, [activeGroup, selectedSubPhaseId]);

  /** The exact segment bound to the right-hand Parameter / Region / Width Editors */
  const editableSegment = useMemo(() => {
    if (selectedSubPhaseId) {
      const match = sequence.find((s) => s.id === selectedSubPhaseId);
      if (match) return match;
    }
    return activeGroup?.segments[0] ?? sequence[0];
  }, [sequence, activeGroup, selectedSubPhaseId]);

  const editableSegIdx = useMemo(() => {
    if (!editableSegment) return 0;
    return SEGMENT_INDEX_MAP.get(editableSegment.id) ?? 0;
  }, [editableSegment]);

  // Lazy-initialize native 795x830 PNG alpha map and 22-phase ownership bitmask on open
  useEffect(() => {
    if (!isOpen || regionResourcesRef.current) return;
    let cancelled = false;
    initializeInkRegionResources(CALLIGRAPHY_ASSET_PATH, BASELINE_SEQUENCE)
      .then((res) => {
        if (cancelled) return;
        regionResourcesRef.current = res;
        const hasRegionOverrides = sequenceRef.current.some((seg, idx) => {
          const base = BASELINE_SEQUENCE[idx];
          return base && seg.regionD !== base.regionD;
        });
        regionBitsRef.current = hasRegionOverrides
          ? rasterizeRegionsIntoBits(res.inkAlpha, sequenceRef.current)
          : new Uint32Array(res.baselineBits);
        setIsRegionReady(true);
        setRegionVersion((v) => v + 1);
      })
      .catch(() => {
        // Non-fatal fallback: existing vector contours remain intact
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Redraw pixel-exact ink region / ownership / coverage overlay canvas & recompute metrics
  const redrawRegionCanvas = useCallback(() => {
    const res = regionResourcesRef.current;
    const bits = regionBitsRef.current;
    const canvas = regionCanvasRef.current;
    if (!res || !bits) return;

    const selectedIndices = new Set<number>();
    if (mode === 'stroke') {
      for (const seg of isolatedSegments) {
        const idx = SEGMENT_INDEX_MAP.get(seg.id);
        if (idx !== undefined) selectedIndices.add(idx);
      }
    } else if (activeGroup) {
      for (const seg of activeGroup.segments) {
        const idx = SEGMENT_INDEX_MAP.get(seg.id);
        if (idx !== undefined) selectedIndices.add(idx);
      }
    }

    if (canvas) {
      renderInkRegionOverlayCanvas(canvas, {
        bits,
        inkAlpha: res.inkAlpha,
        segmentStrokeIndices: res.segmentStrokeIndices,
        selectedSegmentIndices: selectedIndices,
        regionOpacity: regionOverlayOpacity,
        showSelectedRegion: showInkRegion || canvasTool === 'region',
        showOwnershipMap,
        showCoverageDiagnostics:
          showCoverageDiagnostics && (canvasTool === 'region' || showOwnershipMap || showInkRegion),
        pendingConflictPixels: pendingConflict?.pixelIndices ?? null,
      });
    }

    setDiagnostics(computeCoverageDiagnostics(bits, res.inkAlpha, 1 << editableSegIdx));
  }, [
    mode,
    isolatedSegments,
    activeGroup,
    regionOverlayOpacity,
    showInkRegion,
    canvasTool,
    showOwnershipMap,
    showCoverageDiagnostics,
    pendingConflict,
    editableSegIdx,
  ]);

  useEffect(() => {
    if (!isOpen || !isRegionReady) return;
    redrawRegionCanvas();
  }, [isOpen, isRegionReady, regionVersion, redrawRegionCanvas]);

  // Keep easing draft input synced when user switches selected segment
  useEffect(() => {
    if (editableSegment) {
      setEasingDraft(editableSegment.easing);
    }
  }, [editableSegment?.id, editableSegment?.easing]);

  const modifiedSegmentIds = useMemo(() => {
    const set = new Set<string>();
    for (const seg of sequence) {
      const base = BASELINE_MAP.get(seg.id);
      if (base && isSegmentModified(seg, base)) {
        set.add(seg.id);
      }
    }
    return set;
  }, [sequence]);

  const modifiedStrokeIndices = useMemo(() => {
    const set = new Set<number>();
    for (const seg of sequence) {
      if (modifiedSegmentIds.has(seg.id)) {
        set.add(seg.strokeIndex);
      }
    }
    return set;
  }, [sequence, modifiedSegmentIds]);

  const isSelectedRegionModified = useMemo(() => {
    const res = regionResourcesRef.current;
    const bits = regionBitsRef.current;
    if (!res || !bits) {
      const base = editableSegment ? BASELINE_MAP.get(editableSegment.id) : undefined;
      return Boolean(editableSegment && base && editableSegment.regionD !== base.regionD);
    }
    return isSegmentRegionModifiedInBits(bits, res.baselineBits, editableSegIdx);
  }, [editableSegment, editableSegIdx, regionVersion]);

  /** Active playback window duration in milliseconds (at 1x speed) */
  const activePlaybackDurationMs = useMemo(() => {
    const totalMs = CALLIGRAPHY_ANIMATION_CONFIG.durationMs;
    if (mode === 'sequence') return totalMs;
    if (isolatedSegments.length === 0) return 600;
    const minStart = Math.min(...isolatedSegments.map((s) => s.start));
    const maxEnd = Math.max(...isolatedSegments.map((s) => s.end));
    return Math.max(420, Math.round((maxEnd - minStart) * totalMs * 1.4));
  }, [mode, isolatedSegments]);

  // Bézier direct-manipulation geometry for the editable segment
  const editablePathGeometry = useMemo(
    () => (editableSegment ? extractPathGeometry(editableSegment.d) : null),
    [editableSegment]
  );

  const selectedNode = useMemo(() => {
    if (!editablePathGeometry || !selectedNodeId) return null;
    return (
      editablePathGeometry.anchors.find((n) => n.id === selectedNodeId) ??
      editablePathGeometry.controls.find((n) => n.id === selectedNodeId) ??
      null
    );
  }, [editablePathGeometry, selectedNodeId]);

  // Arc-length trajectory sampling & perpendicular width handles for local reveal width
  const arcSamplesById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof sampleArcLengthTrajectory>>();
    for (const seg of sequence) {
      if (hasCustomWidthProfile(seg.widthProfile) || seg.id === editableSegment?.id) {
        map.set(seg.id, sampleArcLengthTrajectory(seg.d, 4));
      }
    }
    return map;
  }, [sequence, editableSegment?.id]);

  const activeWidthStops = useMemo<StrokeWidthStop[]>(() => {
    if (!editableSegment) return createDefaultWidthProfile();
    return editableSegment.widthProfile && editableSegment.widthProfile.length >= 2
      ? editableSegment.widthProfile
      : createDefaultWidthProfile();
  }, [editableSegment]);

  const editableWidthHandles = useMemo(() => {
    if (!editableSegment) return [];
    const samples = arcSamplesById.get(editableSegment.id) ?? [];
    return buildWidthHandles(samples, editableSegment.envelopeWidth, activeWidthStops);
  }, [editableSegment, arcSamplesById, activeWidthStops]);

  const editableWidthEnvelopeGuide = useMemo(() => {
    if (!editableSegment) return '';
    const samples = arcSamplesById.get(editableSegment.id) ?? [];
    return buildVariableWidthRibbonPath(
      samples,
      editableSegment.envelopeWidth,
      activeWidthStops,
      1
    );
  }, [editableSegment, arcSamplesById, activeWidthStops]);

  // Reset transient selection state when switching segments
  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedWidthStopIndex(null);
    setPendingConflict(null);
  }, [editableSegment?.id]);

  // Unified Undo / Redo helpers (covers sequence + ink region bitmask diffs)
  const recordUndoSnapshot = useCallback(
    (snapshotSeq: InspectorStrokeSpec[], regionPatch: RegionBitsPatch | null = null) => {
      setHistoryPast((prev) => [
        ...prev.slice(-(MAX_HISTORY - 1)),
        { sequence: cloneSequence(snapshotSeq), regionPatch },
      ]);
      setHistoryFuture([]);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setPendingConflict(null);
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const entry = past[past.length - 1];
      const bits = regionBitsRef.current;
      if (entry.regionPatch && bits) {
        applyRegionPatch(bits, entry.regionPatch, 'before');
        setRegionVersion((v) => v + 1);
      }
      setHistoryFuture((future) => [
        { sequence: cloneSequence(sequenceRef.current), regionPatch: entry.regionPatch },
        ...future.slice(0, MAX_HISTORY - 1),
      ]);
      setSequence(cloneSequence(entry.sequence));
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setPendingConflict(null);
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const entry = future[0];
      const bits = regionBitsRef.current;
      if (entry.regionPatch && bits) {
        applyRegionPatch(bits, entry.regionPatch, 'after');
        setRegionVersion((v) => v + 1);
      }
      setHistoryPast((past) => [
        ...past.slice(-(MAX_HISTORY - 1)),
        { sequence: cloneSequence(sequenceRef.current), regionPatch: entry.regionPatch },
      ]);
      setSequence(cloneSequence(entry.sequence));
      return future.slice(1);
    });
  }, []);

  // Select a canonical stroke (1..14)
  const handleSelectStroke = useCallback(
    (strokeIndex: number, switchToStrokeMode = true) => {
      setSelectedStrokeIndex(strokeIndex);
      setSelectedSubPhaseId(null);
      setSelectedNodeId(null);
      setSelectedWidthStopIndex(null);
      setPendingConflict(null);
      if (switchToStrokeMode) {
        setMode('stroke');
      }
      setIsPlaying(false);
      setProgress(0.75);
    },
    []
  );

  // Replay current stroke (or full sequence) from 0 -> 1
  const handleReplay = useCallback(() => {
    setProgress(0);
    lastFrameRef.current = null;
    setIsPlaying(true);
  }, []);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && progress >= 0.999) {
        setProgress(0);
      }
      lastFrameRef.current = null;
      return !prev;
    });
  }, [progress]);

  // Deterministic requestAnimationFrame playback loop synced with scrubber
  useEffect(() => {
    if (!isOpen || !isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastFrameRef.current = null;
      return;
    }

    const tick = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const deltaMs = now - lastFrameRef.current;
      lastFrameRef.current = now;

      const step = (deltaMs * speed) / activePlaybackDurationMs;
      setProgress((prev) => {
        const next = prev + step;
        if (next >= 1) {
          setIsPlaying(false);
          return 1;
        }
        return next;
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isOpen, isPlaying, speed, activePlaybackDurationMs]);

  // Explicit Ownership Transfer / Allow Overlap handlers (never silently modifies neighbors)
  const handleResolveOwnershipConflict = useCallback(
    (resolution: 'transfer' | 'overlap') => {
      if (!pendingConflict) return;
      const bits = regionBitsRef.current;
      if (!bits) {
        setPendingConflict(null);
        return;
      }

      const startBits = new Uint32Array(bits);
      const startSeq = cloneSequence(sequenceRef.current);
      const targetBit = 1 << pendingConflict.targetSegIdx;
      const affectedSegIndices = new Set<number>([pendingConflict.targetSegIdx]);

      for (const pixelIdx of pendingConflict.pixelIndices) {
        if (resolution === 'transfer') {
          const prevMask = bits[pixelIdx];
          for (let s = 0; s < BASELINE_SEQUENCE.length; s++) {
            if ((prevMask & (1 << s)) !== 0) {
              affectedSegIndices.add(s);
            }
          }
          // Explicitly transfer ownership exclusively to the target phase
          bits[pixelIdx] = targetBit;
        } else {
          // Explicitly allow overlap without stripping previous owner
          bits[pixelIdx] = bits[pixelIdx] | targetBit;
        }
      }

      const patch = buildRegionPatch(startBits, bits);
      if (patch) {
        recordUndoSnapshot(startSeq, patch);
        // Re-trace SVG contour strictly for affected segments only
        const updatedRegionD = new Map<string, string>();
        for (const segIdx of affectedSegIndices) {
          const segId = BASELINE_SEQUENCE[segIdx]?.id;
          if (segId) {
            updatedRegionD.set(segId, traceSegmentRegionPath(bits, segIdx));
          }
        }
        setSequence((prev) =>
          prev.map((seg) => {
            const nextD = updatedRegionD.get(seg.id);
            return nextD !== undefined ? { ...seg, regionD: nextD } : seg;
          })
        );
        setRegionVersion((v) => v + 1);
      }

      setPendingConflict(null);
    },
    [pendingConflict, recordUndoSnapshot]
  );

  // Keyboard shortcuts while inspector is open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inputType =
        target && target.tagName === 'INPUT'
          ? (target as HTMLInputElement).type.toLowerCase()
          : '';
      const isTextOrSelectField =
        !!target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (target.tagName === 'INPUT' &&
            inputType !== 'checkbox' &&
            inputType !== 'radio' &&
            inputType !== 'range' &&
            inputType !== 'button'));
      const isRangeInput = !!target && target.tagName === 'INPUT' && inputType === 'range';
      const isNativeControl =
        !!target &&
        (target.tagName === 'BUTTON' ||
          (target.tagName === 'INPUT' && (inputType === 'checkbox' || inputType === 'radio')));

      // Undo / Redo shortcuts work globally whenever not typing in a text field
      if (!isTextOrSelectField && (e.metaKey || e.ctrlKey)) {
        const lower = e.key.toLowerCase();
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((lower === 'z' && e.shiftKey) || lower === 'y') {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (e.key === 'Escape') {
        if (pendingConflict) {
          setPendingConflict(null);
          return;
        }
        if (selectedNodeId) {
          setSelectedNodeId(null);
          return;
        }
        if (selectedWidthStopIndex !== null) {
          setSelectedWidthStopIndex(null);
          return;
        }
        setIsOpen(false);
        setIsPlaying(false);
        return;
      }

      if (isTextOrSelectField || isRangeInput) return;

      // Enter confirms explicit ownership transfer when a conflict banner is active
      if (e.key === 'Enter' && pendingConflict && !isNativeControl) {
        e.preventDefault();
        handleResolveOwnershipConflict('transfer');
        return;
      }

      // Quick brush switching in Region mode
      if (canvasTool === 'region' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'b') {
          setBrushMode('add');
          return;
        }
        if (lower === 'e') {
          setBrushMode('subtract');
          return;
        }
      }

      // Fine-position selected anchor or Bézier control handle with Arrow keys
      if (
        mode === 'stroke' &&
        canvasTool === 'select' &&
        selectedNodeId &&
        editableSegment &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const nextD = nudgePathPointById(editableSegment.d, selectedNodeId, dx, dy);
        if (nextD !== editableSegment.d) {
          recordUndoSnapshot(sequenceRef.current);
          const targetId = editableSegment.id;
          setSequence((prev) =>
            prev.map((seg) => (seg.id === targetId ? { ...seg, d: nextD } : seg))
          );
        }
        return;
      }

      if (e.key === ' ' && !isNativeControl) {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setProgress((p) => Math.min(1, Number((p + (e.shiftKey ? 0.05 : 0.01)).toFixed(4))));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setProgress((p) => Math.max(0, Number((p - (e.shiftKey ? 0.05 : 0.01)).toFixed(4))));
      } else if (e.key === '[') {
        e.preventDefault();
        handleSelectStroke(selectedStrokeIndex > 1 ? selectedStrokeIndex - 1 : 14, true);
      } else if (e.key === ']') {
        e.preventDefault();
        handleSelectStroke(selectedStrokeIndex < 14 ? selectedStrokeIndex + 1 : 1, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isOpen,
    mode,
    canvasTool,
    pendingConflict,
    selectedNodeId,
    selectedWidthStopIndex,
    editableSegment,
    handleUndo,
    handleRedo,
    handleResolveOwnershipConflict,
    recordUndoSnapshot,
    handleTogglePlay,
    handleSelectStroke,
    selectedStrokeIndex,
  ]);

  // Surgical single-segment updater — preserves all other segments & untouched ink contours
  const updateEditableSegment = useCallback(
    (patch: Partial<InspectorStrokeSpec>, recordHistory = true) => {
      if (!editableSegment) return;
      if (recordHistory) {
        recordUndoSnapshot(sequenceRef.current);
      }
      const targetId = editableSegment.id;
      setSequence((prev) =>
        prev.map((seg) => (seg.id === targetId ? { ...seg, ...patch } : seg))
      );
    },
    [editableSegment, recordUndoSnapshot]
  );

  // Direct-manipulation Bézier point dragging
  const handleNodePointerDown = useCallback(
    (e: React.PointerEvent<SVGGElement>, nodeId: string) => {
      if (canvasTool !== 'select' || !editableSegment || e.button !== 0) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPlaying(false);
      setSelectedNodeId(nodeId);
      setDraggingNodeId(nodeId);
      dragContextRef.current = {
        nodeId,
        segmentId: editableSegment.id,
        startSnapshot: cloneSequence(sequenceRef.current),
        didRecordUndo: false,
      };
    },
    [canvasTool, editableSegment]
  );

  const handleNodePointerMove = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const ctx = dragContextRef.current;
      const svg = svgRef.current;
      if (!ctx || !svg) return;
      e.stopPropagation();

      const svgPt = clientToSvgCoords(svg, e.clientX, e.clientY);
      if (!svgPt) return;

      const currentSeg = sequenceRef.current.find((s) => s.id === ctx.segmentId);
      if (!currentSeg) return;

      const nextD = updatePathPointById(currentSeg.d, ctx.nodeId, svgPt.x, svgPt.y, true);
      if (nextD === currentSeg.d) return;

      if (!ctx.didRecordUndo) {
        recordUndoSnapshot(ctx.startSnapshot);
        ctx.didRecordUndo = true;
      }

      setSequence((prev) =>
        prev.map((seg) => (seg.id === ctx.segmentId ? { ...seg, d: nextD } : seg))
      );
    },
    [recordUndoSnapshot]
  );

  const handleNodePointerUp = useCallback((e: React.PointerEvent<SVGGElement>) => {
    if (dragContextRef.current) {
      e.stopPropagation();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture already released
      }
      dragContextRef.current = null;
      setDraggingNodeId(null);
    }
  }, []);

  // Local Reveal Width perpendicular caliper handle dragging
  const handleWidthHandlePointerDown = useCallback(
    (
      e: React.PointerEvent<SVGGElement>,
      stopIndex: number,
      center: { x: number; y: number },
      normal: { x: number; y: number }
    ) => {
      if (!editableSegment || e.button !== 0) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPlaying(false);
      setSelectedWidthStopIndex(stopIndex);
      setDraggingWidthStopIndex(stopIndex);
      widthDragRef.current = {
        stopIndex,
        segmentId: editableSegment.id,
        center,
        normal,
        baseEnvelopeWidth: editableSegment.envelopeWidth,
        startSnapshot: cloneSequence(sequenceRef.current),
        didRecordUndo: false,
      };
    },
    [editableSegment]
  );

  const handleWidthHandlePointerMove = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      const ctx = widthDragRef.current;
      const svg = svgRef.current;
      if (!ctx || !svg) return;
      e.stopPropagation();

      const svgPt = clientToSvgCoords(svg, e.clientX, e.clientY);
      if (!svgPt) return;

      const dx = svgPt.x - ctx.center.x;
      const dy = svgPt.y - ctx.center.y;
      const projectedHalfW = Math.abs(dx * ctx.normal.x + dy * ctx.normal.y);
      const rawScale = (projectedHalfW * 2) / Math.max(8, ctx.baseEnvelopeWidth);
      const nextScale = Number(
        Math.max(MIN_WIDTH_SCALE, Math.min(MAX_WIDTH_SCALE, rawScale)).toFixed(2)
      );

      if (!ctx.didRecordUndo) {
        recordUndoSnapshot(ctx.startSnapshot);
        ctx.didRecordUndo = true;
      }

      setSequence((prev) =>
        prev.map((seg) => {
          if (seg.id !== ctx.segmentId) return seg;
          const baseStops =
            seg.widthProfile && seg.widthProfile.length >= 2
              ? seg.widthProfile.map((s) => ({ ...s }))
              : createDefaultWidthProfile();
          if (ctx.stopIndex >= 0 && ctx.stopIndex < baseStops.length) {
            baseStops[ctx.stopIndex] = { ...baseStops[ctx.stopIndex], scale: nextScale };
          }
          return { ...seg, widthProfile: baseStops };
        })
      );
    },
    [recordUndoSnapshot]
  );

  const handleWidthHandlePointerUp = useCallback((e: React.PointerEvent<SVGGElement>) => {
    if (widthDragRef.current) {
      e.stopPropagation();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      widthDragRef.current = null;
      setDraggingWidthStopIndex(null);
    }
  }, []);

  const handleUpdateWidthStopScale = useCallback(
    (stopIndex: number, scale: number, recordHistory: boolean) => {
      if (!editableSegment) return;
      const nextScale = Number(
        Math.max(MIN_WIDTH_SCALE, Math.min(MAX_WIDTH_SCALE, scale)).toFixed(2)
      );
      if (recordHistory) {
        recordUndoSnapshot(sequenceRef.current);
      }
      const targetId = editableSegment.id;
      setSequence((prev) =>
        prev.map((seg) => {
          if (seg.id !== targetId) return seg;
          const stops =
            seg.widthProfile && seg.widthProfile.length >= 2
              ? seg.widthProfile.map((s) => ({ ...s }))
              : createDefaultWidthProfile();
          if (stopIndex >= 0 && stopIndex < stops.length) {
            stops[stopIndex] = { ...stops[stopIndex], scale: nextScale };
          }
          return { ...seg, widthProfile: stops };
        })
      );
    },
    [editableSegment, recordUndoSnapshot]
  );

  const handleAddWidthStopAtT = useCallback(
    (tValue?: number) => {
      if (!editableSegment) return;
      recordUndoSnapshot(sequenceRef.current);
      const current = [...activeWidthStops].sort((a, b) => a.t - b.t);
      let insertT = tValue;
      if (insertT === undefined) {
        // Pick midpoint of the largest gap between existing stops
        let maxGap = 0;
        let bestMid = 0.5;
        for (let i = 0; i < current.length - 1; i++) {
          const gap = current[i + 1].t - current[i].t;
          if (gap > maxGap) {
            maxGap = gap;
            bestMid = (current[i].t + current[i + 1].t) * 0.5;
          }
        }
        insertT = Number(bestMid.toFixed(3));
      }
      const clampedT = Math.max(0.02, Math.min(0.98, insertT));
      const interpolatedScale = Number(evaluateWidthScale(current, clampedT).toFixed(2));
      const nextStops = [...current, { t: clampedT, scale: interpolatedScale }].sort(
        (a, b) => a.t - b.t
      );
      const insertedIdx = nextStops.findIndex((s) => s.t === clampedT);
      updateEditableSegment({ widthProfile: nextStops }, false);
      setSelectedWidthStopIndex(insertedIdx >= 0 ? insertedIdx : null);
    },
    [editableSegment, activeWidthStops, recordUndoSnapshot, updateEditableSegment]
  );

  const handleRemoveWidthStop = useCallback(
    (stopIndex: number) => {
      if (!editableSegment || activeWidthStops.length <= 2) return;
      recordUndoSnapshot(sequenceRef.current);
      const nextStops = activeWidthStops.filter((_, idx) => idx !== stopIndex);
      updateEditableSegment({ widthProfile: nextStops }, false);
      setSelectedWidthStopIndex(null);
    },
    [editableSegment, activeWidthStops, recordUndoSnapshot, updateEditableSegment]
  );

  const handleResetWidthProfile = useCallback(() => {
    if (!editableSegment) return;
    const base = BASELINE_MAP.get(editableSegment.id);
    const baselineProfile = base?.widthProfile
      ? base.widthProfile.map((s) => ({ ...s }))
      : undefined;
    updateEditableSegment({ widthProfile: baselineProfile }, true);
    setSelectedWidthStopIndex(null);
  }, [editableSegment, updateEditableSegment]);

  // Edit Ink Region brush painting + hover ownership inspection on the interactive SVG stage
  const updateHoverOwnership = useCallback(
    (svgPt: { x: number; y: number } | null) => {
      const res = regionResourcesRef.current;
      const bits = regionBitsRef.current;
      if (!svgPt || !res || !bits) {
        setHoverOwnershipText(null);
        return;
      }
      const info = inspectPixelOwnership(
        bits,
        res.inkAlpha,
        svgPt.x,
        svgPt.y,
        res.segmentIds.length
      );
      if (!info.isInk) {
        setHoverOwnershipText(null);
        return;
      }
      if (info.ownerIndices.length === 0) {
        setHoverOwnershipText('Unassigned ink');
      } else if (info.ownerIndices.length === 1) {
        const idx = info.ownerIndices[0];
        const sIdx = res.segmentStrokeIndices[idx];
        setHoverOwnershipText(`Owner: #${String(sIdx).padStart(2, '0')} (${res.segmentIds[idx]})`);
      } else {
        const labels = info.ownerIndices
          .map((idx) => `#${String(res.segmentStrokeIndices[idx]).padStart(2, '0')}`)
          .join(' + ');
        setHoverOwnershipText(`Overlap: ${labels}`);
      }
    },
    []
  );

  const handleBrushStagePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (canvasTool !== 'region' || e.button !== 0 || mode !== 'stroke' || !editableSegment) {
        return;
      }
      const res = regionResourcesRef.current;
      const bits = regionBitsRef.current;
      const svg = svgRef.current;
      if (!res || !bits || !svg) return;

      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPlaying(false);

      const svgPt = clientToSvgCoords(svg, e.clientX, e.clientY);
      if (!svgPt) return;
      setCursorSvg(svgPt);

      const startBits = new Uint32Array(bits);
      const startSequence = cloneSequence(sequenceRef.current);

      const result = applyBrushCapsule(
        bits,
        res.inkAlpha,
        editableSegIdx,
        svgPt.x,
        svgPt.y,
        svgPt.x,
        svgPt.y,
        brushSize * 0.5,
        brushMode,
        res.segmentIds.length
      );

      brushDragRef.current = {
        targetSegIdx: editableSegIdx,
        targetSegmentId: editableSegment.id,
        targetStrokeIndex: editableSegment.strokeIndex,
        lastSvgX: svgPt.x,
        lastSvgY: svgPt.y,
        startBits,
        startSequence,
        didMutateBits: result.changedPixels > 0,
        lastTraceMs: performance.now(),
      };

      if (result.conflictPixelIndices.length > 0) {
        setPendingConflict((prev) => {
          const sameTarget = prev && prev.targetSegIdx === editableSegIdx;
          const pixelIndices = sameTarget
            ? new Set<number>(prev.pixelIndices)
            : new Set<number>();
          const ownerCounts = sameTarget
            ? new Map<number, number>(prev.ownerCounts)
            : new Map<number, number>();
          for (const pIdx of result.conflictPixelIndices) {
            if (!pixelIndices.has(pIdx)) {
              pixelIndices.add(pIdx);
              const otherMask = bits[pIdx] & ~(1 << editableSegIdx);
              for (let s = 0; s < res.segmentIds.length; s++) {
                if ((otherMask & (1 << s)) !== 0) {
                  ownerCounts.set(s, (ownerCounts.get(s) ?? 0) + 1);
                }
              }
            }
          }
          return {
            targetSegIdx: editableSegIdx,
            targetSegmentId: editableSegment.id,
            targetStrokeIndex: editableSegment.strokeIndex,
            pixelIndices,
            ownerCounts,
          };
        });
      }

      if (result.changedPixels > 0) {
        const nextRegionD = traceSegmentRegionPath(bits, editableSegIdx);
        const targetId = editableSegment.id;
        setSequence((prev) =>
          prev.map((seg) => (seg.id === targetId ? { ...seg, regionD: nextRegionD } : seg))
        );
        setRegionVersion((v) => v + 1);
      }
    },
    [canvasTool, mode, editableSegment, editableSegIdx, brushSize, brushMode]
  );

  const handleBrushStagePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg) return;
      const svgPt = clientToSvgCoords(svg, e.clientX, e.clientY);
      if (canvasTool === 'region') {
        setCursorSvg(svgPt);
      }
      if (canvasTool === 'region' || showOwnershipMap) {
        updateHoverOwnership(svgPt);
      }

      const bctx = brushDragRef.current;
      const res = regionResourcesRef.current;
      const bits = regionBitsRef.current;
      if (!bctx || !res || !bits || !svgPt) return;

      e.stopPropagation();
      const result = applyBrushCapsule(
        bits,
        res.inkAlpha,
        bctx.targetSegIdx,
        bctx.lastSvgX,
        bctx.lastSvgY,
        svgPt.x,
        svgPt.y,
        brushSize * 0.5,
        brushMode,
        res.segmentIds.length
      );
      bctx.lastSvgX = svgPt.x;
      bctx.lastSvgY = svgPt.y;

      if (result.conflictPixelIndices.length > 0) {
        setPendingConflict((prev) => {
          const sameTarget = prev && prev.targetSegIdx === bctx.targetSegIdx;
          const pixelIndices = sameTarget
            ? new Set<number>(prev.pixelIndices)
            : new Set<number>();
          const ownerCounts = sameTarget
            ? new Map<number, number>(prev.ownerCounts)
            : new Map<number, number>();
          for (const pIdx of result.conflictPixelIndices) {
            if (!pixelIndices.has(pIdx)) {
              pixelIndices.add(pIdx);
              const otherMask = bits[pIdx] & ~(1 << bctx.targetSegIdx);
              for (let s = 0; s < res.segmentIds.length; s++) {
                if ((otherMask & (1 << s)) !== 0) {
                  ownerCounts.set(s, (ownerCounts.get(s) ?? 0) + 1);
                }
              }
            }
          }
          return {
            targetSegIdx: bctx.targetSegIdx,
            targetSegmentId: bctx.targetSegmentId,
            targetStrokeIndex: bctx.targetStrokeIndex,
            pixelIndices,
            ownerCounts,
          };
        });
      }

      if (result.changedPixels > 0) {
        bctx.didMutateBits = true;
        // Immediate pixel canvas redraw for crisp 60fps painting feel
        redrawRegionCanvas();
        // Throttle live SVG contour re-trace during drag for smooth real-time mask preview
        const now = performance.now();
        if (now - bctx.lastTraceMs >= 70) {
          bctx.lastTraceMs = now;
          const nextRegionD = traceSegmentRegionPath(bits, bctx.targetSegIdx);
          const targetId = bctx.targetSegmentId;
          setSequence((prev) =>
            prev.map((seg) => (seg.id === targetId ? { ...seg, regionD: nextRegionD } : seg))
          );
        }
      }
    },
    [canvasTool, showOwnershipMap, updateHoverOwnership, brushSize, brushMode, redrawRegionCanvas]
  );

  const handleBrushStagePointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const bctx = brushDragRef.current;
      const bits = regionBitsRef.current;
      if (!bctx) return;

      e.stopPropagation();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      brushDragRef.current = null;

      if (bctx.didMutateBits && bits) {
        const patch = buildRegionPatch(bctx.startBits, bits);
        if (patch) {
          recordUndoSnapshot(bctx.startSequence, patch);
        }
        const finalRegionD = traceSegmentRegionPath(bits, bctx.targetSegIdx);
        const targetId = bctx.targetSegmentId;
        setSequence((prev) =>
          prev.map((seg) => (seg.id === targetId ? { ...seg, regionD: finalRegionD } : seg))
        );
        setRegionVersion((v) => v + 1);
      }
    },
    [recordUndoSnapshot]
  );

  // Canvas panning & zoom interactions (Pan tool, middle-mouse drag, or dragging empty canvas when zoomed)
  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const allowPan =
        canvasTool === 'pan' ||
        e.button === 1 ||
        (e.button === 0 && zoom > 1 && canvasTool !== 'region');
      if (!allowPan) {
        setSelectedNodeId(null);
        setSelectedWidthStopIndex(null);
        return;
      }
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panContextRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
    },
    [canvasTool, zoom, pan]
  );

  const handleStagePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const pctx = panContextRef.current;
    if (!pctx) return;
    const dx = e.clientX - pctx.startClientX;
    const dy = e.clientY - pctx.startClientY;
    setPan({ x: Math.round(pctx.startPanX + dx), y: Math.round(pctx.startPanY + dy) });
  }, []);

  const handleStagePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (panContextRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      panContextRef.current = null;
      setIsPanning(false);
    }
  }, []);

  const handleStageWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom((prev) => {
      const next = e.deltaY < 0 ? prev * 1.15 : prev / 1.15;
      return Math.max(0.75, Math.min(4, Number(next.toFixed(2))));
    });
  }, []);

  const handleResetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleStepZoom = useCallback((direction: 'in' | 'out') => {
    setZoom((prev) => {
      if (direction === 'in') {
        const next = ZOOM_LEVELS.find((z) => z > prev + 0.05);
        return next ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
      }
      const lower = [...ZOOM_LEVELS].reverse().find((z) => z < prev - 0.05);
      return lower ?? ZOOM_LEVELS[0];
    });
  }, []);

  const handleScaleWidths = useCallback(
    (delta: number) => {
      if (!editableSegment) return;
      updateEditableSegment({
        tipWidth: Math.max(4, Math.min(40, editableSegment.tipWidth + delta)),
        bodyWidth: Math.max(8, Math.min(60, editableSegment.bodyWidth + delta)),
        envelopeWidth: Math.max(12, Math.min(96, editableSegment.envelopeWidth + delta)),
      });
    },
    [editableSegment, updateEditableSegment]
  );

  // Reset ONLY the selected phase's ink region back to baseline (preserving other strokes)
  const handleResetSelectedRegion = useCallback(() => {
    if (!editableSegment) return;
    const base = BASELINE_MAP.get(editableSegment.id);
    if (!base) return;

    const res = regionResourcesRef.current;
    const bits = regionBitsRef.current;
    let patch: RegionBitsPatch | null = null;
    if (res && bits) {
      const startBits = new Uint32Array(bits);
      const bit = 1 << editableSegIdx;
      const n = bits.length;
      for (let i = 0; i < n; i++) {
        bits[i] = (bits[i] & ~bit) | (res.baselineBits[i] & bit);
      }
      patch = buildRegionPatch(startBits, bits);
    }

    recordUndoSnapshot(sequenceRef.current, patch);
    const targetId = editableSegment.id;
    setSequence((prev) =>
      prev.map((seg) => (seg.id === targetId ? { ...seg, regionD: base.regionD } : seg))
    );
    setPendingConflict(null);
    setRegionVersion((v) => v + 1);
  }, [editableSegment, editableSegIdx, recordUndoSnapshot]);

  const handleResetEditableSegment = useCallback(() => {
    if (!editableSegment) return;
    const base = BASELINE_MAP.get(editableSegment.id);
    if (!base) return;

    const res = regionResourcesRef.current;
    const bits = regionBitsRef.current;
    let patch: RegionBitsPatch | null = null;
    if (res && bits) {
      const startBits = new Uint32Array(bits);
      const bit = 1 << editableSegIdx;
      const n = bits.length;
      for (let i = 0; i < n; i++) {
        bits[i] = (bits[i] & ~bit) | (res.baselineBits[i] & bit);
      }
      patch = buildRegionPatch(startBits, bits);
    }

    recordUndoSnapshot(sequenceRef.current, patch);
    setSequence((prev) =>
      prev.map((seg) => (seg.id === editableSegment.id ? { ...base } : seg))
    );
    setPendingConflict(null);
    setRegionVersion((v) => v + 1);
  }, [editableSegment, editableSegIdx, recordUndoSnapshot]);

  const handleResetSelectedStroke = useCallback(() => {
    const strokeIds = new Set<string>(
      sequenceRef.current
        .filter((seg) => seg.strokeIndex === selectedStrokeIndex)
        .map((seg) => seg.id)
    );
    if (strokeIds.size === 0) return;

    const res = regionResourcesRef.current;
    const bits = regionBitsRef.current;
    let patch: RegionBitsPatch | null = null;
    if (res && bits) {
      const startBits = new Uint32Array(bits);
      let mask = 0;
      for (const id of strokeIds) {
        const idx = SEGMENT_INDEX_MAP.get(id);
        if (idx !== undefined) mask |= 1 << idx;
      }
      const n = bits.length;
      for (let i = 0; i < n; i++) {
        bits[i] = (bits[i] & ~mask) | (res.baselineBits[i] & mask);
      }
      patch = buildRegionPatch(startBits, bits);
    }

    recordUndoSnapshot(sequenceRef.current, patch);
    setSequence((prev) =>
      prev.map((seg) => {
        if (!strokeIds.has(seg.id)) return seg;
        const base = BASELINE_MAP.get(seg.id);
        return base ? { ...base } : seg;
      })
    );
    setPendingConflict(null);
    setRegionVersion((v) => v + 1);
  }, [selectedStrokeIndex, recordUndoSnapshot]);

  const handleResetAll = useCallback(() => {
    const res = regionResourcesRef.current;
    const bits = regionBitsRef.current;
    let patch: RegionBitsPatch | null = null;
    if (res && bits) {
      const startBits = new Uint32Array(bits);
      bits.set(res.baselineBits);
      patch = buildRegionPatch(startBits, bits);
    }
    recordUndoSnapshot(sequenceRef.current, patch);
    setSequence(cloneSequence(BASELINE_SEQUENCE));
    setPendingConflict(null);
    setRegionVersion((v) => v + 1);
  }, [recordUndoSnapshot]);

  // Automatic localStorage draft persistence whenever manual adjustments exist
  const persistCurrentDraftNow = useCallback((seq: InspectorStrokeSpec[], modCount: number) => {
    if (modCount <= 0) return;
    const draft: StoredInspectorDraft = {
      version: 1,
      savedAt: new Date().toISOString(),
      modifiedCount: modCount,
      sequence: cloneSequence(seq),
    };
    if (writeStoredInspectorDraft(draft)) {
      setStoredDraft(draft);
      setShowDraftBanner(false);
      setDraftNotice(`Auto-saved at ${formatDraftTime(draft.savedAt)}`);
    }
  }, []);

  useEffect(() => {
    if (modifiedSegmentIds.size === 0) return;
    const timer = window.setTimeout(() => {
      persistCurrentDraftNow(sequence, modifiedSegmentIds.size);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [sequence, modifiedSegmentIds.size, persistCurrentDraftNow]);

  // Flush any pending edits synchronously before a page refresh or unload
  useEffect(() => {
    const onBeforeUnload = () => {
      const currentSeq = sequenceRef.current;
      let modCount = 0;
      for (const seg of currentSeq) {
        const base = BASELINE_MAP.get(seg.id);
        if (base && isSegmentModified(seg, base)) modCount++;
      }
      if (modCount > 0) {
        writeStoredInspectorDraft({
          version: 1,
          savedAt: new Date().toISOString(),
          modifiedCount: modCount,
          sequence: cloneSequence(currentSeq),
        });
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const handleRestoreDraft = useCallback(() => {
    const draft = readStoredInspectorDraft() ?? storedDraft;
    if (!draft) {
      setShowDraftBanner(false);
      setStoredDraft(null);
      return;
    }

    const restoredSeq = mergeDraftWithBaseline(draft.sequence);
    const res = regionResourcesRef.current;
    const bits = regionBitsRef.current;
    let patch: RegionBitsPatch | null = null;
    if (res && bits) {
      const startBits = new Uint32Array(bits);
      const nextBits = rasterizeRegionsIntoBits(res.inkAlpha, restoredSeq);
      bits.set(nextBits);
      patch = buildRegionPatch(startBits, bits);
    }

    recordUndoSnapshot(sequenceRef.current, patch);
    setSequence(restoredSeq);
    setPendingConflict(null);
    setShowDraftBanner(false);
    setDraftNotice(`Restored draft from ${formatDraftTime(draft.savedAt)}`);
    setRegionVersion((v) => v + 1);
  }, [storedDraft, recordUndoSnapshot]);

  const handleClearDraft = useCallback(() => {
    clearStoredInspectorDraft();
    setStoredDraft(null);
    setShowDraftBanner(false);
    setDraftNotice('Local draft cleared');
  }, []);

  const revisedConfigText = useMemo(
    () =>
      formatRevisedConfigExport(
        sequence,
        BASELINE_SEQUENCE,
        CALLIGRAPHY_ANIMATION_CONFIG.durationMs,
        CALLIGRAPHY_ANIMATION_CONFIG.delayMs,
        exportScope
      ),
    [sequence, exportScope]
  );

  const handleSelectAllExportText = useCallback(() => {
    setShowExportPreview(true);
    window.requestAnimationFrame(() => {
      const el = exportTextareaRef.current;
      if (!el) return;
      el.focus();
      el.select();
      el.setSelectionRange(0, el.value.length);
    });
  }, []);

  const handleDownloadJson = useCallback(() => {
    const json = formatRevisedJsonExport(
      sequence,
      BASELINE_SEQUENCE,
      CALLIGRAPHY_ANIMATION_CONFIG.durationMs,
      CALLIGRAPHY_ANIMATION_CONFIG.delayMs
    );
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'rui-calligraphy-config.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [sequence]);

  const handleCopyConfig = useCallback(async () => {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(revisedConfigText);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2000);
    } catch {
      // Fallback for embedded preview iframes where Clipboard API permissions are restricted:
      // surface and select the plain-text field so manual Cmd+C / Ctrl+C works immediately.
      handleSelectAllExportText();
      setCopyStatus('manual-select');
      window.setTimeout(() => setCopyStatus('idle'), 3500);
    }
  }, [revisedConfigText, handleSelectAllExportText]);

  /**
   * Compute per-segment normalized local progress [0..1] for the SVG mask & overlays.
   */
  const renderedSegments = useMemo(() => {
    if (mode === 'sequence') {
      return sequence.map((seg) => {
        const span = Math.max(0.001, seg.end - seg.start);
        const localP = Math.max(0, Math.min(1, (progress - seg.start) / span));
        const offsets = computeLayerDashOffsets(localP, seg.easing);
        const isHighlighted = seg.strokeIndex === selectedStrokeIndex;
        return { seg, localP, offsets, isHighlighted, isPriorContext: false };
      });
    }

    const isolatedIds = new Set(isolatedSegments.map((s) => s.id));
    const minStart =
      isolatedSegments.length > 0 ? Math.min(...isolatedSegments.map((s) => s.start)) : 0;
    const maxEnd =
      isolatedSegments.length > 0 ? Math.max(...isolatedSegments.map((s) => s.end)) : 1;
    const windowSpan = Math.max(0.001, maxEnd - minStart);
    const currentTimelineT = minStart + progress * windowSpan;

    const firstIsolatedIdx = sequence.findIndex((s) => isolatedIds.has(s.id));

    return sequence
      .map((seg, idx) => {
        if (isolatedIds.has(seg.id)) {
          const span = Math.max(0.001, seg.end - seg.start);
          const localP = Math.max(0, Math.min(1, (currentTimelineT - seg.start) / span));
          const offsets = computeLayerDashOffsets(localP, seg.easing);
          return { seg, localP, offsets, isHighlighted: true, isPriorContext: false };
        }
        if (showPriorStrokes && idx < firstIsolatedIdx) {
          return {
            seg,
            localP: 1,
            offsets: { tipOffset: 0, bodyOffset: 0, envelopeOffset: 0, isActive: true },
            isHighlighted: false,
            isPriorContext: true,
          };
        }
        return null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [mode, sequence, progress, isolatedSegments, selectedStrokeIndex, showPriorStrokes]);

  const highlightedTrajectories = useMemo(() => {
    const targets = mode === 'stroke' ? isolatedSegments : sequence;
    return targets.map((seg) => ({
      seg,
      geom: getTrajectoryArrows(seg.d),
      isPrimary:
        mode === 'stroke'
          ? !selectedSubPhaseId || seg.id === selectedSubPhaseId
          : seg.strokeIndex === selectedStrokeIndex,
    }));
  }, [mode, isolatedSegments, sequence, selectedSubPhaseId, selectedStrokeIndex]);

  const editableBaseline = editableSegment ? BASELINE_MAP.get(editableSegment.id) : undefined;
  const isEditableModified = Boolean(
    editableSegment && editableBaseline && isSegmentModified(editableSegment, editableBaseline)
  );
  const isEasingValid = Boolean(parseCubicBezier(easingDraft));

  // Readout of timeline ms
  const totalDurationMs = CALLIGRAPHY_ANIMATION_CONFIG.durationMs;
  const activeTimelineMs = useMemo(() => {
    if (mode === 'sequence') {
      return Math.round(progress * totalDurationMs);
    }
    if (isolatedSegments.length === 0) return 0;
    const minStart = Math.min(...isolatedSegments.map((s) => s.start));
    const maxEnd = Math.max(...isolatedSegments.map((s) => s.end));
    return Math.round((minStart + progress * (maxEnd - minStart)) * totalDurationMs);
  }, [mode, progress, isolatedSegments, totalDurationMs]);

  // Human-readable summary of pending ownership conflict
  const conflictOwnerSummary = useMemo(() => {
    if (!pendingConflict) return '';
    const entries = Array.from<[number, number]>(pendingConflict.ownerCounts.entries()).sort(
      (a, b) => b[1] - a[1]
    );
    return entries
      .map(([segIdx, count]) => {
        const seg = BASELINE_SEQUENCE[segIdx];
        if (!seg) return `${count} px`;
        return `Stroke ${String(seg.strokeIndex).padStart(2, '0')} (${seg.id}, ${count} px)`;
      })
      .join(', ');
  }, [pendingConflict]);

  // Helper: render 3-layer concentric brush front (supports uniform OR variable local widthProfile)
  const renderThreeLayerBrushFront = (
    seg: InspectorStrokeSpec,
    offsets: { tipOffset: number; bodyOffset: number; envelopeOffset: number; isActive: boolean },
    colors: { tip: string; body: string; envelope: string }
  ) => {
    const useRibbon = hasCustomWidthProfile(seg.widthProfile);
    if (!useRibbon) {
      return (
        <>
          <path
            d={seg.d}
            fill="none"
            stroke={colors.envelope}
            strokeWidth={seg.envelopeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray="1.02 1.08"
            strokeDashoffset={offsets.envelopeOffset}
          />
          <path
            d={seg.d}
            fill="none"
            stroke={colors.body}
            strokeWidth={seg.bodyWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray="1.02 1.08"
            strokeDashoffset={offsets.bodyOffset}
          />
          <path
            d={seg.d}
            fill="none"
            stroke={colors.tip}
            strokeWidth={seg.tipWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray="1.02 1.08"
            strokeDashoffset={offsets.tipOffset}
          />
        </>
      );
    }

    const samples = arcSamplesById.get(seg.id) ?? sampleArcLengthTrajectory(seg.d, 4);
    const tipP = Math.max(0, Math.min(1, (1.04 - offsets.tipOffset) / 1.04));
    const bodyP = Math.max(0, Math.min(1, (1.04 - offsets.bodyOffset) / 1.04));
    const envP = Math.max(0, Math.min(1, (1.04 - offsets.envelopeOffset) / 1.04));

    const envRibbon = buildVariableWidthRibbonPath(samples, seg.envelopeWidth, seg.widthProfile, envP);
    const bodyRibbon = buildVariableWidthRibbonPath(samples, seg.bodyWidth, seg.widthProfile, bodyP);
    const tipRibbon = buildVariableWidthRibbonPath(samples, seg.tipWidth, seg.widthProfile, tipP);

    return (
      <>
        {envRibbon && <path d={envRibbon} fill={colors.envelope} />}
        {bodyRibbon && <path d={bodyRibbon} fill={colors.body} />}
        {tipRibbon && <path d={tipRibbon} fill={colors.tip} />}
      </>
    );
  };

  if (!import.meta.env.DEV) {
    return null;
  }

  return (
    <>
      {/* Unobtrusive development-only launch control in bottom-right corner */}
      {!isOpen && !hideLauncher && (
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
            onClick={() => setIsOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#141413] hover:text-[#9E2A2B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Stroke Inspector</span>
          </button>
          {modifiedSegmentIds.size > 0 ? (
            <span className="font-mono-archival text-[10px] text-[#9E2A2B] tabular-nums whitespace-nowrap">
              · {modifiedSegmentIds.size} edited
            </span>
          ) : storedDraft ? (
            <span className="font-mono-archival text-[10px] text-[#B45309] whitespace-nowrap">
              · draft saved
            </span>
          ) : null}
        </div>
      )}

      {/* Full Development Stroke Inspection Studio Overlay */}
      {isOpen && (
        <div
          id="calligraphy-stroke-inspector-modal"
          className="fixed inset-0 z-50 bg-[#141413]/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Calligraphy Stroke Inspector"
        >
          <div className="w-full max-w-[1380px] h-[min(92vh,880px)] bg-[#FBFBFA] border border-[#D8D5CB] shadow-2xl flex flex-col overflow-hidden text-[#141413]">
            {/* Top Studio Header Bar */}
            <header className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 border-b border-[#E6E4DD] bg-[#F7F6F1] shrink-0">
              <div className="flex items-baseline gap-3 min-w-0">
                <h2 className="font-serif-body text-lg font-medium tracking-tight text-[#141413] whitespace-nowrap">
                  Calligraphy Stroke Inspector
                </h2>
                <span className="hidden sm:inline font-mono-archival text-[11px] text-[#78756E] whitespace-nowrap">
                  Development preview · Baseline preserved
                </span>
              </div>

              {/* Mode Switcher */}
              <div
                className="inline-flex items-center bg-[#EBE9E1] p-0.5 border border-[#DFDCD2]"
                role="tablist"
                aria-label="Inspection mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'stroke'}
                  onClick={() => {
                    setMode('stroke');
                    setIsPlaying(false);
                  }}
                  className={`px-3 py-1 text-xs font-mono-archival tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mode === 'stroke'
                      ? 'bg-[#FBFBFA] text-[#141413] shadow-2xs'
                      : 'text-[#6B6963] hover:text-[#141413]'
                  }`}
                >
                  Stroke Inspection
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'sequence'}
                  onClick={() => {
                    setMode('sequence');
                    setIsPlaying(false);
                  }}
                  className={`px-3 py-1 text-xs font-mono-archival tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mode === 'sequence'
                      ? 'bg-[#FBFBFA] text-[#141413] shadow-2xs'
                      : 'text-[#6B6963] hover:text-[#141413]'
                  }`}
                >
                  Full Sequence
                </button>
              </div>

              {/* Primary Studio Actions */}
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex items-center border border-[#DDDAD0] bg-[#FBFBFA]">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={historyPast.length === 0}
                    title="Undo (Ctrl/Cmd+Z)"
                    aria-label="Undo"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono-archival text-[#141413] hover:bg-[#F4F3EE] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">Undo</span>
                  </button>
                  <span className="w-px h-4 bg-[#E6E4DD]" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={historyFuture.length === 0}
                    title="Redo (Ctrl/Cmd+Shift+Z)"
                    aria-label="Redo"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono-archival text-[#141413] hover:bg-[#F4F3EE] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">Redo</span>
                  </button>
                </div>

                {modifiedStrokeIndices.has(selectedStrokeIndex) && (
                  <button
                    type="button"
                    onClick={handleResetSelectedStroke}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono-archival text-[#9E2A2B] hover:bg-[#F4F3EE] border border-[#DDDAD0] bg-[#FBFBFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset #{String(selectedStrokeIndex).padStart(2, '0')}</span>
                  </button>
                )}

                {modifiedSegmentIds.size > 0 && (
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono-archival text-[#6B6963] hover:text-[#141413] border border-[#DDDAD0] bg-[#FBFBFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Reset All ({modifiedSegmentIds.size})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleDownloadJson}
                  title="Download complete configuration as JSON"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono-archival border border-[#DDDAD0] bg-[#FBFBFA] text-[#141413] hover:border-[#141413] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download JSON</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyConfig}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-mono-archival bg-[#141413] text-[#FBFBFA] hover:bg-[#2B2B28] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copyStatus === 'copied' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#86EFAC]" />
                      <span>Copied</span>
                    </>
                  ) : copyStatus === 'manual-select' ? (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[#FCD34D]" />
                      <span>Press ⌘C / Ctrl+C</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Config</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    setIsPlaying(false);
                  }}
                  aria-label="Close stroke inspector"
                  className="p-1.5 text-[#6B6963] hover:text-[#141413] hover:bg-[#EBE9E1] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </header>

            {/* Unsaved Local Draft Restoration Banner */}
            {showDraftBanner && storedDraft && (
              <div
                role="status"
                data-banner="unsaved-draft"
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-2 border-b border-[#E5D3B3] bg-[#FDF8EC] text-xs shrink-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <History className="w-3.5 h-3.5 text-[#9A6700] shrink-0" />
                  <span className="font-mono-archival text-[11px] text-[#5C4410]">
                    Unsaved local draft found ({storedDraft.modifiedCount} modified phase
                    {storedDraft.modifiedCount === 1 ? '' : 's'} · saved{' '}
                    {formatDraftTime(storedDraft.savedAt)}).
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleRestoreDraft}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono-archival bg-[#141413] text-[#FBFBFA] hover:bg-[#2B2B28] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <History className="w-3 h-3" />
                    <span>Restore Unsaved Draft</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearDraft}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono-archival border border-[#D8C7A6] bg-[#FBFBFA] text-[#78350F] hover:border-[#78350F] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear Draft</span>
                  </button>
                </div>
              </div>
            )}

            {/* Main 2-Column Studio Body */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_430px] overflow-hidden">
              {/* LEFT COLUMN: Interactive Artwork Stage + Scrub Deck */}
              <div className="flex flex-col min-h-0 min-w-0 border-b lg:border-b-0 lg:border-r border-[#E6E4DD] bg-[#F5F4EE]">
                {/* Quiet Stage Utility Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#E6E4DD] bg-[#FBFBFA] shrink-0">
                  <div className="flex items-center gap-2 text-xs font-mono-archival text-[#5A5852] tabular-nums min-w-0">
                    {mode === 'stroke' ? (
                      <>
                        <span className="text-[#9E2A2B] font-semibold shrink-0">
                          Stroke {String(selectedStrokeIndex).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        {hoverOwnershipText && (canvasTool === 'region' || showOwnershipMap) ? (
                          <span
                            className="text-[#1D4ED8] truncate max-w-[260px]"
                            data-readout="hover-ownership"
                          >
                            {hoverOwnershipText}
                          </span>
                        ) : selectedNode && canvasTool === 'select' ? (
                          <>
                            <span className="text-[#1D4ED8] whitespace-nowrap">
                              {selectedNode.label} ({selectedNode.x}, {selectedNode.y})
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedNodeId(null)}
                              className="text-[10px] text-[#78756E] hover:text-[#141413] underline cursor-pointer"
                            >
                              Done
                            </button>
                          </>
                        ) : (
                          <span className="truncate max-w-[230px] font-serif-body text-sm text-[#141413]">
                            {activeGroup?.shortTitle}
                          </span>
                        )}
                      </>
                    ) : (
                      <span>Full 14-stroke sequence · 22 bounded phases</span>
                    )}
                  </div>

                  {/* Tool Switcher: Path (Bézier) | Region (Mask Brush) | Width (Local Caliper) | Pan + Zoom */}
                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      className="inline-flex items-center border border-[#DFDCD2] bg-[#F4F3EE] p-0.5"
                      role="group"
                      aria-label="Canvas tool"
                    >
                      <button
                        type="button"
                        onClick={() => setCanvasTool('select')}
                        title="Direct Selection Tool (drag Bézier anchors and handles)"
                        aria-label="Direct Selection Tool"
                        aria-pressed={canvasTool === 'select'}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono-archival transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          canvasTool === 'select'
                            ? 'bg-[#FBFBFA] text-[#141413] shadow-2xs'
                            : 'text-[#6B6963] hover:text-[#141413]'
                        }`}
                      >
                        <MousePointer2 className="w-3 h-3" />
                        <span>Path</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('stroke');
                          setIsPlaying(false);
                          setCanvasTool('region');
                          setShowInkRegion(true);
                        }}
                        title="Edit Ink Region (paint Add / Subtract ink pixels)"
                        aria-label="Edit Ink Region Tool"
                        aria-pressed={canvasTool === 'region'}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono-archival transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          canvasTool === 'region'
                            ? 'bg-[#1D4ED8] text-[#FBFBFA] shadow-2xs'
                            : 'text-[#6B6963] hover:text-[#141413]'
                        }`}
                      >
                        <Brush className="w-3 h-3" />
                        <span>Region</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('stroke');
                          setIsPlaying(false);
                          setCanvasTool('width');
                          setShowWidthHandles(true);
                        }}
                        title="Local Reveal Width (drag perpendicular width handles along trajectory)"
                        aria-label="Local Reveal Width Tool"
                        aria-pressed={canvasTool === 'width'}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono-archival transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          canvasTool === 'width'
                            ? 'bg-[#0F766E] text-[#FBFBFA] shadow-2xs'
                            : 'text-[#6B6963] hover:text-[#141413]'
                        }`}
                      >
                        <MoveHorizontal className="w-3 h-3" />
                        <span>Width</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCanvasTool('pan')}
                        title="Pan Tool (drag canvas to inspect zoomed details)"
                        aria-label="Pan Tool"
                        aria-pressed={canvasTool === 'pan'}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono-archival transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          canvasTool === 'pan'
                            ? 'bg-[#FBFBFA] text-[#141413] shadow-2xs'
                            : 'text-[#6B6963] hover:text-[#141413]'
                        }`}
                      >
                        <Hand className="w-3 h-3" />
                        <span>Pan</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-0.5 border border-[#DFDCD2] bg-[#FBFBFA] px-1 py-0.5">
                      <button
                        type="button"
                        onClick={() => handleStepZoom('out')}
                        disabled={zoom <= ZOOM_LEVELS[0]}
                        aria-label="Zoom out"
                        className="p-1 text-[#5A5852] hover:text-[#141413] disabled:opacity-35 cursor-pointer"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono-archival text-[11px] tabular-nums w-9 text-center text-[#5A5852]">
                        {zoom}×
                      </span>
                      <button
                        type="button"
                        onClick={() => handleStepZoom('in')}
                        disabled={zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                        aria-label="Zoom in"
                        className="p-1 text-[#5A5852] hover:text-[#141413] disabled:opacity-35 cursor-pointer"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                      {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
                        <button
                          type="button"
                          onClick={handleResetView}
                          title="Reset zoom and pan"
                          aria-label="Reset view"
                          className="p-1 ml-0.5 border-l border-[#E6E4DD] text-[#5A5852] hover:text-[#9E2A2B] cursor-pointer"
                        >
                          <Maximize2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Contextual Compact Brush Sub-Bar when Edit Ink Region mode is active */}
                {canvasTool === 'region' && mode === 'stroke' && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-1.5 border-b border-[#E6E4DD] bg-[#F7F6F1] text-xs font-mono-archival shrink-0"
                    data-toolbar="ink-region-bar"
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setBrushMode('add')}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] border transition-colors whitespace-nowrap cursor-pointer ${
                          brushMode === 'add'
                            ? 'bg-[#1D4ED8] text-[#FBFBFA] border-[#1D4ED8]'
                            : 'bg-[#FBFBFA] text-[#5A5852] border-[#DFDCD2] hover:text-[#141413]'
                        }`}
                      >
                        <Brush className="w-3 h-3" />
                        <span>Add (B)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBrushMode('subtract')}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] border transition-colors whitespace-nowrap cursor-pointer ${
                          brushMode === 'subtract'
                            ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                            : 'bg-[#FBFBFA] text-[#5A5852] border-[#DFDCD2] hover:text-[#141413]'
                        }`}
                      >
                        <Eraser className="w-3 h-3" />
                        <span>Subtract (E)</span>
                      </button>
                      <span className="text-[#D8D5CB]" aria-hidden="true">
                        |
                      </span>
                      <span className="text-[11px] text-[#5A5852] tabular-nums whitespace-nowrap">
                        Size {brushSize}px
                      </span>
                      <input
                        type="range"
                        min={6}
                        max={96}
                        step={2}
                        value={brushSize}
                        aria-label="Quick brush size"
                        onChange={(e) => setBrushSize(parseInt(e.target.value, 10))}
                        className="w-24 accent-[#1D4ED8] cursor-pointer h-1.5"
                      />
                    </div>
                    <span className="text-[11px] text-[#78756E] whitespace-nowrap">
                      Ink-only mask · Original PNG alpha preserved
                    </span>
                  </div>
                )}

                {/* Explicit Ownership Conflict Banner (never silently overwrites neighboring strokes) */}
                {pendingConflict && pendingConflict.pixelIndices.size > 0 && (
                  <div
                    role="alert"
                    data-banner="ownership-conflict"
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#E5B887] bg-[#FFFBEB] text-xs shrink-0"
                  >
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                      <span className="font-mono-archival text-[11px] leading-snug text-[#78350F]">
                        {pendingConflict.pixelIndices.size} ink px already owned by{' '}
                        <strong>{conflictOwnerSummary}</strong>. Transfer to Stroke{' '}
                        {String(pendingConflict.targetStrokeIndex).padStart(2, '0')}?
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleResolveOwnershipConflict('transfer')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono-archival bg-[#141413] text-[#FBFBFA] hover:bg-[#2B2B28] whitespace-nowrap cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        <span>
                          Transfer to #{String(pendingConflict.targetStrokeIndex).padStart(2, '0')}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveOwnershipConflict('overlap')}
                        className="px-2 py-1 text-[11px] font-mono-archival border border-[#D6C7B2] bg-[#FBFBFA] text-[#78350F] hover:border-[#78350F] whitespace-nowrap cursor-pointer"
                      >
                        Allow Overlap
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingConflict(null)}
                        className="px-2 py-1 text-[11px] font-mono-archival text-[#6B6963] hover:text-[#141413] whitespace-nowrap cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Artwork Inspection & Direct-Manipulation Canvas */}
                <div
                  className={`flex-1 min-h-0 overflow-hidden relative flex items-center justify-center p-4 sm:p-6 select-none touch-none ${
                    isPanning
                      ? 'cursor-grabbing'
                      : canvasTool === 'pan' || (zoom > 1 && canvasTool !== 'region')
                        ? 'cursor-grab'
                        : canvasTool === 'region'
                          ? 'cursor-none'
                          : 'cursor-default'
                  }`}
                  onPointerDown={handleStagePointerDown}
                  onPointerMove={handleStagePointerMove}
                  onPointerUp={handleStagePointerUp}
                  onPointerCancel={handleStagePointerUp}
                  onWheel={handleStageWheel}
                >
                  <div
                    className="relative bg-[#FBFBFA] border border-[#E4E1D8] shadow-2xs shrink-0"
                    style={{
                      width: 'min(520px, 100%)',
                      aspectRatio: `${CALLIGRAPHY_ARTWORK_BOUNDS.aspectRatio}`,
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      transformOrigin: 'center center',
                    }}
                  >
                    {/* Subtle archival registration grid */}
                    <div
                      className="pointer-events-none absolute inset-0 opacity-45"
                      style={{
                        backgroundImage:
                          'radial-gradient(#C8C4B8 0.75px, transparent 0.75px)',
                        backgroundSize: '24px 24px',
                      }}
                      aria-hidden="true"
                    />

                    {/* LAYER STACK A: Base SVG (Underlay + Live Masked PNG + Reveal Mask) */}
                    <svg
                      viewBox={CALLIGRAPHY_ARTWORK_BOUNDS.viewBox}
                      className="relative block w-full h-full overflow-visible pointer-events-none select-none"
                      aria-hidden="true"
                    >
                      <defs>
                        {sequence.map((seg) => (
                          <clipPath
                            key={`clip-${seg.id}`}
                            id={`${clipPrefix}-${seg.id}`}
                            clipPathUnits="userSpaceOnUse"
                          >
                            <path d={seg.regionD} clipRule="evenodd" />
                          </clipPath>
                        ))}

                        <mask
                          id={maskId}
                          maskUnits="userSpaceOnUse"
                          x="0"
                          y="0"
                          width={CALLIGRAPHY_ARTWORK_BOUNDS.naturalWidth}
                          height={CALLIGRAPHY_ARTWORK_BOUNDS.naturalHeight}
                        >
                          <rect
                            x="0"
                            y="0"
                            width={CALLIGRAPHY_ARTWORK_BOUNDS.naturalWidth}
                            height={CALLIGRAPHY_ARTWORK_BOUNDS.naturalHeight}
                            fill="#000000"
                          />
                          {renderedSegments.map(({ seg, offsets }) => {
                            if (!offsets.isActive) return null;
                            return (
                              <g
                                key={`mask-${seg.id}`}
                                clipPath={`url(#${clipPrefix}-${seg.id})`}
                              >
                                {renderThreeLayerBrushFront(seg, offsets, {
                                  tip: '#ffffff',
                                  body: '#ffffff',
                                  envelope: '#ffffff',
                                })}
                              </g>
                            );
                          })}
                        </mask>
                      </defs>

                      {/* Original untouched artwork underlay at adjustable opacity */}
                      {showOriginalUnderlay && (
                        <image
                          href={CALLIGRAPHY_ASSET_PATH}
                          x={0}
                          y={0}
                          width={CALLIGRAPHY_ARTWORK_BOUNDS.naturalWidth}
                          height={CALLIGRAPHY_ARTWORK_BOUNDS.naturalHeight}
                          preserveAspectRatio="xMidYMid meet"
                          opacity={underlayOpacity}
                        />
                      )}

                      {/* Live masked original calligraphy PNG (original alpha channel preserved) */}
                      <image
                        href={CALLIGRAPHY_ASSET_PATH}
                        x={0}
                        y={0}
                        width={CALLIGRAPHY_ARTWORK_BOUNDS.naturalWidth}
                        height={CALLIGRAPHY_ARTWORK_BOUNDS.naturalHeight}
                        preserveAspectRatio="xMidYMid meet"
                        mask={`url(#${maskId})`}
                      />

                      {/* Active reveal mask visualization (3-layer concentric brush front) */}
                      {showActiveMask && (
                        <g data-overlay="active-mask">
                          {renderedSegments
                            .filter((item) => !item.isPriorContext && item.offsets.isActive)
                            .map(({ seg, offsets }) => (
                              <g key={`vis-mask-${seg.id}`}>
                                {/* Faint unclipped envelope guide so width vs contour clip is obvious */}
                                {hasCustomWidthProfile(seg.widthProfile) ? (
                                  (() => {
                                    const envP = Math.max(
                                      0,
                                      Math.min(1, (1.04 - offsets.envelopeOffset) / 1.04)
                                    );
                                    const samples =
                                      arcSamplesById.get(seg.id) ??
                                      sampleArcLengthTrajectory(seg.d, 4);
                                    const ribbon = buildVariableWidthRibbonPath(
                                      samples,
                                      seg.envelopeWidth,
                                      seg.widthProfile,
                                      envP
                                    );
                                    return ribbon ? (
                                      <path d={ribbon} fill="rgba(180, 83, 9, 0.22)" />
                                    ) : null;
                                  })()
                                ) : (
                                  <path
                                    d={seg.d}
                                    fill="none"
                                    stroke="rgba(180, 83, 9, 0.25)"
                                    strokeWidth={seg.envelopeWidth}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    pathLength={1}
                                    strokeDasharray="1.02 1.08"
                                    strokeDashoffset={offsets.envelopeOffset}
                                  />
                                )}
                                {/* Clipped concentric wet-brush layers */}
                                <g clipPath={`url(#${clipPrefix}-${seg.id})`}>
                                  {renderThreeLayerBrushFront(seg, offsets, {
                                    envelope: 'rgba(217, 119, 6, 0.30)',
                                    body: 'rgba(180, 83, 9, 0.34)',
                                    tip: 'rgba(158, 42, 43, 0.52)',
                                  })}
                                </g>
                              </g>
                            ))}
                        </g>
                      )}
                    </svg>

                    {/* LAYER STACK B: Pixel-exact Ink Region, Ownership Map & Coverage Diagnostics Canvas */}
                    <canvas
                      ref={regionCanvasRef}
                      width={REGION_GRID.width}
                      height={REGION_GRID.height}
                      data-overlay="ink-region-canvas"
                      className="pointer-events-none absolute inset-0 w-full h-full"
                    />

                    {/* LAYER STACK C: Crisp Interactive Vector Overlay SVG (Contours, Trajectory, Width Calipers, Bézier Handles, Brush Cursor) */}
                    <svg
                      ref={svgRef}
                      viewBox={CALLIGRAPHY_ARTWORK_BOUNDS.viewBox}
                      className="absolute inset-0 block w-full h-full overflow-visible select-none"
                      aria-label="Calligraphy stroke inspection canvas"
                      onPointerDown={handleBrushStagePointerDown}
                      onPointerMove={handleBrushStagePointerMove}
                      onPointerUp={handleBrushStagePointerUp}
                      onPointerCancel={handleBrushStagePointerUp}
                      onPointerLeave={() => {
                        setCursorSvg(null);
                        setHoverOwnershipText(null);
                      }}
                    >
                      {/* Dashed contour outline of assigned ink region */}
                      {showInkRegion && (
                        <g className="pointer-events-none" data-overlay="ink-region">
                          {(mode === 'stroke' ? isolatedSegments : sequence).map((seg) => {
                            const isPrimary =
                              mode === 'stroke' || seg.strokeIndex === selectedStrokeIndex;
                            const s = 1 / zoom;
                            return (
                              <path
                                key={`region-outline-${seg.id}`}
                                d={seg.regionD}
                                fillRule="evenodd"
                                fill="none"
                                stroke={isPrimary ? '#1D4ED8' : 'rgba(29, 78, 216, 0.28)'}
                                strokeWidth={(isPrimary ? 2.1 : 1.1) * s}
                                strokeDasharray={`${6 * s} ${4 * s}`}
                              />
                            );
                          })}
                        </g>
                      )}

                      {/* Smooth local reveal width envelope guide (visible in Width mode or when Width handles enabled) */}
                      {mode === 'stroke' &&
                        editableSegment &&
                        (showWidthHandles || canvasTool === 'width') &&
                        editableWidthEnvelopeGuide && (
                          <path
                            d={editableWidthEnvelopeGuide}
                            fill="rgba(15, 118, 110, 0.10)"
                            stroke="#0F766E"
                            strokeWidth={1.6 / zoom}
                            strokeDasharray={`${5 / zoom} ${3 / zoom}`}
                            className="pointer-events-none"
                            data-overlay="width-envelope-guide"
                          />
                        )}

                      {/* Stroke trajectory centerline with directional arrows */}
                      {showTrajectory && (
                        <g data-overlay="trajectory">
                          {highlightedTrajectories.map(({ seg, geom, isPrimary }) => {
                            const isSiblingPhase =
                              mode === 'stroke' &&
                              editableSegment &&
                              seg.id !== editableSegment.id;
                            const canClickAddWidth =
                              mode === 'stroke' &&
                              canvasTool === 'width' &&
                              editableSegment?.id === seg.id;
                            const s = 1 / zoom;
                            return (
                              <g
                                key={`traj-${seg.id}`}
                                opacity={isPrimary ? 1 : 0.42}
                                className={
                                  isSiblingPhase || canClickAddWidth
                                    ? 'cursor-pointer'
                                    : 'pointer-events-none'
                                }
                                onPointerDown={
                                  isSiblingPhase
                                    ? (e) => {
                                        e.stopPropagation();
                                        setSelectedSubPhaseId(seg.id);
                                      }
                                    : canClickAddWidth
                                      ? (e) => {
                                          if (e.button !== 0 || !svgRef.current) return;
                                          e.stopPropagation();
                                          const pt = clientToSvgCoords(
                                            svgRef.current,
                                            e.clientX,
                                            e.clientY
                                          );
                                          if (!pt) return;
                                          const samples = arcSamplesById.get(seg.id) ?? [];
                                          const nearest = findNearestArcLengthT(
                                            samples,
                                            pt.x,
                                            pt.y
                                          );
                                          if (nearest && nearest.dist < 24) {
                                            handleAddWidthStopAtT(nearest.t);
                                          }
                                        }
                                      : undefined
                                }
                              >
                                {(isSiblingPhase || canClickAddWidth) && (
                                  <path
                                    d={seg.d}
                                    fill="none"
                                    stroke="transparent"
                                    strokeWidth={18 * s}
                                  />
                                )}
                                <path
                                  d={seg.d}
                                  fill="none"
                                  stroke="#FBFBFA"
                                  strokeWidth={(isPrimary ? 5.2 : 3.2) * s}
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity={0.78}
                                />
                                <path
                                  d={seg.d}
                                  fill="none"
                                  stroke="#9E2A2B"
                                  strokeWidth={(isPrimary ? 2.4 : 1.5) * s}
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                                {(!showAnchorPoints ||
                                  mode !== 'stroke' ||
                                  canvasTool !== 'select' ||
                                  isSiblingPhase) &&
                                  geom.start && (
                                    <circle
                                      cx={geom.start.x}
                                      cy={geom.start.y}
                                      r={(isPrimary ? 5.2 : 3.6) * s}
                                      fill="#9E2A2B"
                                      stroke="#FBFBFA"
                                      strokeWidth={1.5 * s}
                                    />
                                  )}
                                {(!showAnchorPoints ||
                                  mode !== 'stroke' ||
                                  canvasTool !== 'select' ||
                                  isSiblingPhase) &&
                                  geom.end && (
                                    <rect
                                      x={geom.end.x - (isPrimary ? 3.8 : 2.8) * s}
                                      y={geom.end.y - (isPrimary ? 3.8 : 2.8) * s}
                                      width={(isPrimary ? 7.6 : 5.6) * s}
                                      height={(isPrimary ? 7.6 : 5.6) * s}
                                      fill="#FBFBFA"
                                      stroke="#9E2A2B"
                                      strokeWidth={1.5 * s}
                                    />
                                  )}
                                {isPrimary &&
                                  geom.arrows.map((arr, idx) => (
                                    <polygon
                                      key={`arr-${seg.id}-${idx}`}
                                      points={`${-6 * s},${-4.2 * s} ${7 * s},0 ${-6 * s},${4.2 * s}`}
                                      fill="#9E2A2B"
                                      stroke="#FBFBFA"
                                      strokeWidth={1.1 * s}
                                      transform={`translate(${arr.x}, ${arr.y}) rotate(${arr.angleDeg})`}
                                    />
                                  ))}
                              </g>
                            );
                          })}
                        </g>
                      )}

                      {/* Draggable Perpendicular Local Reveal Width Handles */}
                      {mode === 'stroke' &&
                        editableSegment &&
                        (showWidthHandles || canvasTool === 'width') &&
                        editableWidthHandles.length > 0 && (() => {
                          const s = 1 / zoom;
                          const interactive = canvasTool === 'width' || showWidthHandles;
                          return (
                            <g data-overlay="width-handles">
                              {editableWidthHandles.map((h) => {
                                const isSel = selectedWidthStopIndex === h.index;
                                const isDrag = draggingWidthStopIndex === h.index;
                                const dSize = (isSel ? 6.2 : 5.0) * s;
                                const diamondPts = (pt: { x: number; y: number }) =>
                                  `${pt.x},${pt.y - dSize} ${pt.x + dSize},${pt.y} ${pt.x},${pt.y + dSize} ${pt.x - dSize},${pt.y}`;
                                return (
                                  <g key={`wh-${h.index}`}>
                                    {/* Perpendicular caliper strut */}
                                    <line
                                      x1={h.negHandle.x}
                                      y1={h.negHandle.y}
                                      x2={h.posHandle.x}
                                      y2={h.posHandle.y}
                                      stroke={isSel ? '#0F766E' : '#14B8A6'}
                                      strokeWidth={(isSel ? 2.2 : 1.5) * s}
                                      className="pointer-events-none"
                                    />
                                    <circle
                                      cx={h.center.x}
                                      cy={h.center.y}
                                      r={2.4 * s}
                                      fill="#0F766E"
                                      className="pointer-events-none"
                                    />

                                    {/* Positive-side & negative-side draggable caliper diamonds */}
                                    {[
                                      { side: 'pos', pt: h.posHandle },
                                      { side: 'neg', pt: h.negHandle },
                                    ].map(({ side, pt }) => (
                                      <g
                                        key={`wh-${h.index}-${side}`}
                                        data-width-handle={`${h.index}-${side}`}
                                        data-selected={isSel ? 'true' : 'false'}
                                        onPointerDown={
                                          interactive
                                            ? (e) =>
                                                handleWidthHandlePointerDown(
                                                  e,
                                                  h.index,
                                                  h.center,
                                                  h.normal
                                                )
                                            : undefined
                                        }
                                        onPointerMove={handleWidthHandlePointerMove}
                                        onPointerUp={handleWidthHandlePointerUp}
                                        onPointerCancel={handleWidthHandlePointerUp}
                                        onDoubleClick={(e) => {
                                          e.stopPropagation();
                                          handleUpdateWidthStopScale(h.index, 1, true);
                                        }}
                                        className={
                                          interactive
                                            ? isDrag
                                              ? 'cursor-grabbing'
                                              : 'cursor-ew-resize'
                                            : 'pointer-events-none'
                                        }
                                      >
                                        <circle cx={pt.x} cy={pt.y} r={14 * s} fill="transparent" />
                                        <polygon
                                          points={diamondPts(pt)}
                                          fill={isSel ? '#0F766E' : '#FBFBFA'}
                                          stroke={isSel ? '#FBFBFA' : '#0F766E'}
                                          strokeWidth={2 * s}
                                        />
                                      </g>
                                    ))}
                                  </g>
                                );
                              })}
                            </g>
                          );
                        })()}

                      {/* Direct-Manipulation Bézier Anchors (squares) & Control Handles (circles) */}
                      {mode === 'stroke' &&
                        canvasTool === 'select' &&
                        editableSegment &&
                        editablePathGeometry &&
                        (showAnchorPoints || showCurveHandles) && (() => {
                          const s = 1 / zoom;
                          return (
                            <g data-overlay="bezier-editor">
                              {showCurveHandles &&
                                editablePathGeometry.connectors.map((line) => {
                                  const isLinkedSelected = selectedNodeId === line.ctrlNodeId;
                                  return (
                                    <line
                                      key={line.id}
                                      x1={line.x1}
                                      y1={line.y1}
                                      x2={line.x2}
                                      y2={line.y2}
                                      stroke={isLinkedSelected ? '#1D4ED8' : '#3B82F6'}
                                      strokeWidth={(isLinkedSelected ? 2.1 : 1.5) * s}
                                      strokeOpacity={isLinkedSelected ? 0.95 : 0.78}
                                      className="pointer-events-none"
                                      data-overlay="handle-connector"
                                    />
                                  );
                                })}

                              {showAnchorPoints &&
                                editablePathGeometry.anchors.map((node) => {
                                  const isSelected = selectedNodeId === node.id;
                                  const isDragging = draggingNodeId === node.id;
                                  const half = (isSelected ? 6.5 : 5.5) * s;
                                  const hitHalf = 14 * s;
                                  return (
                                    <g
                                      key={node.id}
                                      data-bezier-node={node.id}
                                      data-node-kind={node.kind}
                                      data-selected={isSelected ? 'true' : 'false'}
                                      onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                                      onPointerMove={handleNodePointerMove}
                                      onPointerUp={handleNodePointerUp}
                                      onPointerCancel={handleNodePointerUp}
                                      className={isDragging ? 'cursor-grabbing' : 'cursor-move'}
                                    >
                                      <rect
                                        x={node.x - hitHalf}
                                        y={node.y - hitHalf}
                                        width={hitHalf * 2}
                                        height={hitHalf * 2}
                                        fill="transparent"
                                      />
                                      {isSelected && (
                                        <rect
                                          x={node.x - (half + 3.5 * s)}
                                          y={node.y - (half + 3.5 * s)}
                                          width={(half + 3.5 * s) * 2}
                                          height={(half + 3.5 * s) * 2}
                                          fill="none"
                                          stroke="#9E2A2B"
                                          strokeWidth={1.6 * s}
                                          strokeOpacity={0.45}
                                        />
                                      )}
                                      <rect
                                        x={node.x - half}
                                        y={node.y - half}
                                        width={half * 2}
                                        height={half * 2}
                                        fill={isSelected ? '#9E2A2B' : '#FBFBFA'}
                                        stroke={isSelected ? '#FBFBFA' : '#9E2A2B'}
                                        strokeWidth={(isSelected ? 2.2 : 2.1) * s}
                                      />
                                      {node.kind === 'start' && !isSelected && (
                                        <circle
                                          cx={node.x}
                                          cy={node.y}
                                          r={2.2 * s}
                                          fill="#9E2A2B"
                                          className="pointer-events-none"
                                        />
                                      )}
                                    </g>
                                  );
                                })}

                              {showCurveHandles &&
                                editablePathGeometry.controls.map((node) => {
                                  const isSelected = selectedNodeId === node.id;
                                  const isDragging = draggingNodeId === node.id;
                                  const r = (isSelected ? 6.5 : 5.4) * s;
                                  return (
                                    <g
                                      key={node.id}
                                      data-bezier-node={node.id}
                                      data-node-kind={node.kind}
                                      data-selected={isSelected ? 'true' : 'false'}
                                      onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                                      onPointerMove={handleNodePointerMove}
                                      onPointerUp={handleNodePointerUp}
                                      onPointerCancel={handleNodePointerUp}
                                      className={isDragging ? 'cursor-grabbing' : 'cursor-move'}
                                    >
                                      <circle cx={node.x} cy={node.y} r={14 * s} fill="transparent" />
                                      {isSelected && (
                                        <circle
                                          cx={node.x}
                                          cy={node.y}
                                          r={r + 3.5 * s}
                                          fill="none"
                                          stroke="#1D4ED8"
                                          strokeWidth={1.6 * s}
                                          strokeOpacity={0.45}
                                        />
                                      )}
                                      <circle
                                        cx={node.x}
                                        cy={node.y}
                                        r={r}
                                        fill={isSelected ? '#1D4ED8' : '#FBFBFA'}
                                        stroke={isSelected ? '#FBFBFA' : '#1D4ED8'}
                                        strokeWidth={(isSelected ? 2.2 : 2.1) * s}
                                      />
                                    </g>
                                  );
                                })}
                            </g>
                          );
                        })()}

                      {/* Interactive numbered stroke badges (1..14) directly on the artwork */}
                      {showStrokeNumbers && (
                        <g data-overlay="stroke-numbers">
                          {strokeGroups.map((group) => {
                            const anchor = STROKE_BADGE_ANCHORS[group.strokeIndex];
                            if (!anchor) return null;
                            const isSelected = group.strokeIndex === selectedStrokeIndex;
                            const isModified = modifiedStrokeIndices.has(group.strokeIndex);
                            const ownHex =
                              STROKE_OWNERSHIP_COLORS[group.strokeIndex]?.hex ?? '#9E2A2B';
                            return (
                              <g
                                key={`badge-${group.strokeIndex}`}
                                transform={`translate(${anchor.x}, ${anchor.y})`}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectStroke(group.strokeIndex, true);
                                }}
                                className="cursor-pointer"
                                role="button"
                                tabIndex={0}
                                aria-label={`Select stroke ${group.strokeIndex}: ${group.shortTitle}`}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleSelectStroke(group.strokeIndex, true);
                                  }
                                }}
                              >
                                <circle
                                  r={isSelected ? 19 : 16}
                                  fill={
                                    isSelected
                                      ? showOwnershipMap
                                        ? ownHex
                                        : '#9E2A2B'
                                      : '#FBFBFA'
                                  }
                                  stroke={
                                    isSelected
                                      ? '#FBFBFA'
                                      : showOwnershipMap
                                        ? ownHex
                                        : isModified
                                          ? '#9E2A2B'
                                          : '#141413'
                                  }
                                  strokeWidth={isSelected ? 2.5 : isModified || showOwnershipMap ? 2.6 : 1.8}
                                />
                                <text
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                  fill={isSelected ? '#FBFBFA' : '#141413'}
                                  fontSize={isSelected ? 16 : 14}
                                  fontFamily="var(--font-mono)"
                                  fontWeight={600}
                                >
                                  {group.strokeIndex}
                                </text>
                              </g>
                            );
                          })}
                        </g>
                      )}

                      {/* Live Brush Outline Cursor when Edit Ink Region mode is active */}
                      {canvasTool === 'region' && mode === 'stroke' && cursorSvg && (
                        <g className="pointer-events-none" data-overlay="brush-cursor">
                          <circle
                            cx={cursorSvg.x}
                            cy={cursorSvg.y}
                            r={brushSize * 0.5}
                            fill={
                              brushMode === 'add'
                                ? 'rgba(29, 78, 216, 0.12)'
                                : 'rgba(20, 20, 19, 0.10)'
                            }
                            stroke="#FBFBFA"
                            strokeWidth={3 / zoom}
                          />
                          <circle
                            cx={cursorSvg.x}
                            cy={cursorSvg.y}
                            r={brushSize * 0.5}
                            fill="none"
                            stroke={brushMode === 'add' ? '#1D4ED8' : '#141413'}
                            strokeWidth={1.6 / zoom}
                            strokeDasharray={
                              brushMode === 'subtract' ? `${4 / zoom} ${3 / zoom}` : undefined
                            }
                          />
                          <circle
                            cx={cursorSvg.x}
                            cy={cursorSvg.y}
                            r={1.6 / zoom}
                            fill={brushMode === 'add' ? '#1D4ED8' : '#141413'}
                          />
                        </g>
                      )}
                    </svg>
                  </div>
                </div>

                {/* Playback & Scrub Deck */}
                <div className="px-4 py-3 border-t border-[#E6E4DD] bg-[#FBFBFA] shrink-0 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleTogglePlay}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono-archival bg-[#141413] text-[#FBFBFA] hover:bg-[#2B2B28] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isPlaying ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>Play</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleReplay}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono-archival border border-[#DDDAD0] bg-[#FBFBFA] text-[#141413] hover:border-[#141413] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{mode === 'stroke' ? 'Replay Stroke' : 'Replay All'}</span>
                      </button>

                      <div className="flex items-center border border-[#DDDAD0] bg-[#F4F3EE] p-0.5 ml-1">
                        {PLAYBACK_SPEEDS.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setSpeed(s)}
                            className={`px-2 py-1 text-[11px] font-mono-archival tabular-nums transition-colors cursor-pointer ${
                              speed === s
                                ? 'bg-[#FBFBFA] text-[#141413] shadow-2xs'
                                : 'text-[#6B6963] hover:text-[#141413]'
                            }`}
                          >
                            {s}×
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 font-mono-archival text-xs text-[#5A5852] tabular-nums">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setProgress((p) => Math.max(0, Number((p - 0.02).toFixed(4))));
                        }}
                        aria-label="Step back 2 percent"
                        className="p-1 border border-[#DDDAD0] hover:border-[#141413] text-[#141413] cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="min-w-[92px] text-center">
                        {Math.round(progress * 100)}% · {activeTimelineMs}ms
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setProgress((p) => Math.min(1, Number((p + 0.02).toFixed(4))));
                        }}
                        aria-label="Step forward 2 percent"
                        className="p-1 border border-[#DDDAD0] hover:border-[#141413] text-[#141413] cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* High-Precision Scrubber */}
                  <div className="flex items-center gap-3">
                    <span className="font-mono-archival text-[10px] text-[#78756E] tabular-nums w-6">
                      0%
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.002}
                      value={progress}
                      aria-label="Reveal progress scrubber"
                      onChange={(e) => {
                        setIsPlaying(false);
                        setProgress(parseFloat(e.target.value));
                      }}
                      className="flex-1 accent-[#9E2A2B] cursor-pointer h-1.5"
                    />
                    <span className="font-mono-archival text-[10px] text-[#78756E] tabular-nums w-8 text-right">
                      100%
                    </span>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Stroke Selector, Ink Region & Ownership, Local Width, Overlays, Phase Params, Export */}
              <aside className="min-h-0 overflow-y-auto bg-[#FBFBFA] divide-y divide-[#E6E4DD]">
                {/* 1. Stroke Selector (1..14) */}
                <section className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-mono-archival text-[11px] uppercase tracking-[0.14em] text-[#6B6963]">
                      14 Canonical Strokes
                    </h3>
                    <span className="font-mono-archival text-[11px] text-[#78756E] tabular-nums">
                      Selected #{String(selectedStrokeIndex).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="grid grid-cols-7 gap-1.5">
                    {strokeGroups.map((group) => {
                      const isSelected = group.strokeIndex === selectedStrokeIndex;
                      const isModified = modifiedStrokeIndices.has(group.strokeIndex);
                      return (
                        <button
                          key={group.strokeIndex}
                          type="button"
                          onClick={() => handleSelectStroke(group.strokeIndex, true)}
                          title={`Stroke ${group.strokeIndex}: ${group.shortTitle}`}
                          className={`relative h-9 font-mono-archival text-xs tabular-nums border transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#9E2A2B] text-[#FBFBFA] border-[#9E2A2B]'
                              : isModified
                                ? 'bg-[#FBFBFA] text-[#9E2A2B] border-[#9E2A2B]'
                                : 'bg-[#FBFBFA] text-[#141413] border-[#DFDCD2] hover:border-[#141413]'
                          }`}
                        >
                          {String(group.strokeIndex).padStart(2, '0')}
                        </button>
                      );
                    })}
                  </div>

                  {activeGroup && (
                    <div className="pt-1 space-y-2">
                      <p className="font-serif-body text-sm text-[#141413]">
                        {activeGroup.shortTitle}
                      </p>

                      {activeGroup.segments.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSubPhaseId(null);
                              setIsPlaying(false);
                            }}
                            className={`px-2.5 py-1 text-[11px] font-mono-archival border transition-colors whitespace-nowrap cursor-pointer ${
                              selectedSubPhaseId === null
                                ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                                : 'bg-[#FBFBFA] text-[#5A5852] border-[#DFDCD2] hover:border-[#141413]'
                            }`}
                          >
                            All phases ({activeGroup.segments.length})
                          </button>
                          {activeGroup.segments.map((seg, idx) => {
                            const letter = String.fromCharCode(97 + idx);
                            const isSubSelected = selectedSubPhaseId === seg.id;
                            const isSubMod = modifiedSegmentIds.has(seg.id);
                            return (
                              <button
                                key={seg.id}
                                type="button"
                                onClick={() => {
                                  setSelectedSubPhaseId(seg.id);
                                  setMode('stroke');
                                  setIsPlaying(false);
                                }}
                                className={`px-2.5 py-1 text-[11px] font-mono-archival border transition-colors whitespace-nowrap cursor-pointer ${
                                  isSubSelected
                                    ? 'bg-[#9E2A2B] text-[#FBFBFA] border-[#9E2A2B]'
                                    : isSubMod
                                      ? 'bg-[#FBFBFA] text-[#9E2A2B] border-[#9E2A2B]'
                                      : 'bg-[#FBFBFA] text-[#5A5852] border-[#DFDCD2] hover:border-[#141413]'
                                }`}
                              >
                                {String(activeGroup.strokeIndex).padStart(2, '0')}
                                {letter}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* 2. Interactive Ink Region & Stroke Ownership Controls */}
                <InkRegionControlSection
                  isRegionMode={canvasTool === 'region'}
                  onActivateRegionMode={() => {
                    setMode('stroke');
                    setIsPlaying(false);
                    setCanvasTool('region');
                    setShowInkRegion(true);
                  }}
                  brushMode={brushMode}
                  onChangeBrushMode={setBrushMode}
                  brushSize={brushSize}
                  onChangeBrushSize={setBrushSize}
                  regionOverlayOpacity={regionOverlayOpacity}
                  onChangeRegionOverlayOpacity={setRegionOverlayOpacity}
                  showOwnershipMap={showOwnershipMap}
                  onToggleOwnershipMap={setShowOwnershipMap}
                  showCoverageDiagnostics={showCoverageDiagnostics}
                  onToggleCoverageDiagnostics={setShowCoverageDiagnostics}
                  diagnostics={diagnostics}
                  isRegionReady={isRegionReady}
                  isSelectedRegionModified={isSelectedRegionModified}
                  onResetSelectedRegion={handleResetSelectedRegion}
                  selectedStrokeIndex={selectedStrokeIndex}
                  editableSegmentId={editableSegment?.id}
                />

                {/* 3. Local Reveal Width Control Points */}
                {editableSegment && (
                  <LocalWidthControlSection
                    editableSegment={editableSegment}
                    isWidthMode={canvasTool === 'width'}
                    onActivateWidthMode={() => {
                      setMode('stroke');
                      setIsPlaying(false);
                      setCanvasTool('width');
                      setShowWidthHandles(true);
                    }}
                    showWidthHandles={showWidthHandles}
                    onToggleWidthHandles={setShowWidthHandles}
                    activeStops={activeWidthStops}
                    selectedWidthStopIndex={selectedWidthStopIndex}
                    onSelectWidthStop={setSelectedWidthStopIndex}
                    onUpdateStopScale={handleUpdateWidthStopScale}
                    onBeginSliderDrag={() => recordUndoSnapshot(sequenceRef.current)}
                    onAddWidthStop={() => handleAddWidthStopAtT()}
                    onRemoveWidthStop={handleRemoveWidthStop}
                    onResetWidthProfile={handleResetWidthProfile}
                  />
                )}

                {/* 4. Diagnostic Overlay Toggles */}
                <section className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-mono-archival text-[11px] uppercase tracking-[0.14em] text-[#6B6963]">
                      Inspection Overlays
                    </h3>
                    <Eye className="w-3.5 h-3.5 text-[#8A877F]" aria-hidden="true" />
                  </div>

                  <div className="space-y-2 pb-1">
                    <label className="flex items-center justify-between text-xs text-[#141413] cursor-pointer">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={showOriginalUnderlay}
                          onChange={(e) => setShowOriginalUnderlay(e.target.checked)}
                          className="accent-[#9E2A2B] cursor-pointer"
                        />
                        <span>Original artwork underlay</span>
                      </span>
                      <span className="font-mono-archival text-[11px] text-[#6B6963] tabular-nums">
                        {Math.round(underlayOpacity * 100)}%
                      </span>
                    </label>
                    {showOriginalUnderlay && (
                      <input
                        type="range"
                        min={0.05}
                        max={0.65}
                        step={0.01}
                        value={underlayOpacity}
                        aria-label="Original artwork underlay opacity"
                        onChange={(e) => setUnderlayOpacity(parseFloat(e.target.value))}
                        className="w-full accent-[#141413] cursor-pointer h-1.5"
                      />
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-[#141413]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showTrajectory}
                        onChange={(e) => setShowTrajectory(e.target.checked)}
                        className="accent-[#9E2A2B] cursor-pointer"
                      />
                      <span>Trajectory</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAnchorPoints}
                        onChange={(e) => setShowAnchorPoints(e.target.checked)}
                        className="accent-[#9E2A2B] cursor-pointer"
                      />
                      <span>Anchor points</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showCurveHandles}
                        onChange={(e) => setShowCurveHandles(e.target.checked)}
                        className="accent-[#1D4ED8] cursor-pointer"
                      />
                      <span>Curve handles</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showInkRegion}
                        onChange={(e) => setShowInkRegion(e.target.checked)}
                        className="accent-[#1D4ED8] cursor-pointer"
                      />
                      <span>Ink contours</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showActiveMask}
                        onChange={(e) => setShowActiveMask(e.target.checked)}
                        className="accent-[#B45309] cursor-pointer"
                      />
                      <span>Reveal mask</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showStrokeNumbers}
                        onChange={(e) => setShowStrokeNumbers(e.target.checked)}
                        className="accent-[#141413] cursor-pointer"
                      />
                      <span>Stroke numbers</span>
                    </label>

                    {mode === 'stroke' && (
                      <label className="flex items-center gap-2 cursor-pointer col-span-2 pt-0.5">
                        <input
                          type="checkbox"
                          checked={showPriorStrokes}
                          onChange={(e) => setShowPriorStrokes(e.target.checked)}
                          className="accent-[#141413] cursor-pointer"
                        />
                        <span>Show prior strokes (1–{Math.max(1, selectedStrokeIndex - 1)})</span>
                      </label>
                    )}
                  </div>
                </section>

                {/* 5. Targeted Single-Phase Parameter Adjustments */}
                {editableSegment && (
                  <section className="p-4 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-mono-archival text-[11px] uppercase tracking-[0.14em] text-[#6B6963]">
                          Phase Parameters
                        </h3>
                        <p className="font-mono-archival text-[11px] text-[#141413] truncate mt-0.5">
                          {editableSegment.id}
                        </p>
                      </div>
                      {isEditableModified && (
                        <button
                          type="button"
                          onClick={handleResetEditableSegment}
                          className="text-[11px] font-mono-archival text-[#9E2A2B] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Reset phase
                        </button>
                      )}
                    </div>

                    {/* Timing Controls */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-[11px] font-mono-archival text-[#6B6963]">
                        <span>Timing Window</span>
                        <span className="tabular-nums">
                          {Math.round(editableSegment.start * totalDurationMs)}ms →{' '}
                          {Math.round(editableSegment.end * totalDurationMs)}ms (
                          {Math.round(
                            (editableSegment.end - editableSegment.start) * totalDurationMs
                          )}
                          ms)
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="flex justify-between text-[11px] font-mono-archival text-[#5A5852]">
                            <span>Start</span>
                            <span className="tabular-nums">
                              {editableSegment.start.toFixed(3)}
                            </span>
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(0.005, Number((editableSegment.end - 0.005).toFixed(3)))}
                            step={0.002}
                            value={editableSegment.start}
                            onPointerDown={() => recordUndoSnapshot(sequenceRef.current)}
                            onChange={(e) =>
                              updateEditableSegment(
                                {
                                  start: Number(parseFloat(e.target.value).toFixed(4)),
                                },
                                false
                              )
                            }
                            className="w-full accent-[#9E2A2B] cursor-pointer h-1.5"
                          />
                        </label>

                        <label className="block space-y-1">
                          <span className="flex justify-between text-[11px] font-mono-archival text-[#5A5852]">
                            <span>End</span>
                            <span className="tabular-nums">{editableSegment.end.toFixed(3)}</span>
                          </span>
                          <input
                            type="range"
                            min={Math.min(0.995, Number((editableSegment.start + 0.005).toFixed(3)))}
                            max={1}
                            step={0.002}
                            value={editableSegment.end}
                            onPointerDown={() => recordUndoSnapshot(sequenceRef.current)}
                            onChange={(e) =>
                              updateEditableSegment(
                                {
                                  end: Number(parseFloat(e.target.value).toFixed(4)),
                                },
                                false
                              )
                            }
                            className="w-full accent-[#9E2A2B] cursor-pointer h-1.5"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Base Reveal Widths */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-mono-archival text-[#6B6963]">
                          Base Reveal Widths (artwork px)
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleScaleWidths(-2)}
                            className="px-2 py-0.5 text-[11px] font-mono-archival border border-[#DFDCD2] hover:border-[#141413] cursor-pointer"
                            title="Narrow tip, body, and envelope widths by 2px"
                          >
                            -2
                          </button>
                          <button
                            type="button"
                            onClick={() => handleScaleWidths(2)}
                            className="px-2 py-0.5 text-[11px] font-mono-archival border border-[#DFDCD2] hover:border-[#141413] cursor-pointer"
                            title="Widen tip, body, and envelope widths by 2px"
                          >
                            +2
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="block space-y-1">
                          <span className="flex justify-between text-[11px] font-mono-archival text-[#5A5852]">
                            <span>Tip width (leading core)</span>
                            <span className="tabular-nums">{editableSegment.tipWidth}px</span>
                          </span>
                          <input
                            type="range"
                            min={4}
                            max={40}
                            step={1}
                            value={editableSegment.tipWidth}
                            onPointerDown={() => recordUndoSnapshot(sequenceRef.current)}
                            onChange={(e) =>
                              updateEditableSegment(
                                { tipWidth: parseInt(e.target.value, 10) },
                                false
                              )
                            }
                            className="w-full accent-[#9E2A2B] cursor-pointer h-1.5"
                          />
                        </label>

                        <label className="block space-y-1">
                          <span className="flex justify-between text-[11px] font-mono-archival text-[#5A5852]">
                            <span>Body width (mid bloom)</span>
                            <span className="tabular-nums">{editableSegment.bodyWidth}px</span>
                          </span>
                          <input
                            type="range"
                            min={8}
                            max={64}
                            step={1}
                            value={editableSegment.bodyWidth}
                            onPointerDown={() => recordUndoSnapshot(sequenceRef.current)}
                            onChange={(e) =>
                              updateEditableSegment(
                                { bodyWidth: parseInt(e.target.value, 10) },
                                false
                              )
                            }
                            className="w-full accent-[#9E2A2B] cursor-pointer h-1.5"
                          />
                        </label>

                        <label className="block space-y-1">
                          <span className="flex justify-between text-[11px] font-mono-archival text-[#5A5852]">
                            <span>Envelope width (full belly)</span>
                            <span className="tabular-nums">{editableSegment.envelopeWidth}px</span>
                          </span>
                          <input
                            type="range"
                            min={12}
                            max={96}
                            step={1}
                            value={editableSegment.envelopeWidth}
                            onPointerDown={() => recordUndoSnapshot(sequenceRef.current)}
                            onChange={(e) =>
                              updateEditableSegment(
                                { envelopeWidth: parseInt(e.target.value, 10) },
                                false
                              )
                            }
                            className="w-full accent-[#9E2A2B] cursor-pointer h-1.5"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Easing Curve */}
                    <div className="space-y-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-mono-archival text-[#6B6963]">
                          Easing Curve
                        </span>
                        <select
                          value={
                            EASING_PRESETS.some((p) => p.value === editableSegment.easing)
                              ? editableSegment.easing
                              : '__custom__'
                          }
                          onChange={(e) => {
                            if (e.target.value !== '__custom__') {
                              setEasingDraft(e.target.value);
                              updateEditableSegment({ easing: e.target.value });
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono-archival bg-[#FBFBFA] border border-[#DFDCD2] focus:outline-none focus:border-[#141413]"
                        >
                          {EASING_PRESETS.map((preset) => (
                            <option key={preset.value} value={preset.value}>
                              {preset.label}
                            </option>
                          ))}
                          <option value="__custom__">Custom cubic-bezier</option>
                        </select>
                      </label>

                      <input
                        type="text"
                        value={easingDraft}
                        aria-label="Custom CSS easing value"
                        onChange={(e) => {
                          const val = e.target.value;
                          setEasingDraft(val);
                          if (parseCubicBezier(val)) {
                            updateEditableSegment({ easing: val.trim() });
                          }
                        }}
                        className={`w-full px-2.5 py-1.5 text-[11px] font-mono-archival bg-[#FBFBFA] border focus:outline-none ${
                          isEasingValid
                            ? 'border-[#DFDCD2] focus:border-[#141413]'
                            : 'border-[#9E2A2B] text-[#9E2A2B]'
                        }`}
                      />
                      {!isEasingValid && (
                        <p className="text-[11px] text-[#9E2A2B]">
                          Use <code>linear</code> or <code>cubic-bezier(x1, y1, x2, y2)</code> with
                          x values in 0–1.
                        </p>
                      )}
                    </div>

                    {/* Optional Numerical Trajectory Path Disclosure */}
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setShowPathEditor((prev) => !prev)}
                        className="flex items-center justify-between w-full text-[11px] font-mono-archival text-[#6B6963] hover:text-[#141413] cursor-pointer"
                      >
                        <span>Trajectory path (d)</span>
                        {showPathEditor ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {showPathEditor && (
                        <div className="mt-2 space-y-1.5">
                          <textarea
                            rows={2}
                            value={editableSegment.d}
                            aria-label="Stroke trajectory SVG path"
                            onChange={(e) => updateEditableSegment({ d: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-[11px] font-mono-archival bg-[#FBFBFA] border border-[#DFDCD2] focus:outline-none focus:border-[#141413] resize-y"
                          />
                          {editableBaseline && editableSegment.d !== editableBaseline.d && (
                            <button
                              type="button"
                              onClick={() => updateEditableSegment({ d: editableBaseline.d })}
                              className="text-[11px] font-mono-archival text-[#9E2A2B] hover:underline cursor-pointer"
                            >
                              Restore baseline trajectory
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {/* 6. Configuration Export & Local Draft Persistence */}
                <section className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-mono-archival text-[11px] uppercase tracking-[0.14em] text-[#6B6963]">
                      Export & Local Draft
                    </h3>
                    <div className="inline-flex border border-[#DFDCD2] bg-[#F4F3EE] p-0.5">
                      <button
                        type="button"
                        onClick={() => setExportScope('modified-only')}
                        className={`px-2 py-0.5 text-[10px] font-mono-archival cursor-pointer ${
                          exportScope === 'modified-only'
                            ? 'bg-[#FBFBFA] text-[#141413]'
                            : 'text-[#6B6963]'
                        }`}
                      >
                        Modified only
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportScope('full')}
                        className={`px-2 py-0.5 text-[10px] font-mono-archival cursor-pointer ${
                          exportScope === 'full'
                            ? 'bg-[#FBFBFA] text-[#141413]'
                            : 'text-[#6B6963]'
                        }`}
                      >
                        Full sequence
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-[#6B6963] font-mono-archival tabular-nums">
                    {modifiedSegmentIds.size === 0
                      ? 'No changes yet — matches current production baseline.'
                      : `${modifiedSegmentIds.size} modified phase${
                          modifiedSegmentIds.size === 1 ? '' : 's'
                        } across stroke${modifiedStrokeIndices.size === 1 ? '' : 's'} ${Array.from<number>(
                          modifiedStrokeIndices
                        )
                          .sort((a, b) => a - b)
                          .map((n) => `#${String(n).padStart(2, '0')}`)
                          .join(', ')}.`}
                  </p>

                  {/* Local Draft Status & Explicit Restore / Clear Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 bg-[#F7F6F1] border border-[#E6E4DD] text-[11px] font-mono-archival">
                    <span className="text-[#5A5852]" data-status="draft">
                      {draftNotice
                        ? draftNotice
                        : storedDraft
                          ? `Draft saved · ${formatDraftTime(storedDraft.savedAt)}`
                          : 'Auto-saves locally on edit'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {storedDraft && modifiedSegmentIds.size === 0 && (
                        <button
                          type="button"
                          onClick={handleRestoreDraft}
                          className="text-[#141413] underline hover:text-[#9E2A2B] whitespace-nowrap cursor-pointer"
                        >
                          Restore Unsaved Draft
                        </button>
                      )}
                      {storedDraft && (
                        <button
                          type="button"
                          onClick={handleClearDraft}
                          className="text-[#9E2A2B] hover:underline whitespace-nowrap cursor-pointer"
                        >
                          Clear Draft
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Primary Non-Clipboard Export Actions */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadJson}
                      data-action="download-json"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-mono-archival bg-[#141413] text-[#FBFBFA] hover:bg-[#2B2B28] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download JSON</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleSelectAllExportText}
                      data-action="select-all-export"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-mono-archival border border-[#DFDCD2] bg-[#FBFBFA] hover:border-[#141413] text-[#141413] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Select Plain Text</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[10px] font-mono-archival text-[#78756E]">
                      {copyStatus === 'manual-select'
                        ? 'Clipboard restricted — text selected for ⌘C / Ctrl+C'
                        : 'Manual selection & ⌘C / Ctrl+C supported'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowExportPreview((prev) => !prev)}
                      className="text-[11px] font-mono-archival text-[#5A5852] hover:text-[#141413] underline whitespace-nowrap cursor-pointer"
                    >
                      {showExportPreview ? 'Hide text' : 'Show text'}
                    </button>
                  </div>

                  {showExportPreview && (
                    <textarea
                      ref={exportTextareaRef}
                      readOnly
                      rows={6}
                      value={revisedConfigText}
                      aria-label="Selectable revised configuration plain text"
                      data-export="plain-text"
                      data-preview="revised-config"
                      onFocus={(e) => e.currentTarget.select()}
                      spellCheck={false}
                      className="w-full p-2.5 text-[10px] leading-relaxed font-mono-archival bg-[#F4F3EE] border border-[#DFDCD2] focus:outline-none focus:border-[#141413] text-[#141413] resize-y select-all"
                    />
                  )}
                </section>
              </aside>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default CalligraphyStrokeInspector;
