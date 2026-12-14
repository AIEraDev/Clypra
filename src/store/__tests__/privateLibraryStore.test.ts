import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { normalizeTextTemplateArtifact } from "@clypra-studio/engine";
import { useAccountStore } from "../accountStore";
import { usePrivateLibraryStore } from "../privateLibraryStore";

const VALID_EFFECT = {
  id: "custom-neon",
  name: "Custom Neon",
  category: "neon",
  description: "Custom neon effect",
  tags: ["private"],
  schemaVersion: 1,
  font: {
    family: "Inter",
    weight: 700,
    style: "normal",
    letterSpacing: 0,
    lineHeight: 1.2,
  },
  fills: [{ type: "solid", color: "#ffffff" }],
  strokes: [],
  shadows: [],
};

const VALID_TEMPLATE = normalizeTextTemplateArtifact({
  id: "custom-callout",
  label: "Custom Callout",
  category: "callout",
  duration: 4,
  nodes: [
    {
      id: "title-node",
      name: "Title",
      type: "text",
      x: 100,
      y: 200,
      width: 800,
      height: 120,
      text: "Hello",
      style: {
        fontFamily: "Inter",
        fontSize: 48,
        fontWeight: 700,
        textColor: "#ffffff",
      },
    },
  ],
  controls: [
    {
      id: "ctrl-title",
      label: "Title",
      type: "text",
      defaultValue: "Hello",
      target: { nodeId: "title-node", propertyPath: "text" },
    },
  ],
}) as unknown as Record<string, unknown>;

describe("privateLibraryStore (Release 5)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    useAccountStore.setState({ token: null, user: null, loading: false, error: null });
    usePrivateLibraryStore.setState({
      items: [],
      syncing: false,
      lastSyncedAt: null,
      syncError: null,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("allows creating and editing text effects and templates without an account", () => {
    const res1 = usePrivateLibraryStore.getState().saveItem({
      kind: "text-effect",
      payload: VALID_EFFECT,
      syncMode: "device-only",
    });
    const res2 = usePrivateLibraryStore.getState().saveItem({
      kind: "text-template",
      payload: VALID_TEMPLATE,
      syncMode: "device-only",
    });

    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(usePrivateLibraryStore.getState().items).toHaveLength(2);
  });

  it("validates every saved effect and template before persisting", () => {
    const badEffect = usePrivateLibraryStore.getState().saveItem({
      kind: "text-effect",
      payload: { id: "bad slug!", name: "", category: "neon" },
    });
    expect(badEffect.ok).toBe(false);

    const badTemplate = usePrivateLibraryStore.getState().saveItem({
      kind: "text-template",
      payload: { kind: "text-template", schemaVersion: 4, metadata: {} },
    });
    expect(badTemplate.ok).toBe(false);
    expect(usePrivateLibraryStore.getState().items).toHaveLength(0);
  });

  it("never uploads device-only items during syncNow()", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          synced: [],
          rejected: [],
          serverItems: [],
          serverTime: "2026-12-14T21:00:00.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchSpy as any;

    useAccountStore.setState({
      token: "jwt-alice",
      user: { id: 1, username: "alice", email: "alice@example.com" },
    });

    usePrivateLibraryStore.getState().saveItem({
      kind: "text-effect",
      payload: VALID_EFFECT,
      syncMode: "device-only",
    });

    // No automatic upload on save for device-only
    expect(fetchSpy).not.toHaveBeenCalled();

    // Explicit syncNow sends an empty items array — device-only item is never uploaded
    await usePrivateLibraryStore.getState().syncNow();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchSpy.mock.calls[0] as any)[1].body);
    expect(body.items).toEqual([]);
  });

  it("queues offline cloud-sync edits and flushes them without loss when signed in", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          synced: [
            {
              id: "custom-neon",
              kind: "text-effect",
              name: "Custom Neon Edited",
              category: "neon",
              payload: { ...VALID_EFFECT, name: "Custom Neon Edited" },
              updatedAt: "2026-12-14T21:05:00.000Z",
              deletedAt: null,
            },
            {
              id: "custom-callout",
              kind: "text-template",
              name: "Custom Callout",
              category: "callout",
              payload: VALID_TEMPLATE,
              updatedAt: "2026-12-14T21:05:00.000Z",
              deletedAt: null,
            },
          ],
          rejected: [],
          serverItems: [],
          serverTime: "2026-12-14T21:05:00.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = fetchSpy as any;

    // Work offline / signed out
    usePrivateLibraryStore.getState().saveItem({
      kind: "text-effect",
      payload: VALID_EFFECT,
      syncMode: "cloud-sync",
    });
    usePrivateLibraryStore.getState().saveItem({
      kind: "text-effect",
      payload: { ...VALID_EFFECT, name: "Custom Neon Edited" },
      syncMode: "cloud-sync",
    });
    usePrivateLibraryStore.getState().saveItem({
      kind: "text-template",
      payload: VALID_TEMPLATE,
      syncMode: "cloud-sync",
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(
      usePrivateLibraryStore.getState().items.every((i) => i.pendingSync),
    ).toBe(true);

    // Sign in and flush offline queue
    useAccountStore.setState({
      token: "jwt-alice",
      user: { id: 1, username: "alice", email: "alice@example.com" },
    });
    const syncRes = await usePrivateLibraryStore.getState().syncNow();
    expect(syncRes.ok).toBe(true);
    expect(syncRes.syncedCount).toBe(2);

    const sentBody = JSON.parse((fetchSpy.mock.calls[0] as any)[1].body);
    expect(sentBody.items).toHaveLength(2);
    expect(
      usePrivateLibraryStore.getState().items.every((i) => !i.pendingSync),
    ).toBe(true);
  });
});
