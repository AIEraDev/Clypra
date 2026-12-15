import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SpeedStyleSection } from "../SpeedSection";
import { useSettingsStore } from "@/store/settingsStore";
import type { Clip } from "@/types";

const MOCK_CLIP: Clip = {
  id: "clip-speed-1",
  trackId: "v1",
  mediaId: "m1",
  kind: "video",
  startTime: 0,
  duration: 4,
  trimIn: 0,
  trimOut: 4,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  opacity: 1,
  rotation: 0,
};

describe("SpeedStyleSection (Release 7)", () => {
  beforeEach(() => {
    useSettingsStore.setState({ experimentalFlags: {} });
  });

  it("unlocks the Curve tab when speedRamping is enabled and applies a speed_ramp preset", () => {
    const executeCommand = vi.fn();
    render(
      <SpeedStyleSection
        selectedClip={MOCK_CLIP}
        handleUpdate={vi.fn()}
        executeCommand={executeCommand}
      />,
    );

    const curveTab = screen.getByRole("button", { name: /curve|properties\.speed\.curve/i });
    expect(curveTab).not.toBeDisabled();
    fireEvent.click(curveTab);

    expect(screen.getByTestId("speed-ramp-editor")).toBeInTheDocument();

    const montageBtn = screen.getByRole("button", { name: /montage|properties\.speed\.presets\.montage/i });
    fireEvent.click(montageBtn);

    expect(executeCommand).toHaveBeenCalledTimes(1);
    const cmd = executeCommand.mock.calls[0][0];
    expect(cmd.newProperties?.playbackMapping?.kind).toBe("speed_ramp");
    expect(cmd.newProperties?.playbackMapping?.keyframes?.length).toBe(4);
  });

  it("locks Curve tab and disables Reverse toggle when feature flags are turned off", () => {
    useSettingsStore.setState({
      experimentalFlags: { speedRamping: false, reversePlayback: false },
    });

    render(
      <SpeedStyleSection
        selectedClip={MOCK_CLIP}
        handleUpdate={vi.fn()}
        executeCommand={vi.fn()}
      />,
    );

    const curveTab = screen.getByRole("button", { name: /curve|properties\.speed\.curve/i });
    expect(curveTab).toBeDisabled();

    const reverseBtn = screen.getByRole("button", { name: /reverse clip|properties\.speed\.reverseClip/i });
    expect(reverseBtn).toBeDisabled();
  });
});
