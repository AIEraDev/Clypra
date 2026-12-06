import test from "node:test";
import assert from "node:assert/strict";
import { verifyReleaseVersion } from "./verify-release-version.mjs";

const matchingManifests = {
  packageVersion: "1.9.0",
  tauriVersion: "1.9.0",
  cargoVersion: "1.9.0",
};

test("accepts a release tag matching every application manifest", () => {
  assert.deepEqual(
    verifyReleaseVersion({ tagName: "v1.9.0", ...matchingManifests }),
    { skipped: false, version: "1.9.0" },
  );
});

test("rejects a release tag that would publish the wrong application version", () => {
  assert.throws(
    () => verifyReleaseVersion({ tagName: "v1.9.0", ...matchingManifests, tauriVersion: "1.8.4" }),
    /does not match application version 1\.9\.0.*tauri=1\.8\.4/,
  );
});

test("skips version validation for manual non-tag workflow refs", () => {
  assert.deepEqual(
    verifyReleaseVersion({ tagName: "master", ...matchingManifests }),
    { skipped: true },
  );
});
