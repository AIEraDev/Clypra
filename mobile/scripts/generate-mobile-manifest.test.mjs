import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildMobileManifest, sha256File } from "./generate-mobile-manifest.mjs";

describe("generate-mobile-manifest", () => {
  it("builds valid android + ios manifest with computed APK SHA-256", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clypra-mob-"));
    const apk = path.join(tmp, "clypra.apk");
    fs.writeFileSync(apk, "fake-apk-bytes");
    try {
      const m = buildMobileManifest({
        version: "v0.2.0",
        notes: "Export naming & cache manager",
        androidUrl: "https://github.com/AIEraDev/clypra/releases/download/mobile-v0.2.0/clypra.apk",
        androidApkPath: apk,
        iosStoreUrl: "https://testflight.apple.com/join/example",
        publishedAt: "2026-12-28T00:00:00.000Z",
      });
      assert.equal(m.version, "0.2.0");
      assert.equal(m.platforms.android.sha256, sha256File(apk));
      assert.equal(m.platforms.android.apkUrl, "https://github.com/AIEraDev/clypra/releases/download/mobile-v0.2.0/clypra.apk");
      assert.equal(m.platforms.ios.storeUrl, "https://testflight.apple.com/join/example");
      assert.equal(m.platforms.ios.apkUrl, undefined);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects non-HTTPS URLs, invalid semver, and empty platforms", () => {
    assert.throws(() => buildMobileManifest({ version: "bad", iosStoreUrl: "https://apps.apple.com/app/id1" }), /semantic version/);
    assert.throws(() => buildMobileManifest({ version: "0.2.0", androidUrl: "http://insecure/app.apk" }), /https:\/\//);
    assert.throws(() => buildMobileManifest({ version: "0.2.0" }), /At least one platform/);
  });
});
