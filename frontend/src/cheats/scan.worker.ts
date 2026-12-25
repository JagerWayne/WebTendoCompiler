import { ScanSession } from './scanCore';

const session = new ScanSession();

self.onmessage = ({ data: { id, method, args } }: MessageEvent<{ id: number; method: 'start' | 'next' | 'undo' | 'page'; args: unknown[] }>) => {
  try {
    self.postMessage({ id, result: (session[method] as (...a: unknown[]) => unknown).apply(session, args) });
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message });
  }
};
