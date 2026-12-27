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
