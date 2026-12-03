import { describe, expect, it } from "vitest";
import { isEngineResolvedInsideNodeModules } from "../../../scripts/verify-engine-resolution.mjs";

describe("verify-engine-resolution", () => {
  it("accepts POSIX package paths", () => {
    expect(
      isEngineResolvedInsideNodeModules(
        "/workspace/node_modules/@clypra-studio/engine/dist/index.cjs",
      ),
    ).toBe(true);
  });

  it("accepts Windows package paths", () => {
    expect(
      isEngineResolvedInsideNodeModules(
        "D:\\a\\Clypra\\Clypra\\node_modules\\@clypra-studio\\engine\\dist\\index.cjs",
      ),
    ).toBe(true);
  });

  it("rejects a package resolved outside node_modules", () => {
    expect(
      isEngineResolvedInsideNodeModules(
        "/workspace/.agents/packages/@clypra-studio/engine/dist/index.cjs",
      ),
    ).toBe(false);
  });
});
