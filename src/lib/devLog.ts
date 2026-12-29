import {
  DEVLOG_CATEGORIES,
  DEVLOG_CATEGORY_NAMES,
  DEVLOG_LEVEL_NAMES,
  DEVLOG_LEVELS,
  type DevLogCategoryName,
  type DevLogLevelId,
  type DevLogLevelName,
} from "./devLogCategories";

declare global {
  // Injected by Vite `define`
  // eslint-disable-next-line no-var
  var __DEVLOG__: boolean;
  // eslint-disable-next-line no-var
  var __devlogEnabled: ((catId: number, lvlId: number) => boolean) | undefined;
  // eslint-disable-next-line no-var
  var __clypraDevLogState: DevLogSingleton | undefined;
}

const MAX_BUFFERED_EVENTS = 5000;
const MAX_EVENT_BYTES = 16 * 1024;
const BATCH_INTERVAL_MS = 200;
const MAX_BATCH_PER_FLUSH = 512;
const RESYNC_INTERVAL_MS = 30_000;

interface PendingJsEvent {
  rawPerfMs: number;
  catId: number;
  lvlId: number;
  msg: unknown;
  fields: unknown;
  flow: number;
  file: string;
  line: number;
  seq: number;
  src: "js" | "wk";
  thr: number;
}

interface DevLogSingleton {
  levels: Uint8Array;
  disabledByRuntime: boolean;
  initialized: boolean;
  handshakeDone: boolean;
  offsetNs: number;
  rttNs: number;
  seq: number;
  flowSeq: number;
  dropped: number;
  queue: PendingJsEvent[];
  flushTimer: ReturnType<typeof setTimeout> | null;
  resyncTimer: ReturnType<typeof setInterval> | null;
  flushing: boolean;
  consoleMirror: boolean;
  teeInstalled: boolean;
  teeReentry: boolean;
  unlistenLevels: (() => void) | null;
}

function getSingleton(): DevLogSingleton {
  const g = globalThis as typeof globalThis & { __clypraDevLogState?: DevLogSingleton };
  if (!g.__clypraDevLogState) {
    g.__clypraDevLogState = {
      levels: new Uint8Array(DEVLOG_CATEGORY_NAMES.length),
      disabledByRuntime: false,
      initialized: false,
      handshakeDone: false,
      offsetNs: 0,
      rttNs: 0,
      seq: 1,
      flowSeq: 1,
      dropped: 0,
      queue: [],
      flushTimer: null,
      resyncTimer: null,
      flushing: false,
      consoleMirror: false,
      teeInstalled: false,
      teeReentry: false,
      unlistenLevels: null,
    };
  }
  return g.__clypraDevLogState;
}

function isTauriAvailable(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(cmd: string, args?: unknown): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args as Record<string, unknown> | undefined);
}

// ── Hostile-Input-Safe Serialization ──────────────────────────────────────────

export function safeSerializeValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return null;
  const t = typeof value;
  if (t === "boolean" || t === "string") return value;
  if (t === "number") return Number.isFinite(value as number) ? value : String(value);
  if (t === "bigint") return `${value.toString()}n`;
  if (t === "symbol" || t === "function") return String(value);

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack ?? null,
    };
  }
  if (ArrayBuffer.isView(value)) {
    return {
      type: value.constructor?.name ?? "TypedArray",
      length: (value as ArrayBufferView & { length?: number }).length ?? value.byteLength,
    };
  }
  if (value instanceof ArrayBuffer) {
    return { type: "ArrayBuffer", length: value.byteLength };
  }
  if (depth >= 4) return "[MaxDepth]";

  const obj = value as object;
  if (seen.has(obj)) return "[Circular]";
  seen.add(obj);

  if (Array.isArray(value)) {
    return value.slice(0, 64).map((item) => safeSerializeValue(item, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (count++ >= 64) {
      out.__truncated = true;
      break;
    }
    out[k] = safeSerializeValue(v, depth + 1, seen);
  }
  return out;
}

export function serializeEventLine(ev: PendingJsEvent, offsetNs: number): string {
  const t = Math.max(0, Math.round(ev.rawPerfMs * 1e6) + offsetNs);
  const cat = DEVLOG_CATEGORY_NAMES[ev.catId] ?? "general";
  const lvl = DEVLOG_LEVEL_NAMES[ev.lvlId] ?? "info";
  const msg = typeof ev.msg === "string" ? ev.msg : JSON.stringify(safeSerializeValue(ev.msg));
  const fields =
    ev.fields === undefined ? {} : safeSerializeValue(ev.fields);

  let line = JSON.stringify({
    t,
    src: ev.src,
    thr: ev.thr,
    cat,
    lvl,
    msg,
    fields,
    flow: ev.flow,
    seq: ev.seq,
    file: ev.file,
    line: ev.line,
  });

  if (line.length > MAX_EVENT_BYTES) {
    line = JSON.stringify({
      t,
      src: ev.src,
      thr: ev.thr,
      cat,
      lvl,
      msg: typeof msg === "string" ? msg.slice(0, 512) : "truncated",
      fields: { __truncatedBytes: line.length },
      flow: ev.flow,
      seq: ev.seq,
      file: ev.file,
      line: ev.line,
    });
  }
  return line;
}

// ── Clock Handshake ───────────────────────────────────────────────────────────

export function computeBestHandshakeSample(
  samples: Array<{ t0: number; t1: number; rustNs: number }>,
): { offsetNs: number; rttNs: number } {
  let best = samples[0];
  let bestRtt = best.t1 - best.t0;
  for (let i = 1; i < samples.length; i++) {
    const rtt = samples[i].t1 - samples[i].t0;
    if (rtt < bestRtt) {
      best = samples[i];
      bestRtt = rtt;
    }
  }
  const midNs = Math.round(((best.t0 + best.t1) / 2) * 1e6);
  return {
    offsetNs: best.rustNs - midNs,
    rttNs: Math.max(0, Math.round(bestRtt * 1e6)),
  };
}

async function runHandshake(): Promise<void> {
  const s = getSingleton();
  if (!isTauriAvailable() || s.disabledByRuntime) return;
  try {
    const samples: Array<{ t0: number; t1: number; rustNs: number }> = [];
    for (let i = 0; i < 8; i++) {
      const t0 = performance.now();
      const rustNs = await tauriInvoke<number>("devlog_clock_handshake");
      const t1 = performance.now();
      samples.push({ t0, t1, rustNs });
    }
    const { offsetNs, rttNs } = computeBestHandshakeSample(samples);
    s.offsetNs = offsetNs;
    s.rttNs = rttNs;
    s.handshakeDone = true;

    enqueueRaw({
      rawPerfMs: performance.now(),
      catId: DEVLOG_CATEGORIES.devlog,
      lvlId: DEVLOG_LEVELS.info,
      msg: "clock-sync",
      fields: {
        rustNs: Math.round(samples[0].rustNs),
        jsMs: (samples[0].t0 + samples[0].t1) / 2,
        rttNs,
        offsetNs,
      },
      flow: 0,
      file: "src/lib/devLog.ts",
      line: 0,
      seq: s.seq++,
      src: "js",
      thr: 0,
    });
  } catch {
    // Rust built without devlog feature — disable cleanly.
    s.disabledByRuntime = true;
    s.levels.fill(0);
  }
}

async function runResyncSample(): Promise<void> {
  const s = getSingleton();
  if (!isTauriAvailable() || s.disabledByRuntime || !s.handshakeDone) return;
  try {
    const t0 = performance.now();
    const rustNs = await tauriInvoke<number>("devlog_clock_handshake");
    const t1 = performance.now();
    const jsMs = (t0 + t1) / 2;
    const rttNs = Math.max(0, Math.round((t1 - t0) * 1e6));
    enqueueRaw({
      rawPerfMs: jsMs,
      catId: DEVLOG_CATEGORIES.devlog,
      lvlId: DEVLOG_LEVELS.info,
      msg: "clock-sync",
      fields: { rustNs, jsMs, rttNs },
      flow: 0,
      file: "src/lib/devLog.ts",
      line: 0,
      seq: s.seq++,
      src: "js",
      thr: 0,
    });
  } catch {
    // Ignore transient resync failure
  }
}

// ── Queue & Batch Flush ───────────────────────────────────────────────────────

function enqueueRaw(ev: PendingJsEvent): void {
  const s = getSingleton();
  if (s.queue.length >= MAX_BUFFERED_EVENTS) {
    s.dropped++;
    return;
  }
  s.queue.push(ev);
  scheduleFlush();
}

function scheduleFlush(): void {
  const s = getSingleton();
  if (s.flushTimer !== null) return;
  s.flushTimer = setTimeout(() => {
    s.flushTimer = null;
    void flushBatch();
  }, BATCH_INTERVAL_MS);
}

export async function flushBatch(): Promise<void> {
  const s = getSingleton();
  if (s.flushing || s.queue.length === 0 || s.disabledByRuntime) return;
  if (!isTauriAvailable()) return;

  s.flushing = true;
  try {
    if (!s.handshakeDone) {
      await runHandshake();
      if (s.disabledByRuntime) return;
    }

    const batch = s.queue.splice(0, MAX_BATCH_PER_FLUSH);
    if (s.dropped > 0) {
      batch.push({
        rawPerfMs: performance.now(),
        catId: DEVLOG_CATEGORIES.devlog,
        lvlId: DEVLOG_LEVELS.warn,
        msg: "js-dropped",
        fields: { dropped: s.dropped },
        flow: 0,
        file: "src/lib/devLog.ts",
        line: 0,
        seq: s.seq++,
        src: "js",
        thr: 0,
      });
      s.dropped = 0;
    }

    const lines = batch.map((ev) => serializeEventLine(ev, s.offsetNs)).join("\n") + "\n";
    const bytes = new TextEncoder().encode(lines);
    await tauriInvoke("devlog_append_batch", bytes);
  } catch {
    // Never throw from devlog flush
  } finally {
    s.flushing = false;
    if (s.queue.length > 0) {
      scheduleFlush();
    }
  }
}

function installConsoleTee(): void {
  const s = getSingleton();
  if (s.teeInstalled || typeof console === "undefined") return;
  s.teeInstalled = true;

  const methods: Array<["log" | "info" | "warn" | "error" | "debug", DevLogLevelId]> = [
    ["log", DEVLOG_LEVELS.info],
    ["info", DEVLOG_LEVELS.info],
    ["warn", DEVLOG_LEVELS.warn],
    ["error", DEVLOG_LEVELS.error],
    ["debug", DEVLOG_LEVELS.debug],
  ];

  for (const [method, lvlId] of methods) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      if (s.teeReentry || s.disabledByRuntime) return;
      if (!globalThis.__devlogEnabled?.(DEVLOG_CATEGORIES.console, lvlId)) return;
      s.teeReentry = true;
      try {
        const msg = args.length > 0 ? args[0] : "";
        const extra = args.length > 1 ? { args: args.slice(1) } : undefined;
        enqueueRaw({
          rawPerfMs: performance.now(),
          catId: DEVLOG_CATEGORIES.console,
          lvlId,
          msg,
          fields: extra,
          flow: 0,
          file: "console",
          line: 0,
          seq: s.seq++,
          src: "js",
          thr: 0,
        });
      } finally {
        s.teeReentry = false;
      }
    };
  }

  if (typeof window !== "undefined") {
    window.addEventListener("error", (ev) => {
      if (!globalThis.__devlogEnabled?.(DEVLOG_CATEGORIES.console, DEVLOG_LEVELS.error)) return;
      enqueueRaw({
        rawPerfMs: performance.now(),
        catId: DEVLOG_CATEGORIES.console,
        lvlId: DEVLOG_LEVELS.error,
        msg: ev.message || "Uncaught error",
        fields: { filename: ev.filename, lineno: ev.lineno, colno: ev.colno },
        flow: 0,
        file: ev.filename || "window.onerror",
        line: ev.lineno || 0,
        seq: s.seq++,
        src: "js",
        thr: 0,
      });
    });
    window.addEventListener("unhandledrejection", (ev) => {
      if (!globalThis.__devlogEnabled?.(DEVLOG_CATEGORIES.console, DEVLOG_LEVELS.error)) return;
      enqueueRaw({
        rawPerfMs: performance.now(),
        catId: DEVLOG_CATEGORIES.console,
        lvlId: DEVLOG_LEVELS.error,
        msg: "Unhandled promise rejection",
        fields: { reason: ev.reason },
        flow: 0,
        file: "unhandledrejection",
        line: 0,
        seq: s.seq++,
        src: "js",
        thr: 0,
      });
    });
  }
}

function anyLevelEnabled(levels: Uint8Array): boolean {
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] > 0) return true;
  }
  return false;
}

export async function initDevLog(): Promise<void> {
  if (typeof __DEVLOG__ === "undefined" || !__DEVLOG__) return;
  const s = getSingleton();
  if (s.initialized || s.disabledByRuntime) return;
  s.initialized = true;

  globalThis.__devlogEnabled = (catId: number, lvlId: number): boolean => {
    if (s.disabledByRuntime) return false;
    const configured = s.levels[catId] ?? 0;
    return configured > 0 && lvlId <= configured;
  };

  installConsoleTee();

  if (!isTauriAvailable()) return;

  try {
    const levels = await tauriInvoke<number[]>("devlog_get_levels");
    for (let i = 0; i < Math.min(levels.length, s.levels.length); i++) {
      s.levels[i] = levels[i];
    }
    if (anyLevelEnabled(s.levels)) {
      await runHandshake();
      if (!s.resyncTimer) {
        s.resyncTimer = setInterval(() => {
          void runResyncSample();
          void flushBatch();
        }, RESYNC_INTERVAL_MS);
      }
    }

    const { listen } = await import("@tauri-apps/api/event");
    s.unlistenLevels = await listen<number[]>("clypra://devlog-levels", (event) => {
      const next = event.payload;
      for (let i = 0; i < Math.min(next.length, s.levels.length); i++) {
        s.levels[i] = next[i];
      }
      if (anyLevelEnabled(s.levels) && !s.handshakeDone) {
        void runHandshake();
      }
    });
  } catch {
    s.disabledByRuntime = true;
    s.levels.fill(0);
  }
}

// ── Public dlog Front Door ────────────────────────────────────────────────────

type DLogFn = ((
  category: DevLogCategoryName,
  message: unknown,
  fields?: Record<string, unknown>,
  flow?: number,
) => void) & {
  info: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow?: number) => void;
  warn: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow?: number) => void;
  error: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow?: number) => void;
  debug: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow?: number) => void;
  trace: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow?: number) => void;
  flush: () => Promise<void>;
  setConsoleMirror: (enabled: boolean) => void;
  getWorkerInitData: () => { offsetNs: number; levels: number[]; mainTimeOrigin: number };
  ingestWorkerBatch: (events: PendingJsEvent[]) => void;
  __write: (
    catId: number,
    lvlId: number,
    msg: unknown,
    fields: unknown,
    flow: number,
    file: string,
    line: number,
  ) => void;
};

function writeImpl(
  catId: number,
  lvlId: number,
  msg: unknown,
  fields: unknown,
  flow: number,
  file: string,
  line: number,
): void {
  const s = getSingleton();
  if (s.disabledByRuntime) return;
  const rawPerfMs = performance.now();
  enqueueRaw({
    rawPerfMs,
    catId,
    lvlId,
    msg,
    fields,
    flow,
    file,
    line,
    seq: s.seq++,
    src: "js",
    thr: 0,
  });

  if (s.consoleMirror) {
    const cat = DEVLOG_CATEGORY_NAMES[catId] ?? "general";
    console.debug(`[dlog:${cat}]`, msg, fields ?? "");
  }
}

export const dlog: DLogFn = Object.assign(
  (
    category: DevLogCategoryName,
    message: unknown,
    fields?: Record<string, unknown>,
    flow = 0,
  ) => {
    const catId = DEVLOG_CATEGORIES[category];
    if (globalThis.__devlogEnabled?.(catId, DEVLOG_LEVELS.info)) {
      writeImpl(catId, DEVLOG_LEVELS.info, message, fields, flow, "", 0);
    }
  },
  {
    info: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow = 0) => {
      const catId = DEVLOG_CATEGORIES[category];
      if (globalThis.__devlogEnabled?.(catId, DEVLOG_LEVELS.info)) {
        writeImpl(catId, DEVLOG_LEVELS.info, message, fields, flow, "", 0);
      }
    },
    warn: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow = 0) => {
      const catId = DEVLOG_CATEGORIES[category];
      if (globalThis.__devlogEnabled?.(catId, DEVLOG_LEVELS.warn)) {
        writeImpl(catId, DEVLOG_LEVELS.warn, message, fields, flow, "", 0);
      }
    },
    error: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow = 0) => {
      const catId = DEVLOG_CATEGORIES[category];
      if (globalThis.__devlogEnabled?.(catId, DEVLOG_LEVELS.error)) {
        writeImpl(catId, DEVLOG_LEVELS.error, message, fields, flow, "", 0);
      }
    },
    debug: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow = 0) => {
      const catId = DEVLOG_CATEGORIES[category];
      if (globalThis.__devlogEnabled?.(catId, DEVLOG_LEVELS.debug)) {
        writeImpl(catId, DEVLOG_LEVELS.debug, message, fields, flow, "", 0);
      }
    },
    trace: (category: DevLogCategoryName, message: unknown, fields?: Record<string, unknown>, flow = 0) => {
      const catId = DEVLOG_CATEGORIES[category];
      if (globalThis.__devlogEnabled?.(catId, DEVLOG_LEVELS.trace)) {
        writeImpl(catId, DEVLOG_LEVELS.trace, message, fields, flow, "", 0);
      }
    },
    flush: flushBatch,
    setConsoleMirror: (enabled: boolean) => {
      getSingleton().consoleMirror = enabled;
    },
    getWorkerInitData: () => {
      const s = getSingleton();
      return {
        offsetNs: s.offsetNs,
        levels: Array.from(s.levels),
        mainTimeOrigin: typeof performance !== "undefined" ? performance.timeOrigin : 0,
      };
    },
    ingestWorkerBatch: (events: PendingJsEvent[]) => {
      for (const ev of events) {
        enqueueRaw(ev);
      }
    },
    __write: writeImpl,
  },
);

export function computeWorkerOffsetNs(
  mainOffsetNs: number,
  mainTimeOriginMs: number,
  workerTimeOriginMs: number,
): number {
  const deltaMs = workerTimeOriginMs - mainTimeOriginMs;
  return mainOffsetNs + Math.round(deltaMs * 1e6);
}

export interface DevLogSpanHandle {
  end: (extraFields?: Record<string, unknown>) => void;
}

const NOOP_SPAN: DevLogSpanHandle = {
  end: () => {},
};

export function nextFlowId(): number {
  if (typeof __DEVLOG__ === "undefined" || !__DEVLOG__) return 0;
  const s = getSingleton();
  if (s.disabledByRuntime) return 0;
  const id = s.flowSeq++;
  if (s.flowSeq > 0x7fff_ffff) s.flowSeq = 1;
  return id;
}

function startSpanImpl(
  catId: number,
  lvlId: number,
  name: string,
  fields: Record<string, unknown> | undefined,
  flow: number,
  file: string,
  line: number,
): DevLogSpanHandle {
  const s = getSingleton();
  if (s.disabledByRuntime) return NOOP_SPAN;
  const startMs = performance.now();
  let ended = false;
  return {
    end: (extraFields?: Record<string, unknown>) => {
      if (ended) return;
      ended = true;
      const endMs = performance.now();
      const durNs = Math.max(0, Math.round((endMs - startMs) * 1e6));
      const mergedFields = {
        ...(fields ?? {}),
        ...(extraFields ?? {}),
        durNs,
        kind: "span",
      };
      enqueueRaw({
        rawPerfMs: endMs,
        catId,
        lvlId,
        msg: name,
        fields: mergedFields,
        flow,
        file,
        line,
        seq: s.seq++,
        src: "js",
        thr: 0,
      });
    },
  };
}

type DSpanFn = ((
  category: DevLogCategoryName,
  name: string,
  fields?: Record<string, unknown>,
  flow?: number,
) => DevLogSpanHandle) & {
  __start: (
    catId: number,
    lvlId: number,
    name: string,
    fields: Record<string, unknown> | undefined,
    flow: number,
    file: string,
    line: number,
  ) => DevLogSpanHandle;
  __noop: DevLogSpanHandle;
};

export const dspan: DSpanFn = Object.assign(
  (
    category: DevLogCategoryName,
    name: string,
    fields?: Record<string, unknown>,
    flow = 0,
  ): DevLogSpanHandle => {
    const catId = DEVLOG_CATEGORIES[category];
    if (!globalThis.__devlogEnabled?.(catId, DEVLOG_LEVELS.info)) {
      return NOOP_SPAN;
    }
    return startSpanImpl(catId, DEVLOG_LEVELS.info, name, fields, flow, "", 0);
  },
  {
    __start: startSpanImpl,
    __noop: NOOP_SPAN,
  },
);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    const s = getSingleton();
    if (s.flushTimer !== null) {
      clearTimeout(s.flushTimer);
      s.flushTimer = null;
    }
    if (s.resyncTimer !== null) {
      clearInterval(s.resyncTimer);
      s.resyncTimer = null;
    }
    s.unlistenLevels?.();
    s.unlistenLevels = null;
  });
}

export type { DevLogCategoryName, DevLogLevelId, DevLogLevelName, PendingJsEvent };
