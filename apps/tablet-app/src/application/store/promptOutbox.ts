import { STORAGE_PROMPT_OUTBOX_KEY } from './storage';
import type { QueuedPrompt } from './types';

export function loadPromptOutbox(): QueuedPrompt[] {
  try {
    const raw = localStorage.getItem(STORAGE_PROMPT_OUTBOX_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as QueuedPrompt[];
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (x) => typeof x?.clientMsgId === 'string' && typeof x?.prompt === 'string'
        );
      }
    }
  } catch {
    // ignore invalid localStorage data
  }
  return [];
}

export function persistPromptOutbox(queue: QueuedPrompt[]): void {
  try {
    localStorage.setItem(STORAGE_PROMPT_OUTBOX_KEY, JSON.stringify(queue));
  } catch {
    // ignore quota errors
  }
}
