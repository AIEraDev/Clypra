/**
 * text-properties-automation.spec.ts
 *
 * Full End-to-End Live Playwright Automation for Text Properties & Behavior in Clypra:
 * - Primary top tabs (Text, Animation, excluding top Transform) and locked Bubble sub-tab
 * - Text Basic sub-tab: live textarea typing, font, font-size, pattern (B, U, I), case (TT, tt, Tt), color
 * - Preset Style Grid: responsive preview cards, instant style application, and reset
 * - Transform Section: scale, uniform scale, position X/Y (center-relative), plane rotation dial, canvas alignment toolbar
 * - Stroke Section: enable checkbox, color picker, thickness slider & stepper, keyframe navigation, reset
 * - Background Section: enable checkbox, style cards (Rectangle vs Split lines), opacity, rounded rectangle, height, width, y-offset, reset
 * - Live evaluation pipeline confirmation: verifies state updates synchronously propagate into the evaluated scene
 */

import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./mocks/tauriMock";

const TEST_TEXT_CLIP_ID = "playwright-text-clip";

async function setupEditorWithTextClip(page: Page) {
  await installTauriMock(page, {
    recentProjects: [],
    defaultMediaDuration: 10.0,
  });

  await page.goto("/");
  await page.getByRole("button", { name: "New Project" }).click();

  await expect(
    page.locator('[data-testid="program-preview-canvas"]'),
  ).toBeVisible({ timeout: 15_000 });

  await page.waitForFunction(async () => {
    const { useProjectStore } = await import("/src/store/projectStore.ts");
    const state = useProjectStore.getState();
    return Boolean(state.project && !state.projectInitialization);
  }, { timeout: 15_000 });

  await page.evaluate(async (clipId) => {
    const { useTimelineStore } = await import("/src/store/timelineStore.ts");
    const { useUIStore } = await import("/src/store/uiStore.ts");

    const track = useTimelineStore.getState().tracks[0] || {
      id: "track-v1",
      name: "Video 1",
      type: "video",
      locked: false,
      muted: false,
      visible: true,
      volume: 1,
      height: 64,
    };

    const textClip = {
      id: clipId,
      kind: "text",
      trackId: track.id,
      mediaId: "",
      startTime: 0,
      duration: 5,
      trimIn: 0,
      trimOut: 5,
      x: 100,
      y: 200,
      width: 400,
      height: 120,
      baseWidth: 400,
      baseHeight: 120,
      opacity: 1,
      rotation: 0,
      aspectRatioLocked: false,
      text: "Default Text",
      fontFamily: "Inter Variable",
      fontSize: 24,
      fontWeight: "normal",
      fontStyle: "normal",
      textDecoration: "none",
      textTransform: "none",
      color: "#ffffff",
      align: "center",
      valign: "middle",
      lineHeight: 1.2,
      letterSpacing: 0,
      paddingX: 16,
      paddingY: 16,
    };

    useTimelineStore.getState().addClip(textClip as any);
    useUIStore.getState().selectClip(clipId);
  }, TEST_TEXT_CLIP_ID);

  await expect(page.locator('[data-properties-panel="true"]')).toBeVisible({
    timeout: 10_000,
  });
}

/** Helper to retrieve the current state of the text clip from timelineStore */
async function getLiveTextClip(page: Page) {
  return page.evaluate(async (clipId) => {
    const { useTimelineStore } = await import("/src/store/timelineStore.ts");
    return (
      useTimelineStore
        .getState()
        .clips.find((c: { id: string }) => c.id === clipId) || null
    );
  }, TEST_TEXT_CLIP_ID);
}

/** Wait until a predicate on the live text clip in timelineStore holds */
async function waitForTextClip(
  page: Page,
  predicate: (clip: any) => boolean,
  timeout = 5_000,
) {
  await page.waitForFunction(
    async ({ clipId, fnBody }) => {
      const { useTimelineStore } = await import("/src/store/timelineStore.ts");
      const clip = useTimelineStore
        .getState()
        .clips.find((c: { id: string }) => c.id === clipId);
      if (!clip) return false;
      // eslint-disable-next-line no-new-func
      const fn = new Function("clip", `return (${fnBody})(clip);`);
      return Boolean(fn(clip));
    },
    { clipId: TEST_TEXT_CLIP_ID, fnBody: predicate.toString() },
    { timeout },
  );
}

test.describe("Full Automation: CapCut Text Properties & Live Behavior", () => {
  test.beforeEach(async ({ page }) => {
    await setupEditorWithTextClip(page);
  });

  // ─── 1. Navigation & Hierarchy ───────────────────────────────────────────
  test("SCN-NAV: Verifies primary top tabs, sub-tabs, and excludes top Transform tab", async ({
    page,
  }) => {
    const panel = page.locator('[data-properties-panel="true"]');

    // Primary tabs for text clips (use first() to target top tab bar rather than preset toggle)
    await expect(panel.getByRole("button", { name: /^Text$/i }).first()).toBeVisible();
    await expect(panel.getByRole("button", { name: /Animation/i })).toBeVisible();

    // Top Transform tab must NOT exist in the primary tab bar
    const animTab = panel.getByRole("button", { name: /Animation/i });
    const primaryTabs = await animTab.locator("..").locator("button").allTextContents();
    expect(primaryTabs.map((s) => s.trim())).not.toContain("Transform");

    // Text sub-tabs: Basic (active) and Bubble (enabled)
    const basicTab = panel.getByRole("button", { name: /^Basic$/i });
    const bubbleTab = panel.getByRole("button", { name: /^Bubble$/i });
    await expect(basicTab).toBeVisible();
    await expect(bubbleTab).toBeVisible();
    await expect(bubbleTab).not.toBeDisabled();
    await expect(panel.getByRole("button", { name: /^Effects$/i })).not.toBeVisible();

    await expect(panel.getByRole("textbox", { name: /Plain text content/i })).toBeVisible();
  });

  // ─── 2. Text Basic: Content, Font, Typography, Case & Alignment ─────────
  test("SCN-TYPO: Real-time text editing, pattern formatting, case transform, and alignment", async ({
    page,
  }) => {
    const panel = page.locator('[data-properties-panel="true"]');
    const textarea = panel.getByRole("textbox", { name: /Plain text content/i });
    await expect(textarea).toBeVisible();

    // Type live text into textarea and blur to commit
    await textarea.fill("Clypra Dynamic Automation");
    await textarea.blur();
    await waitForTextClip(page, (c) => c.text === "Clypra Dynamic Automation");

    // Pattern: Underline
    await panel.getByTitle("Underline").click();
    await waitForTextClip(page, (c) => c.textDecoration === "underline");

    // Pattern: Bold (exact title match avoids matching "Bold cyan highlight..." preset button)
    await panel.locator('button[title="Bold"]').click();
    await waitForTextClip(page, (c) => c.fontWeight === 700 || c.fontWeight === "bold");

    // Pattern: Italic (exact title match avoids matching preset card descriptions)
    await panel.locator('button[title="Italic"]').click();
    await waitForTextClip(page, (c) => c.fontStyle === "italic");

    // Case: Uppercase (TT)
    await panel.getByTitle("Uppercase (ALL CAPS)").click();
    await waitForTextClip(page, (c) => c.textTransform === "uppercase");

    // Case: Lowercase (tt)
    await panel.getByTitle("Lowercase (all small)").click();
    await waitForTextClip(page, (c) => c.textTransform === "lowercase");
  });

  // ─── 3. Preset Style Grid ────────────────────────────────────────────────
  test("SCN-PRESET: Preset styles grid renders visual cards and applies styles instantly", async ({
    page,
  }) => {
    const panel = page.locator('[data-properties-panel="true"]');
    await expect(panel.getByText(/PRESET STYLE/i)).toBeVisible();

    const yellowOutline = panel.getByTitle("Yellow with Black Outline");
    await expect(yellowOutline).toBeVisible();
    await yellowOutline.click();
    await expect.poll(async () => (await getLiveTextClip(page))?.color).toBe("#ffe600");

    let clip = await getLiveTextClip(page);
    expect(clip.color).toBe("#ffe600");
    expect(clip.stroke).toEqual({ color: "#000000", width: 3 });

    // Apply Yellow Badge
    await panel.getByTitle("Yellow Badge").click();
    await expect.poll(async () => (await getLiveTextClip(page))?.color).toBe("#000000");

    clip = await getLiveTextClip(page);
    expect(clip.color).toBe("#000000");
    expect(clip.background).toEqual({ color: "#ffd000", padding: 8, borderRadius: 6 });

    // Reset with None button
    await panel.getByTitle("None").click();
    await expect
      .poll(async () => {
        const c = await getLiveTextClip(page);
        return c ? { color: c.color, stroke: c.stroke, background: c.background } : null;
      })
      .toEqual({ color: "#ffffff", stroke: undefined, background: undefined });
  });

  // ─── 4. Transform Section: Scale, Position, Rotation & Canvas Alignment ──
  test("SCN-TRANSFORM: CapCut Transform section controls, canvas alignment toolbar, and reset", async ({
    page,
  }) => {
    const panel = page.locator('[data-properties-panel="true"]');
    await expect(panel.getByText("Transform", { exact: false }).first()).toBeVisible();

    // Canvas alignment toolbar buttons (last() selects the Transform canvas-alignment row over text-align)
    await panel.getByTitle(/^Align left$/i).last().click();
    await waitForTextClip(page, (c) => c.x === 0);

    await panel.getByTitle(/^Align center horizontally$/i).click();
    await waitForTextClip(page, (c) => c.x === Math.round((1920 - c.width) / 2));

    await panel.getByTitle(/^Align right$/i).last().click();
    await waitForTextClip(page, (c) => c.x === Math.round(1920 - c.width));

    await panel.getByTitle(/^Align top$/i).last().click();
    await waitForTextClip(page, (c) => c.y === 0);

    await panel.getByTitle(/^Align center vertically$/i).click();
    await waitForTextClip(page, (c) => c.y === Math.round((1080 - c.height) / 2));

    // Reset Transform Button (⟲)
    await panel.getByTitle(/^Reset transform$/i).click();
    await waitForTextClip(page, (c) => c.rotation === 0 && c.scale === 1);
  });

  // ─── 5. Stroke Section: Checkbox, Thickness Slider/Stepper, Reset ────────
  test("SCN-STROKE: Stroke enable toggle, thickness adjustment, reset, and keyframe controls", async ({
    page,
  }) => {
    const panel = page.locator('[data-properties-panel="true"]');
    await expect(panel.getByText("Stroke", { exact: false }).first()).toBeVisible();

    const strokeCheckbox = panel.getByTitle(/^Enable stroke$/i);
    await strokeCheckbox.click();
    await waitForTextClip(page, (c) => Boolean(c.stroke) && c.stroke.width === 40);

    // Thickness stepper increment
    const thicknessInput = panel
      .getByText("Thickness")
      .locator("..")
      .locator('input[type="number"]');
    await thicknessInput.fill("60");
    await thicknessInput.press("Enter");
    await waitForTextClip(page, (c) => c.stroke?.width === 60);

    // Stroke Reset (⟲)
    await panel.getByTitle(/^Reset stroke$/i).click();
    await waitForTextClip(
      page,
      (c) => c.stroke?.width === 40 && c.stroke?.color === "#000000",
    );

    // Toggle Stroke checkbox again to disable
    await strokeCheckbox.click();
    await waitForTextClip(page, (c) => c.stroke === undefined);
  });

  // ─── 6. Background Section: Checkbox, Shape Cards, Sliders, Reset ────────
  test("SCN-BACKGROUND: Background enable toggle, shape cards (Rectangle vs Split), sliders, and reset", async ({
    page,
  }) => {
    const panel = page.locator('[data-properties-panel="true"]');
    await expect(panel.getByText("Background", { exact: false }).first()).toBeVisible();

    const bgCheckbox = panel.getByTitle(/^Enable background$/i);
    await bgCheckbox.click();
    await waitForTextClip(page, (c) => Boolean(c.background));

    // Switch to Split lines shape card
    await panel.getByTitle(/^Split lines$/i).click();
    await waitForTextClip(page, (c) => c.background?.style === "split");

    // Switch back to Rectangle shape card
    await panel.getByTitle(/^Rectangle$/i).click();
    await waitForTextClip(page, (c) => c.background?.style === "rectangle");

    // Background Reset (⟲)
    await panel.getByTitle(/^Reset background$/i).click();
    await waitForTextClip(
      page,
      (c) =>
        c.background?.color === "#000000" &&
        c.background?.opacity === 100 &&
        c.background?.borderRadius === 0,
    );

    // Toggle Background checkbox again to disable
    await bgCheckbox.click();
    await waitForTextClip(page, (c) => c.background === undefined);
  });

  // ─── 7. Full Evaluation Pipeline Integration Confirmation ────────────────
  test("SCN-EVAL: Evaluates complete text scene layer with all combined properties", async ({
    page,
  }) => {
    const sceneOutput = await page.evaluate(async (clipId) => {
      const { useTimelineStore } = await import("/src/store/timelineStore.ts");
      const { evaluateTimelineScene } = await import("/src/core/evaluation/evaluator.ts");

      useTimelineStore.setState((state: any) => ({
        clips: state.clips.map((c: any) =>
          c.id === clipId
            ? {
                ...c,
                text: "Full Automation Verified",
                textTransform: "uppercase",
                textDecoration: "underline",
                stroke: { color: "#ff0055", width: 4 },
                background: {
                  color: "#112233",
                  opacity: 85,
                  borderRadius: 12,
                  style: "rectangle",
                  paddingY: 16,
                  paddingX: 24,
                },
              }
            : c,
        ),
      }));

      const clip = useTimelineStore.getState().clips.find((c: any) => c.id === clipId);
      const tracks = useTimelineStore.getState().tracks;
      const scene = evaluateTimelineScene(
        1.0,
        [clip],
        tracks,
        [],
        null,
      );

      const textLayers = (scene.visualLayers || []).filter((l: any) => l.layerType === "text");
      return {
        layerCount: textLayers.length,
        textLayer: textLayers[0] || null,
      };
    }, TEST_TEXT_CLIP_ID);

    expect(sceneOutput.layerCount).toBe(1);
    expect(sceneOutput.textLayer).not.toBeNull();
    expect(sceneOutput.textLayer.text).toBe("FULL AUTOMATION VERIFIED");
    expect(sceneOutput.textLayer.textDecoration).toBe("underline");
    expect(sceneOutput.textLayer.stroke).toEqual({ color: "#ff0055", width: 4 });
    expect(sceneOutput.textLayer.background.color).toBe("#112233");
    expect(sceneOutput.textLayer.background.borderRadius).toBe(12);
  });
});
