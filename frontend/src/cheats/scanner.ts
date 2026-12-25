// Main-thread side of the scanner: scanning itself runs in scan.worker.ts.
import type { ScanRegion } from './scanCore';
import type { MemoryRegion, Scanner } from './types';

type Waiting = { resolve: (v: never) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, Waiting>();

function stop(reason: string) {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new Error(reason));
  waiting.clear();
}

function call<T>(method: string, args: unknown[], transfer: ArrayBufferLike[] = []): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error === undefined) w?.resolve(data.result as never);
      else w?.reject(new Error(data.error));
    };
    worker.onerror = (e) => stop(`Search stopped: ${e.message || 'the worker failed'}`);
  }
  return new Promise((resolve, reject) => {
    waiting.set(++nextId, { resolve, reject });
    worker!.postMessage({ id: nextId, method, args }, transfer as ArrayBuffer[]);
  });
}

/** Exact copies that can be handed over to the worker; the caller keeps its arrays. */
const copy = (regions: MemoryRegion[]) => {
  const list: ScanRegion[] = regions.map(({ id, base, data }) => ({ id, base, data: new Uint8Array(data) }));
  return { list, buffers: list.map((r) => r.data.buffer) };
};

export const scanner: Scanner = {
  start(regions, type, value) {
    const { list, buffers } = copy(regions);
    return call('start', [list, type, value], buffers);
  },
  next(regions, compare, value) {
    const { list, buffers } = copy(regions);
    return call('next', [list, compare, value], buffers);
  },
  undo: () => call('undo', []),
  // Ending the worker frees every snapshot and cancels a scan in flight.
  reset: () => stop('Search reset'),
  page: (from, count) => call('page', [from, count]),
};
