import {
  CALLIGRAPHY_ARTWORK_BOUNDS,
  CALLIGRAPHY_LAYOUT_CONFIG,
  CalligraphyBreakpointPlacement,
} from '../config/homepageCalligraphy';

export type CalligraphyBreakpointKey = 'mobile' | 'tablet' | 'desktop' | 'wideDesktop';

export type HorizontalUnit = 'px' | '%';

export interface EditableBreakpointPlacement extends CalligraphyBreakpointPlacement {
  /** Independent opacity for this breakpoint [0..1] */
  opacity: number;
}

export interface EditableCalligraphyLayoutConfig {
  zIndex: number;
  opacity: number;
  breakpoints: Record<CalligraphyBreakpointKey, EditableBreakpointPlacement>;
}

export interface BreakpointMeta {
  key: CalligraphyBreakpointKey;
  label: string;
  shortLabel: string;
  rangeLabel: string;
  minWidth: number;
  maxWidth: number | null;
  representativeWidth: number;
  /** Intermediate viewport widths for verifying responsive stability */
  presetWidths: number[];
}

export const BREAKPOINT_ORDER: readonly CalligraphyBreakpointKey[] = [
  'mobile',
  'tablet',
  'desktop',
  'wideDesktop',
] as const;

export const BREAKPOINT_META: Record<CalligraphyBreakpointKey, BreakpointMeta> = {
  mobile: {
    key: 'mobile',
    label: 'Mobile',
    shortLabel: 'Mobile',
    rangeLabel: '< 768px',
    minWidth: 0,
    maxWidth: 767,
    representativeWidth: 390,
    presetWidths: [375, 390, 430, 640],
  },
  tablet: {
    key: 'tablet',
    label: 'Tablet',
    shortLabel: 'Tablet',
    rangeLabel: '768–1023px',
    minWidth: 768,
    maxWidth: 1023,
    representativeWidth: 834,
    presetWidths: [768, 834, 960],
  },
  desktop: {
    key: 'desktop',
    label: 'Desktop',
    shortLabel: 'Desktop',
    rangeLabel: '1024–1279px',
    minWidth: 1024,
    maxWidth: 1279,
    representativeWidth: 1152,
    presetWidths: [1024, 1152, 1240],
  },
  wideDesktop: {
    key: 'wideDesktop',
    label: 'Wide Desktop',
    shortLabel: 'Wide',
    rangeLabel: '≥ 1280px',
    minWidth: 1280,
    maxWidth: null,
    representativeWidth: 1440,
    presetWidths: [1280, 1440, 1600],
  },
};

export const COMPOSITION_DRAFT_STORAGE_KEY = 'rui-calligraphy-composition-draft-v1';

export interface StoredCompositionDraft {
  version: 1;
  savedAt: string;
  layout: EditableCalligraphyLayoutConfig;
  activeBreakpoint?: CalligraphyBreakpointKey;
}

export function detectBreakpointForWidth(viewportWidth: number): CalligraphyBreakpointKey {
  if (viewportWidth >= 1280) return 'wideDesktop';
  if (viewportWidth >= 1024) return 'desktop';
  if (viewportWidth >= 768) return 'tablet';
  return 'mobile';
}

export function createBaselineEditableLayout(): EditableCalligraphyLayoutConfig {
  const baseOpacity = CALLIGRAPHY_LAYOUT_CONFIG.opacity;
  const bp = CALLIGRAPHY_LAYOUT_CONFIG.breakpoints;
  return {
    zIndex: CALLIGRAPHY_LAYOUT_CONFIG.zIndex,
    opacity: baseOpacity,
    breakpoints: {
      mobile: { ...bp.mobile, opacity: baseOpacity },
      tablet: { ...bp.tablet, opacity: baseOpacity },
      desktop: { ...bp.desktop, opacity: baseOpacity },
      wideDesktop: { ...bp.wideDesktop, opacity: baseOpacity },
    },
  };
}

export function cloneEditableLayout(
  layout: EditableCalligraphyLayoutConfig
): EditableCalligraphyLayoutConfig {
  return {
    zIndex: layout.zIndex,
    opacity: layout.opacity,
    breakpoints: {
      mobile: { ...layout.breakpoints.mobile },
      tablet: { ...layout.breakpoints.tablet },
      desktop: { ...layout.breakpoints.desktop },
      wideDesktop: { ...layout.breakpoints.wideDesktop },
    },
  };
}

export function parseCssLength(
  raw: string,
  fallbackUnit: HorizontalUnit = 'px'
): { value: number; unit: HorizontalUnit } {
  const trimmed = String(raw).trim();
  const match = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*(px|%)?$/i);
  if (!match) {
    return { value: 0, unit: fallbackUnit };
  }
  const value = Number.parseFloat(match[1]);
  const unit: HorizontalUnit = match[2] === '%' ? '%' : 'px';
  return {
    value: Number.isFinite(value) ? value : 0,
    unit,
  };
}

export function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatCssLength(value: number, unit: HorizontalUnit): string {
  const rounded = unit === '%' ? roundTo(value, 2) : Math.round(value);
  return `${rounded}${unit}`;
}

export function cssLengthToPx(raw: string, containerWidth: number): number {
  const { value, unit } = parseCssLength(raw);
  if (unit === '%') {
    return (value / 100) * Math.max(1, containerWidth);
  }
  return value;
}

export function convertHorizontalUnit(
  raw: string,
  targetUnit: HorizontalUnit,
  containerWidth: number
): string {
  const parsed = parseCssLength(raw);
  if (parsed.unit === targetUnit) {
    return formatCssLength(parsed.value, targetUnit);
  }
  const safeContainer = Math.max(1, containerWidth);
  if (targetUnit === '%') {
    const pct = (parsed.value / safeContainer) * 100;
    return formatCssLength(pct, '%');
  }
  const px = (parsed.value / 100) * safeContainer;
  return formatCssLength(px, 'px');
}

export function clampOpacity(opacity: number): number {
  if (!Number.isFinite(opacity)) return 1;
  return roundTo(Math.min(1, Math.max(0, opacity)), 2);
}

export function clampRotation(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let normalized = ((deg + 180) % 360 + 360) % 360 - 180;
  if (normalized === -180 && deg > 0) normalized = 180;
  return roundTo(normalized, 1);
}

export function clampWidthPx(px: number): number {
  if (!Number.isFinite(px)) return 240;
  return Math.round(Math.min(1200, Math.max(60, px)));
}

export function isBreakpointPlacementEqual(
  a: EditableBreakpointPlacement,
  b: EditableBreakpointPlacement
): boolean {
  const aW = parseCssLength(a.width);
  const bW = parseCssLength(b.width);
  const aR = parseCssLength(a.right);
  const bR = parseCssLength(b.right);
  const aT = parseCssLength(a.top);
  const bT = parseCssLength(b.top);

  return (
    aW.unit === bW.unit &&
    Math.abs(aW.value - bW.value) < 0.01 &&
    aR.unit === bR.unit &&
    Math.abs(aR.value - bR.value) < 0.01 &&
    aT.unit === bT.unit &&
    Math.abs(aT.value - bT.value) < 0.01 &&
    Math.abs(a.rotationDeg - b.rotationDeg) < 0.01 &&
    Math.abs(a.opacity - b.opacity) < 0.005
  );
}

export function getModifiedBreakpoints(
  current: EditableCalligraphyLayoutConfig,
  baseline: EditableCalligraphyLayoutConfig = createBaselineEditableLayout()
): CalligraphyBreakpointKey[] {
  return BREAKPOINT_ORDER.filter(
    (key) => !isBreakpointPlacementEqual(current.breakpoints[key], baseline.breakpoints[key])
  );
}

export function isLayoutModified(
  current: EditableCalligraphyLayoutConfig,
  baseline: EditableCalligraphyLayoutConfig = createBaselineEditableLayout()
): boolean {
  return getModifiedBreakpoints(current, baseline).length > 0;
}

/**
 * Validates and normalizes an unknown draft object parsed from localStorage.
 */
function sanitizeBreakpointPlacement(
  candidate: unknown,
  fallback: EditableBreakpointPlacement
): EditableBreakpointPlacement {
  if (!candidate || typeof candidate !== 'object') {
    return { ...fallback };
  }
  const obj = candidate as Partial<EditableBreakpointPlacement>;
  const width =
    typeof obj.width === 'string' && /^-?\d+(?:\.\d+)?(px|%)$/i.test(obj.width.trim())
      ? obj.width.trim()
      : fallback.width;
  const right =
    typeof obj.right === 'string' && /^-?\d+(?:\.\d+)?(px|%)$/i.test(obj.right.trim())
      ? obj.right.trim()
      : fallback.right;
  const top =
    typeof obj.top === 'string' && /^-?\d+(?:\.\d+)?(px|%)$/i.test(obj.top.trim())
      ? obj.top.trim()
      : fallback.top;
  const rotationDeg =
    typeof obj.rotationDeg === 'number' && Number.isFinite(obj.rotationDeg)
      ? clampRotation(obj.rotationDeg)
      : fallback.rotationDeg;
  const opacity =
    typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
      ? clampOpacity(obj.opacity)
      : fallback.opacity;

  return { width, right, top, rotationDeg, opacity };
}

export function readStoredCompositionDraft(): StoredCompositionDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COMPOSITION_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCompositionDraft>;
    if (!parsed || parsed.version !== 1 || !parsed.layout || !parsed.layout.breakpoints) {
      return null;
    }
    const baseline = createBaselineEditableLayout();
    const layout: EditableCalligraphyLayoutConfig = {
      zIndex:
        typeof parsed.layout.zIndex === 'number' && Number.isFinite(parsed.layout.zIndex)
          ? parsed.layout.zIndex
          : baseline.zIndex,
      opacity:
        typeof parsed.layout.opacity === 'number' && Number.isFinite(parsed.layout.opacity)
          ? clampOpacity(parsed.layout.opacity)
          : baseline.opacity,
      breakpoints: {
        mobile: sanitizeBreakpointPlacement(parsed.layout.breakpoints.mobile, baseline.breakpoints.mobile),
        tablet: sanitizeBreakpointPlacement(parsed.layout.breakpoints.tablet, baseline.breakpoints.tablet),
        desktop: sanitizeBreakpointPlacement(parsed.layout.breakpoints.desktop, baseline.breakpoints.desktop),
        wideDesktop: sanitizeBreakpointPlacement(
          parsed.layout.breakpoints.wideDesktop,
          baseline.breakpoints.wideDesktop
        ),
      },
    };
    const activeBreakpoint =
      parsed.activeBreakpoint && BREAKPOINT_ORDER.includes(parsed.activeBreakpoint)
        ? parsed.activeBreakpoint
        : undefined;
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      layout,
      activeBreakpoint,
    };
  } catch {
    return null;
  }
}

export function writeStoredCompositionDraft(
  layout: EditableCalligraphyLayoutConfig,
  activeBreakpoint?: CalligraphyBreakpointKey
): StoredCompositionDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const draft: StoredCompositionDraft = {
      version: 1,
      savedAt: new Date().toISOString(),
      layout: cloneEditableLayout(layout),
      activeBreakpoint,
    };
    window.localStorage.setItem(COMPOSITION_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    return draft;
  } catch {
    return null;
  }
}

export function clearStoredCompositionDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(COMPOSITION_DRAFT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function formatCompositionTsExport(
  layout: EditableCalligraphyLayoutConfig,
  baseline: EditableCalligraphyLayoutConfig = createBaselineEditableLayout()
): string {
  const modified = getModifiedBreakpoints(layout, baseline);
  const allOpacitiesEqual = BREAKPOINT_ORDER.every(
    (k) => Math.abs(layout.breakpoints[k].opacity - layout.breakpoints.mobile.opacity) < 0.005
  );
  const sharedOpacity = allOpacitiesEqual ? layout.breakpoints.mobile.opacity : layout.opacity;

  const lines: string[] = [
    `// Revised Homepage Calligraphy Composition (${modified.length} modified breakpoint${modified.length === 1 ? '' : 's'}${modified.length > 0 ? `: ${modified.join(', ')}` : ''})`,
    `// Aspect Ratio preserved: ${CALLIGRAPHY_ARTWORK_BOUNDS.viewBox} (${roundTo(CALLIGRAPHY_ARTWORK_BOUNDS.aspectRatio, 4)})`,
    `export const CALLIGRAPHY_LAYOUT_CONFIG = {`,
    `  zIndex: ${layout.zIndex},`,
    `  opacity: ${sharedOpacity},`,
    `  breakpoints: {`,
  ];

  for (const key of BREAKPOINT_ORDER) {
    const bp = layout.breakpoints[key];
    const meta = BREAKPOINT_META[key];
    const isMod = modified.includes(key);
    lines.push(`    // ${meta.rangeLabel}${isMod ? ' (modified)' : ''}`);
    lines.push(`    ${key}: {`);
    lines.push(`      width: '${bp.width}',`);
    lines.push(`      right: '${bp.right}',`);
    lines.push(`      top: '${bp.top}',`);
    lines.push(`      rotationDeg: ${bp.rotationDeg},`);
    if (!allOpacitiesEqual || Math.abs(bp.opacity - sharedOpacity) >= 0.005) {
      lines.push(`      opacity: ${bp.opacity},`);
    }
    lines.push(`    },`);
  }

  lines.push(`  },`);
  lines.push(`};`);

  return lines.join('\n');
}

export function formatCompositionJsonExport(
  layout: EditableCalligraphyLayoutConfig,
  baseline: EditableCalligraphyLayoutConfig = createBaselineEditableLayout()
): string {
  const modifiedBreakpoints = getModifiedBreakpoints(layout, baseline);
  const payload = {
    schema: 'rui-calligraphy-composition',
    version: 1,
    exportedAt: new Date().toISOString(),
    artworkBounds: {
      naturalWidth: CALLIGRAPHY_ARTWORK_BOUNDS.naturalWidth,
      naturalHeight: CALLIGRAPHY_ARTWORK_BOUNDS.naturalHeight,
      viewBox: CALLIGRAPHY_ARTWORK_BOUNDS.viewBox,
      aspectRatio: CALLIGRAPHY_ARTWORK_BOUNDS.aspectRatio,
    },
    modifiedBreakpoints,
    layout: {
      zIndex: layout.zIndex,
      opacity: layout.opacity,
      breakpoints: layout.breakpoints,
    },
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Shared postMessage protocol between parent Composition Editor and same-origin
 * representative viewport preview iframe (?devCompositionFrame=1).
 */
export const COMPOSITION_FRAME_MESSAGE_SOURCE = 'rui-calligraphy-composition-bridge';

export type CompositionBridgeMessage =
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'FRAME_READY';
      viewportWidth: number;
      containerWidth: number;
    }
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'SYNC_STATE';
      layout: EditableCalligraphyLayoutConfig;
      activeBreakpoint: CalligraphyBreakpointKey;
      hideGuides: boolean;
      replayToken: number;
    }
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'UPDATE_PLACEMENT';
      breakpoint: CalligraphyBreakpointKey;
      placement: EditableBreakpointPlacement;
      commitHistory: boolean;
    }
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'CONTAINER_METRICS';
      viewportWidth: number;
      containerWidth: number;
      hasHorizontalOverflow: boolean;
    }
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'REVEAL_STATE';
      state: 'loading' | 'animating' | 'complete';
    }
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'NUDGE_KEY';
      dx: number;
      dy: number;
      dRot: number;
    }
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'UNDO_REDO_KEY';
      direction: 'undo' | 'redo';
    }
  | {
      source: typeof COMPOSITION_FRAME_MESSAGE_SOURCE;
      type: 'TOGGLE_GUIDES_KEY';
    };
