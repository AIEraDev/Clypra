import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CaptionStylePicker } from "../CaptionStylePicker";

const { apply } = vi.hoisted(() => ({ apply: vi.fn() }));
vi.mock("../applySelectedCaptionMotion", () => ({ applySelectedCaptionMotion: apply }));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

describe("caption motion selection", () => {
  it("selects a highlight without displaying a cue editor or apply dialog", () => {
    const selected = vi.fn();
    render(<CaptionStylePicker collection="highlight" templates={[]} catalogStatus="ready"
      catalogError={null} selectedTemplateId={null} selectedKineticId={null}
      reduceKineticMotion={false} isApplyingTemplate={false}
      onApplyTemplate={async () => undefined} onKineticStyleApplied={selected} />);
    fireEvent.click(screen.getByRole("button", { name: /captions.highlight.word/ }));
    expect(selected).toHaveBeenCalledWith(expect.any(String));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
