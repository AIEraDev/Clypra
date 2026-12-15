import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CompareWipeOverlay } from "../CompareWipeOverlay";
import { useUIStore } from "@/store/uiStore";

describe("CompareWipeOverlay (Release 7)", () => {
  beforeEach(() => {
    useUIStore.setState({
      compareWipeEnabled: true,
      compareWipePosition: 0.5,
    });
  });

  it("renders Before/After labels and a slider at the current wipe position", () => {
    render(<CompareWipeOverlay displayWidth={640} displayHeight={360} />);

    expect(screen.getByText(/Before|preview\.compareWipe\.before/i)).toBeInTheDocument();
    expect(screen.getByText(/After|preview\.compareWipe\.after/i)).toBeInTheDocument();

    const slider = screen.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuenow", "50");
  });

  it("supports keyboard nudging and clamps between 5% and 95%", () => {
    render(<CompareWipeOverlay displayWidth={640} displayHeight={360} />);
    const slider = screen.getByRole("slider");

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(useUIStore.getState().compareWipePosition).toBeCloseTo(0.52, 4);

    fireEvent.keyDown(slider, { key: "ArrowLeft", shiftKey: true });
    expect(useUIStore.getState().compareWipePosition).toBeCloseTo(0.42, 4);

    useUIStore.getState().setCompareWipePosition(0.01);
    expect(useUIStore.getState().compareWipePosition).toBe(0.05);

    useUIStore.getState().setCompareWipePosition(0.99);
    expect(useUIStore.getState().compareWipePosition).toBe(0.95);
  });

  it("updates wipe position when dragging the handle via pointer events", () => {
    render(<CompareWipeOverlay displayWidth={640} displayHeight={360} />);
    const overlay = screen.getByTestId("compare-wipe-overlay");
    overlay.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 0,
        width: 500,
        height: 360,
        right: 600,
        bottom: 360,
        x: 100,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const slider = screen.getByRole("slider");
    fireEvent.pointerDown(slider, { clientX: 350, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 475, pointerId: 1 });
    expect(useUIStore.getState().compareWipePosition).toBeCloseTo(0.75, 4);

    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 200, pointerId: 1 });
    expect(useUIStore.getState().compareWipePosition).toBeCloseTo(0.75, 4);
  });

  it("deactivates compare wipe when playback dismisses overlays", () => {
    expect(useUIStore.getState().compareWipeEnabled).toBe(true);
    useUIStore.getState().dismissAllOverlaysForPlayback();
    expect(useUIStore.getState().compareWipeEnabled).toBe(false);
  });
});
