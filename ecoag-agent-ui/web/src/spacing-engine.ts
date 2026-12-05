/** Deterministic geometric guidance only. Coordinates and distances below
 * use local inches; no crop defaults, inventory changes, or automatic moves. */
export type SpacingPoint = readonly [number, number];
export type SpacingUnit = "in" | "ft" | "cm" | "m";
export type AxisInsets = { start?: number; end?: number };
type Frame = {
  /** Center of the user-drawn footprint; angle rotates local +X toward +Y. */
  origin: SpacingPoint;
  angleDegrees?: number;
  length: number;
  xInsets?: AxisInsets;
};
export type SpacingPlacement =
  | { mode: "point"; point: SpacingPoint }
  | (Frame & { mode: "row"; inRow: number; width?: number; rowGap?: number; yInsets?: AxisInsets })
  | (Frame & { mode: "block"; width: number; xSpacing: number; ySpacing: number; yInsets?: AxisInsets })
  | (Frame & { mode: "square-foot"; width: number; plantsPerSquareFoot: number; yInsets?: AxisInsets });
export type SpacingObstacle = {
  id: string;
  point: SpacingPoint;
  /** Center-to-center minimum to this existing mark, overriding the generic minimum. */
  minDistance?: number;
  source?: "planned" | "actual";
};
export type SpacingInput = {
  placement: SpacingPlacement;
  /** Open or closed simple outer ring; boundary is allowed. No holes. */
  bed?: readonly SpacingPoint[];
  obstacles?: readonly SpacingObstacle[];
  /** Explicit agronomic center-to-center minimum; never inferred from crop or layout. */
  minimumSeparation?: number;
};
export type SpacingWarning =
  | { code: "empty-layout" | "partial-square-foot" | "footprint-outside-bed" }
  | { code: "centers-outside-bed" | "crowded-centers"; indices: readonly number[] }
  | { code: "near-existing"; index: number; obstacleId: string; source?: "planned" | "actual" };
export type SpacingPreview = {
  footprint: { kind: "point" | "line" | "polygon"; points: readonly SpacingPoint[] };
  centers: readonly SpacingPoint[];
  /** Suggested geometric count, never the user-entered plan or observed inventory. */
  count: number;
  warnings: readonly SpacingWarning[];
};

const UNITS_PER_INCH: Record<SpacingUnit, number> = { in: 1, ft: 1 / 12, cm: 2.54, m: 0.0254 };
const EPS = 1e-8;
const MAX_CENTERS = 4096;

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new RangeError(label + " must be finite.");
  return value;
}
function positive(value: number, label: string): number {
  if (finite(value, label) <= EPS) throw new RangeError(label + " must be positive.");
  return value;
}
function nonNegative(value: number, label: string): number {
  if (finite(value, label) < 0) throw new RangeError(label + " cannot be negative.");
  return value;
}
function point(value: SpacingPoint): SpacingPoint {
  return [finite(value[0], "x coordinate"), finite(value[1], "y coordinate")];
}
function unitFactor(unit: SpacingUnit): number {
  if (!Object.prototype.hasOwnProperty.call(UNITS_PER_INCH, unit)) throw new RangeError("Unsupported spacing unit.");
  return UNITS_PER_INCH[unit];
}
export function toSpacingInches(value: number, unit: SpacingUnit): number {
  return finite(finite(value, "distance") / unitFactor(unit), "converted distance");
}
export function fromSpacingInches(value: number, unit: SpacingUnit): number {
  return finite(finite(value, "distance") * unitFactor(unit), "converted distance");
}

function canonical(value: number): number {
  const rounded = Number(finite(value, "preview coordinate").toFixed(9));
  return Object.is(rounded, -0) ? 0 : rounded;
}
function toWorld(frame: Frame, x: number, y: number): SpacingPoint {
  const [ox, oy] = frame.origin;
  const theta = (finite(frame.angleDegrees ?? 0, "angle") % 360) * Math.PI / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return [canonical(ox + x * cos - y * sin), canonical(oy + x * sin + y * cos)];
}
function axis(size: number, spacing: number, insets: AxisInsets | undefined, defaultInset: number) {
  const start = nonNegative(insets?.start ?? defaultInset, "start inset");
  const end = nonNegative(insets?.end ?? defaultInset, "end inset");
  const available = size - start - end;
  const count = available < -EPS ? 0 : Math.floor((available + EPS) / spacing) + 1;
  return { count, at: (index: number) => -size / 2 + start + index * spacing };
}
function squares(size: number, insets: AxisInsets | undefined) {
  const start = nonNegative(insets?.start ?? 0, "start inset");
  const end = nonNegative(insets?.end ?? 0, "end inset");
  const available = Math.max(0, size - start - end);
  const count = Math.floor((available + EPS) / 12);
  return { count, partial: available - count * 12 > EPS, origin: -size / 2 + start };
}
function guardCount(count: number) {
  if (!Number.isSafeInteger(count) || count > MAX_CENTERS) {
    throw new RangeError("Spacing preview exceeds " + MAX_CENTERS + " centers. Use a smaller footprint or larger spacing.");
  }
}
function renderPlacement(placement: SpacingPlacement, warnings: SpacingWarning[]): Omit<SpacingPreview, "count" | "warnings"> {
  if (placement.mode === "point") {
    const p = point(placement.point);
    return { footprint: { kind: "point", points: [p] }, centers: [p] };
  }
  point(placement.origin);
  const length = positive(placement.length, "length");
  const width = placement.mode === "row"
    ? nonNegative(placement.width ?? 0, "row footprint width")
    : positive(placement.width, "width");
  const transform = (x: number, y: number) => toWorld(placement, x, y);
  const footprint: SpacingPreview["footprint"] = width === 0
    ? { kind: "line", points: [transform(-length / 2, 0), transform(length / 2, 0)] }
    : { kind: "polygon", points: [
      transform(-length / 2, -width / 2), transform(length / 2, -width / 2),
      transform(length / 2, width / 2), transform(-length / 2, width / 2),
    ] };
  const centers: SpacingPoint[] = [];
  if (placement.mode === "square-foot") {
    const plants = placement.plantsPerSquareFoot;
    const slots = Math.sqrt(plants);
    if (!Number.isSafeInteger(plants) || plants < 1 || !Number.isInteger(slots)) {
      throw new RangeError("Square-foot density must be a positive square integer (1, 4, 9, 16, etc.).");
    }
    guardCount(plants);
    const sx = squares(length, placement.xInsets);
    const sy = squares(width, placement.yInsets);
    if (sx.partial || sy.partial) warnings.push({ code: "partial-square-foot" });
    const nx = sx.count * slots;
    const ny = sy.count * slots;
    if (!nx || !ny) return { footprint, centers };
    guardCount(nx * ny);
    const step = 12 / slots;
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        centers.push(transform(sx.origin + (x + 0.5) * step, sy.origin + (y + 0.5) * step));
      }
    }
    return { footprint, centers };
  }
  const xSpacing = placement.mode === "row"
    ? positive(placement.inRow, "in-row spacing")
    : positive(placement.xSpacing, "block X spacing");
  const x = axis(length, xSpacing, placement.xInsets, xSpacing / 2);
  let y = { count: 1, at: (_index: number) => 0 };
  if (placement.mode === "block") {
    const gap = positive(placement.ySpacing, "block Y spacing");
    y = axis(width, gap, placement.yInsets, gap / 2);
  } else if (width > 0) {
    if (placement.rowGap === undefined) throw new RangeError("A row footprint width requires an explicit between-row gap.");
    const gap = positive(placement.rowGap, "between-row gap");
    y = axis(width, gap, placement.yInsets, gap / 2);
  } else if (placement.rowGap !== undefined || placement.yInsets !== undefined) {
    throw new RangeError("Between-row gap and Y insets require a nonzero row footprint width.");
  }
  if (!x.count || !y.count) return { footprint, centers };
  guardCount(x.count * y.count);
  for (let j = 0; j < y.count; j++) {
    for (let i = 0; i < x.count; i++) centers.push(transform(x.at(i), y.at(j)));
  }
  return { footprint, centers };
}

type Edge = readonly [SpacingPoint, SpacingPoint];
function edges(points: readonly SpacingPoint[]): Edge[] {
  return points.map((p, i) => [p, points[(i + 1) % points.length]]);
}
function cross(a: SpacingPoint, b: SpacingPoint): number { return a[0] * b[1] - a[1] * b[0]; }
function sub(a: SpacingPoint, b: SpacingPoint): SpacingPoint { return [a[0] - b[0], a[1] - b[1]]; }
function dot(a: SpacingPoint, b: SpacingPoint): number { return a[0] * b[0] + a[1] * b[1]; }
function length(a: SpacingPoint): number { return Math.hypot(a[0], a[1]); }
function same(a: SpacingPoint, b: SpacingPoint): boolean { return length(sub(a, b)) <= EPS; }
function onEdge(p: SpacingPoint, [a, b]: Edge): boolean {
  const ab = sub(b, a);
  const ap = sub(p, a);
  const distance = length(ab);
  return Math.abs(cross(ab, ap)) <= EPS * distance &&
    dot(ap, ab) >= -EPS * distance && dot(sub(p, b), ab) <= EPS * distance;
}
function included(p: SpacingPoint, boundary: readonly Edge[]): boolean {
  let inside = false;
  for (const edge of boundary) {
    if (onEdge(p, edge)) return true;
    const [[ax, ay], [bx, by]] = edge;
    if ((ay > p[1]) !== (by > p[1]) && p[0] < ax + (bx - ax) * (p[1] - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}
/** Return split parameters on an edge, including overlap endpoints. This lets
 * containment catch a concave notch even if both endpoints are inside. */
function intersectionTimes([a, b]: Edge, [c, d]: Edge): number[] {
  const r = sub(b, a), s = sub(d, c), delta = sub(c, a);
  const denominator = cross(r, s);
  const size = length(r);
  if (size <= EPS) return [];
  const lower = -EPS / size;
  const upper = 1 - lower;
  if (Math.abs(denominator) > EPS * Math.max(size, length(s))) {
    const t = cross(delta, s) / denominator;
    const u = cross(delta, r) / denominator;
    const slack = EPS / length(s);
    if (t >= lower && t <= upper && u >= -slack && u <= 1 + slack) return [Math.max(0, Math.min(1, t))];
  } else if (Math.abs(cross(delta, r)) <= EPS * size) {
    const t = dot(delta, r) / dot(r, r), u = dot(sub(d, a), r) / dot(r, r);
    const lo = Math.max(0, Math.min(t, u)), hi = Math.min(1, Math.max(t, u));
    if (lo <= hi) return [lo, hi];
  }
  return [];
}
function bedEdges(points: readonly SpacingPoint[]): Edge[] {
  const ring = points.map(point);
  if (ring.length > 1 && same(ring[0], ring[ring.length - 1])) ring.pop();
  if (ring.length < 3 || ring.length > 512) throw new RangeError("A bed boundary requires 3 to 512 unique ring vertices.");
  const boundary = edges(ring);
  if (boundary.some(([a, b]) => same(a, b))) throw new RangeError("Bed boundary contains a zero-length edge.");
  const twiceArea = boundary.reduce((sum, [a, b]) => sum + cross(sub(a, ring[0]), sub(b, ring[0])), 0);
  if (Math.abs(twiceArea) <= EPS) throw new RangeError("A bed boundary requires nonzero area.");
  for (let i = 0; i < boundary.length; i++) {
    const [a, b] = boundary[i];
    const [, c] = boundary[(i + 1) % boundary.length];
    if (onEdge(c, [a, b]) || onEdge(a, [b, c])) throw new RangeError("Bed boundary cannot backtrack.");
    for (let j = i + 2; j < boundary.length; j++) {
      if (i === 0 && j === boundary.length - 1) continue;
      if (intersectionTimes(boundary[i], boundary[j]).length) throw new RangeError("A bed boundary must be a simple ring.");
    }
  }
  return boundary;
}
function covered(edge: Edge, boundary: readonly Edge[]): boolean {
  const [a, b] = edge;
  const splits = [0, 1, ...boundary.flatMap((side) => intersectionTimes(edge, side))].sort((u, v) => u - v);
  for (let i = 1; i < splits.length; i++) {
    if (splits[i] <= splits[i - 1]) continue;
    const mid = (splits[i] + splits[i - 1]) / 2;
    if (!included([a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid], boundary)) return false;
  }
  return true;
}
function footprintCovered(footprint: SpacingPreview["footprint"], boundary: readonly Edge[]): boolean {
  const points = footprint.points;
  if (!points.every((p) => included(p, boundary))) return false;
  if (footprint.kind === "point") return true;
  if (footprint.kind === "line") return covered([points[0], points[1]], boundary);
  return edges(points).every((edge) => covered(edge, boundary));
}

export function spacingPreview(input: SpacingInput): SpacingPreview {
  const warnings: SpacingWarning[] = [];
  const { footprint, centers } = renderPlacement(input.placement, warnings);
  if (!centers.length) warnings.push({ code: "empty-layout" });
  if (input.bed !== undefined) {
    const boundary = bedEdges(input.bed);
    if (!footprintCovered(footprint, boundary)) warnings.push({ code: "footprint-outside-bed" });
    const indices = centers.flatMap((p, i) => included(p, boundary) ? [] : [i]);
    if (indices.length) warnings.push({ code: "centers-outside-bed", indices });
  }
  const min = nonNegative(input.minimumSeparation ?? 0, "minimum separation");
  const crowded = new Set<number>();
  if (min > EPS) {
    // At most 4096 centers. Compare the actual preview positions, not the requested pitch.
    for (let i = 0; i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        if (length(sub(centers[i], centers[j])) < min - EPS) {
          crowded.add(i);
          crowded.add(j);
        }
      }
    }
  }
  if (crowded.size) warnings.push({ code: "crowded-centers", indices: [...crowded].sort((a, b) => a - b) });
  const obstacles = input.obstacles ?? [];
  if (obstacles.length > MAX_CENTERS) throw new RangeError("Too many existing marks to check spacing.");
  const maxWarnings = MAX_CENTERS * 4;
  for (const obstacle of obstacles) {
    const location = point(obstacle.point);
    const threshold = nonNegative(obstacle.minDistance ?? min, "obstacle minimum distance");
    if (threshold <= EPS) continue;
    for (const [index, center] of centers.entries()) {
      if (length(sub(center, location)) < threshold - EPS) {
        if (warnings.length >= maxWarnings) throw new RangeError("Too many overlapping marks to preview. Narrow the footprint.");
        warnings.push({ code: "near-existing", index, obstacleId: obstacle.id, source: obstacle.source });
      }
    }
  }
  return { footprint, centers, count: centers.length, warnings };
}
