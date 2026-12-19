import {
  CALLIGRAPHY_ARTWORK_BOUNDS,
  CALLIGRAPHY_LAYOUT_CONFIG,
  CalligraphyStrokeSpec,
} from '../config/homepageCalligraphy';
import {
  areWidthProfilesEqual,
  hasCustomWidthProfile,
  InspectorStrokeSpec,
} from './calligraphyVariableWidth';

export interface CubicBezierParams {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface StrokeArrowSample {
  x: number;
  y: number;
  angleDeg: number;
}

export interface StrokeGroup {
  strokeIndex: number;
  shortTitle: string;
  segments: InspectorStrokeSpec[];
}

export const EASING_PRESETS: Array<{ label: string; value: string }> = [
  { label: 'Brush Glide', value: 'cubic-bezier(0.22, 0.61, 0.36, 1)' },
  { label: 'Decisive Entry', value: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)' },
  { label: 'Weighted Sweep', value: 'cubic-bezier(0.22, 0.05, 0.2, 1)' },
  { label: 'Controlled Arch', value: 'cubic-bezier(0.25, 0.12, 0.3, 1)' },
  { label: 'Crisp Hook', value: 'cubic-bezier(0.18, 0.65, 0.32, 1)' },
  { label: 'Steady Pull', value: 'cubic-bezier(0.2, 0.55, 0.3, 1)' },
  { label: 'Linear', value: 'linear' },
];

/**
 * Curated non-overlapping display labels for the 14 canonical strokes of 睿.
 */
export const CANONICAL_STROKE_TITLES: Record<number, string> = {
  1: 'Top vertical spine (卜 竖)',
  2: 'Top right tick (卜 横)',
  3: 'Crown left drop (冖 左点)',
  4: 'Crown roof & hook (冖 横钩)',
  5: 'Upper inner horizontal & pull (横撇)',
  6: 'Left flanking brush tick',
  7: 'Right flanking brush tick',
  8: 'Grand left crescent (撇)',
  9: 'Grand right wing (捺)',
  10: 'Lower left vertical spine (目 竖)',
  11: 'Lower arch, right spine & hook (目 横折钩)',
  12: 'Lower upper inner stroke (目 内横一)',
  13: 'Lower running-script connection (目 内横二)',
  14: 'Lower base closing bar (目 底横)',
};

/**
 * Curated artwork anchor coordinates (in 2000x2000 native coordinates) for
 * stroke numbers 1..14 so every badge sits cleanly beside its stroke start
 * without overlapping neighboring numbers.
 */
export const STROKE_BADGE_ANCHORS: Record<number, Point2D> = {
  1: { x: 752, y: 298 },
  2: { x: 912, y: 382 },
  3: { x: 676, y: 416 },
  4: { x: 1036, y: 486 },
  5: { x: 668, y: 540 },
  6: { x: 604, y: 612 },
  7: { x: 992, y: 626 },
  8: { x: 432, y: 786 },
  9: { x: 1138, y: 726 },
  10: { x: 682, y: 784 },
  11: { x: 892, y: 794 },
  12: { x: 786, y: 792 },
  13: { x: 774, y: 944 },
  14: { x: 758, y: 1044 },
};

export function groupStrokesByIndex(sequence: InspectorStrokeSpec[]): StrokeGroup[] {
  const map = new Map<number, InspectorStrokeSpec[]>();
  for (const seg of sequence) {
    const existing = map.get(seg.strokeIndex) ?? [];
    existing.push(seg);
    map.set(seg.strokeIndex, existing);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([strokeIndex, segments]) => ({
      strokeIndex,
      shortTitle: CANONICAL_STROKE_TITLES[strokeIndex] ?? segments[0]?.label ?? `Stroke ${strokeIndex}`,
      segments,
    }));
}

export function parseCubicBezier(easing: string): CubicBezierParams | null {
  const trimmed = easing.trim();
  if (trimmed === 'linear') {
    return { x1: 0, y1: 0, x2: 1, y2: 1 };
  }
  const match = trimmed.match(
    /^cubic-bezier\(\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\)$/i
  );
  if (!match) return null;
  const x1 = Number(match[1]);
  const y1 = Number(match[2]);
  const x2 = Number(match[3]);
  const y2 = Number(match[4]);
  if ([x1, y1, x2, y2].some((n) => Number.isNaN(n))) return null;
  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return null;
  return { x1, y1, x2, y2 };
}

/**
 * Evaluates a CSS cubic-bezier easing function at normalized time x in [0, 1]
 * using Newton-Raphson with bisection fallback to match browser CSS keyframes.
 */
export function evaluateEasing(easing: string, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const params = parseCubicBezier(easing);
  if (!params) return x;
  const { x1, y1, x2, y2 } = params;
  if (x1 === y1 && x2 === y2) return x;

  const sampleX = (t: number) => ((1 - 3 * x2 + 3 * x1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
  const sampleDX = (t: number) => (3 * (1 - 3 * x2 + 3 * x1) * t + 2 * (3 * x2 - 6 * x1)) * t + 3 * x1;
  const sampleY = (t: number) => ((1 - 3 * y2 + 3 * y1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;

  let t = x;
  for (let i = 0; i < 6; i++) {
    const dx = sampleDX(t);
    if (Math.abs(dx) < 1e-6) break;
    const err = sampleX(t) - x;
    t -= err / dx;
    if (t < 0 || t > 1) break;
  }

  if (t < 0 || t > 1 || Math.abs(sampleX(t) - x) > 1e-5) {
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) * 0.5;
      const sx = sampleX(mid);
      if (Math.abs(sx - x) < 1e-5) {
        t = mid;
        break;
      }
      if (sx < x) lo = mid;
      else hi = mid;
      t = mid;
    }
  }

  return sampleY(t);
}

/**
 * Matches the exact 3-layer concentric brush-front dashoffset math used in
 * HomepageCalligraphyOverlay (`layerDuration = 0.94`, `bodyLag = 0.03`, `envLag = 0.06`,
 * `stroke-dasharray: 1.02 1.08`, `stroke-dashoffset: 1.04 -> 0`).
 */
export function computeLayerDashOffsets(
  localProgress: number,
  easing: string
): { tipOffset: number; bodyOffset: number; envelopeOffset: number; isActive: boolean } {
  if (localProgress <= 0) {
    return { tipOffset: 1.04, bodyOffset: 1.04, envelopeOffset: 1.04, isActive: false };
  }
  if (localProgress >= 1) {
    return { tipOffset: 0, bodyOffset: 0, envelopeOffset: 0, isActive: true };
  }

  const evalLayer = (lag: number) => {
    const raw = (localProgress - lag) / 0.94;
    if (raw <= 0) return 1.04;
    if (raw >= 1) return 0;
    const eased = evaluateEasing(easing, raw);
    return 1.04 * (1 - eased);
  };

  return {
    tipOffset: evalLayer(0),
    bodyOffset: evalLayer(0.03),
    envelopeOffset: evalLayer(0.06),
    isActive: true,
  };
}

/**
 * Samples an SVG M/L/Q/C path string into polyline points for directional arrows,
 * start/end markers, and midpoint calculation.
 */
export function sampleSvgTrajectory(d: string, step = 12): Point2D[] {
  const tokens = d.replace(/,/g, ' ').trim().split(/\s+/);
  const pts: Point2D[] = [];
  let i = 0;
  let cx = 0;
  let cy = 0;

  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      cx = parseFloat(tokens[i++]);
      cy = parseFloat(tokens[i++]);
      if (!Number.isNaN(cx) && !Number.isNaN(cy)) pts.push({ x: cx, y: cy });
    } else if (cmd === 'L') {
      const x1 = parseFloat(tokens[i++]);
      const y1 = parseFloat(tokens[i++]);
      if (Number.isNaN(x1) || Number.isNaN(y1)) break;
      const dist = Math.hypot(x1 - cx, y1 - cy);
      const n = Math.max(2, Math.ceil(dist / step));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        pts.push({ x: cx + (x1 - cx) * t, y: cy + (y1 - cy) * t });
      }
      cx = x1;
      cy = y1;
    } else if (cmd === 'Q') {
      const qx = parseFloat(tokens[i++]);
      const qy = parseFloat(tokens[i++]);
      const x1 = parseFloat(tokens[i++]);
      const y1 = parseFloat(tokens[i++]);
      if ([qx, qy, x1, y1].some(Number.isNaN)) break;
      const dist = Math.hypot(qx - cx, qy - cy) + Math.hypot(x1 - qx, y1 - qy);
      const n = Math.max(4, Math.ceil(dist / step));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const mt = 1 - t;
        pts.push({
          x: mt * mt * cx + 2 * mt * t * qx + t * t * x1,
          y: mt * mt * cy + 2 * mt * t * qy + t * t * y1,
        });
      }
      cx = x1;
      cy = y1;
    } else if (cmd === 'C') {
      const x1 = parseFloat(tokens[i++]);
      const y1 = parseFloat(tokens[i++]);
      const x2 = parseFloat(tokens[i++]);
      const y2 = parseFloat(tokens[i++]);
      const x3 = parseFloat(tokens[i++]);
      const y3 = parseFloat(tokens[i++]);
      if ([x1, y1, x2, y2, x3, y3].some(Number.isNaN)) break;
      const dist =
        Math.hypot(x1 - cx, y1 - cy) +
        Math.hypot(x2 - x1, y2 - y1) +
        Math.hypot(x3 - x2, y3 - y2);
      const n = Math.max(6, Math.ceil(dist / step));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const mt = 1 - t;
        pts.push({
          x:
            mt * mt * mt * cx +
            3 * mt * mt * t * x1 +
            3 * mt * t * t * x2 +
            t * t * t * x3,
          y:
            mt * mt * mt * cy +
            3 * mt * mt * t * y1 +
            3 * mt * t * t * y2 +
            t * t * t * y3,
        });
      }
      cx = x3;
      cy = y3;
    } else {
      break;
    }
  }

  return pts;
}

export function getTrajectoryArrows(d: string): {
  start: Point2D | null;
  end: Point2D | null;
  arrows: StrokeArrowSample[];
} {
  const pts = sampleSvgTrajectory(d, 10);
  if (pts.length < 2) {
    return { start: pts[0] ?? null, end: pts[0] ?? null, arrows: [] };
  }

  // Place directional arrowheads at 35% and 72% (or single 55% for short strokes)
  const fractions = pts.length > 18 ? [0.35, 0.72] : [0.55];
  const arrows: StrokeArrowSample[] = fractions.map((frac) => {
    const idx = Math.max(1, Math.min(pts.length - 2, Math.round(frac * (pts.length - 1))));
    const prev = pts[Math.max(0, idx - 1)];
    const next = pts[Math.min(pts.length - 1, idx + 1)];
    const angleDeg = (Math.atan2(next.y - prev.y, next.x - prev.x) * 180) / Math.PI;
    return { x: pts[idx].x, y: pts[idx].y, angleDeg };
  });

  return {
    start: pts[0],
    end: pts[pts.length - 1],
    arrows,
  };
}

export function isSegmentModified(
  current: InspectorStrokeSpec,
  baseline: CalligraphyStrokeSpec
): boolean {
  return (
    current.start !== baseline.start ||
    current.end !== baseline.end ||
    current.tipWidth !== baseline.tipWidth ||
    current.bodyWidth !== baseline.bodyWidth ||
    current.envelopeWidth !== baseline.envelopeWidth ||
    current.easing !== baseline.easing ||
    current.d !== baseline.d ||
    current.regionD !== baseline.regionD ||
    !areWidthProfilesEqual(current.widthProfile, baseline.widthProfile)
  );
}

/**
 * Formats revised stroke configuration AND modified mask contour geometry
 * (`CALLIGRAPHY_STROKE_CONTOURS`) for direct copy-paste into
 * `src/config/homepageCalligraphy.ts` and `src/config/homepageCalligraphyContours.ts`
 * without altering untouched baseline strokes or contours.
 */
export function formatRevisedConfigExport(
  sequence: InspectorStrokeSpec[],
  baseline: CalligraphyStrokeSpec[],
  durationMs: number,
  delayMs: number,
  mode: 'modified-only' | 'full'
): string {
  const baselineMap = new Map(baseline.map((s) => [s.id, s]));
  const targets =
    mode === 'modified-only'
      ? sequence.filter((seg) => {
          const base = baselineMap.get(seg.id);
          return base ? isSegmentModified(seg, base) : true;
        })
      : sequence;

  const modifiedContourSegments = targets.filter((seg) => {
    const base = baselineMap.get(seg.id);
    return base ? seg.regionD !== base.regionD : true;
  });

  const formatEntry = (seg: InspectorStrokeSpec) => {
    const widthProfileLine = hasCustomWidthProfile(seg.widthProfile)
      ? `\n    widthProfile: [${(seg.widthProfile ?? [])
          .map((s) => `{ t: ${Number(s.t.toFixed(3))}, scale: ${Number(s.scale.toFixed(3))} }`)
          .join(', ')}],`
      : '';
    return `  {
    id: '${seg.id}',
    strokeIndex: ${seg.strokeIndex},
    label: '${seg.label.replace(/'/g, "\\'")}',
    d: '${seg.d}',
    regionD: CALLIGRAPHY_STROKE_CONTOURS['${seg.id}'],
    tipWidth: ${seg.tipWidth},
    bodyWidth: ${seg.bodyWidth},
    envelopeWidth: ${seg.envelopeWidth},${widthProfileLine}
    start: ${Number(seg.start.toFixed(4))},
    end: ${Number(seg.end.toFixed(4))},
    easing: '${seg.easing}',
  }`;
  };

  const contourBlock =
    modifiedContourSegments.length > 0
      ? `\n\n// Revised Ink Contour Geometry (src/config/homepageCalligraphyContours.ts — ${modifiedContourSegments.length} modified region${modifiedContourSegments.length === 1 ? '' : 's'})\nexport const REVISED_STROKE_CONTOURS: Record<string, string> = {\n${modifiedContourSegments
          .map((seg) => `  '${seg.id}': '${seg.regionD}',`)
          .join('\n')}\n};`
      : '';

  if (mode === 'modified-only') {
    if (targets.length === 0) {
      return `// No individual stroke or ink region overrides yet (matches current baseline: durationMs=${durationMs}, delayMs=${delayMs}).`;
    }
    return `// Targeted Calligraphy Stroke Refinements (${targets.length} modified phase${targets.length === 1 ? '' : 's'})\n// Baseline durationMs: ${durationMs}, delayMs: ${delayMs}\n[\n${targets.map(formatEntry).join(',\n')}\n]${contourBlock}`;
  }

  return `export const CALLIGRAPHY_ANIMATION_CONFIG = {\n  durationMs: ${durationMs},\n  delayMs: ${delayMs},\n  strokeRevealSequence: [\n${targets.map(formatEntry).join(',\n')}\n  ] as CalligraphyStrokeSpec[],\n} as const;${contourBlock}`;
}

/**
 * Formats a complete, self-contained JSON export containing all revised stroke
 * trajectories (`d`), ink mask regions (`regionD`), local reveal widths
 * (`widthProfile`), timing, easing, artwork bounds, and responsive layout settings.
 */
export function formatRevisedJsonExport(
  sequence: InspectorStrokeSpec[],
  baseline: CalligraphyStrokeSpec[],
  durationMs: number,
  delayMs: number
): string {
  const baselineMap = new Map(baseline.map((s) => [s.id, s]));
  const modifiedPhaseIds: string[] = [];
  const modifiedContourIds: string[] = [];

  const serializedSequence = sequence.map((seg) => {
    const base = baselineMap.get(seg.id);
    if (!base || isSegmentModified(seg, base)) {
      modifiedPhaseIds.push(seg.id);
    }
    if (!base || seg.regionD !== base.regionD) {
      modifiedContourIds.push(seg.id);
    }

    const entry: Record<string, unknown> = {
      id: seg.id,
      strokeIndex: seg.strokeIndex,
      label: seg.label,
      d: seg.d,
      regionD: seg.regionD,
      tipWidth: seg.tipWidth,
      bodyWidth: seg.bodyWidth,
      envelopeWidth: seg.envelopeWidth,
      start: Number(seg.start.toFixed(4)),
      end: Number(seg.end.toFixed(4)),
      easing: seg.easing,
    };

    if (hasCustomWidthProfile(seg.widthProfile) && seg.widthProfile) {
      entry.widthProfile = seg.widthProfile.map((stop) => ({
        t: Number(stop.t.toFixed(3)),
        scale: Number(stop.scale.toFixed(3)),
      }));
    }

    return entry;
  });

  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    durationMs,
    delayMs,
    artworkBounds: CALLIGRAPHY_ARTWORK_BOUNDS,
    layout: CALLIGRAPHY_LAYOUT_CONFIG,
    modifiedPhaseIds,
    modifiedContourIds,
    strokeRevealSequence: serializedSequence,
  };

  return JSON.stringify(payload, null, 2);
}
