import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TemplateCard } from "../TemplateCard";
import { TextEffectsApi } from "@/features/text-effects/api/textEffectsApi";
import type { TemplateDefinition } from "@/features/text-templates/types";

declare const require: any;

// Mock the TemplatePreviewPlayer component
vi.mock("@/features/text-templates", () => {
  const React = require("react");
  const MockPlayer = React.forwardRef((props: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({
      play: vi.fn(),
      pause: vi.fn(),
      stop: vi.fn(),
      goToFrame: vi.fn(),
      getAnimation: vi.fn(() => ({
        totalFrames: 100,
        frameRate: 30,
        isLoaded: true,
      })),
    }));
    return React.createElement("div", {
      "data-testid": "mock-lottie-player",
      "data-mode": props.mode,
      "data-has-template": String(Boolean(props.templateData)),
    });
  });
  MockPlayer.displayName = "MockTemplatePreviewPlayer";
  return {
    TemplatePreviewPlayer: MockPlayer,
  };
});

// Mock TextEffectsApi
vi.mock("@/features/text-effects/api/textEffectsApi", () => ({
  TextEffectsApi: {
    getTemplateData: vi.fn(),
  },
}));

describe("TemplateCard Component", () => {
  const mockTemplate: TemplateDefinition = {
    id: "template-1",
    category: "lower-third",
    name: "Minimal Lower Third",
    label: "Minimal Lower Third",
    thumbnail: "", // API returns empty string
    preview: "",
    thumbnailUrl: "http://example.com/template-thumbnail.png", // fallback
    durationFrames: 60,
    thumbnailFrame: 10,
    lottieData: null,
    description: "Mock template description",
    tags: ["mock", "test"],
    fps: 30,
    width: 1920,
    height: 1080,
    canvasWidth: 1920,
    canvasHeight: 1080,
    duration: 2,
    textLayers: [],
    layers: [],
    defaultPlacement: "lower-third",
    lottieFile: "mock.json",
  };

  const defaultProps = {
    template: mockTemplate,
    isFavorite: false,
    isDownloading: false,
    isDownloaded: false,
    onFavorite: vi.fn(),
    onApply: vi.fn(),
    onPreview: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gracefully falls back to thumbnailUrl when thumbnail is empty", () => {
    render(<TemplateCard {...defaultProps} />);

    const img = screen.getByRole("img") as HTMLImageElement;
    expect(img).toBeInTheDocument();
    expect(img.src).toBe("http://example.com/template-thumbnail.png");
    expect(img.alt).toBe("Minimal Lower Third");
  });

  it("loads the full template and renders the preview player on hover", async () => {
    vi.mocked(TextEffectsApi.getTemplateData).mockResolvedValue(mockTemplate as any);
    render(<TemplateCard {...defaultProps} />);

    const card = screen.getByRole("img").closest("div");
    expect(card).toBeDefined();
    if (card) {
      fireEvent.mouseEnter(card);
    }

    // Does NOT display "Loading..."
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(TextEffectsApi.getTemplateData).toHaveBeenCalledWith(
        "lower-third",
        "template-1",
        { revisionId: undefined },
      );
    });
    expect(screen.getByTestId("mock-lottie-player")).toBeInTheDocument();
    expect(screen.getByTestId("mock-lottie-player")).toHaveAttribute("data-mode", "canvas");
    expect(screen.getByTestId("mock-lottie-player")).toHaveAttribute("data-has-template", "true");
  });

  it("uses the canonical canvas preview when the thumbnail fails", async () => {
    vi.mocked(TextEffectsApi.getTemplateData).mockResolvedValue(mockTemplate as any);
    const brokenThumbnailTemplate = { ...mockTemplate, id: "template-broken-thumbnail" };
    render(<TemplateCard {...defaultProps} template={brokenThumbnailTemplate} />);

    fireEvent.error(screen.getByRole("img"));

    await waitFor(() => {
      expect(TextEffectsApi.getTemplateData).toHaveBeenCalledWith(
        "lower-third",
        "template-broken-thumbnail",
        { revisionId: undefined },
      );
      expect(screen.getByTestId("mock-lottie-player")).toBeInTheDocument();
    });
  });

  it("uses a bundled local template artifact without requesting it from the API", async () => {
    const localArtifactTemplate = {
      ...mockTemplate,
      id: "local-cinematic-template",
      thumbnail: "",
      thumbnailUrl: "",
      templateData: {
        kind: "text-template",
        document: { canvas: { width: 1920, height: 1080 }, nodes: [] },
        timing: { duration: 1, fps: 30 },
      },
    } as any;

    render(<TemplateCard {...defaultProps} template={localArtifactTemplate} />);

    await waitFor(() => {
      expect(screen.getByTestId("mock-lottie-player")).toBeInTheDocument();
    });
    expect(TextEffectsApi.getTemplateData).not.toHaveBeenCalled();
  });

  it("calls onPreview when clicked", () => {
    render(<TemplateCard {...defaultProps} />);

    const card = screen.getByRole("img").closest("div");
    if (card) fireEvent.click(card);

    expect(defaultProps.onPreview).toHaveBeenCalledTimes(1);
  });

  it("calls onApply when the apply/download button is clicked", () => {
    render(<TemplateCard {...defaultProps} />);

    const buttons = screen.getAllByRole("button");
    const downloadBtn = buttons[0];
    fireEvent.click(downloadBtn);

    expect(defaultProps.onApply).toHaveBeenCalledTimes(1);
  });

  it("renders download overlay when isDownloading is true", () => {
    render(<TemplateCard {...defaultProps} isDownloading={true} />);
    expect(screen.getByText("Downloading...")).toBeInTheDocument();
  });

  it("calls onBookmark when the private library bookmark button is clicked", () => {
    const onBookmark = vi.fn();
    render(<TemplateCard {...defaultProps} isBookmarked={true} onBookmark={onBookmark} />);

    const bookmarkBtn = screen.getByRole("button", {
      name: /remove from private library|account\.library\.removeBookmark/i,
    });
    expect(bookmarkBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(bookmarkBtn);
    expect(onBookmark).toHaveBeenCalledTimes(1);
  });
});
