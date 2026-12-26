import type { PointCloudFormat } from "@voxelkloud/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadPointClouds } from "./load-many.js";
import { formats } from "./registry.js";

/** One driver whose loads are settled by hand, and which counts its trees. */
function driver() {
  const pending = new Map<string, { resolve: () => void; reject: (e: unknown) => void }>();
  const signals: (AbortSignal | undefined)[] = [];
  const windows: unknown[] = [];
  const count = { opened: 0, disposed: 0, expanded: 0 };
  const format = {
    id: "manual",
    label: "manual",
    sniffUrl: (url: string) => (url.endsWith(".manual") ? 3 : 0),
    probeUrl: (url: string) => url,
    sniff: () => 3,
    load: (url: string, options: { signal?: AbortSignal; timeWindow?: unknown }) => {
      signals.push(options.signal);
      windows.push(options.timeWindow);
      return new Promise((resolve, reject) => {
        pending.set(url, { resolve: () => { resolve({ url }); }, reject });
      });
    },
    openTree: async () => {
      count.opened++;
      return {
        expandAll: async () => { count.expanded++; },
        dispose: () => { count.disposed++; },
      };
    },
    openPoints: () => ({}),
  } as unknown as PointCloudFormat;
  return { format, pending, signals, windows, count };
}

const A = "https://h.test/a.manual";
const B = "https://h.test/b.manual";
const fetch = (async () => new Response("{}")) as never;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("loadPointClouds", () => {
  let d: ReturnType<typeof driver>;
  beforeEach(() => { d = driver(); formats.register(d.format); });
  afterEach(() => { formats.unregister("manual"); });

  it("resolves in the order asked, each with its own time window", async () => {
    const all = loadPointClouds([A, B], { fetch, timeWindows: { [B]: [1, 2] } });
    await tick();
    d.pending.get(B)!.resolve();
    d.pending.get(A)!.resolve();
    expect((await all).map((l) => (l.source as unknown as { url: string }).url)).toEqual([A, B]);
    expect(d.windows).toEqual([undefined, [1, 2]]);
    expect(d.count).toEqual({ opened: 2, disposed: 0, expanded: 0 });
  });

  it("aborts the others when one fails, and disposes what had opened", async () => {
    const all = loadPointClouds([A, B], { fetch });
    await tick();
    d.pending.get(A)!.resolve();
    await tick();
    d.pending.get(B)!.reject(new Error("404"));
    await expect(all).rejects.toThrow("404");
    await tick();
    expect(d.signals.every((s) => s!.aborted)).toBe(true);
    expect(d.count.disposed).toBe(1);
  });

  it("disposes a cloud that lands after the caller gave up", async () => {
    const ac = new AbortController();
    const all = loadPointClouds([A], { fetch, signal: ac.signal });
    await tick();
    ac.abort();
    d.pending.get(A)!.resolve();
    await expect(all).rejects.toMatchObject({ name: "AbortError" });
    await tick();
    expect(d.count).toEqual({ opened: 1, disposed: 1, expanded: 0 });
  });
});
