import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildConformanceCells,
  buildParamMaps,
  validateParamsAgainstEntry,
} from "./run-catalog-conformance.mjs";

const trEntry = JSON.parse(
  fs.readFileSync(path.resolve("src/lib/catalog/v2/entries/tr-cross-dissolve.json"), "utf8"),
);
const fxEntry = JSON.parse(
  fs.readFileSync(path.resolve("src/lib/catalog/v2/entries/fx-pixelate.json"), "utf8"),
);

test("generates transition cells with mismatched aspect, reverse, and canonical hashes", () => {
  const cells = buildConformanceCells(trEntry);
  assert.equal(cells.length, 11);
  assert.equal(cells.some((c) => c.cellType === "mismatched-aspect"), true);
  assert.equal(cells.some((c) => c.cellType === "reverse"), true);
  assert.equal(cells.every((c) => /^[0-9a-f]{64}$/.test(c.scenarioHash)), true);
});

test("generates video-effect cells including baseline, neutral, seek-independence, and sweep", () => {
  const cells = buildConformanceCells(fxEntry);
  assert.equal(cells.some((c) => c.cellType === "baseline"), true);
  assert.equal(cells.some((c) => c.cellType === "neutral"), true);
  assert.equal(cells.some((c) => c.cellType === "seek-independence"), true);
  assert.equal(cells.some((c) => c.cellType === "param-sweep"), true);
  const { neutral } = buildParamMaps(fxEntry);
  assert.deepEqual(neutral, { intensity: 0, pixelateSize: 1 });
});

test("rejects unknown param keys strictly", () => {
  assert.equal(validateParamsAgainstEntry(fxEntry, { pixelateSize: 16, pixelSize: 16 }).valid, false);
  assert.equal(validateParamsAgainstEntry(fxEntry, { intensity: 1, pixelateSize: 16 }).valid, true);
});

test("generates matte geometry cells when --matte-diag is set", () => {
  const cells = buildConformanceCells(fxEntry, { matteDiag: true });
  assert.equal(cells.length, 3);
  assert.equal(cells.every((c) => c.cellType === "matte-geometry"), true);
});

test("keeps kinetic-template out of conformance cells until real frames are compared", () => {
  assert.deepEqual(
    buildConformanceCells({ id: "intro-pop", version: 1, kind: "kinetic-template" }),
    [],
  );
});
