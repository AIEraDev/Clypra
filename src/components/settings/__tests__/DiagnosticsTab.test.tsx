import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DiagnosticsTab } from "../DiagnosticsTab";

const mocks = vi.hoisted(() => ({
  flush: vi.fn(),
  uploadLatestDevLogSession: vi.fn(),
  isTauriRuntime: vi.fn(() => true),
}));

vi.mock("@/lib/devLog", () => ({
  dlog: { flush: mocks.flush },
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: mocks.isTauriRuntime,
  uploadLatestDevLogSession: mocks.uploadLatestDevLogSession,
}));

vi.mock("@/services/perfLogService", () => ({
  perfLogService: {
    generateDiagnosticReport: vi.fn(),
  },
}));

describe("DiagnosticsTab development log upload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isTauriRuntime.mockReturnValue(true);
    mocks.flush.mockResolvedValue(undefined);
    mocks.uploadLatestDevLogSession.mockResolvedValue({
      sessionId: "session-test",
      location: "R2 API: clypra-dev-logs/sessions/",
      archiveSize: 42,
    });
  });

  it("keeps upload manual and uploads only after the Settings button is clicked", async () => {
    render(<DiagnosticsTab />);

    expect(mocks.uploadLatestDevLogSession).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: /upload latest dev logs/i }),
    );

    await waitFor(() => {
      expect(mocks.flush).toHaveBeenCalledTimes(1);
      expect(mocks.uploadLatestDevLogSession).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status")).toHaveTextContent(
        /uploaded and verified/i,
      );
    });
  });

  it("shows an error when the manual upload fails", async () => {
    mocks.uploadLatestDevLogSession.mockRejectedValueOnce(new Error("network"));

    render(<DiagnosticsTab />);
    fireEvent.click(
      screen.getByRole("button", { name: /upload latest dev logs/i }),
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /could not be uploaded/i,
      );
    });
  });

  it("exposes the manual upload button in production desktop builds", () => {
    vi.stubEnv("DEV", false);
    try {
      render(<DiagnosticsTab />);
      expect(
        screen.getByRole("button", { name: /upload latest dev logs/i }),
      ).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
