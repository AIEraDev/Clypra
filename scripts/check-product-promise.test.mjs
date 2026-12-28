import test from "node:test";
import assert from "node:assert/strict";
import { auditText } from "./check-product-promise.mjs";

test("accepts explicit free/open-source promise language", () => {
  assert.deepEqual(auditText("Clypra is free and open source. No subscriptions or payment gates."), []);
});

test("rejects legacy commercial-tier language", () => {
  assert.ok(auditText("Premium Tier Asset requires Clypra Pro").length > 0);
  assert.equal(auditText("Open Core model").length, 1);
});
