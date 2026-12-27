import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fallbackTargetKey,
  isQuotaOrRateLimitError,
  pickNextFallbackTarget,
  type FallbackTarget,
} from '../src/application/modules/agents/harnessFallback.js';

test('isQuotaOrRateLimitError detects common quota and 429 failures', () => {
  assert.equal(isQuotaOrRateLimitError('HTTP 429 Too Many Requests'), true);
  assert.equal(isQuotaOrRateLimitError('RESOURCE_EXHAUSTED: quota exceeded'), true);
  assert.equal(isQuotaOrRateLimitError('Error: insufficient_quota on account'), true);
  assert.equal(isQuotaOrRateLimitError('You hit your usage limit'), true);
  assert.equal(isQuotaOrRateLimitError('SyntaxError: unexpected token'), false);
  assert.equal(isQuotaOrRateLimitError(''), false);
});

test('pickNextFallbackTarget returns first unattempted target and stops when exhausted', () => {
  const chain: FallbackTarget[] = [
    { harnessId: 'antigravity', label: 'Antigravity' },
    { harnessId: 'gemini-cli', label: 'Gemini CLI' },
    { harnessId: 'opencode', model: 'openrouter::free', label: 'OpenRouter Free' },
    { harnessId: 'opencode', model: 'ollama::qwen3.6', label: 'Ollama Local' },
  ];

  const attempted = new Set<string>([fallbackTargetKey(chain[0])]);
  const first = pickNextFallbackTarget(chain, attempted);
  assert.equal(first?.harnessId, 'gemini-cli');

  attempted.add(fallbackTargetKey(first!));
  const second = pickNextFallbackTarget(chain, attempted);
  assert.equal(second?.model, 'openrouter::free');

  attempted.add(fallbackTargetKey(second!));
  const third = pickNextFallbackTarget(chain, attempted);
  assert.equal(third?.model, 'ollama::qwen3.6');

  attempted.add(fallbackTargetKey(third!));
  assert.equal(pickNextFallbackTarget(chain, attempted), null);
});
