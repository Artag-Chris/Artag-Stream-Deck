import type {
  AgentPendingRequest,
  AgentRequestOption,
} from '@artag/contracts';
import type { AgentRequestAnswer } from '../../../domain/ports/out/AgentHarnessPort.js';

export function extractRequestId(payload: Record<string, unknown>): string {
  if (typeof payload.requestId === 'string' && payload.requestId.trim()) {
    return payload.requestId.trim();
  }
  if (typeof payload.promptId === 'string' && payload.promptId.trim()) {
    return payload.promptId.trim();
  }
  if (typeof payload.id === 'string' && payload.id.trim()) {
    return payload.id.trim();
  }
  return '';
}

const VALID_REQUEST_KINDS = new Set(['approve', 'deny', 'choice', 'focus_pc', 'always', 'reject']);

export function resolveRequestAnswer(
  request: AgentPendingRequest,
  payload: Record<string, unknown>
): AgentRequestAnswer {
  const kindRaw = typeof payload.kind === 'string' ? payload.kind : '';
  let kind: AgentRequestOption['kind'] | undefined = VALID_REQUEST_KINDS.has(kindRaw)
    ? (kindRaw as AgentRequestOption['kind'])
    : undefined;
  let value = typeof payload.value === 'string' ? payload.value : undefined;
  const optionId = typeof payload.optionId === 'string' ? payload.optionId : undefined;
  let fieldKey = typeof payload.fieldKey === 'string' ? payload.fieldKey : undefined;
  const multi = payload.multi === true;

  if (!kind) {
    const option = request.options?.find(
      (o) =>
        (optionId && o.id === optionId) ||
        (value !== undefined && o.value === value && (!fieldKey || o.fieldKey === fieldKey))
    );
    kind = option?.kind ?? (request.kind === 'question' ? 'choice' : 'approve');
    if (option) {
      if (value === undefined) value = option.value;
      if (!fieldKey) fieldKey = option.fieldKey;
    }
  }

  return { kind, value, optionId, fieldKey, multi };
}

export function formatRequestAnswerMessage(
  kind: AgentRequestOption['kind'] | undefined,
  adapterName: string
): string {
  if (kind === 'approve') return `Comando aprobado en ${adapterName}`;
  if (kind === 'always') return `Permiso concedido siempre en ${adapterName}`;
  if (kind === 'deny' || kind === 'reject') return `Comando rechazado en ${adapterName}`;
  if (kind === 'choice') return `Opción enviada a ${adapterName}`;
  return `Ventana de ${adapterName} enfocada`;
}
