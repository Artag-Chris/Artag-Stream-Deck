import { basicAuth, parseOpenCodeSseBlock, sleep } from './openCodeUtils.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

export interface OpenCodeSseOptions {
  baseUrl: string;
  password: string;
  fetchFn: typeof fetch;
  signal: AbortSignal;
  isActive: () => boolean;
  onEvent: (rawEvent: Raw) => void;
}

export async function runOpenCodeSseLoop(options: OpenCodeSseOptions): Promise<void> {
  const { baseUrl, password, fetchFn, signal, isActive, onEvent } = options;
  let backoff = 900;
  while (isActive() && !signal.aborted) {
    try {
      const headers: Record<string, string> = { Accept: 'text/event-stream' };
      if (password) headers.Authorization = basicAuth(password);
      const res = await fetchFn(`${baseUrl}/api/event`, { headers, signal });
      if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`);
      backoff = 900;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = /\r?\n\r?\n/.exec(buffer);
        while (boundary && boundary.index !== undefined) {
          const block = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const rawEvent = parseOpenCodeSseBlock(block);
          if (rawEvent) onEvent(rawEvent);
          boundary = /\r?\n\r?\n/.exec(buffer);
        }
      }
    } catch {
      if (signal.aborted || !isActive()) break;
    }
    if (!isActive() || signal.aborted) break;
    await sleep(backoff);
    backoff = Math.min(backoff * 2, 7000);
  }
}
