import type { ActionResult } from '@artag/contracts';
import {
  MAX_PROCESSED_MSG_IDS,
  messageDedupeKey,
  sleep,
  type HarnessRuntime,
} from './harnessUtils.js';

export interface EnqueuePromptParams {
  runtime: HarnessRuntime;
  prompt: string;
  conversationId: string | undefined;
  clientMsgId: string;
  sendThrottleMs: number;
  onOptimisticRunning: () => void;
  onDelivered: () => void;
}

export async function enqueuePromptDelivery(params: EnqueuePromptParams): Promise<ActionResult> {
  const {
    runtime,
    prompt,
    conversationId,
    clientMsgId,
    sendThrottleMs,
    onOptimisticRunning,
    onDelivered,
  } = params;
  const adapter = runtime.adapter;

  const dedupeKey = clientMsgId
    ? messageDedupeKey(adapter.id, conversationId, clientMsgId)
    : '';
  if (dedupeKey && runtime.processedClientMsgIds.has(dedupeKey)) {
    return { ok: true, message: 'Prompt ya entregado (deduplicado)' };
  }

  let deliveryError: Error | null = null;
  let deduped = false;

  const job = runtime.sendChain.then(async () => {
    try {
      if (dedupeKey && runtime.processedClientMsgIds.has(dedupeKey)) {
        deduped = true;
        return;
      }
      await adapter.sendPrompt({
        prompt,
        conversationId,
        clientMsgId: clientMsgId || undefined,
      });
      if (dedupeKey) {
        runtime.processedClientMsgIds.add(dedupeKey);
        if (runtime.processedClientMsgIds.size > MAX_PROCESSED_MSG_IDS) {
          const first = runtime.processedClientMsgIds.values().next().value;
          if (first) runtime.processedClientMsgIds.delete(first);
        }
      }
      if (conversationId) {
        runtime.previousRunStates.set(conversationId, 'running');
        runtime.optimisticRunningAt.set(conversationId, Date.now());
        runtime.conversations = runtime.conversations.map((c) =>
          c.id === conversationId ? { ...c, runState: 'running' } : c
        );
        runtime.updatedAt = Date.now();
        onOptimisticRunning();
      }
      if (sendThrottleMs > 0) {
        await sleep(sendThrottleMs);
      }
    } catch (err) {
      deliveryError = err instanceof Error ? err : new Error(String(err));
    }
  });
  runtime.sendChain = job.catch(() => {});
  await job;

  if (deliveryError) {
    return { ok: false, error: (deliveryError as Error).message };
  }
  if (deduped) {
    return { ok: true, message: 'Prompt ya entregado (deduplicado)' };
  }

  onDelivered();
  return { ok: true, message: `✓ Prompt entregado a ${adapter.name}` };
}
