import test from "node:test";
import assert from "node:assert/strict";
import { verifyViteApiKey } from "./verify-vite-api-key.mjs";

test("accepts a configured Vite API key without exposing its value", () => {
  assert.equal(
    verifyViteApiKey({ VITE_CLYPRA_API_KEY: "release-key-present" }),
    true,
  );
});

test("rejects a missing or blank Vite API key", () => {
  assert.throws(
    () => verifyViteApiKey({}),
    /VITE_CLYPRA_API_KEY is required for release builds/,
  );
  assert.throws(
    () => verifyViteApiKey({ VITE_CLYPRA_API_KEY: "   " }),
    /VITE_CLYPRA_API_KEY is required for release builds/,
  );
});
