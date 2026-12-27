import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fallbackTargetKey,
  isQuotaOrRateLimitError,
  pickNextFallbackHarness,
  pickNextFallbackTarget,
  pickNextFreeModel,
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

test('pickNextFreeModel prefers OpenRouter :free models and falls back to Ollama local', () => {
  const models = [
    { id: 'opencode::paid-model', label: 'Paid', providerID: 'opencode', modelId: 'paid-model' },
    { id: 'openrouter::z-ai/glm-5.3:free', label: 'GLM 5.3 (Free)', providerID: 'openrouter', modelId: 'z-ai/glm-5.3:free' },
    { id: 'openrouter::google/gemma-4-31b-it:free', label: 'Gemma 4 (Free)', providerID: 'openrouter', modelId: 'google/gemma-4-31b-it:free' },
    { id: 'ollama::qwen3.6', label: 'qwen3.6 (Ollama)', providerID: 'ollama', modelId: 'qwen3.6' },
  ];

  const attempted = new Set<string>(['opencode::paid-model']);
  const first = pickNextFreeModel(models, attempted);
  assert.equal(first?.id, 'openrouter::z-ai/glm-5.3:free');

  attempted.add(first!.id);
  const second = pickNextFreeModel(models, attempted);
  assert.equal(second?.id, 'openrouter::google/gemma-4-31b-it:free');

  attempted.add(second!.id);
  const third = pickNextFreeModel(models, attempted);
  assert.equal(third?.id, 'ollama::qwen3.6');

  attempted.add(third!.id);
  assert.equal(pickNextFreeModel(models, attempted), null);
});

test('pickNextFallbackHarness prefers gemini-cli, then opencode, then antigravity', () => {
  const candidates = [
    { id: 'antigravity', name: 'Antigravity', enabled: true, available: true },
    { id: 'opencode', name: 'OpenCode', enabled: true, available: true },
    { id: 'gemini-cli', name: 'Gemini CLI', enabled: true, available: true },
    { id: 'disabled-h', name: 'Disabled', enabled: false, available: true },
  ];

  const attempted = new Set<string>(['antigravity']);
  const first = pickNextFallbackHarness(candidates, attempted);
  assert.equal(first?.id, 'gemini-cli');

  attempted.add(first!.id);
  const second = pickNextFallbackHarness(candidates, attempted);
  assert.equal(second?.id, 'opencode');

  attempted.add(second!.id);
  assert.equal(pickNextFallbackHarness(candidates, attempted), null);
});
