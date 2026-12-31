import { beforeEach, describe, expect, it, vi } from "vitest";
import { TauriPlatformAdapter } from "../tauriAdapter";

const fsMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => path,
  invoke: fsMocks.invoke,
}));

describe("TauriPlatformAdapter caption style persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fsMocks.invoke.mockResolvedValue(undefined);
  });

  it("delegates writes to the native app-local persistence command", async () => {
    await new TauriPlatformAdapter().writeAppLocalDataFile(
      "caption-styles.json",
      "[]",
    );

    expect(fsMocks.invoke).toHaveBeenCalledWith(
      "write_custom_caption_styles",
      { fileName: "caption-styles.json", contents: "[]" },
    );
  });

  it("delegates reads to the native app-local persistence command", async () => {
    fsMocks.invoke.mockResolvedValue("[]");

    await expect(
      new TauriPlatformAdapter().readAppLocalDataFile("caption-styles.json"),
    ).resolves.toBe("[]");
    expect(fsMocks.invoke).toHaveBeenCalledWith(
      "read_custom_caption_styles",
      { fileName: "caption-styles.json" },
    );
  });

  it("rejects filenames outside the caption store before IPC", async () => {
    await expect(
      new TauriPlatformAdapter().writeAppLocalDataFile("../other.json", "[]"),
    ).rejects.toThrow("Invalid app-local data filename.");
    expect(fsMocks.invoke).not.toHaveBeenCalled();
  });
});
