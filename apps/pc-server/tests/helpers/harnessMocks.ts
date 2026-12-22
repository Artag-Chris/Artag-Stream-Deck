import type {
  AgentConversation,
  AgentHarnessConfigField,
  AgentHarnessConfigValue,
  AgentMessage,
  AgentModelOption,
  AgentPendingRequest,
} from '@artag/contracts';
import type {
  AgentHarnessEvent,
  AgentHarnessPort,
  AgentRequestAnswer,
} from '../../src/domain/ports/out/AgentHarnessPort.js';
import type {
  AgentAnnotation,
  AgentAnnotationsPort,
} from '../../src/domain/ports/out/AgentAnnotationsPort.js';
import type {
  HarnessConfigPort,
} from '../../src/domain/ports/out/HarnessConfigPort.js';
import type { WindowControlPort } from '../../src/domain/ports/out/WindowControlPort.js';

export interface HarnessSeed {
  fields?: AgentHarnessConfigField[];
  values?: Record<string, AgentHarnessConfigValue>;
  secrets?: Record<string, string>;
}

export function createConfigMock(seed: Record<string, HarnessSeed>) {
  const values: Record<string, Record<string, AgentHarnessConfigValue>> = {};
  const secrets: Record<string, Record<string, string>> = {};
  const fields: Record<string, AgentHarnessConfigField[]> = {};
  for (const [id, s] of Object.entries(seed)) {
    values[id] = { ...(s.values || {}) };
    secrets[id] = { ...(s.secrets || {}) };
    fields[id] = s.fields || [];
  }

  const port: HarnessConfigPort = {
    get(harnessId) {
      const secretsSet: Record<string, boolean> = {};
      for (const f of fields[harnessId] || []) {
        if (f.type === 'password') secretsSet[f.key] = Boolean(secrets[harnessId]?.[f.key]);
      }
      return {
        harnessId,
        values: { ...(values[harnessId] || {}) },
        secretsSet,
      };
    },
    update(harnessId, patch) {
      if (!values[harnessId]) {
        return {
          snapshot: { harnessId, values: {}, secretsSet: {} },
          changed: false,
          error: `Harness desconocido: ${harnessId}`,
        };
      }
      let changed = false;
      for (const [key, raw] of Object.entries(patch)) {
        const field = (fields[harnessId] || []).find((f) => f.key === key);
        if (!field) continue;
        if (field.type === 'password') {
          const str = String(raw ?? '').trim();
          if (!str) continue;
          if (str === '__clear__') {
            if (secrets[harnessId][key] !== undefined) {
              delete secrets[harnessId][key];
              changed = true;
            }
            continue;
          }
          if (secrets[harnessId][key] !== str) {
            secrets[harnessId][key] = str;
            changed = true;
          }
          continue;
        }
        let value: AgentHarnessConfigValue;
        if (field.type === 'boolean') {
          value = Boolean(raw);
        } else if (field.type === 'number') {
          const n = Number(raw);
          if (
            !Number.isFinite(n) ||
            (field.min !== undefined && n < field.min) ||
            (field.max !== undefined && n > field.max)
          ) {
            return { snapshot: port.get(harnessId), changed: false, error: `${field.label}: valor inválido` };
          }
          value = n;
        } else {
          value = String(raw);
        }
        if (values[harnessId][key] !== value) {
          values[harnessId][key] = value;
          changed = true;
        }
      }
      return { snapshot: port.get(harnessId), changed };
    },
    getSecret(harnessId, key) {
      return secrets[harnessId]?.[key] || '';
    },
    getFields(harnessId) {
      return (fields[harnessId] || []).map((f) => ({ ...f }));
    },
  };

  return { port, values, secrets };
}

export function createAnnotationsMock() {
  const items = new Map<string, AgentAnnotation>();
  const port: AgentAnnotationsPort = {
    get(harnessId, conversationId) {
      const v = items.get(`${harnessId}:${conversationId}`);
      return v ? { ...v } : undefined;
    },
    set(harnessId, conversationId, patch) {
      const key = `${harnessId}:${conversationId}`;
      const next: AgentAnnotation = { ...(items.get(key) || {}) };
      if (typeof patch.pinned === 'boolean') next.pinned = patch.pinned;
      if (typeof patch.starred === 'boolean') next.starred = patch.starred;
      if (typeof patch.archived === 'boolean') next.archived = patch.archived;
      items.set(key, next);
      return { ...next };
    },
  };
  return { port, items };
}

export function createWindowControl(result?: { process?: boolean; title?: boolean }) {
  const state = { process: result?.process ?? true, title: result?.title ?? true };
  const calls: string[] = [];
  const port: WindowControlPort = {
    async focusWindowByTitle(hints) {
      calls.push(`title:${hints.join('|')}`);
      return state.title;
    },
    async focusWindowByProcess(procs) {
      calls.push(`process:${procs.join('|')}`);
      return state.process;
    },
    async openUrl() {},
    async sendMediaKey() {},
    dispose() {},
  };
  return { port, calls, result: state };
}

export interface MockHarnessOptions {
  conversations?: AgentConversation[];
  messages?: Record<string, AgentMessage[]>;
  pending?: AgentPendingRequest[];
  models?: AgentModelOption[];
  agents?: string[];
  available?: boolean;
  sendDelayMs?: number;
  withNativeAnnotations?: boolean;
  withRequests?: boolean;
  withModels?: boolean;
  withEvents?: boolean;
  statusThrows?: boolean;
  listThrows?: boolean;
  focusHints?: { processes: string[]; titles: string[] };
}

export function createHarness(id: string, name: string, opts: MockHarnessOptions = {}) {
  const calls: string[] = [];
  const sent: Array<{ prompt: string; conversationId?: string; clientMsgId?: string }> = [];
  const responses: Array<{ id: string; answer: AgentRequestAnswer }> = [];

  const state = {
    conversations: (opts.conversations || []).map((c) => ({ ...c, tags: [...c.tags] })),
    messages: { ...(opts.messages || {}) } as Record<string, AgentMessage[]>,
    pending: (opts.pending || []).map((r) => ({ ...r, options: r.options.map((o) => ({ ...o })) })),
    models: opts.models || [],
    agents: opts.agents || [],
    runtime: {
      available: opts.available !== false,
      mode: 'mock',
      detail: `${name} mock`,
    },
    reloadCount: 0,
    statusCalls: 0,
    failStatus: opts.statusThrows === true,
    failList: opts.listThrows === true,
    failSendFor: new Set<string>(),
    failRespond: false,
    modelCalls: [] as Array<{ model: string; conversationId?: string }>,
    agentCalls: [] as Array<{ agent: string; conversationId?: string }>,
    interruptCalls: [] as string[],
    nativeAnnotations: [] as Array<{ id: string; patch: Record<string, unknown> }>,
    emitEvent: null as ((event: AgentHarnessEvent) => void) | null,
  };

  const adapter: AgentHarnessPort = {
    id,
    name,
    subtitle: `${name} subtitle`,
    icon: id,
    getCapabilities: () => ['chat', 'send_prompt'],
    async getRuntimeStatus() {
      state.statusCalls++;
      if (state.failStatus) throw new Error('status boom');
      return { ...state.runtime };
    },
    async listConversations() {
      if (state.failList) throw new Error('list boom');
      return state.conversations.map((c) => ({ ...c, tags: [...c.tags] }));
    },
    async getMessages(conversationId) {
      return (state.messages[conversationId] || []).map((m) => ({ ...m }));
    },
    async sendPrompt(input) {
      calls.push(`send:${input.prompt}`);
      if (opts.sendDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, opts.sendDelayMs));
      }
      if (state.failSendFor.has(input.prompt)) throw new Error(`fallo:${input.prompt}`);
      sent.push({
        prompt: input.prompt,
        conversationId: input.conversationId,
        clientMsgId: input.clientMsgId,
      });
    },
    async createConversation(input) {
      calls.push(`create:${input.prompt}|${input.title || ''}|${input.model || ''}|${input.agent || ''}`);
      const created: AgentConversation = {
        id: `new_${state.conversations.length + 1}`,
        harnessId: id,
        title: input.title || input.prompt.slice(0, 40),
        summary: '',
        runState: 'running',
        pinned: false,
        starred: false,
        archived: false,
        tags: [],
        updateTime: new Date().toISOString(),
      };
      state.conversations = [created, ...state.conversations];
      state.messages[created.id] = [];
      return created;
    },
    getFocusHints: () => opts.focusHints || { processes: [name], titles: [name] },
  };

  if (opts.withNativeAnnotations) {
    adapter.updateConversation = async (conversationId, annotations) => {
      calls.push(`update:${conversationId}:${JSON.stringify(annotations)}`);
      state.nativeAnnotations.push({ id: conversationId, patch: { ...annotations } });
      state.conversations = state.conversations.map((c) =>
        c.id === conversationId ? { ...c, ...annotations } : c
      );
    };
  }
  if (opts.withRequests) {
    adapter.listPendingRequests = async () =>
      state.pending.map((r) => ({ ...r, options: r.options.map((o) => ({ ...o })) }));
    adapter.respondRequest = async (request, answer) => {
      calls.push(`respond:${request.id}:${answer.kind}:${answer.value ?? ''}`);
      if (state.failRespond) throw new Error('respond boom');
      responses.push({ id: request.id, answer: { ...answer } });
      state.pending = state.pending.filter((r) => r.id !== request.id);
    };
  }
  if (opts.withModels !== false) {
    adapter.listModels = async () => state.models.map((m) => ({ ...m }));
    adapter.listAgents = async () => [...state.agents];
    adapter.setModel = async (model, conversationId) => {
      state.modelCalls.push({ model, conversationId });
      calls.push(`setModel:${model}:${conversationId || ''}`);
    };
    adapter.setAgent = async (agent, conversationId) => {
      state.agentCalls.push({ agent, conversationId });
      calls.push(`setAgent:${agent}:${conversationId || ''}`);
    };
    adapter.interrupt = async (conversationId) => {
      state.interruptCalls.push(conversationId);
      calls.push(`interrupt:${conversationId}`);
    };
  }
  if (opts.withEvents) {
    adapter.subscribeEvents = (listener) => {
      state.emitEvent = listener;
      return () => {
        state.emitEvent = null;
      };
    };
  }
  adapter.reloadConfig = () => {
    state.reloadCount++;
    calls.push('reload');
  };

  return { adapter, state, calls, sent, responses };
}

export function conv(
  id: string,
  harnessId: string,
  overrides: Partial<AgentConversation> = {}
): AgentConversation {
  return {
    id,
    harnessId,
    title: `Conv ${id}`,
    summary: '',
    runState: 'idle',
    pinned: false,
    starred: false,
    archived: false,
    tags: [],
    updateTime: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

export function msg(
  id: string,
  role: 'user' | 'assistant',
  text: string
): AgentMessage {
  return { id, role, text, createdAt: '2026-12-20T10:00:00.000Z' };
}

export function request(
  id: string,
  overrides: Partial<AgentPendingRequest> = {}
): AgentPendingRequest {
  return {
    id,
    harnessId: 'opencode',
    harnessName: 'OpenCode',
    conversationId: 's1',
    conversationTitle: 'Sesión',
    kind: 'permission',
    title: 'Solicitud',
    options: [],
    createdAt: 1,
    ...overrides,
  };
}

export function defaultSeed(): Record<string, HarnessSeed> {
  return {
    antigravity: {
      fields: [
        { key: 'enabled', label: 'Activado', type: 'boolean' },
        { key: 'remoteAddress', label: 'Servicio remoto', type: 'text' },
        { key: 'csrfToken', label: 'Token CSRF', type: 'password' },
        { key: 'brainDir', label: 'Carpeta', type: 'text' },
        { key: 'projectId', label: 'Project ID', type: 'text' },
        {
          key: 'model',
          label: 'Modelo',
          type: 'select',
          options: [
            { value: 'flash', label: 'Flash' },
            { value: 'pro', label: 'Pro' },
            { value: 'flash_lite', label: 'Lite' },
          ],
        },
        { key: 'processName', label: 'Proceso', type: 'text' },
        { key: 'pollIntervalMs', label: 'Frecuencia', type: 'number', min: 500, max: 60000 },
      ],
      values: {
        enabled: true,
        pollIntervalMs: 2500,
        remoteAddress: '',
        brainDir: 'C:\\fake\\brain',
        projectId: '',
        model: 'flash',
        processName: 'Antigravity',
      },
    },
    opencode: {
      fields: [
        { key: 'enabled', label: 'Activado', type: 'boolean' },
        {
          key: 'mode',
          label: 'Modo',
          type: 'select',
          options: [
            { value: 'auto', label: 'Auto' },
            { value: 'url', label: 'URL' },
            { value: 'serve', label: 'Serve' },
          ],
        },
        { key: 'url', label: 'URL', type: 'text' },
        { key: 'port', label: 'Puerto', type: 'number', min: 1, max: 65535 },
        { key: 'directory', label: 'Carpeta', type: 'text' },
        { key: 'model', label: 'Modelo', type: 'select' },
        { key: 'agent', label: 'Agente', type: 'select' },
        {
          key: 'delivery',
          label: 'Entrega',
          type: 'select',
          options: [
            { value: 'steer', label: 'Steer' },
            { value: 'queue', label: 'Queue' },
          ],
        },
        { key: 'autoStart', label: 'Auto', type: 'boolean' },
        { key: 'password', label: 'Contraseña', type: 'password' },
        { key: 'pollIntervalMs', label: 'Frecuencia', type: 'number', min: 500, max: 60000 },
      ],
      values: {
        enabled: true,
        pollIntervalMs: 2000,
        mode: 'auto',
        url: '',
        port: 4096,
        directory: '',
        model: '',
        agent: '',
        delivery: 'steer',
        autoStart: false,
      },
    },
  };
}
