import { describe, expect, it } from "vitest";
import { BUILTIN_CAPTION_STYLES, isCaptionCatalogEntry, mergeCaptionCatalog, validateCaptionCatalog } from "../captionCatalog";

const valid = {
  id: "clean-caption",
  schemaVersion: 1,
  category: "caption",
  name: "Clean Caption",
  previewText: "SAMPLE CAPTION",
  stylePreview: { textColor: "#FFFFFF" },
};

describe("caption catalog schema", () => {
  it("accepts a versioned API entry", () => {
    expect(isCaptionCatalogEntry(valid)).toBe(true);
  });

  it("rejects entries without a preview contract", () => {
    expect(isCaptionCatalogEntry({ ...valid, previewText: undefined })).toBe(false);
    expect(validateCaptionCatalog([valid, { id: "bad", category: "caption" }])).toHaveLength(1);
  });

  it("keeps bundled fallbacks available when the catalog is empty or malformed", () => {
    expect(validateCaptionCatalog([])).toEqual([]);
    expect(validateCaptionCatalog([{ id: "legacy-local-style", name: "Legacy Local Style" }])).toEqual([]);
    expect(BUILTIN_CAPTION_STYLES).toHaveLength(7);
    expect(BUILTIN_CAPTION_STYLES.map((entry) => entry.id)).toEqual([
      "classic-yellow",
      "dark-pill",
      "outline-white",
      "neon-pop",
      "minimal-clean",
      "fire-orange",
      "frosted-glass",
    ]);
    expect(mergeCaptionCatalog([])).toEqual(BUILTIN_CAPTION_STYLES);
  });
});
