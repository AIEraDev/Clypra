import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

import { CaptionGeneratePanel } from "../CaptionGeneratePanel";

const baseProps = {
  selectedModel: "tiny" as const,
  captionLanguage: "auto",
  isModelDownloaded: true,
  modelProgressBytes: 0,
  modelTotalBytes: 0,
  hasSelectedTemplate: true,
  hasSelectedMediaClips: true,
  pacingPreset: "standard" as const,
  onGenerate: vi.fn(),
  onDownloadModel: vi.fn(),
  onPacingChange: vi.fn(),
  onOpenSettings: vi.fn(),
};

describe("CaptionGeneratePanel disabled reason feedback", () => {
  it("explains when no caption style/template is selected and disables with dimmed style", () => {
    render(<CaptionGeneratePanel {...baseProps} hasSelectedTemplate={false} />);
    const btn = screen.getByRole("button", { name: "Generate captions" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "captions.generate.reasonSelectStyle");
    expect(btn.className).toContain("disabled:opacity-50");
    expect(screen.getAllByText("captions.generate.reasonSelectStyle").length).toBeGreaterThanOrEqual(1);
  });

  it("explains when the Whisper model is not downloaded", () => {
    render(<CaptionGeneratePanel {...baseProps} isModelDownloaded={false} />);
    const btn = screen.getByRole("button", { name: "Generate captions" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute(
      "title",
      'captions.generate.reasonModelMissing:{"model":"tiny"}',
    );
  });

  it("enables Generate captions with no disabled reason when all prerequisites are met", () => {
    render(<CaptionGeneratePanel {...baseProps} />);
    const btn = screen.getByRole("button", { name: "Generate captions" });
    expect(btn).not.toBeDisabled();
    expect(btn).not.toHaveAttribute("title");
  });
});
