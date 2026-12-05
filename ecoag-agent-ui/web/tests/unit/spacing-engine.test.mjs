import assert from "node:assert/strict";
import test from "node:test";
import {
  spacingPreview, toSpacingInches, fromSpacingInches,
} from "../../src/spacing-engine.ts";

const row = { mode: "row", origin: [48, 0], length: 96, inRow: 12 };

test("96-inch row at 12-inch centers with 6-inch insets has eight marks", () => {
  const p = spacingPreview({ placement: { ...row, xInsets: { start: 6, end: 6 } } });
  assert.equal(p.count, 8);
  assert.deepEqual(p.centers.map(([x]) => x), [6, 18, 30, 42, 54, 66, 78, 90]);
  assert.deepEqual(p.footprint, { kind: "line", points: [[0, 0], [96, 0]] });
  assert.deepEqual(p.warnings, []);
});

test("4-by-8-foot block uses half margins by default and produces 32 centers", () => {
  const p = spacingPreview({ placement: {
    mode: "block", origin: [48, 24], length: 96, width: 48, xSpacing: 12, ySpacing: 12,
  }, bed: [[0, 0], [96, 0], [96, 48], [0, 48]] });
  assert.equal(p.count, 32);
  assert.deepEqual(p.centers.at(0), [6, 6]);
  assert.deepEqual(p.centers.at(-1), [90, 42]);
  assert.deepEqual(p.warnings, []);
});

test("independent in-row pitch, between-row gap, rotation and asymmetric margins", () => {
  const p = spacingPreview({ placement: {
    mode: "row", origin: [100, 50], length: 30, width: 20, angleDegrees: 90,
    inRow: 10, rowGap: 15, xInsets: { start: 0, end: 5 }, yInsets: { start: 2, end: 3 },
  } });
  assert.deepEqual(p.centers, [[108, 35], [108, 45], [108, 55], [93, 35], [93, 45], [93, 55]]);
  assert.deepEqual(p.footprint.points, [[110, 35], [110, 65], [90, 65], [90, 35]]);
});

test("zero insets keep endpoints; fractional pitch does not lose exact last center", () => {
  const p = spacingPreview({ placement: {
    ...row, origin: [0.15, 0], length: 0.3, inRow: 0.1, xInsets: { start: 0, end: 0 },
  } });
  assert.deepEqual(p.centers, [[0, 0], [0.1, 0], [0.2, 0], [0.3, 0]]);
  const empty = spacingPreview({ placement: { ...row, length: 10 } });
  assert.equal(empty.count, 0);
  assert.deepEqual(empty.warnings, [{ code: "empty-layout" }]);
});

test("SFG uses only full cells, exact grid subdivision and warns about leftover strips", () => {
  const p = spacingPreview({ placement: {
    mode: "square-foot", origin: [13, 6], length: 26, width: 12, plantsPerSquareFoot: 4,
  } });
  assert.equal(p.count, 8);
  assert.deepEqual(p.centers, [[3, 3], [9, 3], [15, 3], [21, 3], [3, 9], [9, 9], [15, 9], [21, 9]]);
  assert.deepEqual(p.warnings, [{ code: "partial-square-foot" }]);
  const inset = spacingPreview({ placement: {
    mode: "square-foot", origin: [13, 6], length: 26, width: 12, xInsets: { start: 2 },
    plantsPerSquareFoot: 1,
  } });
  assert.deepEqual(inset.centers, [[8, 6], [20, 6]]);
  assert.deepEqual(inset.warnings, []);
});

test("concave bed rejects the crossing footprint even if both endpoints are inside", () => {
  const bed = [[0, 0], [30, 0], [30, 20], [20, 20], [20, 5], [10, 5], [10, 20], [0, 20], [0, 0]];
  const p = spacingPreview({ placement: {
    mode: "row", origin: [15, 10], length: 26, inRow: 13, xInsets: { start: 0, end: 0 },
  }, bed });
  assert.deepEqual(p.centers, [[2, 10], [15, 10], [28, 10]]);
  assert.deepEqual(p.warnings, [{ code: "footprint-outside-bed" }, { code: "centers-outside-bed", indices: [1] }]);
  assert.deepEqual(spacingPreview({ placement: { mode: "point", point: [10, 10] }, bed }).warnings, []);
});

test("crowding is advisory, preserves planned and actual sources, and never relocates", () => {
  const placement = { mode: "row", origin: [10, 0], length: 20, inRow: 10 };
  const input = Object.freeze({
    placement: Object.freeze(placement), minimumSeparation: 11,
    obstacles: Object.freeze([
      Object.freeze({ id: "plan", point: Object.freeze([5, 0]), source: "planned" }),
      Object.freeze({ id: "actual", point: Object.freeze([25, 0]), source: "actual", minDistance: 10 }),
    ]),
  });
  const p = spacingPreview(input);
  assert.deepEqual(p.centers, [[5, 0], [15, 0]]);
  assert.deepEqual(p.warnings, [
    { code: "crowded-centers", indices: [0, 1] },
    { code: "near-existing", index: 0, obstacleId: "plan", source: "planned" },
    { code: "near-existing", index: 1, obstacleId: "plan", source: "planned" },
  ]);
  assert.deepEqual(spacingPreview(input), p);
});

test("conversions support feet, inches, centimeters, and meters without rounding the input", () => {
  assert.equal(toSpacingInches(8, "ft"), 96);
  assert.equal(toSpacingInches(2.54, "cm"), 1);
  assert.ok(Math.abs(fromSpacingInches(toSpacingInches(1.524, "m"), "m") - 1.524) < 1e-12);
  assert.throws(() => toSpacingInches(5, "yard"), /unit/);
  assert.throws(() => toSpacingInches(Infinity, "ft"), /finite/);
});

test("bad insets, nonstandard SFG density, missing gaps, excessive counts, and bad beds fail clearly", () => {
  assert.throws(() => spacingPreview({ placement: { ...row, inRow: 0 } }), /positive/);
  assert.throws(() => spacingPreview({ placement: { ...row, xInsets: { start: -1 } } }), /negative/);
  assert.throws(() => spacingPreview({ placement: { ...row, width: 20 } }), /explicit.*gap/);
  assert.throws(() => spacingPreview({ placement: { ...row, angleDegrees: Infinity } }), /finite/);
  assert.throws(() => spacingPreview({ placement: { ...row, length: 1e8 } }), /4096/);
  assert.throws(() => spacingPreview({ placement: {
    mode: "square-foot", origin: [0, 0], length: 24, width: 12, plantsPerSquareFoot: 3.5,
  } }), /square integer/);
  assert.throws(() => spacingPreview({ placement: { mode: "point", point: [0, 0] },
    bed: [[0, 0], [5, 5], [0, 5], [5, 0]],
  }), /bed boundary/i);
});
