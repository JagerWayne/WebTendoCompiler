// Reader for the download stream. api.ts stream() treats unknown message types as "done", so it cannot be used here.
export type Progress = { phase: 'download' | 'extract' | 'index'; received: number; total: number };

/** Resolves on {type:'done'}; throws on {type:'error'} or if the stream ends first. */
export async function readProgress(body: ReadableStream<Uint8Array>, onProgress: (p: Progress) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.type === 'done') return;
      if (msg.type === 'error') throw new Error(msg.message);
      if (msg.type === 'progress') onProgress(msg);
    }
  }
  throw new Error('The connection closed before the download finished');
}
