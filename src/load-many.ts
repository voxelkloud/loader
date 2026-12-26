import { loadPointCloud } from "./load.js";
import type { LoadedPointCloud, LoadPointCloudOptions } from "./load.js";

export interface LoadPointCloudsOptions
  extends Omit<LoadPointCloudOptions, "timeWindow" | "format"> {
  /** `LoadSourceOptions.timeWindow`, per URL. */
  readonly timeWindows?: Readonly<Record<string, readonly [number, number]>>;
  /**
   * Walk every hierarchy to the end before resolving. Default `false`: a large
   * COPC, EPT or 3D Tiles set pages its hierarchy in over hundreds of requests,
   * and a renderer asks for the pages it needs.
   */
  readonly expandAll?: boolean;
  /** Called when the clouds are open and {@link expandAll} is about to run. */
  readonly onOpened?: () => void;
}

/**
 * Load several clouds, all or none.
 *
 * When one fails the rest are aborted, and whatever had already opened is
 * disposed — as it is when `options.signal` aborts. On success the trees are
 * the caller's to dispose.
 */
export async function loadPointClouds(
  urls: readonly string[],
  options: LoadPointCloudsOptions = {},
): Promise<LoadedPointCloud[]> {
  const { timeWindows, expandAll, onOpened, signal: outer, ...rest } = options;
  outer?.throwIfAborted();
  const controller = new AbortController();
  const { signal } = controller;
  const onAbort = (): void => { controller.abort(outer?.reason); };
  outer?.addEventListener("abort", onAbort, { once: true });

  const loads = urls.map((url) => {
    const timeWindow = timeWindows?.[url];
    return loadPointCloud(url, {
      ...rest,
      signal,
      ...(timeWindow !== undefined ? { timeWindow } : {}),
    });
  });
  try {
    const loaded = await Promise.all(loads);
    signal.throwIfAborted();
    if (expandAll === true) {
      onOpened?.();
      await Promise.all(loaded.map((l) => l.tree.expandAll({ signal })));
      signal.throwIfAborted();
    }
    return loaded;
  } catch (error) {
    controller.abort(error);
    // Not awaited: the failure is already known, and a driver that is slow to
    // notice the abort should not hold it back.
    for (const load of loads) {
      load.then((l) => { l.tree.dispose(); }, () => {});
    }
    throw error;
  } finally {
    outer?.removeEventListener("abort", onAbort);
  }
}
