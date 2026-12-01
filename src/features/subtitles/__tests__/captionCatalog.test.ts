import { describe, expect, it } from "vitest";
import { isCaptionCatalogEntry, validateCaptionCatalog } from "../captionCatalog";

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

  it("never creates a local fallback when the catalog is empty or malformed", () => {
    expect(validateCaptionCatalog([])).toEqual([]);
    expect(validateCaptionCatalog([{ id: "legacy-local-style", name: "Legacy Local Style" }])).toEqual([]);
  });
});
