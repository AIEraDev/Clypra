import { describe, it, expect } from "vitest";
import { getOnionSkinFrames, setCelStrokes } from "../drawingCels";

const stroke = (id: string) =>
  ({ id, color: "#fff", width: 3, opacity: 1, points: [{ x: 0.1, y: 0.1 }] }) as any;

describe("D6 Frame-by-Frame Drawing Cels (drawingCels.ts)", () => {
  it("stores cels by integer frame index and resolves onion-skin neighbors", () => {
    let cels = setCelStrokes({}, 4, [stroke("s4")]);
    cels = setCelStrokes(cels, 5, [stroke("s5")]);
    cels = setCelStrokes(cels, 6, [stroke("s6")]);

    const skin = getOnionSkinFrames(cels, 5);
    expect(skin.previous.map((s) => s.id)).toEqual(["s4"]);
    expect(skin.current.map((s) => s.id)).toEqual(["s5"]);
    expect(skin.next.map((s) => s.id)).toEqual(["s6"]);
  });

  it("removes empty cel entries cleanly", () => {
    const cels = setCelStrokes({ 3: [stroke("s3")] }, 3, []);
    expect(cels[3]).toBeUndefined();
  });
});
