// Self-check: runtime\bun\bun.exe frontend\src\components\cheatlib\check.ts
import { readProgress } from './ndjson';

const stream = (...chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(new TextEncoder().encode(s));
      c.close();
    },
  });
const fails = (p: Promise<void>) => p.then(() => '', (e: Error) => e.message);
const ok = (value: boolean, what: string) => {
  if (!value) throw new Error(`FAIL ${what}`);
  console.log(`PASS ${what}`);
};

const seen: number[] = [];
await readProgress(stream('{"type":"progress","phase":"download","rec', 'eived":5,"total":9}\n\n{"type":"done"}\n'), (p) => seen.push(p.received));
ok(seen.join() === '5', 'lines split across chunks');
ok((await fails(readProgress(stream('{"type":"error","message":"no network"}\n'), () => {}))) === 'no network', 'server error is thrown');
ok((await fails(readProgress(stream('{"type":"progress"}\n'), () => {}))).startsWith('The connection closed'), 'truncated stream is not success');
