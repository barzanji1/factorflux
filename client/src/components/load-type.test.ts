import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LOAD_TYPES } from "../../../shared/load-types";

const source = readFileSync("client/src/components/load-type.tsx", "utf8");
const css = readFileSync("client/src/components/load-type.css", "utf8");
const create = readFileSync("client/src/components/modals/create-invoice-modal.tsx", "utf8");

test("load choices retain native keyboard semantics and controlled single selection", () => {
  assert.match(source, /LOAD_TYPES\.map/);
  assert.match(source, /type="button"/);
  assert.match(source, /aria-pressed=\{active\}/);
  assert.match(source, /onClick=\{\(\) => onChange\(type\)\}/);
  assert.match(source, /disabled=\{disabled\}/);
  assert.deepEqual(LOAD_TYPES, ["otr_load", "dump_truck_ticket", "hotshot", "other"]);
});

test("load choices feed dialog button tokens instead of conflicting legacy gray paint", () => {
  assert.match(css, /\[aria-pressed="true"\][\s\S]*--ff-button-bg: var\(--ff-user-accent/);
  assert.match(css, /--ff-button-ink: var\(--ff-user-accent-foreground/);
  assert.match(css, /:active:not\(:disabled\)/);
  assert.match(css, /:focus-visible/);
  assert.doesNotMatch(source, /#e0e0e0|#ffffff|#b8b8b8/);
});

test("invoice creation preserves a deliberate load choice and sends its canonical value", () => {
  assert.match(create, /open && !initializedForOpen\.current/);
  assert.match(create, /loadTypeChosen\.current = true/);
  assert.match(create, /loadType: loadTypeChosen\.current \? values\.loadType : displayLoadType\(item\.cargoType\)/);
  assert.match(create, /loadType: values\.loadType/);
  assert.match(create, /formData\.append\("metadata", JSON\.stringify\(metadata\)\)/);
});
