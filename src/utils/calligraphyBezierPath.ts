/**
 * Lossless SVG Path Parser, Serializer & Direct-Manipulation Handle Geometry
 *
 * Supports M, L, Q, and C commands used across the calligraphy stroke specs,
 * preserving exact command structure while allowing visual anchor and Bézier
 * control-point editing.
 */

export type PathCommandType = 'M' | 'L' | 'Q' | 'C';

export interface EditablePathCommand {
  type: PathCommandType;
  /** Anchor endpoint for M, L, Q, C */
  x: number;
  y: number;
  /** First Bézier control point (for Q and C) */
  x1?: number;
  y1?: number;
  /** Second Bézier control point (for C only) */
  x2?: number;
  y2?: number;
}

export type PathNodeField = 'anchor' | 'ctrl1' | 'ctrl2';
export type PathNodeKind = 'start' | 'anchor' | 'end' | 'ctrl1' | 'ctrl2';

export interface EditablePathNode {
  id: string;
  cmdIndex: number;
  field: PathNodeField;
  kind: PathNodeKind;
  x: number;
  y: number;
  label: string;
}

export interface HandleConnectorLine {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ctrlNodeId: string;
}

/**
 * Parses an absolute SVG path string containing M, L, Q, and C commands.
 * Preserves exact command ordering and types without converting curves.
 */
export function parseEditableSvgPath(d: string): EditablePathCommand[] {
  const tokens = d.replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
  const commands: EditablePathCommand[] = [];
  let i = 0;

  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'L') {
      const x = parseFloat(tokens[i++]);
      const y = parseFloat(tokens[i++]);
      if (Number.isNaN(x) || Number.isNaN(y)) break;
      commands.push({ type: cmd, x, y });
    } else if (cmd === 'Q') {
      const x1 = parseFloat(tokens[i++]);
      const y1 = parseFloat(tokens[i++]);
      const x = parseFloat(tokens[i++]);
      const y = parseFloat(tokens[i++]);
      if ([x1, y1, x, y].some(Number.isNaN)) break;
      commands.push({ type: 'Q', x1, y1, x, y });
    } else if (cmd === 'C') {
      const x1 = parseFloat(tokens[i++]);
      const y1 = parseFloat(tokens[i++]);
      const x2 = parseFloat(tokens[i++]);
      const y2 = parseFloat(tokens[i++]);
      const x = parseFloat(tokens[i++]);
      const y = parseFloat(tokens[i++]);
      if ([x1, y1, x2, y2, x, y].some(Number.isNaN)) break;
      commands.push({ type: 'C', x1, y1, x2, y2, x, y });
    } else {
      break;
    }
  }

  return commands;
}

function fmtCoord(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Serializes EditablePathCommand[] back into a clean SVG `d` string preserving
 * the exact original M, L, Q, C structure.
 */
export function serializeEditableSvgPath(commands: EditablePathCommand[]): string {
  return commands
    .map((cmd) => {
      if (cmd.type === 'M' || cmd.type === 'L') {
        return `${cmd.type} ${fmtCoord(cmd.x)} ${fmtCoord(cmd.y)}`;
      }
      if (cmd.type === 'Q') {
        return `Q ${fmtCoord(cmd.x1 ?? cmd.x)} ${fmtCoord(cmd.y1 ?? cmd.y)} ${fmtCoord(cmd.x)} ${fmtCoord(cmd.y)}`;
      }
      return `C ${fmtCoord(cmd.x1 ?? cmd.x)} ${fmtCoord(cmd.y1 ?? cmd.y)} ${fmtCoord(cmd.x2 ?? cmd.x)} ${fmtCoord(cmd.y2 ?? cmd.y)} ${fmtCoord(cmd.x)} ${fmtCoord(cmd.y)}`;
    })
    .join(' ');
}

/**
 * Extracts all draggable anchor squares, Bézier control circles, and thin
 * connecting handle lines for direct-manipulation rendering.
 */
export function extractPathGeometry(d: string): {
  commands: EditablePathCommand[];
  anchors: EditablePathNode[];
  controls: EditablePathNode[];
  connectors: HandleConnectorLine[];
} {
  const commands = parseEditableSvgPath(d);
  const anchors: EditablePathNode[] = [];
  const controls: EditablePathNode[] = [];
  const connectors: HandleConnectorLine[] = [];

  const lastIndex = commands.length - 1;

  for (let idx = 0; idx < commands.length; idx++) {
    const cmd = commands[idx];
    const prev = idx > 0 ? commands[idx - 1] : null;

    const kind: PathNodeKind =
      idx === 0 ? 'start' : idx === lastIndex ? 'end' : 'anchor';
    const anchorLabel =
      kind === 'start'
        ? 'Start Anchor (M)'
        : kind === 'end'
          ? `End Anchor (${cmd.type})`
          : `Anchor #${idx} (${cmd.type})`;

    anchors.push({
      id: `cmd-${idx}-anchor`,
      cmdIndex: idx,
      field: 'anchor',
      kind,
      x: cmd.x,
      y: cmd.y,
      label: anchorLabel,
    });

    if (cmd.type === 'Q' && cmd.x1 !== undefined && cmd.y1 !== undefined) {
      const ctrlId = `cmd-${idx}-ctrl1`;
      controls.push({
        id: ctrlId,
        cmdIndex: idx,
        field: 'ctrl1',
        kind: 'ctrl1',
        x: cmd.x1,
        y: cmd.y1,
        label: `Q Control #${idx}`,
      });
      if (prev) {
        connectors.push({
          id: `conn-${idx}-q-in`,
          x1: prev.x,
          y1: prev.y,
          x2: cmd.x1,
          y2: cmd.y1,
          ctrlNodeId: ctrlId,
        });
      }
      connectors.push({
        id: `conn-${idx}-q-out`,
        x1: cmd.x1,
        y1: cmd.y1,
        x2: cmd.x,
        y2: cmd.y,
        ctrlNodeId: ctrlId,
      });
    } else if (
      cmd.type === 'C' &&
      cmd.x1 !== undefined &&
      cmd.y1 !== undefined &&
      cmd.x2 !== undefined &&
      cmd.y2 !== undefined
    ) {
      const ctrl1Id = `cmd-${idx}-ctrl1`;
      const ctrl2Id = `cmd-${idx}-ctrl2`;
      controls.push({
        id: ctrl1Id,
        cmdIndex: idx,
        field: 'ctrl1',
        kind: 'ctrl1',
        x: cmd.x1,
        y: cmd.y1,
        label: `C Handle 1 (#${idx})`,
      });
      controls.push({
        id: ctrl2Id,
        cmdIndex: idx,
        field: 'ctrl2',
        kind: 'ctrl2',
        x: cmd.x2,
        y: cmd.y2,
        label: `C Handle 2 (#${idx})`,
      });
      if (prev) {
        connectors.push({
          id: `conn-${idx}-c1`,
          x1: prev.x,
          y1: prev.y,
          x2: cmd.x1,
          y2: cmd.y1,
          ctrlNodeId: ctrl1Id,
        });
      }
      connectors.push({
        id: `conn-${idx}-c2`,
        x1: cmd.x,
        y1: cmd.y,
        x2: cmd.x2,
        y2: cmd.y2,
        ctrlNodeId: ctrl2Id,
      });
    }
  }

  return { commands, anchors, controls, connectors };
}

/**
 * Updates a single anchor or Bézier control point by nodeId and returns the
 * re-serialized SVG path string. Clamps coordinates cleanly within the native
 * 2000x2000 artwork coordinate space.
 */
export function updatePathPointById(
  d: string,
  nodeId: string,
  nextX: number,
  nextY: number,
  snapInteger = true
): string {
  const match = nodeId.match(/^cmd-(\d+)-(anchor|ctrl1|ctrl2)$/);
  if (!match) return d;

  const cmdIndex = parseInt(match[1], 10);
  const field = match[2] as PathNodeField;

  const commands = parseEditableSvgPath(d);
  const target = commands[cmdIndex];
  if (!target) return d;

  const clampedX = Math.max(0, Math.min(2000, snapInteger ? Math.round(nextX) : nextX));
  const clampedY = Math.max(0, Math.min(2000, snapInteger ? Math.round(nextY) : nextY));

  const updated = commands.map((cmd, idx) => {
    if (idx !== cmdIndex) return cmd;
    if (field === 'anchor') {
      return { ...cmd, x: clampedX, y: clampedY };
    }
    if (field === 'ctrl1') {
      return { ...cmd, x1: clampedX, y1: clampedY };
    }
    return { ...cmd, x2: clampedX, y2: clampedY };
  });

  return serializeEditableSvgPath(updated);
}

/**
 * Nudges a single point by (dx, dy) artwork units (for keyboard fine-tuning).
 */
export function nudgePathPointById(
  d: string,
  nodeId: string,
  dx: number,
  dy: number
): string {
  const geom = extractPathGeometry(d);
  const node =
    geom.anchors.find((n) => n.id === nodeId) ??
    geom.controls.find((n) => n.id === nodeId);
  if (!node) return d;
  return updatePathPointById(d, nodeId, node.x + dx, node.y + dy, true);
}

/**
 * Converts browser client coordinates into exact native SVG artwork coordinates
 * using `getScreenCTM().inverse()`, staying accurate across any zoom level,
 * pan transform, SVG viewBox, device pixel ratio, or responsive container size.
 */
export function clientToSvgCoords(
  svgEl: SVGSVGElement,
  clientX: number,
  clientY: number
): { x: number; y: number } | null {
  const ctm = svgEl.getScreenCTM();
  if (!ctm) return null;
  const pt = svgEl.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const mapped = pt.matrixTransform(ctm.inverse());
  return { x: mapped.x, y: mapped.y };
}
