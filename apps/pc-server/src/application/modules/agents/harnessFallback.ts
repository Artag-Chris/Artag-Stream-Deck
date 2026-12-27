import type { AgentModelOption } from '@artag/contracts';

export interface FallbackTarget {
  harnessId: string;
  model?: string;
  label: string;
}

const QUOTA_ERROR_PATTERNS = [
  /\b429\b/i,
  /rate[\s_-]?limit/i,
  /too many requests/i,
  /quota[\s_-]?(exceeded|exhausted|reached)?/i,
  /resource[\s_-]?exhausted/i,
  /insufficient[\s_-]?quota/i,
  /credit balance/i,
  /usage limit/i,
  /out of credits/i,
];

export function isQuotaOrRateLimitError(message: string): boolean {
  const clean = (message || '').trim();
  if (!clean) return false;
  return QUOTA_ERROR_PATTERNS.some((re) => re.test(clean));
}

export function fallbackTargetKey(target: FallbackTarget): string {
  return `${target.harnessId}::${target.model || ''}`;
}

export function pickNextFallbackTarget(
  chain: FallbackTarget[],
  attemptedKeys: Set<string>
): FallbackTarget | null {
  for (const target of chain) {
    const key = fallbackTargetKey(target);
    if (!attemptedKeys.has(key)) return target;
  }
  return null;
}

/**
 * Picks the next free model from a harness's live model catalog:
 * OpenRouter `:free` / `openrouter/free` models first, then OpenCode `-free` models,
 * then local Ollama models as unlimited fallback.
 */
export function pickNextFreeModel(
  models: AgentModelOption[],
  attemptedIds: Set<string>
): AgentModelOption | null {
  const openRouterFree = models.filter(
    (m) =>
      !attemptedIds.has(m.id) &&
      (/:free$/i.test(m.modelId || m.id) || /\/free$/i.test(m.modelId || m.id))
  );
  if (openRouterFree.length > 0) return openRouterFree[0];

  const openCodeFree = models.filter(
    (m) => !attemptedIds.has(m.id) && /-free$/i.test(m.modelId || m.id)
  );
  if (openCodeFree.length > 0) return openCodeFree[0];

  const ollamaLocal = models.filter(
    (m) =>
      !attemptedIds.has(m.id) &&
      ((m.providerID || '').toLowerCase() === 'ollama' || /^ollama::/i.test(m.id))
  );
  if (ollamaLocal.length > 0) return ollamaLocal[0];

  return null;
}

export interface CrossHarnessCandidate {
  id: string;
  name: string;
  enabled: boolean;
  available: boolean;
}

/**
 * Picks the next enabled and available harness when the current one hits quota limits.
 * Preference order: gemini-cli -> opencode -> antigravity -> any other registered harness.
 */
export function pickNextFallbackHarness(
  candidates: CrossHarnessCandidate[],
  attemptedHarnessIds: Set<string>
): CrossHarnessCandidate | null {
  const preferredOrder = ['gemini-cli', 'opencode', 'antigravity'];
  const eligible = candidates.filter(
    (c) => c.enabled && c.available && !attemptedHarnessIds.has(c.id)
  );
  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const ia = preferredOrder.indexOf(a.id);
    const ib = preferredOrder.indexOf(b.id);
    const ra = ia === -1 ? 999 : ia;
    const rb = ib === -1 ? 999 : ib;
    return ra - rb;
  });
  return eligible[0];
}
