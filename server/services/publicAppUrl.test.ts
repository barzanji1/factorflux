import { test } from "node:test";
import assert from "node:assert/strict";
import { publicAppUrl } from "./publicAppUrl";

test("account links use only the configured public address", () => {
  assert.equal(publicAppUrl("/activate", "https://app.example.test"), "https://app.example.test/activate");
  assert.equal(publicAppUrl("/login", " https://app.example.test/ "), "https://app.example.test/login");
});

test("a missing or unsafe address produces no link instead of a guess", () => {
  for (const value of [undefined, "", "app.example.test", "http://app.example.test", "https://app.example.test/portal",
    "https://app.example.test?x=1", "https://app.example.test/#x", "https://user:pw@app.example.test",
    "https://localhost", "https://127.0.0.1", "https://[::1]", "https://demo.replit.dev", "https://demo.repl.co"]) {
    assert.equal(publicAppUrl("/login", value ?? ""), null, String(value));
  }
});

test("the path cannot replace the configured address", () => {
  for (const path of ["https://evil.example/login", "//evil.example", "/\\evil.example"]) {
    assert.throws(() => publicAppUrl(path, "https://app.example.test"));
  }
});
