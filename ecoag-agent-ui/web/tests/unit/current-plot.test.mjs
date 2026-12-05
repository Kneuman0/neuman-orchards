import assert from "node:assert/strict";
import test from "node:test";
import { createCurrentPlot, editCurrentPlot, readPlannedRows } from "../../src/current-plot.ts";
import { spacingPreview } from "../../src/spacing-engine.ts";

const addBed = {kind:"add-bed",bed:{id:"bed-a",bounds:[0,0,96,48]}};
const addRow = {kind:"add-row",row:{id:"row-a",bedId:"bed-a",crop:"Beans",from:[0,24],to:[96,24],plannedQuantity:5}};
const edit = (plot, change, plotId=plot.id, expectedRevision=plot.revision) =>
  editCurrentPlot(plot, {plotId,expectedRevision}, change);

test("explicit plot creation is empty and independent", () => {
  const a = createCurrentPlot("a","Example A");
  const b = createCurrentPlot("b","Example B");
  assert.deepEqual(a.beds, []);
  const added = edit(a,addBed);
  assert.equal(added.plot.revision,1);
  assert.deepEqual(a.beds, []);
  assert.deepEqual(b.beds, []);
  assert.throws(() => createCurrentPlot("../archive","bad"));
});

test("a row, its authored quantity and the eight estimated centers stay separate through reload", () => {
  const {plot} = edit(createCurrentPlot("a","Example"),addBed);
  const proposal = spacingPreview({placement:{mode:"row",origin:[48,24],length:96,inRow:12,xInsets:{start:6,end:6}}});
  assert.equal(proposal.count,8);
  assert.equal(plot.rows.length,0);
  const result = edit(plot,addRow);
  const reloaded = JSON.parse(JSON.stringify(result.plot));
  assert.deepEqual(readPlannedRows(reloaded,"a","bed-a"),{plotId:"a",revision:2,evidence:"planned_not_observed",rows:[{id:"row-a",bedId:"bed-a",crop:"Beans",plannedQuantity:5}]});
  assert.equal(plot.rows.length,0);
  assert.equal(readPlannedRows(reloaded,"b"),null);
  assert.equal(readPlannedRows(reloaded,"a","bed-b"),null);
});

test("scoping, stale and duplicate edits fail without changing the plot", () => {
  const {plot} = edit(createCurrentPlot("a","Example"),addBed);
  assert.deepEqual(edit(plot,addRow,"b"),{ok:false,code:"wrong_plot"});
  assert.deepEqual(edit(plot,addRow,"a",0),{ok:false,code:"stale_revision"});
  assert.deepEqual(edit(plot,addBed),{ok:false,code:"duplicate_id"});
  assert.equal(plot.revision,1);
  assert.equal(plot.rows.length,0);
});

test("reject off-bed, unlinked, zero-length and nonfinite rows", () => {
  const {plot} = edit(createCurrentPlot("a","Example"),addBed);
  for (const row of [{to:[97,24]},{bedId:"missing"},{to:[0,24]},{from:[NaN,2]}]) {
    assert.deepEqual(edit(plot,{...addRow,row:{...addRow.row,...row}}),{ok:false,code:"invalid_geometry"});
  }
  assert.deepEqual(edit(plot,{...addRow,row:{...addRow.row,plannedQuantity:0}}),{ok:false,code:"invalid_row"});
});
