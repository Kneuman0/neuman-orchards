/** Current plot domain. No dependency on historical layouts or stored site data. */
export type XY = readonly [number, number];
export type Bed = { id: string; bounds: readonly [number, number, number, number] };
export type CropRow = {
  id: string; bedId: string; crop: string; from: XY; to: XY;
  /** Entered by the planner, not estimated by the spacing preview. */
  plannedQuantity: number;
};
export type CurrentPlot = {
  id: string; name: string; revision: number; beds: readonly Bed[]; rows: readonly CropRow[];
};
export type PlotChange =
  | { kind: "add-bed"; bed: Bed }
  | { kind: "add-row"; row: CropRow };
export type EditResult =
  | { ok: true; plot: CurrentPlot }
  | { ok: false; code: "wrong_plot" | "stale_revision" | "invalid_geometry" | "invalid_row" | "duplicate_id" };

const id = (v: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(v);
const coordinate = (v: number) => Number.isFinite(v) && Math.abs(v) <= 120_000;
const label = (v: string) => v.trim().length > 0 && v.length <= 100;
const inside = ([x, y]: XY, [left, top, right, bottom]: Bed["bounds"]) =>
  coordinate(x) && coordinate(y) && x >= left && x <= right && y >= top && y <= bottom;

export function createCurrentPlot(plotId: string, name: string): CurrentPlot {
  if (!id(plotId) || !label(name)) throw new RangeError("Invalid plot identity");
  return { id: plotId, name: name.trim(), revision: 0, beds: [], rows: [] };
}

/** Caller must atomically compare and store the revision in its persistence layer. */
export function editCurrentPlot(
  plot: CurrentPlot, scope: { plotId: string; expectedRevision: number }, change: PlotChange,
): EditResult {
  if (scope.plotId !== plot.id) return { ok: false, code: "wrong_plot" };
  if (scope.expectedRevision !== plot.revision || plot.revision >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, code: "stale_revision" };
  }
  const revision = plot.revision + 1;
  if (change.kind === "add-bed") {
    const { id: key, bounds } = change.bed;
    const [left, top, right, bottom] = bounds;
    if (!id(key) || ![left, top, right, bottom].every(coordinate) || left >= right || top >= bottom) {
      return { ok: false, code: "invalid_geometry" };
    }
    if (plot.beds.some((bed) => bed.id === key)) return { ok: false, code: "duplicate_id" };
    return { ok: true, plot: { ...plot, revision, beds: [...plot.beds, { id: key, bounds: [left, top, right, bottom] }] } };
  }
  const { id: key, bedId, crop, from, to, plannedQuantity } = change.row;
  const bed = plot.beds.find((item) => item.id === bedId);
  if (!id(key) || !label(crop) || !Number.isSafeInteger(plannedQuantity) || plannedQuantity < 1 || plannedQuantity > 100_000) {
    return { ok: false, code: "invalid_row" };
  }
  if (!bed || !inside(from, bed.bounds) || !inside(to, bed.bounds) || (from[0] === to[0] && from[1] === to[1])) {
    return { ok: false, code: "invalid_geometry" };
  }
  if (plot.rows.some((row) => row.id === key)) return { ok: false, code: "duplicate_id" };
  const row: CropRow = { id: key, bedId, crop: crop.trim(), from: [...from], to: [...to], plannedQuantity };
  return { ok: true, plot: { ...plot, revision, rows: [...plot.rows, row] } };
}

/** Farmhand consumes only an explicitly selected plot with planned counts. */
export function readPlannedRows(plot: CurrentPlot, requestedPlotId: string, bedId?: string) {
  if (plot.id !== requestedPlotId || (bedId && !plot.beds.some((bed) => bed.id === bedId))) return null;
  return {
    plotId: plot.id,
    revision: plot.revision,
    evidence: "planned_not_observed" as const,
    rows: plot.rows.filter((row) => !bedId || row.bedId === bedId).map(({ id, bedId, crop, plannedQuantity }) => ({
      id, bedId, crop, plannedQuantity,
    })),
  };
}
