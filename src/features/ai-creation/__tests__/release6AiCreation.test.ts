import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  AnthropicClientError,
  extractStrictJsonFromModelText,
  requestClaudeJson,
} from "../anthropicClient";
import {
  clearAnthropicApiKey,
  saveAnthropicApiKey,
  getAnthropicApiKey,
} from "../anthropicKeychain";
import {
  routePromptToGeneratorKind,
  generateAiCreation,
  approveAndSaveAiCreation,
  validateAiGeneratedData,
} from "../generatorRouter";

describe("Release 6: AI creation with Claude", () => {
  beforeEach(async () => {
    await clearAnthropicApiKey();
    if (typeof localStorage !== "undefined") {
      localStorage.clear();
    }
  });

  it("stores and clears the user's Anthropic API key locally without syncing", async () => {
    await expect(saveAnthropicApiKey("bad-key")).rejects.toThrow(/Invalid Anthropic API key/);
    await saveAnthropicApiKey("sk-ant-api03-valid-test-key-1234567890");
    expect(await getAnthropicApiKey()).toBe("sk-ant-api03-valid-test-key-1234567890");
    await clearAnthropicApiKey();
    expect(await getAnthropicApiKey()).toBeNull();
  });

  it("rejects executable code from model output and accepts only strict JSON data", () => {
    expect(() =>
      extractStrictJsonFromModelText("function render() { return 1; }"),
    ).toThrow(AnthropicClientError);

    expect(() =>
      extractStrictJsonFromModelText('{"id":"x","code":"<script>alert(1)</script>"}'),
    ).toThrow(/executable code/i);

    const valid = extractStrictJsonFromModelText(
      '```json\n{"id":"editorial-cap","name":"Editorial","category":"interview"}\n```',
    );
    expect(valid.id).toBe("editorial-cap");
  });

  it("returns clear errors for missing key, invalid key (401), and offline failures", async () => {
    await expect(
      requestClaudeJson({ systemPrompt: "sys", userPrompt: "hi" }),
    ).rejects.toMatchObject({ code: "MISSING_KEY" });

    const unauthorizedFetch = vi.fn().mockResolvedValue({ status: 401, ok: false });
    await expect(
      requestClaudeJson({
        systemPrompt: "sys",
        userPrompt: "hi",
        apiKey: "sk-ant-api03-valid-test-key-1234567890",
        fetchImpl: unauthorizedFetch as any,
      }),
    ).rejects.toMatchObject({ code: "INVALID_KEY" });

    const offlineFetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(
      requestClaudeJson({
        systemPrompt: "sys",
        userPrompt: "hi",
        apiKey: "sk-ant-api03-valid-test-key-1234567890",
        fetchImpl: offlineFetch as any,
      }),
    ).rejects.toMatchObject({ code: "OFFLINE" });
  });

  it("routes prompts across 6a-6d and enforces explicit approval before saving", async () => {
    expect(routePromptToGeneratorKind("kinetic word-timed caption style")).toBe("caption-style");
    expect(routePromptToGeneratorKind("cinematic channel intro opener")).toBe("intro-outro-preset");
    expect(routePromptToGeneratorKind("minimal lower third template")).toBe("text-template");
    expect(routePromptToGeneratorKind("warm vintage film filter")).toBe("filter");

    // 6b caption-style generation with mocked Claude response
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              id: "interview-focus-caption",
              name: "Interview Focus Caption",
              category: "interview",
              fontFamily: "Inter",
              wordTiming: {
                enabled: true,
                coming: { opacity: 0.2, blur: 2 },
                active: { opacity: 1, scale: 1.08 },
                past: { opacity: 0.6 },
              },
            }),
          },
        ],
      }),
    });

    const pending = await generateAiCreation({
      prompt: "Create an interview focus caption style",
      kind: "caption-style",
      apiKey: "sk-ant-api03-valid-test-key-1234567890",
      fetchImpl: mockFetch as any,
    });

    expect(pending.status).toBe("pending-approval");
    // Nothing saved before approval
    expect(localStorage.getItem("clypra.privateAiPresets.v1")).toBeNull();

    // Refuses to save when approved === false
    const refused = approveAndSaveAiCreation(pending, { approved: false });
    expect(refused.saved).toBe(false);
    expect(localStorage.getItem("clypra.privateAiPresets.v1")).toBeNull();

    // Saves cleanly when approved === true
    const approved = approveAndSaveAiCreation(pending, { approved: true });
    expect(approved.saved).toBe(true);
    const saved = JSON.parse(localStorage.getItem("clypra.privateAiPresets.v1") || "[]");
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe("interview-focus-caption");
  });

  it("validates 6c intro/outro presets strictly", () => {
    expect(
      validateAiGeneratedData("intro-outro-preset", {
        id: "clean-intro",
        name: "Clean Intro",
        role: "intro",
        duration: 4,
      }).valid,
    ).toBe(true);

    expect(
      validateAiGeneratedData("intro-outro-preset", {
        id: "bad-intro",
        name: "Bad Intro",
        role: "middle",
        duration: 4,
      }).valid,
    ).toBe(false);
  });
});
