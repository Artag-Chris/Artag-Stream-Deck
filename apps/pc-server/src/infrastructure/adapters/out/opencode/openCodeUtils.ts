import type { AgentMessage, AgentTaskOutcome } from '@artag/contracts';

export type Raw = Record<string, any>;

export const MAX_MODEL_OPTIONS = 400;
export const MAX_MODELS_FALLBACK = 400;
export const MAX_DETAIL_LEN = 600;
export const MAX_TEXT_LEN = 3500;

export function basicAuth(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`, 'utf8').toString('base64')}`;
}

export function normalizeUrl(raw: string): string {
  let clean = (raw || '').trim();
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) clean = `http://${clean}`;
  return clean.replace(/\/+$/, '');
}

export function dedupeStrings(list: string[]): string[] {
  return Array.from(new Set(list.filter((x) => Boolean(x))));
}

export function toIsoTime(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
    return value;
  }
  return '';
}

export function extractTextFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  const chunks: string[] = [];
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    const p = part as Raw;
    if (p.type === 'text' && typeof p.text === 'string') chunks.push(p.text);
  }
  return chunks.join('\n').trim();
}

/**
 * Normaliza un mensaje de OpenCode (v2 `content[]` o formato legacy `{info, parts}`)
 * a `AgentMessage`. Los mensajes sin texto visible se omiten.
 */
export function normalizeOpenCodeMessage(raw: Raw): AgentMessage | null {
  if (!raw || typeof raw !== 'object') return null;

  // Legacy: { info: { id, role, time }, parts: [...] }
  if (raw.info && typeof raw.info === 'object') {
    const info = raw.info as Raw;
    const role = info.role === 'assistant' ? 'assistant' : info.role === 'user' ? 'user' : null;
    if (!role) return null;
    const text = extractTextFromParts(raw.parts);
    if (!text) return null;
    return {
      id: String(info.id || raw.id || `legacy_${Date.now()}`),
      role,
      text: text.slice(0, role === 'user' ? 2000 : MAX_TEXT_LEN),
      createdAt: toIsoTime(info.time?.created ?? info.created),
    };
  }

  const type = String(raw.type || raw.role || '');
  const id = String(raw.id || `oc_${Date.now()}`);
  const createdAt = toIsoTime(raw.time?.created ?? raw.created);

  if (type === 'user') {
    let text = typeof raw.text === 'string' ? raw.text : '';
    if (!text && Array.isArray(raw.content)) {
      text = (raw.content as Raw[])
        .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n');
    }
    if (!text && Array.isArray(raw.parts)) text = extractTextFromParts(raw.parts);
    const clean = text.trim();
    if (!clean) return null;
    return { id, role: 'user', text: clean.slice(0, 2000), createdAt };
  }

  if (type === 'assistant') {
    let text = '';
    if (typeof raw.text === 'string') text = raw.text;
    if (!text && Array.isArray(raw.content)) {
      text = (raw.content as Raw[])
        .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n');
    }
    if (!text && Array.isArray(raw.parts)) text = extractTextFromParts(raw.parts);
    if (!text && raw.error) {
      const err = raw.error as Raw;
      const msg = String(err.message || err.name || 'Error ejecutando la tarea');
      text = `⚠️ ${msg}`;
    }
    const clean = text.trim();
    if (!clean) return null;
    return { id, role: 'assistant', text: clean.slice(0, MAX_TEXT_LEN), createdAt };
  }

  return null;
}

/** Extrae el bloque data de un evento SSE crudo. Devuelve null si no es JSON. */
export function parseOpenCodeSseBlock(block: string): Raw | null {
  const dataLines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
  }
  if (dataLines.length === 0) return null;
  try {
    const parsed = JSON.parse(dataLines.join('\n'));
    return parsed && typeof parsed === 'object' ? (parsed as Raw) : null;
  } catch {
    return null;
  }
}

export interface ParsedSseEvent {
  type: string;
  sessionId?: string;
  outcome?: AgentTaskOutcome;
  affectsPending: boolean;
  formSessionId?: string;
}

/** Traduce un evento SSE de OpenCode (CLI o Rune) a un evento neutral. */
export function translateOpenCodeEvent(raw: Raw): ParsedSseEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '');
  const data = (raw.data && typeof raw.data === 'object' ? raw.data : raw.properties) as Raw | undefined;
  if (!type || !data) return null;

  const sessionId =
    typeof data.sessionID === 'string'
      ? data.sessionID
      : typeof data.sessionId === 'string'
        ? data.sessionId
        : typeof data.form?.sessionID === 'string'
          ? data.form.sessionID
          : undefined;

  let outcome: AgentTaskOutcome | undefined;
  if (type === 'session.execution.succeeded') outcome = 'succeeded';
  else if (type === 'session.execution.failed') outcome = 'failed';
  else if (type === 'session.execution.interrupted') outcome = 'interrupted';

  const affectsPending =
    type.startsWith('permission.') ||
    type.startsWith('question.') ||
    type.startsWith('form.');

  const formSessionId = type.startsWith('form.')
    ? typeof data.form?.sessionID === 'string'
      ? data.form.sessionID
      : sessionId
    : undefined;

  const interesting =
    /^session\.(status|idle|execution\.|created|updated|deleted|inbox\.)/.test(type) ||
    affectsPending;

  if (!interesting) return null;
  return { type, sessionId, outcome, affectsPending, formSessionId };
}

export function normalizeOpenCodeOutcome(value: unknown): AgentTaskOutcome | undefined {
  return value === 'succeeded' || value === 'failed' || value === 'interrupted'
    ? value
    : undefined;
}

export function summarizeMetadata(meta: unknown): string {
  if (!meta || typeof meta !== 'object') return '';
  const entries = Object.entries(meta as Raw)
    .filter(([, v]) => v !== undefined && v !== null && typeof v !== 'object')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${String(v)}`);
  return entries.join('\n').slice(0, MAX_DETAIL_LEN);
}

export function optionText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const r = raw as Raw;
    return String(r.label ?? r.value ?? r.title ?? r.id ?? '');
  }
  return String(raw ?? '');
}

export function optionValue(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const r = raw as Raw;
    return String(r.value ?? r.id ?? r.label ?? r.title ?? '');
  }
  return String(raw ?? '');
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    (t as { unref?: () => void }).unref?.();
  });
}

