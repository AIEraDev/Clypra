import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  CrashReportingService,
  scrubPII,
} from "../CrashReportingService";
import { lifecycleMonitor } from "@/core/monitoring/LifecycleMonitor";
import { APP_VERSION } from "@/lib/app/appVersion";

describe("CrashReportingService local dev-log diagnostics", () => {
  let service: CrashReportingService;

  beforeEach(() => {
    service = new CrashReportingService();
    lifecycleMonitor.clear();
  });

  it("redacts user paths and credentials", () => {
    expect(scrubPII("C:\\Users\\JohnDoe\\clip.mp4")).toContain(
      "C:\\Users\\[REDACTED]\\clip.mp4",
    );
    expect(scrubPII("api_key=secret_123456789")).toContain(
      "[REDACTED_SECRET]",
    );
  });

  it("creates a sanitized local envelope without project identity", () => {
    lifecycleMonitor.record("APP_STARTUP");
    lifecycleMonitor.record("PROJECT_LOAD_START", { projectId: "proj-1" });
    const envelope = service.createEnvelope({
      crashType: "WEBGL_LOST",
      error: new Error("C:\\Users\\Developer\\render.ts:50"),
      subsystem: "Preview Engine",
      activeProjectId: "proj-1",
    });

    expect(envelope.id).toMatch(/^crash-/);
    expect(envelope.error.message).toContain("C:\\Users\\[REDACTED]");
    expect(envelope.app.version).toBe(APP_VERSION);
    expect(envelope.app).not.toHaveProperty("activeProjectId");
    expect(envelope.breadcrumbs[0]).not.toHaveProperty("projectId");
  });

  it("never performs a network write and reports through the local logger", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await service.reportCrash({
      crashType: "JS_UNCAUGHT",
      error: "Uncaught ReferenceError",
    });

    expect(result).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("supports disabling local crash logging without an upload gate", async () => {
    service.setTelemetryEnabled(false);
    await expect(
      service.reportCrash({ crashType: "SUBSYSTEM_ERROR", error: "ignored" }),
    ).resolves.toBeNull();
    await expect(service.flushOfflineQueue()).resolves.toBe(0);
  });
});
