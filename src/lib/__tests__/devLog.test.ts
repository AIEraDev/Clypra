import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  computeBestHandshakeSample,
  computeWorkerOffsetNs,
  safeSerializeValue,
  serializeEventLine,
} from "../devLog";
import {
  DEVLOG_CATEGORIES,
  DEVLOG_CATEGORY_NAMES,
  DEVLOG_SCHEMA_VERSION,
} from "../devLogCategories";
import { transformDevLogSource } from "../../../scripts/devlog/devlogVitePlugin";

describe("devLog Phase 1a", () => {
  it("keeps TS and Rust category tables in sync with devlog.categories.json", () => {
    const rootDir = path.resolve(__dirname, "../../..");
    const spec = JSON.parse(
      fs.readFileSync(path.join(rootDir, "devlog.categories.json"), "utf8"),
    );
    expect(DEVLOG_SCHEMA_VERSION).toBe(spec.schemaVersion);
    expect(DEVLOG_CATEGORY_NAMES).toEqual(
      spec.categories.map((c: { name: string }) => c.name),
    );
    for (const c of spec.categories) {
      expect(DEVLOG_CATEGORIES[c.name as keyof typeof DEVLOG_CATEGORIES]).toBe(c.id);
    }
  });

  it("handles hostile JS values safely in JSONL serialization", () => {
    const circular: Record<string, unknown> = { ok: 1 };
    circular.self = circular;

    const line = serializeEventLine(
      {
        rawPerfMs: 12.5,
        catId: DEVLOG_CATEGORIES.preview,
        lvlId: 3,
        msg: "hostile",
        fields: {
          nan: Number.NaN,
          inf: Number.POSITIVE_INFINITY,
          big: 12345678901234567890n,
          err: new Error("boom"),
          bytes: new Uint8Array([1, 2, 3, 4]),
          circular,
        },
        flow: 42,
        file: "src/foo.ts",
        line: 10,
        seq: 1,
        src: "js",
        thr: 0,
      },
      1_000_000,
    );

    const parsed = JSON.parse(line);
    expect(parsed.t).toBe(13_500_000);
    expect(parsed.cat).toBe("preview");
    expect(parsed.flow).toBe(42);
    expect(parsed.fields.nan).toBe("NaN");
    expect(parsed.fields.inf).toBe("Infinity");
    expect(parsed.fields.big).toBe("12345678901234567890n");
    expect(parsed.fields.err.message).toBe("boom");
    expect(parsed.fields.bytes).toEqual({ type: "Uint8Array", length: 4 });
    expect(parsed.fields.circular.self).toBe("[Circular]");
  });

  it("picks the smallest-RTT handshake sample and derives worker offset from timeOrigin delta", () => {
    const { offsetNs, rttNs } = computeBestHandshakeSample([
      { t0: 10, t1: 14, rustNs: 100_000_000 },
      { t0: 20, t1: 21, rustNs: 108_500_000 },
      { t0: 30, t1: 35, rustNs: 120_000_000 },
    ]);
    expect(rttNs).toBe(1_000_000);
    expect(offsetNs).toBe(108_500_000 - 20_500_000);

    const workerOffset = computeWorkerOffsetNs(offsetNs, 1_700_000_000_000, 1_700_000_000_250);
    expect(workerOffset).toBe(offsetNs + 250_000_000);
  });

  it("caps oversized serialized values and typed arrays", () => {
    const buf = new ArrayBuffer(128);
    expect(safeSerializeValue(buf)).toEqual({ type: "ArrayBuffer", length: 128 });
  });

  it("transforms expression-position dlog calls and skips shadowed bindings", () => {
    const rootDir = "/repo";
    const src = [
      'import { dlog } from "@/lib/devLog";',
      'const fn = () => dlog("preview", "arrow", { a: 1 });',
      'const ok = true && dlog.warn("decode", "warned");',
      'function localShadow(dlog: (a: string, b: string) => void) {',
      '  return dlog("not-a-cat", "ignored");',
      "}",
    ].join("\n");

    const res = transformDevLogSource(src, "/repo/src/test.tsx", rootDir);
    expect(res).not.toBeNull();
    expect(res!.code).toContain("((__DEVLOG__ && globalThis.__devlogEnabled?.(1, 3)) && dlog.__write(1, 3, \"arrow\", { a: 1 }, 0, \"src/test.tsx\", 2))");
    expect(res!.code).toContain("((__DEVLOG__ && globalThis.__devlogEnabled?.(2, 2)) && dlog.__write(2, 2, \"warned\", undefined, 0, \"src/test.tsx\", 3))");
    expect(res!.code).toContain('return dlog("not-a-cat", "ignored");');
  });

  it("rejects non-literal categories and side-effectful arguments in dlog()", () => {
    const rootDir = "/repo";
    const badCat = 'import { dlog } from "@/lib/devLog";\nconst c = "preview";\ndlog(c, "msg");';
    expect(() => transformDevLogSource(badCat, "/repo/src/a.ts", rootDir)).toThrow(
      /must be a string literal/,
    );

    const sideEffect = 'import { dlog } from "@/lib/devLog";\nlet x = 0;\ndlog("preview", "msg", { x: x++ });';
    expect(() => transformDevLogSource(sideEffect, "/repo/src/b.ts", rootDir)).toThrow(
      /Side-effectful/,
    );
  });

  it("transforms dspan() into a zero-allocation conditional expression", () => {
    const rootDir = "/repo";
    const src = [
      'import { dspan } from "@/lib/devLog";',
      'const s = dspan("preview", "preview.frame.total", { frame: 1 }, 99);',
    ].join("\n");
    const res = transformDevLogSource(src, "/repo/src/p.ts", rootDir);
    expect(res).not.toBeNull();
    expect(res!.code).not.toContain("s.__start");
    expect(res!.code).toContain(
      '((__DEVLOG__ && globalThis.__devlogEnabled?.(1, 3)) ? dspan.__start(1, 3, "preview.frame.total", { frame: 1 }, 99, "src/p.ts", 2) : dspan.__noop)',
    );
  });
});
