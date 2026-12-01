import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { WhisperSettings } from "../WhisperSettings";
import { useCaptionStore } from "@/store/captionStore";

const { invokeMock, listenMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string) =>
      ({
        "common.actions.download": "Download",
        "common.actions.cancel": "Cancel",
        "common.actions.delete": "Delete",
        "common.actions.tryAgain": "Try again",
        "common.status.active": "Use this model",
        "common.status.recommended": "Recommended",
        "captions.language": "Language",
        "captions.generator.description": "Generate captions locally.",
        "common.actions.search": "Search",
        "errors.unknown": "Unknown error",
      })[key] || key,
    formatFileSize: (bytes: number) => `${bytes} B`,
  }),
}));

const idleModel = () => ({
  status: "idle" as const,
  progressBytes: 0,
  totalBytes: 0,
  speedBytesPerSec: 0,
});

function resetCaptionStore() {
  useCaptionStore.setState({
    captionSettings: {
      language: "auto",
      activeModel: null,
      languageHints: [],
      models: {
        tiny: idleModel(),
        base: idleModel(),
        small: idleModel(),
        medium: idleModel(),
        "large-v3": idleModel(),
      },
    },
  });
}

function modelCard(name: string) {
  const heading = screen.getByRole("heading", { name });
  return heading.closest("div.rounded-xl") as HTMLElement;
}

describe("WhisperSettings model-management flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetCaptionStore();
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "verify_whisper_model_exists") return true;
      return undefined;
    });
    listenMock.mockResolvedValue(vi.fn());
  });

  it("downloads, verifies, activates, and deletes a model", async () => {
    render(<WhisperSettings />);
    const card = modelCard("base");

    fireEvent.click(within(card).getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(useCaptionStore.getState().captionSettings.models.base.status).toBe("downloaded");
    });

    fireEvent.click(within(card).getByRole("button", { name: "Use this model" }));
    await waitFor(() => {
      expect(useCaptionStore.getState().captionSettings.activeModel).toBe("base");
    });

    fireEvent.click(within(card).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("delete_whisper_model", { size: "base" });
      expect(useCaptionStore.getState().captionSettings.models.base.status).toBe("idle");
      expect(useCaptionStore.getState().captionSettings.activeModel).toBeNull();
    });
  });

  it("surfaces a failed download and supports retry", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "download_whisper_model") throw new Error("Not enough disk space");
      if (command === "verify_whisper_model_exists") return true;
      return undefined;
    });

    render(<WhisperSettings />);
    const card = modelCard("tiny");
    fireEvent.click(within(card).getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(useCaptionStore.getState().captionSettings.models.tiny.status).toBe("error");
      expect(within(card).getByText("Error: Not enough disk space")).toBeDefined();
    });

    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(invokeMock).toHaveBeenCalledWith("download_whisper_model", { size: "tiny" });
  });

  it("unsubscribes model-progress listeners when the settings unmount", async () => {
    const unlisteners = Array.from({ length: 5 }, () => vi.fn());
    listenMock.mockImplementation(() => {
      const unlisten = unlisteners[listenMock.mock.calls.length - 1];
      return Promise.resolve(unlisten);
    });
    const { unmount } = render(<WhisperSettings />);

    expect(listenMock).toHaveBeenCalledTimes(5);
    unmount();

    await waitFor(() => {
      expect(unlisteners.every((unlisten) => unlisten.mock.calls.length === 1)).toBe(true);
    });
  });
});
