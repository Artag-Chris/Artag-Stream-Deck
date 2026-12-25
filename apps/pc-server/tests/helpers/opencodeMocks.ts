import type { AgentHarnessConfigValue } from '@artag/contracts';
import { LocalOpenCodeAdapter, type LocalOpenCodeOptions } from '../../src/infrastructure/adapters/out/opencode/LocalOpenCodeAdapter.js';
import type { HarnessConfigPort } from '../../src/domain/ports/out/HarnessConfigPort.js';

export interface MockOpenCodeState {
  sessions: any[];
  active: Record<string, any>;
  messages: Record<string, any[]>;
  models: any[];
  agents: any[];
  permissions: any[];
  questions: any[];
  forms: Record<string, any[]>;
  location: Record<string, unknown>;
}

export function createOpenCodeFetchMock() {
  const calls: Array<{ method: string; path: string; body: unknown; auth?: string }> = [];
  const state: MockOpenCodeState = {
    sessions: [
      {
        id: 's1',
        title: 'Refactor',
        time: { created: 1700000000000, updated: 1700000001000 },
        agent: 'build',
        model: { id: 'gpt-5' },
        metadata: { tags: ['backend', ''] },
      },
      { id: 's2', title: '', time: { created: 1700000002000 } },
    ],
    active: { s1: { type: 'running' }, s2: { type: 'idle' } },
    messages: {
      s1: [
        { id: 'mu', type: 'user', text: 'Hola', time: { created: 1700000000000 } },
        {
          id: 'ma',
          type: 'assistant',
          content: [{ type: 'text', text: 'Respuesta' }],
          time: { created: 1700000001000 },
        },
        { id: 'mt', type: 'tool', text: 'x' },
      ],
    },
    models: [
      { id: 'gpt-5', modelID: 'gpt-5', name: 'GPT-5', providerID: 'openai', enabled: true },
      { id: 'claude-4', modelID: 'claude-4', name: 'Claude 4', providerID: 'anthropic' },
      { id: 'old', modelID: 'old', name: 'Old', providerID: 'openai', status: 'deprecated' },
      { id: 'off', modelID: 'off', name: 'Off', providerID: 'openai', enabled: false },
    ],
    agents: [{ id: 'build' }, { id: 'plan' }, { id: 'hidden', hidden: true }],
    permissions: [
      {
        id: 'p1',
        sessionID: 's1',
        action: 'bash',
        message: '¿Ejecutar tests?',
        metadata: { command: 'npm test' },
        resources: ['src/**'],
      },
    ],
    questions: [
      {
        id: 'q1',
        sessionID: 's1',
        questions: [
          {
            header: 'Color',
            question: '¿Cuál?',
            options: ['Rojo', { label: 'Azul', value: 'blue' }],
          },
        ],
      },
    ],
    forms: {
      s1: [
        {
          id: 'f1',
          sessionID: 's1',
          title: 'Config',
          fields: [
            { key: 'confirm', type: 'boolean', title: '¿Confirmar?' },
            {
              key: 'env',
              type: 'select',
              title: 'Entorno',
              options: [
                { label: 'Dev', value: 'dev' },
                { label: 'Prod', value: 'prod' },
              ],
            },
          ],
        },
      ],
    },
    location: { directory: 'C:\\proj' },
  };

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method || 'GET').toUpperCase();
    const headers = (init?.headers || {}) as Record<string, string>;
    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ method, path: url.pathname + url.search, body, auth: headers.Authorization });
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    const p = url.pathname;
    if (p === '/api/location') return json(state.location);
    if (p === '/api/session' && method === 'GET') return json({ data: state.sessions });
    if (p === '/api/session' && method === 'POST') {
      const payload = (body || {}) as Record<string, any>;
      const created = {
        id: 's_new',
        title: payload.title,
        agent: payload.agent,
        model: payload.model,
        time: { created: 1700000003000, updated: 1700000003000 },
      };
      state.sessions = [created, ...state.sessions];
      return json({ data: created });
    }
    if (p === '/api/session/active') return json({ data: state.active });

    let m: RegExpMatchArray | null;
    if ((m = /^\/api\/session\/([^/]+)\/message$/.exec(p))) {
      const list = state.messages[decodeURIComponent(m[1])] || [];
      const order = url.searchParams.get('order');
      const limit = Number(url.searchParams.get('limit') || list.length);
      const ordered = order === 'desc' ? list.slice().reverse() : list.slice();
      return json({ data: ordered.slice(0, Number.isFinite(limit) && limit > 0 ? limit : ordered.length) });
    }
    if (/^\/api\/session\/[^/]+\/(prompt|interrupt|model|agent)$/.test(p) && method === 'POST') {
      return json({ ok: true });
    }
    if ((m = /^\/api\/session\/([^/]+)\/form$/.exec(p)) && method === 'GET') {
      return json({ data: state.forms[decodeURIComponent(m[1])] || [] });
    }
    if (
      /^\/api\/session\/[^/]+\/(form\/[^/]+\/reply|permission\/[^/]+\/reply|question\/[^/]+\/reply)$/.test(
        p
      ) &&
      method === 'POST'
    ) {
      return json({ ok: true });
    }
    if (/^\/api\/session\/[^/]+$/.test(p) && method === 'PATCH') return json({ ok: true });
    if (p === '/api/model') return json({ data: state.models });
    if (p === '/api/agent') return json({ data: state.agents });
    if (p === '/api/permission/request') return json({ data: state.permissions });
    if (p === '/api/question/request') return json({ data: state.questions });
    if (p === '/api/config/providers' || p === '/config/providers') {
      return json({
        providers: [
          {
            id: 'openai',
            name: 'OpenAI',
            models: { 'gpt-5': { id: 'gpt-5', name: 'GPT-5' } },
          },
        ],
      });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  return { fetchImpl, calls, state };
}

export function createOpenCodeConfig(
  values: Record<string, AgentHarnessConfigValue> = {},
  secrets: Record<string, string> = {}
) {
  const port: HarnessConfigPort = {
    get(harnessId) {
      return {
        harnessId,
        values: { ...values },
        secretsSet: { password: Boolean(secrets.password) },
      };
    },
    update() {
      return { snapshot: port.get('opencode'), changed: false };
    },
    getSecret(_harnessId, key) {
      return secrets[key] || '';
    },
    getFields() {
      return [];
    },
  };
  return { port, values, secrets };
}

export function makeOpenCode(options: {
  values?: Record<string, AgentHarnessConfigValue>;
  secrets?: Record<string, string>;
  adapter?: LocalOpenCodeOptions;
} = {}) {
  const fetchMock = createOpenCodeFetchMock();
  const cfg = createOpenCodeConfig(
    {
      enabled: true,
      mode: 'url',
      url: 'http://127.0.0.1:9999',
      port: 4096,
      directory: '',
      model: '',
      agent: '',
      delivery: 'steer',
      autoStart: false,
      ...(options.values || {}),
    },
    options.secrets || {}
  );
  const adapter = new LocalOpenCodeAdapter(cfg.port, {
    baseUrl: 'http://127.0.0.1:9999',
    skipDiscovery: true,
    forceDialect: 'rune',
    password: '',
    sseEnabled: false,
    modelsCacheMs: 0,
    fetchImpl: fetchMock.fetchImpl,
    ...(options.adapter || {}),
  });
  return { adapter, fetchMock, cfg };
}
