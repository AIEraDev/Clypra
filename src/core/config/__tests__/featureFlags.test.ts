import { describe, it, expect, beforeEach } from "vitest";
import {
  isFeatureEnabled,
  resolveFeatureFlag,
} from "../featureFlags";
import { useSettingsStore } from "@/store/settingsStore";

describe("featureFlags (Release 7)", () => {
  beforeEach(() => {
    useSettingsStore.setState({ experimentalFlags: {} });
  });

  it("defaults speedRamping and reversePlayback to enabled", () => {
    expect(isFeatureEnabled("speedRamping")).toBe(true);
    expect(isFeatureEnabled("reversePlayback")).toBe(true);
  });

  it("keeps subject matte model routing disabled by default", () => {
    expect(isFeatureEnabled("subjectMatteModels")).toBe(false);
    expect(resolveFeatureFlag("subjectMatteModels", { subjectMatteModels: true })).toBe(true);
  });

  it("respects user overrides from settingsStore", () => {
    useSettingsStore.getState().setExperimentalFlag("speedRamping", false);
    expect(isFeatureEnabled("speedRamping")).toBe(false);
    expect(isFeatureEnabled("reversePlayback")).toBe(true);

    useSettingsStore.getState().setExperimentalFlag("reversePlayback", false);
    expect(isFeatureEnabled("reversePlayback")).toBe(false);
  });

  it("resolves explicit overrides deterministically", () => {
    expect(resolveFeatureFlag("speedRamping", { speedRamping: false })).toBe(false);
    expect(resolveFeatureFlag("speedRamping", { speedRamping: true })).toBe(true);
  });
});
