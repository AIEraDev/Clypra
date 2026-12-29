import { describe, expect, it } from "vitest";
import {
  checkFeatureCompatibility,
  checkVersionCompatibility,
  compareSemver,
  extractItemVersionConstraint,
  isVersionNewer,
  parseSemver,
  resolveConstraintForPlatform,
} from "../versionCompatibility";

describe("versionCompatibility", () => {
  describe("parseSemver & compareSemver", () => {
    it("orders numeric versions and ignores leading v and build metadata", () => {
      expect(compareSemver("v1.9.4", "1.9.4")).toBe(0);
      expect(compareSemver("1.9.4+build.42", "1.9.4+build.99")).toBe(0);
      expect(compareSemver("1.10.0", "1.9.9")).toBe(1);
      expect(compareSemver("1.5.0", "1.6.0")).toBe(-1);
      expect(compareSemver("2", "1.99.99")).toBe(1);
    });

    it("handles SemVer pre-release precedence correctly", () => {
      expect(compareSemver("1.9.5-rc.1", "1.9.5")).toBe(-1);
      expect(compareSemver("1.9.5", "1.9.5-rc.1")).toBe(1);
      expect(compareSemver("1.9.5-alpha.2", "1.9.5-alpha.10")).toBe(-1);
      expect(compareSemver("1.9.5-alpha.1", "1.9.5-beta")).toBe(-1);
      expect(isVersionNewer("1.9.5", "1.9.5-rc.1")).toBe(true);
    });

    it("returns null safely on invalid version strings", () => {
      expect(parseSemver("")).toBeNull();
      expect(parseSemver("not-a-version")).toBeNull();
      expect(compareSemver("bad", "1.0.0")).toBeNull();
      expect(isVersionNewer("bad", "1.0.0")).toBe(false);
    });
  });

  describe("checkVersionCompatibility", () => {
    it("locks older desktop builds with an update action", () => {
      const result = checkVersionCompatibility(
        { minAppVersion: "1.9.5", fallback: "lock-with-update" },
        { currentAppVersion: "1.9.4", platform: "desktop" },
      );
      expect(result).toEqual({
        compatible: false,
        reason: "app-too-old",
        requiredVersion: "1.9.5",
        currentVersion: "1.9.4",
        action: "update",
        fallback: "lock-with-update",
      });
    });

    it("supports per-platform version thresholds independently", () => {
      const spec = { desktop: "1.9.5", android: "0.2.0", ios: "0.1.5" };
      expect(resolveConstraintForPlatform(spec, "android")).toBe("0.2.0");
      expect(
        checkVersionCompatibility(
          { minAppVersion: spec, fallback: "hide" },
          { currentAppVersion: "0.1.9", platform: "android" },
        ),
      ).toMatchObject({
        compatible: false,
        reason: "app-too-old",
        requiredVersion: "0.2.0",
        fallback: "hide",
      });
      expect(
        checkVersionCompatibility(
          { minAppVersion: spec },
          { currentAppVersion: "0.1.5", platform: "ios" },
        ),
      ).toEqual({ compatible: true });
      expect(
        checkVersionCompatibility(
          { minAppVersion: spec },
          { currentAppVersion: "1.0.0", platform: "web" },
        ),
      ).toEqual({ compatible: true });
    });

    it("enforces maxAppVersion deprecation ceilings without update action", () => {
      expect(
        checkVersionCompatibility(
          { maxAppVersion: "1.9.3", fallback: "degrade" },
          { currentAppVersion: "1.9.4", platform: "desktop" },
        ),
      ).toEqual({
        compatible: false,
        reason: "app-too-new",
        requiredVersion: "1.9.3",
        currentVersion: "1.9.4",
        action: "none",
        fallback: "degrade",
      });
    });

    it("detects newer schema and renderer versions", () => {
      expect(
        checkVersionCompatibility(
          { minSchemaVersion: 5, fallback: "block" },
          { currentSchemaVersion: 4 },
        ),
      ).toMatchObject({
        compatible: false,
        reason: "schema-too-new",
        requiredVersion: "5",
        currentVersion: "4",
        action: "update",
        fallback: "block",
      });

      expect(
        checkVersionCompatibility(
          { minRendererVersion: "1.7.0" },
          { currentRendererVersion: "1.6.0" },
        ),
      ).toMatchObject({
        compatible: false,
        reason: "renderer-too-new",
        requiredVersion: "1.7.0",
        currentVersion: "1.6.0",
        action: "update",
      });
    });

    it("fails open for missing or null constraints", () => {
      expect(checkVersionCompatibility(null)).toEqual({ compatible: true });
      expect(checkVersionCompatibility(undefined)).toEqual({ compatible: true });
      expect(checkVersionCompatibility({})).toEqual({ compatible: true });
    });
  });

  describe("extractItemVersionConstraint", () => {
    it("reads sticker minAppVersion, nested compatibility, and template revision.rendererVersion", () => {
      expect(
        extractItemVersionConstraint({ id: "s1", minAppVersion: "1.9.5" }),
      ).toEqual({ minAppVersion: "1.9.5" });

      expect(
        extractItemVersionConstraint({
          id: "t1",
          revision: { rendererVersion: "1.6.0" },
        }),
      ).toEqual({ minRendererVersion: "1.6.0" });

      expect(
        extractItemVersionConstraint({
          id: "fx1",
          minAppVersion: "1.9.0",
          compatibility: {
            minAppVersion: { desktop: "1.9.5" },
            fallback: "hide",
          },
        }),
      ).toEqual({
        minAppVersion: { desktop: "1.9.5" },
        fallback: "hide",
      });

      expect(extractItemVersionConstraint({ id: "plain" })).toBeNull();
    });
  });

  describe("checkFeatureCompatibility", () => {
    it("checks registered features and passes unknown features", () => {
      expect(
        checkFeatureCompatibility("subjectMatteModels", {
          currentAppVersion: "1.9.3",
          platform: "desktop",
        }).compatible,
      ).toBe(false);
      expect(
        checkFeatureCompatibility("subjectMatteModels", {
          currentAppVersion: "1.9.4",
          platform: "desktop",
        }).compatible,
      ).toBe(true);
      expect(
        checkFeatureCompatibility("unregistered-feature", {
          currentAppVersion: "0.1.0",
        }).compatible,
      ).toBe(true);
    });
  });
});
