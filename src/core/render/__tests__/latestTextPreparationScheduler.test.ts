import { describe, expect, it, vi } from "vitest";
import { LatestTextPreparationScheduler } from "../latestTextPreparationScheduler";

describe("LatestTextPreparationScheduler timeout recovery", () => {
  it("releases a stalled task after taskTimeoutMs and pumps subsequent caption jobs", async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const seen: string[] = [];

    const scheduler = new LatestTextPreparationScheduler<string>(
      (key) => {
        seen.push(key);
        if (key === "hung-caption") {
          return new Promise<void>(() => {});
        }
        return Promise.resolve();
      },
      (err) => errors.push(err),
      { cooldownMs: 0, taskTimeoutMs: 500 },
    );

    scheduler.enqueue("hung-caption", "hung-caption");
    scheduler.enqueue("next-caption", "next-caption");
    expect(seen).toEqual(["hung-caption"]);

    await vi.advanceTimersByTimeAsync(500);

    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toContain("timed out after 500ms");
    expect(seen).toEqual(["hung-caption", "next-caption"]);

    scheduler.dispose();
    vi.useRealTimers();
  });
});
