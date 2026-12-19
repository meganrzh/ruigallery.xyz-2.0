import { CalligraphyStrokeSpec } from '../config/homepageCalligraphy';

/**
 * Tight native artwork bounding box matching `CALLIGRAPHY_ARTWORK_BOUNDS.viewBox`
 * ('390 270 795 830'). Operating at 1:1 native PNG resolution inside this box
 * keeps all pixel operations sub-millisecond while strictly preserving the
 * original PNG alpha channel and exact integer SVG contour coordinates.
 */
export const REGION_GRID = {
  originX: 390,
  originY: 270,
  width: 795,
  height: 830,
  pixelCount: 795 * 830,
} as const;

/**
 * Minimum PNG alpha (0..255) considered part of the original calligraphy ink.
 * Low threshold (16) preserves delicate dry-brush tips and feathered edges while
 * strictly blocking edits on transparent paper background.
 */
export const INK_ALPHA_THRESHOLD = 16;

/**
 * Curated 14-stroke archival studio palette for stroke ownership visualization.
 * High mutual legibility over light alabaster paper without neon glare.
 */
export const STROKE_OWNERSHIP_COLORS: Record<number, { hex: string; rgb: [number, number, number] }> = {
  1: { hex: '#9E2A2B', rgb: [158, 42, 43] },
  2: { hex: '#1D4ED8', rgb: [29, 78, 216] },
  3: { hex: '#0F766E', rgb: [15, 118, 110] },
  4: { hex: '#B45309', rgb: [180, 83, 9] },
  5: { hex: '#6D28D9', rgb: [109, 40, 217] },
  6: { hex: '#15803D', rgb: [21, 128, 61] },
  7: { hex: '#BE185D', rgb: [190, 24, 93] },
  8: { hex: '#0369A1', rgb: [3, 105, 161] },
  9: { hex: '#C2410C', rgb: [194, 65, 12] },
  10: { hex: '#4338CA', rgb: [67, 56, 202] },
  11: { hex: '#4D7C0F', rgb: [77, 124, 15] },
  12: { hex: '#9333EA', rgb: [147, 51, 234] },
  13: { hex: '#0E7490', rgb: [14, 116, 144] },
  14: { hex: '#A16207', rgb: [161, 98, 7] },
};

export interface InkRegionResources {
  /** Native PNG alpha channel (0..255) inside REGION_GRID */
  inkAlpha: Uint8Array;
  /** Baseline ownership bitmask (bit i = segment index i owns pixel) */
  baselineBits: Uint32Array;
  /** Total count of ink pixels (inkAlpha >= INK_ALPHA_THRESHOLD) */
  totalInkPixels: number;
  /** Ordered segment IDs matching bit positions 0..N-1 */
  segmentIds: string[];
  /** Parallel strokeIndex (1..14) per bit index */
  segmentStrokeIndices: number[];
}

export interface CoverageDiagnostics {
  totalInkPixels: number;
  assignedInkPixels: number;
  unassignedInkPixels: number;
  overlapInkPixels: number;
  selectedSegmentPixels: number;
}

export interface BrushApplyResult {
  changedPixels: number;
  /** Newly touched ink pixels that already belong to another segment (not silently overwritten) */
  conflictPixelIndices: number[];
  /** Map from conflicting owner segmentIndex -> pixel count */
  conflictOwners: Map<number, number>;
}

/**
 * Loads the untouched original PNG onto an offscreen 795x830 canvas and
 * rasterizes all 22 baseline `regionD` contours into a single `Uint32Array`
 * ownership bitmask (bit i = segment i).
 */
export async function initializeInkRegionResources(
  assetPath: string,
  baselineSequence: CalligraphyStrokeSpec[]
): Promise<InkRegionResources> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`Failed to load calligraphy artwork from ${assetPath}`));
    el.src = assetPath;
  });

  const { originX, originY, width, height, pixelCount } = REGION_GRID;

  // 1. Extract untouched original PNG alpha channel inside the viewBox
  const imgCanvas = document.createElement('canvas');
  imgCanvas.width = width;
  imgCanvas.height = height;
  const imgCtx = imgCanvas.getContext('2d', { willReadFrequently: true });
  if (!imgCtx) {
    throw new Error('Could not initialize 2D canvas context for ink alpha extraction');
  }
  imgCtx.clearRect(0, 0, width, height);
  imgCtx.drawImage(img, originX, originY, width, height, 0, 0, width, height);
  const imgData = imgCtx.getImageData(0, 0, width, height).data;

  const inkAlpha = new Uint8Array(pixelCount);
  let totalInkPixels = 0;
  for (let i = 0; i < pixelCount; i++) {
    const a = imgData[i * 4 + 3];
    inkAlpha[i] = a;
    if (a >= INK_ALPHA_THRESHOLD) {
      totalInkPixels++;
    }
  }

  // 2. Rasterize each baseline contour polygon strictly intersected with PNG ink pixels
  const baselineBits = rasterizeRegionsIntoBits(inkAlpha, baselineSequence);

  return {
    inkAlpha,
    baselineBits,
    totalInkPixels,
    segmentIds: baselineSequence.map((s) => s.id),
    segmentStrokeIndices: baselineSequence.map((s) => s.strokeIndex),
  };
}

/**
 * Rasterizes a sequence's `regionD` SVG contours into a 1:1 `Uint32Array`
 * ownership bitmask strictly intersected with original PNG ink pixels.
 * Used both on initial load and when restoring a persisted localStorage draft.
 */
export function rasterizeRegionsIntoBits(
  inkAlpha: Uint8Array,
  sequence: ReadonlyArray<{ regionD: string }>
): Uint32Array {
  const { originX, originY, width, height, pixelCount } = REGION_GRID;
  const bits = new Uint32Array(pixelCount);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!maskCtx) {
    return bits;
  }

  for (let segIdx = 0; segIdx < sequence.length; segIdx++) {
    const seg = sequence[segIdx];
    if (!seg.regionD) continue;
    const bit = 1 << segIdx;
    maskCtx.clearRect(0, 0, width, height);
    maskCtx.save();
    maskCtx.translate(-originX, -originY);
    maskCtx.fillStyle = '#ffffff';
    try {
      const p2d = new Path2D(seg.regionD);
      maskCtx.fill(p2d, 'evenodd');
    } catch {
      // Skip malformed path gracefully
    }
    maskCtx.restore();

    const mData = maskCtx.getImageData(0, 0, width, height).data;
    for (let i = 0; i < pixelCount; i++) {
      if (inkAlpha[i] >= INK_ALPHA_THRESHOLD && mData[i * 4 + 3] >= 128) {
        bits[i] |= bit;
      }
    }
  }

  return bits;
}

/**
 * Computes exact coverage metrics (assigned, unassigned, overlapping, selected).
 */
export function computeCoverageDiagnostics(
  bits: Uint32Array,
  inkAlpha: Uint8Array,
  selectedSegmentBit: number
): CoverageDiagnostics {
  let totalInkPixels = 0;
  let assignedInkPixels = 0;
  let unassignedInkPixels = 0;
  let overlapInkPixels = 0;
  let selectedSegmentPixels = 0;

  const n = bits.length;
  for (let i = 0; i < n; i++) {
    if (inkAlpha[i] < INK_ALPHA_THRESHOLD) continue;
    totalInkPixels++;
    const b = bits[i];
    if (b === 0) {
      unassignedInkPixels++;
    } else {
      assignedInkPixels++;
      if ((b & (b - 1)) !== 0) {
        overlapInkPixels++;
      }
      if ((b & selectedSegmentBit) !== 0) {
        selectedSegmentPixels++;
      }
    }
  }

  return {
    totalInkPixels,
    assignedInkPixels,
    unassignedInkPixels,
    overlapInkPixels,
    selectedSegmentPixels,
  };
}

/**
 * Inspects which segment indices own the ink pixel at SVG coordinates (svgX, svgY).
 */
export function inspectPixelOwnership(
  bits: Uint32Array,
  inkAlpha: Uint8Array,
  svgX: number,
  svgY: number,
  segmentCount: number
): { isInk: boolean; ownerIndices: number[] } {
  const gx = Math.round(svgX) - REGION_GRID.originX;
  const gy = Math.round(svgY) - REGION_GRID.originY;
  if (gx < 0 || gy < 0 || gx >= REGION_GRID.width || gy >= REGION_GRID.height) {
    return { isInk: false, ownerIndices: [] };
  }
  const idx = gy * REGION_GRID.width + gx;
  if (inkAlpha[idx] < INK_ALPHA_THRESHOLD) {
    return { isInk: false, ownerIndices: [] };
  }
  const b = bits[idx];
  const ownerIndices: number[] = [];
  for (let i = 0; i < segmentCount; i++) {
    if ((b & (1 << i)) !== 0) {
      ownerIndices.push(i);
    }
  }
  return { isInk: true, ownerIndices };
}

/**
 * Applies a circular Add or Subtract brush along the capsule from (x0, y0) to (x1, y1)
 * in native 2000x2000 artwork coordinates, strictly restricted to original PNG ink pixels.
 *
 * When `mode === 'add'` touches ink pixels owned by OTHER segments, those neighboring
 * assignments are NEVER silently overwritten; instead their pixel indices and owner IDs
 * are returned so the user can explicitly choose to transfer or allow overlap.
 */
export function applyBrushCapsule(
  bits: Uint32Array,
  inkAlpha: Uint8Array,
  targetSegIdx: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  mode: 'add' | 'subtract',
  segmentCount: number
): BrushApplyResult {
  const { originX, originY, width, height } = REGION_GRID;
  const lx0 = x0 - originX;
  const ly0 = y0 - originY;
  const lx1 = x1 - originX;
  const ly1 = y1 - originY;

  const r = Math.max(1.5, radius);
  const r2 = r * r;

  const minX = Math.max(0, Math.floor(Math.min(lx0, lx1) - r));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(lx0, lx1) + r));
  const minY = Math.max(0, Math.floor(Math.min(ly0, ly1) - r));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(ly0, ly1) + r));

  const vx = lx1 - lx0;
  const vy = ly1 - ly0;
  const lenSq = vx * vx + vy * vy;

  const targetBit = 1 << targetSegIdx;
  let changedPixels = 0;
  const conflictPixelIndices: number[] = [];
  const conflictOwners = new Map<number, number>();

  for (let y = minY; y <= maxY; y++) {
    const rowOffset = y * width;
    for (let x = minX; x <= maxX; x++) {
      const idx = rowOffset + x;
      // Strictly restrict every edit to original PNG ink pixels
      if (inkAlpha[idx] < INK_ALPHA_THRESHOLD) continue;

      // Exact point-to-segment distance squared
      let dx: number;
      let dy: number;
      if (lenSq < 1e-4) {
        dx = x - lx0;
        dy = y - ly0;
      } else {
        const t = Math.max(0, Math.min(1, ((x - lx0) * vx + (y - ly0) * vy) / lenSq));
        dx = x - (lx0 + vx * t);
        dy = y - (ly0 + vy * t);
      }
      if (dx * dx + dy * dy > r2) continue;

      const cur = bits[idx];
      if (mode === 'add') {
        if ((cur & targetBit) !== 0) continue; // Already owned by target
        const otherMask = cur & ~targetBit;
        if (otherMask !== 0) {
          // Do NOT silently modify neighboring stroke assignments — report conflict
          conflictPixelIndices.push(idx);
          for (let s = 0; s < segmentCount; s++) {
            if ((otherMask & (1 << s)) !== 0) {
              conflictOwners.set(s, (conflictOwners.get(s) ?? 0) + 1);
            }
          }
        } else {
          bits[idx] = cur | targetBit;
          changedPixels++;
        }
      } else {
        // Subtract removes ONLY from the selected segment; never touches other owners
        if ((cur & targetBit) !== 0) {
          bits[idx] = cur & ~targetBit;
          changedPixels++;
        }
      }
    }
  }

  return { changedPixels, conflictPixelIndices, conflictOwners };
}

/**
 * Traces the exact pixel-boundary orthogonal SVG path (`M x y ... Z`) for a single
 * segment's bit in `bits`, preserving interior holes (`evenodd`) and tight native
 * 2000x2000 artwork coordinates. Typical runtime: 2–5 ms per segment.
 */
export function traceSegmentRegionPath(bits: Uint32Array, segIdx: number): string {
  const { originX, originY, width, height } = REGION_GRID;
  const bit = 1 << segIdx;

  // 1. Find tight bounding box of the segment's assigned pixels
  let minX: number = width;
  let minY: number = height;
  let maxX: number = -1;
  let maxY: number = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if ((bits[row + x] & bit) !== 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX) {
    return '';
  }

  // 2. Collect directed boundary edges around every owned pixel square [x, x+1] x [y, y+1]
  // Encode vertex (vx, vy) as integer key = vy * stride + vx
  const stride = width + 2;
  const outEdges = new Map<number, number[]>();

  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const k0 = y0 * stride + x0;
    const k1 = y1 * stride + x1;
    const list = outEdges.get(k0);
    if (list) {
      list.push(k1);
    } else {
      outEdges.set(k0, [k1]);
    }
  };

  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      if ((bits[row + x] & bit) === 0) continue;

      // Top edge
      if (y === 0 || (bits[row - width + x] & bit) === 0) {
        addEdge(x, y, x + 1, y);
      }
      // Right edge
      if (x === width - 1 || (bits[row + x + 1] & bit) === 0) {
        addEdge(x + 1, y, x + 1, y + 1);
      }
      // Bottom edge
      if (y === height - 1 || (bits[row + width + x] & bit) === 0) {
        addEdge(x + 1, y + 1, x, y + 1);
      }
      // Left edge
      if (x === 0 || (bits[row + x - 1] & bit) === 0) {
        addEdge(x, y + 1, x, y);
      }
    }
  }

  // 3. Stitch directed edges into closed loops, resolving pinch vertices cleanly
  const loops: Array<Array<[number, number]>> = [];
  const decode = (k: number): [number, number] => [k % stride, Math.floor(k / stride)];

  for (const [startKey, startNexts] of outEdges.entries()) {
    while (startNexts.length > 0) {
      const loop: Array<[number, number]> = [];
      let currKey = startKey;
      let prevDirX = 0;
      let prevDirY = 0;
      let guard = 0;

      while (guard++ < 100000) {
        const nexts = outEdges.get(currKey);
        if (!nexts || nexts.length === 0) break;

        let chosenIdx = 0;
        if (nexts.length > 1 && (prevDirX !== 0 || prevDirY !== 0)) {
          // Prefer right-hand turn to keep loops non-self-intersecting at checkerboard corners
          const [cx, cy] = decode(currKey);
          for (let i = 0; i < nexts.length; i++) {
            const [nx, ny] = decode(nexts[i]);
            const dx = nx - cx;
            const dy = ny - cy;
            // Right turn in screen coords: cross(prev, next) > 0
            if (prevDirX * dy - prevDirY * dx > 0) {
              chosenIdx = i;
              break;
            }
          }
        }

        const nextKey = nexts.splice(chosenIdx, 1)[0];
        const [cx, cy] = decode(currKey);
        const [nx, ny] = decode(nextKey);
        loop.push([cx, cy]);
        prevDirX = nx - cx;
        prevDirY = ny - cy;
        currKey = nextKey;
        if (currKey === startKey) break;
      }

      if (loop.length >= 4) {
        loops.push(loop);
      }
    }
  }

  // 4. Collapse collinear runs to keep path compact and exact
  const parts: string[] = [];
  for (const loop of loops) {
    const simplified: Array<[number, number]> = [];
    const len = loop.length;
    for (let i = 0; i < len; i++) {
      const prev = loop[(i - 1 + len) % len];
      const curr = loop[i];
      const next = loop[(i + 1) % len];
      const sameX = prev[0] === curr[0] && curr[0] === next[0];
      const sameY = prev[1] === curr[1] && curr[1] === next[1];
      if (!sameX && !sameY) {
        simplified.push(curr);
      }
    }
    if (simplified.length < 3) continue;
    const coords = simplified.map(([x, y]) => `${x + originX} ${y + originY}`).join(' ');
    parts.push(`M ${coords} Z`);
  }

  return parts.join(' ');
}

export interface OverlayRenderOptions {
  bits: Uint32Array;
  inkAlpha: Uint8Array;
  segmentStrokeIndices: number[];
  selectedSegmentIndices: Set<number>;
  /** Translucent overlay opacity [0.1..0.9] for the selected ink region */
  regionOpacity: number;
  /** Whether to show the selected stroke's translucent colored ink region */
  showSelectedRegion: boolean;
  /** Whether to show the full 14-stroke color-coded ownership map */
  showOwnershipMap: boolean;
  /** Whether to highlight unassigned ink (magenta) and overlapping assignments (vivid orange) */
  showCoverageDiagnostics: boolean;
  /** Pending ownership-conflict pixels painted by Add brush awaiting explicit transfer */
  pendingConflictPixels: Set<number> | null;
}

/**
 * Renders the unified pixel-exact ink region, stroke ownership, coverage
 * diagnostic, and pending-conflict overlay directly onto a 795x830 canvas.
 */
export function renderInkRegionOverlayCanvas(
  canvas: HTMLCanvasElement,
  opts: OverlayRenderOptions
): void {
  const { width, height, pixelCount } = REGION_GRID;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const {
    bits,
    inkAlpha,
    segmentStrokeIndices,
    selectedSegmentIndices,
    regionOpacity,
    showSelectedRegion,
    showOwnershipMap,
    showCoverageDiagnostics,
    pendingConflictPixels,
  } = opts;

  if (
    !showSelectedRegion &&
    !showOwnershipMap &&
    !showCoverageDiagnostics &&
    (!pendingConflictPixels || pendingConflictPixels.size === 0)
  ) {
    ctx.clearRect(0, 0, width, height);
    return;
  }

  let selectedBitMask = 0;
  for (const idx of selectedSegmentIndices) {
    selectedBitMask |= 1 << idx;
  }

  const imageData = ctx.createImageData(width, height);
  const out = imageData.data;

  const segCount = segmentStrokeIndices.length;
  const selAlpha = Math.round(Math.max(0.08, Math.min(0.92, regionOpacity)) * 255);
  const ownAlpha = Math.round(Math.max(0.14, Math.min(0.85, regionOpacity * 0.82)) * 255);

  // Precompute RGB table per segment bit index
  const segRgbR = new Uint8Array(segCount);
  const segRgbG = new Uint8Array(segCount);
  const segRgbB = new Uint8Array(segCount);
  for (let s = 0; s < segCount; s++) {
    const strokeIdx = segmentStrokeIndices[s];
    const c = STROKE_OWNERSHIP_COLORS[strokeIdx]?.rgb ?? [29, 78, 216];
    segRgbR[s] = c[0];
    segRgbG[s] = c[1];
    segRgbB[s] = c[2];
  }

  // Primary selected color (deep lapis / archival crimson depending on selected stroke)
  let primaryStrokeIdx = 1;
  for (const idx of selectedSegmentIndices) {
    primaryStrokeIdx = segmentStrokeIndices[idx] ?? 1;
    break;
  }
  const primaryRgb = showOwnershipMap
    ? STROKE_OWNERSHIP_COLORS[primaryStrokeIdx]?.rgb ?? [29, 78, 216]
    : ([29, 78, 216] as [number, number, number]);

  for (let i = 0; i < pixelCount; i++) {
    const inkA = inkAlpha[i];
    if (inkA < INK_ALPHA_THRESHOLD) continue;

    const p4 = i * 4;
    const inkScale = inkA / 255;

    // Highest priority: pending ownership-conflict highlight (diagonal amber-crimson hatch)
    if (pendingConflictPixels && pendingConflictPixels.has(i)) {
      const x = i % width;
      const y = (i - x) / width;
      const stripe = ((x + y) & 7) < 4;
      out[p4] = stripe ? 220 : 245;
      out[p4 + 1] = stripe ? 38 : 158;
      out[p4 + 2] = stripe ? 38 : 11;
      out[p4 + 3] = Math.round(230 * inkScale);
      continue;
    }

    const b = bits[i];

    // Coverage diagnostics: Unassigned (magenta) & Overlap (vivid orange-red)
    if (showCoverageDiagnostics) {
      if (b === 0) {
        out[p4] = 217;
        out[p4 + 1] = 70;
        out[p4 + 2] = 239;
        out[p4 + 3] = Math.round(225 * inkScale);
        continue;
      }
      if ((b & (b - 1)) !== 0) {
        out[p4] = 234;
        out[p4 + 1] = 88;
        out[p4 + 2] = 12;
        out[p4 + 3] = Math.round(230 * inkScale);
        continue;
      }
    }

    const isSelected = (b & selectedBitMask) !== 0;

    if (showSelectedRegion && isSelected) {
      out[p4] = primaryRgb[0];
      out[p4 + 1] = primaryRgb[1];
      out[p4 + 2] = primaryRgb[2];
      out[p4 + 3] = Math.round(selAlpha * inkScale);
      continue;
    }

    if (showOwnershipMap && b !== 0) {
      // Find lowest set bit owner for territory color
      let ownerIdx = 0;
      let tmp = b;
      while ((tmp & 1) === 0 && ownerIdx < segCount) {
        tmp >>>= 1;
        ownerIdx++;
      }
      out[p4] = segRgbR[ownerIdx];
      out[p4 + 1] = segRgbG[ownerIdx];
      out[p4 + 2] = segRgbB[ownerIdx];
      out[p4 + 3] = Math.round((isSelected ? selAlpha : ownAlpha) * inkScale);
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Checks whether a single segment's bitmask differs from baselineBits.
 */
export function isSegmentRegionModifiedInBits(
  bits: Uint32Array,
  baselineBits: Uint32Array,
  segIdx: number
): boolean {
  const bit = 1 << segIdx;
  const n = bits.length;
  for (let i = 0; i < n; i++) {
    if ((bits[i] & bit) !== (baselineBits[i] & bit)) {
      return true;
    }
  }
  return false;
}
