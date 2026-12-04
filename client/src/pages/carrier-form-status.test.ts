import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { insertClientSchema } from "../../../shared/schema";

function parse(path: string) {
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
function initializer(file: ts.SourceFile, name: string) {
  let found: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === name) found = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert(found, `Missing ${name}`);
  return found.getText(file);
}
function evaluate(expression: string, context: Record<string, unknown> = {}) {
  return vm.runInNewContext(ts.transpileModule(`(${expression})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context);
}
const carrier = parse("client/src/pages/carrier-onboarding.tsx");
const broker = parse("client/src/components/brokers/broker-form-schema.ts");
test("carrier defaults survive generated blank section fields", () => {
  const sections = evaluate(initializer(carrier, "sections"));
  assert(sections.some((section: { fields: string[] }) => section.fields.includes("status")));
  const defaults = evaluate(initializer(carrier, "defaults"), { sections, initialOwners: () => [] });
  assert.equal(defaults.status, "new_client");
  assert.equal(defaults.language, "English");
});
test("carrier and broker schemas reject empty status, retain valid edits and default missing values", () => {
  for (const [file, name, defaultStatus, statuses] of [
    [carrier, "formSchema", "new_client", ["new_client", "active", "inactive"]],
    [broker, "brokerFormSchema", "active", ["active", "inactive", "suspended"]],
  ] as const) {
    const schema = evaluate(initializer(file, name), { z }).shape.status;
    assert.equal(schema.parse(undefined), defaultStatus);
    assert.equal(schema.safeParse("").success, false);
    for (const status of statuses) assert.equal(schema.parse(status), status);
  }
  assert.equal(insertClientSchema.shape.status.safeParse("").success, false);
});
test("active carrier controls reject blank status and reset to new_client; broker selects normalize empty events", () => {
  const sections = evaluate(initializer(carrier, "sections"));
  const defaults = evaluate(initializer(carrier, "defaults"), { sections, initialOwners: () => [] });
  const schema = evaluate(initializer(carrier, "formSchema"), { z }).shape.status;
  const selects: ts.JsxElement[] = [];
  let reset: ts.Expression | undefined, editDefaults: ts.Expression | undefined;
  function inspect(node: ts.Node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(carrier) === "NeuSelect" &&
        node.openingElement.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) &&
          attribute.name.getText(carrier) === "aria-label" && attribute.initializer &&
          ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === "Carrier status")) selects.push(node);
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(carrier) === "Button" &&
        node.children.some(child => ts.isJsxText(child) && child.text.trim() === "Reset")) {
      const click = node.openingElement.attributes.properties.find(attribute =>
        ts.isJsxAttribute(attribute) && attribute.name.getText(carrier) === "onClick") as ts.JsxAttribute;
      assert(click?.initializer && ts.isJsxExpression(click.initializer));
      reset = click.initializer.expression;
    }
    if (ts.isCallExpression(node) && node.expression.getText(carrier) === "form.reset" &&
        node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) editDefaults = node.arguments[0];
    ts.forEachChild(node, inspect);
  }
  inspect(carrier);
  assert(selects.length > 0 && reset && editDefaults, "Test every live carrier select, reset handler and edit hydration");
  const statuses = ["new_client", "active", "inactive"];
  for (const select of selects) {
    const registration = select.openingElement.attributes.properties.find(ts.isJsxSpreadAttribute);
    assert(registration);
    const field = registration.expression.getText(carrier);
    assert(["form.register(field)", 'form.register("status")'].includes(field));
    if (field === "form.register(field)") assert.match(select.parent.getText(carrier), /field === "status"\s*\?/);
    const options = select.children.filter(ts.isJsxElement).map(option => {
      assert.equal(option.openingElement.tagName.getText(carrier), "option");
      const value = option.openingElement.attributes.properties.find(attribute =>
        ts.isJsxAttribute(attribute) && attribute.name.getText(carrier) === "value") as ts.JsxAttribute | undefined;
      assert(value?.initializer && ts.isStringLiteral(value.initializer),
        "Every visible carrier status option must carry a canonical value, not its display label");
      return value.initializer.text;
    });
    assert.deepEqual(options, statuses, "Every native status control must submit canonical, nonblank values");
    for (const status of options) assert.equal(schema.parse(status), status);
  }
  assert.equal(schema.safeParse("").success, false);
  assert.equal(schema.safeParse("unsupported").success, false);
  assert.match(initializer(carrier, "form"), /resolver:\s*zodResolver\(formSchema\),\s*defaultValues:\s*defaults/);
  assert.match(carrier.getFullText(), /form\.handleSubmit\(submit\)/);
  assert.match(carrier.getFullText(), /status:\s*values\.status/);
  let resetValue: any, clearedQueue: unknown, clearedUploads: any;
  const clickReset = evaluate(reset.getText(carrier), {
    defaults, form: { reset: (value: unknown) => { resetValue = value; } },
    setQueue: (value: unknown) => { clearedQueue = value; },
    setUploadState: (value: unknown) => { clearedUploads = value; },
  });
  clickReset();
  assert.equal(resetValue, defaults, "Reset must use the actual registered defaults");
  assert.equal(resetValue.status, "new_client");
  assert(Array.isArray(clearedQueue) && clearedQueue.length === 0);
  assert.equal(Object.keys(clearedUploads).length, 0);
  for (const status of statuses) {
    const hydrated = evaluate(editDefaults.getText(carrier), { defaults,
      onboarding: {}, client: { status }, initialOwners: () => [] });
    assert.equal(schema.parse(hydrated.status), status, "Editing preserves every valid carrier status");
  }
  for (const [path, fallback] of [
    ["client/src/pages/brokers.tsx", "active"],
  ]) {
    const file = parse(path);
    let statusField: ts.JsxSelfClosingElement | undefined;
    function findStatus(node: ts.Node) {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "FormField" &&
          node.attributes.properties.some(attribute =>
            ts.isJsxAttribute(attribute) && attribute.name.getText(file) === "name" &&
            attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === "status")) {
        statusField = node;
      }
      ts.forEachChild(node, findStatus);
    }
    findStatus(file);
    assert(statusField, "Expected the status FormField, not another select");
    let callback: ts.Expression | undefined;
    function visit(node: ts.Node) {
      if (ts.isJsxAttribute(node) && node.name.getText(file) === "onValueChange" &&
          node.initializer && ts.isJsxExpression(node.initializer) &&
          node.initializer.expression?.getText(file).includes(`value || "${fallback}"`)) {
        callback = node.initializer.expression;
      }
      ts.forEachChild(node, visit);
    }
    visit(statusField);
    assert(callback);
    let submitted: string | undefined;
    const change = evaluate(callback.getText(file), { field: { onChange: (value: string) => { submitted = value; } } });
    change("");
    assert.equal(submitted, fallback);
    change("inactive");
    assert.equal(submitted, "inactive");
  }
  const source = readFileSync("client/src/pages/brokers.tsx", "utf8");
  assert.equal((source.match(/status: "active"/g) ?? []).length, 2);
});
