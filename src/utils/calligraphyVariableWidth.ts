import { CalligraphyStrokeSpec, CalligraphyWidthStop } from '../config/homepageCalligraphy';
import { Point2D, sampleSvgTrajectory } from './calligraphyInspectorMath';

export type StrokeWidthStop = CalligraphyWidthStop;

/**
 * Working stroke spec used inside the development-only Calligraphy Stroke Inspector.
 */
export type InspectorStrokeSpec = CalligraphyStrokeSpec;

export interface ArcLengthSample {
  x: number;
  y: number;
  /** Normalized cumulative arc length [0..1] */
  t: number;
  /** Unit tangent vector */
  tx: number;
  ty: number;
  /** Unit normal vector perpendicular to tangent (-ty, tx) */
  nx: number;
  ny: number;
}

export interface WidthHandleGeometry {
  index: number;
  t: number;
  scale: number;
  center: Point2D;
  normal: Point2D;
  /** Positive-normal caliper endpoint (+N * halfWidth) */
  posHandle: Point2D;
  /** Negative-normal caliper endpoint (-N * halfWidth) */
  negHandle: Point2D;
  /** Effective local envelope width in native artwork pixels */
  effectiveEnvelopeWidth: number;
}

export const DEFAULT_WIDTH_STOP_POSITIONS = [0.08, 0.3, 0.5, 0.72, 0.92] as const;

export const MIN_WIDTH_SCALE = 0.25;
export const MAX_WIDTH_SCALE = 2.6;

export function createDefaultWidthProfile(): StrokeWidthStop[] {
  return DEFAULT_WIDTH_STOP_POSITIONS.map((t) => ({ t, scale: 1 }));
}

export function hasCustomWidthProfile(profile?: StrokeWidthStop[]): boolean {
  if (!profile || profile.length === 0) return false;
  return profile.some((stop) => Math.abs(stop.scale - 1) > 0.005);
}

export function areWidthProfilesEqual(
  a?: StrokeWidthStop[],
  b?: StrokeWidthStop[]
): boolean {
  const customA = hasCustomWidthProfile(a);
  const customB = hasCustomWidthProfile(b);
  if (!customA && !customB) return true;
  if (customA !== customB || !a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i].t - b[i].t) > 1e-4 || Math.abs(a[i].scale - b[i].scale) > 1e-4) {
      return false;
    }
  }
  return true;
}

/**
 * Samples an SVG trajectory path into an arc-length-parameterized polyline
 * with smooth unit tangents and perpendicular unit normals.
 */
export function sampleArcLengthTrajectory(d: string, step = 4): ArcLengthSample[] {
  const rawPts = sampleSvgTrajectory(d, step);
  if (rawPts.length < 2) return [];

  // Deduplicate zero-length consecutive points
  const pts: Point2D[] = [rawPts[0]];
  for (let i = 1; i < rawPts.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.hypot(rawPts[i].x - prev.x, rawPts[i].y - prev.y) > 0.05) {
      pts.push(rawPts[i]);
    }
  }
  if (pts.length < 2) return [];

  const cumLen = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) {
    cumLen[i] = cumLen[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  const totalLen = Math.max(0.001, cumLen[pts.length - 1]);

  const samples: ArcLengthSample[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const tx = dx / len;
    const ty = dy / len;
    samples.push({
      x: pts[i].x,
      y: pts[i].y,
      t: cumLen[i] / totalLen,
      tx,
      ty,
      nx: -ty,
      ny: tx,
    });
  }

  return samples;
}

/**
 * Evaluates a point, tangent, and normal at normalized arc-length `t` in [0, 1].
 */
export function evaluateArcLengthSample(
  samples: ArcLengthSample[],
  t: number
): ArcLengthSample | null {
  if (samples.length === 0) return null;
  if (t <= 0) return samples[0];
  if (t >= 1) return samples[samples.length - 1];

  // Binary search for bracketing segment
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }

  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(1e-6, b.t - a.t);
  const u = Math.max(0, Math.min(1, (t - a.t) / span));

  const tx = a.tx + (b.tx - a.tx) * u;
  const ty = a.ty + (b.ty - a.ty) * u;
  const tLen = Math.hypot(tx, ty) || 1;
  const ntx = tx / tLen;
  const nty = ty / tLen;

  return {
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
    t,
    tx: ntx,
    ty: nty,
    nx: -nty,
    ny: ntx,
  };
}

/**
 * Smooth monotone cubic Hermite (Fritsch-Carlson) interpolation of local width
 * multipliers across ordered control stops. Guarantees smooth C1 width transitions
 * with zero overshoot or ringing.
 */
export function evaluateWidthScale(profile: StrokeWidthStop[] | undefined, t: number): number {
  if (!profile || profile.length === 0) return 1;
  if (profile.length === 1) return profile[0].scale;

  const sorted = [...profile].sort((a, b) => a.t - b.t);
  const n = sorted.length;

  if (t <= sorted[0].t) return sorted[0].scale;
  if (t >= sorted[n - 1].t) return sorted[n - 1].scale;

  // Compute secant slopes
  const d: number[] = [];
  const h: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const hi = Math.max(1e-5, sorted[i + 1].t - sorted[i].t);
    h.push(hi);
    d.push((sorted[i + 1].scale - sorted[i].scale) / hi);
  }

  // Compute monotone tangents m[i]
  const m = new Array<number>(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      m[i] = (d[i - 1] + d[i]) * 0.5;
    }
  }

  // Fritsch-Carlson monotonicity clamp
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-6) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const mag = Math.hypot(a, b);
      if (mag > 3) {
        const tau = 3 / mag;
        m[i] = tau * a * d[i];
        m[i + 1] = tau * b * d[i];
      }
    }
  }

  // Find bracketing interval
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    if (t >= sorted[i].t && t <= sorted[i + 1].t) {
      idx = i;
      break;
    }
  }

  const hi = h[idx];
  const u = (t - sorted[idx].t) / hi;
  const u2 = u * u;
  const u3 = u2 * u;

  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;

  const val =
    h00 * sorted[idx].scale +
    h10 * hi * m[idx] +
    h01 * sorted[idx + 1].scale +
    h11 * hi * m[idx + 1];

  return Math.max(MIN_WIDTH_SCALE, Math.min(MAX_WIDTH_SCALE, val));
}

/**
 * Builds draggable perpendicular width handle geometry for each control stop
 * along the selected stroke trajectory.
 */
export function buildWidthHandles(
  samples: ArcLengthSample[],
  baseEnvelopeWidth: number,
  profile: StrokeWidthStop[]
): WidthHandleGeometry[] {
  if (samples.length < 2) return [];
  const sorted = [...profile].sort((a, b) => a.t - b.t);
  const handles: WidthHandleGeometry[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const stop = sorted[i];
    const sample = evaluateArcLengthSample(samples, stop.t);
    if (!sample) continue;
    const effectiveEnvelopeWidth = Math.max(4, baseEnvelopeWidth * stop.scale);
    const halfW = effectiveEnvelopeWidth * 0.5;
    handles.push({
      index: i,
      t: stop.t,
      scale: stop.scale,
      center: { x: sample.x, y: sample.y },
      normal: { x: sample.nx, y: sample.ny },
      posHandle: { x: sample.x + sample.nx * halfW, y: sample.y + sample.ny * halfW },
      negHandle: { x: sample.x - sample.nx * halfW, y: sample.y - sample.ny * halfW },
      effectiveEnvelopeWidth,
    });
  }

  return handles;
}

/**
 * Generates a smooth, round-capped variable-width SVG ribbon path from `t = 0`
 * to `t = progress` along `samples`, multiplying `baseWidth` by the smooth
 * `widthProfile` curve. Used inside both the live `<mask>` and the diagnostic
 * reveal-mask overlay to preserve the 3-layer brush front with local widths.
 */
export function buildVariableWidthRibbonPath(
  samples: ArcLengthSample[],
  baseWidth: number,
  profile: StrokeWidthStop[] | undefined,
  progress: number
): string {
  if (samples.length < 2 || progress <= 0.0005) return '';

  const clampedP = Math.max(0.001, Math.min(1, progress));
  const stepCount = Math.max(12, Math.min(72, Math.round(clampedP * 64)));

  const leftPts: Point2D[] = [];
  const rightPts: Point2D[] = [];

  let firstSample: ArcLengthSample | null = null;
  let lastSample: ArcLengthSample | null = null;
  let firstHalfW = baseWidth * 0.5;
  let lastHalfW = baseWidth * 0.5;

  for (let i = 0; i <= stepCount; i++) {
    const t = (clampedP * i) / stepCount;
    const s = evaluateArcLengthSample(samples, t);
    if (!s) continue;
    const scale = evaluateWidthScale(profile, t);
    const halfW = Math.max(2, baseWidth * scale * 0.5);

    if (i === 0) {
      firstSample = s;
      firstHalfW = halfW;
    }
    if (i === stepCount) {
      lastSample = s;
      lastHalfW = halfW;
    }

    leftPts.push({ x: s.x + s.nx * halfW, y: s.y + s.ny * halfW });
    rightPts.push({ x: s.x - s.nx * halfW, y: s.y - s.ny * halfW });
  }

  if (leftPts.length < 2 || !firstSample || !lastSample) return '';

  const fmt = (n: number) => Number(n.toFixed(1));
  const parts: string[] = [];

  // Start at left side of t=0
  parts.push(`M ${fmt(leftPts[0].x)} ${fmt(leftPts[0].y)}`);
  for (let i = 1; i < leftPts.length; i++) {
    parts.push(`L ${fmt(leftPts[i].x)} ${fmt(leftPts[i].y)}`);
  }

  // Semicircular round cap at the advancing brush front (t = clampedP)
  const capSteps = 5;
  const endAngleStart = Math.atan2(lastSample.ny, lastSample.nx);
  for (let k = 1; k < capSteps; k++) {
    const ang = endAngleStart - (Math.PI * k) / capSteps;
    const cx = lastSample.x + Math.cos(ang) * lastHalfW;
    const cy = lastSample.y + Math.sin(ang) * lastHalfW;
    parts.push(`L ${fmt(cx)} ${fmt(cy)}`);
  }

  // Return along right boundary from t = clampedP back to t = 0
  for (let i = rightPts.length - 1; i >= 0; i--) {
    parts.push(`L ${fmt(rightPts[i].x)} ${fmt(rightPts[i].y)}`);
  }

  // Semicircular round cap at the brush entry (t = 0)
  const startAngleStart = Math.atan2(-firstSample.ny, -firstSample.nx);
  for (let k = 1; k < capSteps; k++) {
    const ang = startAngleStart - (Math.PI * k) / capSteps;
    const cx = firstSample.x + Math.cos(ang) * firstHalfW;
    const cy = firstSample.y + Math.sin(ang) * firstHalfW;
    parts.push(`L ${fmt(cx)} ${fmt(cy)}`);
  }

  parts.push('Z');
  return parts.join(' ');
}

/**
 * Projects a pointer position onto the nearest arc-length `t` on `samples`
 * (used when clicking along a trajectory to insert a new width control point).
 */
export function findNearestArcLengthT(
  samples: ArcLengthSample[],
  px: number,
  py: number
): { t: number; dist: number } | null {
  if (samples.length === 0) return null;
  let bestT = 0;
  let bestDistSq = Infinity;
  for (const s of samples) {
    const dx = s.x - px;
    const dy = s.y - py;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestT = s.t;
    }
  }
  return { t: Number(bestT.toFixed(3)), dist: Math.sqrt(bestDistSq) };
}
