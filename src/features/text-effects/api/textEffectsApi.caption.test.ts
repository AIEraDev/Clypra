import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import { TextEffectsApi } from "./textEffectsApi";
import { getApiBaseUrl } from "@/lib/api";

describe("TextEffectsApi caption endpoint", () => {
  beforeEach(() => {
    TextEffectsApi.clearLocalCache();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("loads caption catalog and revision payloads through the dedicated namespace", async () => {
    const fetchMock = vi.mocked(fetch);
    const summary = {
      id: "caption-neon",
      name: "Caption Neon",
      category: "caption",
      tags: ["neon"],
      thumbnail: "https://example.com/caption-neon.png",
      description: "Caption style",
      revisionId: "rev-1",
    };
    const fullEffect = {
      ...summary,
      fontFamily: "Inter",
      fontWeight: 700,
      fontSize: 48,
      fillColor: "#FFFFFF",
      fillType: "solid",
      strokeEnabled: false,
      panelEnabled: false,
      revision: { revisionId: "rev-1" },
    };

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === `${getApiBaseUrl()}/captions`) {
        return { ok: true, json: async () => [summary] } as Response;
      }
      if (url === `${getApiBaseUrl()}/captions/caption-neon/revisions/rev-1`) {
        return { ok: true, json: async () => fullEffect } as Response;
      }
      if (url === `${getApiBaseUrl()}/text-templates/caption`) {
        return { ok: false, status: 404, statusText: "Not Found", text: async () => "" } as Response;
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await TextEffectsApi.getCaptionTemplates({ forceRefresh: true });

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.id).toBe("caption-neon");
    expect(fetchMock).toHaveBeenCalledWith(
      `${getApiBaseUrl()}/captions`,
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `${getApiBaseUrl()}/captions/caption-neon/revisions/rev-1`,
      expect.any(Object),
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      `${getApiBaseUrl()}/text-effects/caption`,
      expect.anything(),
    );
  });

  test("hydrates a caption without a revision through the dedicated namespace", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "caption-clean",
        name: "Caption Clean",
        category: "caption",
        fontFamily: "Inter",
        fontWeight: 600,
        fontSize: 42,
        fillColor: "#FFFFFF",
        fillType: "solid",
        strokeEnabled: false,
        panelEnabled: false,
      }),
    } as Response);

    await TextEffectsApi.getCaptionEffect("caption-clean", { forceRefresh: true });

    expect(fetchMock).toHaveBeenCalledWith(
      `${getApiBaseUrl()}/captions/caption-clean`,
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      `${getApiBaseUrl()}/text-effects/caption/caption-clean`,
      expect.anything(),
    );
  });
});
