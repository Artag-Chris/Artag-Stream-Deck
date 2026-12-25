import fs from 'fs';
import os from 'os';
import { spawn, type ChildProcess } from 'child_process';
import type {
  AgentConversation,
  AgentMessage,
  AgentModelOption,
  AgentPendingRequest,
  AgentRunState,
  AgentTaskOutcome,
} from '@artag/contracts';
import type {
  AgentConversationAnnotations,
  AgentFocusHints,
  AgentHarnessEvent,
  AgentHarnessPort,
  AgentRequestAnswer,
  AgentRuntimeStatus,
  CreateAgentConversationInput,
  SendAgentPromptInput,
} from '../../../../domain/ports/out/AgentHarnessPort.js';
import type { HarnessConfigPort } from '../../../../domain/ports/out/HarnessConfigPort.js';
import {
  discoverOpenCodeProcessPorts,
  readOpenCodeServiceJson,
  resolveOpenCodeDesktopExe,
  resolveOpenCodeExe,
  stopOpenCodeChild,
  type ServiceJsonCache,
} from './openCodeDiscovery.js';
import { isLoopbackUrl, isSafeLocalExecutablePath } from '../../../utils/urlSecurity.js';
import {
  mapOpenCodeForm,
  mapOpenCodePermission,
  mapOpenCodeQuestion,
  mapOpenCodeSession,
} from './openCodeMappers.js';
import { runOpenCodeSseLoop } from './openCodeSse.js';
import {
  MAX_MODELS_FALLBACK,
  MAX_MODEL_OPTIONS,
  basicAuth,
  dedupeStrings,
  normalizeOpenCodeMessage,
  normalizeOpenCodeOutcome,
  normalizeUrl,
  parseOpenCodeSseBlock,
  sleep,
  translateOpenCodeEvent,
  type ParsedSseEvent,
} from './openCodeUtils.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

export type OpenCodeDialect = 'cli' | 'rune';
export type OpenCodeHarnessEventType = string;

export interface LocalOpenCodeOptions {
  homeDir?: string;
  baseUrl?: string;
  password?: string;
  skipDiscovery?: boolean;
  skipProcessDiscovery?: boolean;
  spawnTimeoutMs?: number;
  requestTimeoutMs?: number;
  modelsCacheMs?: number;
  sseEnabled?: boolean;
  fetchImpl?: typeof fetch;
  forceDialect?: OpenCodeDialect;
}

export {
  normalizeOpenCodeMessage,
  normalizeOpenCodeOutcome,
  parseOpenCodeSseBlock,
  translateOpenCodeEvent,
  type ParsedSseEvent,
};

export class LocalOpenCodeAdapter implements AgentHarnessPort {
  readonly id = 'opencode';
  readonly name = 'OpenCode';
  readonly subtitle = 'Sesiones, permisos y modelos en vivo';
  readonly icon = 'opencode';

  private readonly config: HarnessConfigPort;
  private readonly options: LocalOpenCodeOptions;
  private readonly homeDir: string;
  private readonly fetchFn: typeof fetch;

  private baseUrl: string | null = null;
  private dialect: OpenCodeDialect | null = null;
  private activePassword = '';
  private serverDirectory = '';
  private lastConnectError = '';
  private connecting: Promise<boolean> | null = null;

  private generation = 0;
  private disposed = false;

  private serviceCache: ServiceJsonCache | null = null;
  private processPortsCache: { at: number; ports: number[] } | null = null;
  private serveChild: ChildProcess | null = null;
  private serveError = '';

  private modelsCache: { at: number; key: string; models: AgentModelOption[] } | null = null;
  private agentsCache: { at: number; key: string; agents: string[] } | null = null;

  private liveStatus = new Map<string, { state: AgentRunState; at: number }>();
  private liveOutcome = new Map<string, AgentTaskOutcome>();
  private formSessions = new Set<string>();

  private sseAbort: AbortController | null = null;
  private sseBaseUrl: string | null = null;
  private sseTask: Promise<void> | null = null;
  private readonly eventListeners = new Set<(event: AgentHarnessEvent) => void>();

  constructor(config: HarnessConfigPort, options: LocalOpenCodeOptions = {}) {
    this.config = config;
    this.options = options;
    this.homeDir = options.homeDir || os.homedir();
    this.fetchFn = options.fetchImpl || ((input, init) => fetch(input, init));
  }

  private cfgValue(key: string): unknown {
    try {
      return this.config.get('opencode').values[key];
    } catch {
      return undefined;
    }
  }

  private cfgString(key: string, fallback = ''): string {
    const v = this.cfgValue(key);
    return typeof v === 'string' ? v.trim() : fallback;
  }

  private cfgNumber(key: string, fallback: number): number {
    const v = this.cfgValue(key);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
    return fallback;
  }

  private cfgBool(key: string, fallback = false): boolean {
    const v = this.cfgValue(key);
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') return v === 'true' || v === '1';
    return fallback;
  }

  private isEnabled(): boolean {
    return this.cfgBool('enabled', true);
  }

  private port(): number {
    return Math.max(1, Math.min(65535, Math.round(this.cfgNumber('port', 4096))));
  }

  private delivery(): 'steer' | 'queue' {
    return this.cfgString('delivery', 'steer') === 'queue' ? 'queue' : 'steer';
  }

  private directory(): string {
    return this.cfgString('directory', '');
  }

  private readServiceJson(): { password: string; url: string } {
    const res = readOpenCodeServiceJson(this.homeDir, this.serviceCache);
    this.serviceCache = res.cache;
    return { password: res.password, url: res.url };
  }

  private resolvePassword(targetUrl?: string): string {
    if (this.options.password !== undefined) return this.options.password;
    let configured = '';
    try {
      configured = this.config.getSecret('opencode', 'password');
    } catch {
      configured = '';
    }
    if (configured) return configured;
    if (targetUrl && !isLoopbackUrl(targetUrl)) return '';
    return this.readServiceJson().password;
  }

  private async discoverProcessPorts(): Promise<number[]> {
    if (process.platform !== 'win32' || this.options.skipDiscovery || this.options.skipProcessDiscovery) {
      return [];
    }
    const now = Date.now();
    if (this.processPortsCache && now - this.processPortsCache.at < 5000) {
      return this.processPortsCache.ports;
    }
    const ports = await discoverOpenCodeProcessPorts();
    this.processPortsCache = { at: now, ports };
    return ports;
  }

  private async candidateUrls(): Promise<string[]> {
    if (this.options.skipDiscovery) {
      const fixed = normalizeUrl(this.options.baseUrl || this.cfgString('url'));
      return fixed ? [fixed] : [];
    }
    const mode = this.cfgString('mode', 'auto') || 'auto';
    const configuredUrl = normalizeUrl(this.cfgString('url'));
    const fixedBase = normalizeUrl(this.options.baseUrl || '');

    if (mode === 'url') {
      return dedupeStrings([fixedBase, configuredUrl]);
    }
    if (mode === 'serve') {
      const port = this.port();
      await this.ensureServe(port);
      return [`http://127.0.0.1:${port}`];
    }

    const list: string[] = [];
    if (fixedBase) list.push(fixedBase);
    if (configuredUrl) list.push(configuredUrl);
    const service = this.readServiceJson();
    if (service.url) list.push(service.url);
    const ports = await this.discoverProcessPorts();
    for (const p of ports) list.push(`http://127.0.0.1:${p}`);
    list.push(`http://127.0.0.1:${this.port()}`);
    return dedupeStrings(list);
  }

  private async rawFetch(
    url: string,
    init: RequestInit & { timeoutMs?: number } = {}
  ): Promise<Response> {
    const { timeoutMs, ...rest } = init;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? this.options.requestTimeoutMs ?? 8000);
    (timer as { unref?: () => void }).unref?.();
    try {
      return await this.fetchFn(url, { ...rest, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async api<T>(pathname: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
    if (!this.baseUrl) throw new Error('OpenCode no está conectado');
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...((init.headers as Record<string, string>) || {}),
    };
    if (this.activePassword) headers.Authorization = basicAuth(this.activePassword);
    let res: Response;
    try {
      res = await this.rawFetch(`${this.baseUrl}${pathname}`, { ...init, headers, timeoutMs });
    } catch (err) {
      this.invalidateConnection();
      throw new Error(
        `OpenCode sin respuesta (${err instanceof Error ? err.message : 'error de red'})`
      );
    }
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        this.invalidateConnection();
        throw new Error('OpenCode rechazó la autenticación (revisa la contraseña local)');
      }
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 140);
      throw new Error(`OpenCode HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`);
    }
    if (!text.trim()) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error('OpenCode devolvió una respuesta no JSON');
    }
  }

  private invalidateConnection(): void {
    this.baseUrl = null;
    this.dialect = null;
    this.sseAbort?.abort();
    this.sseAbort = null;
    this.sseBaseUrl = null;
    this.liveStatus.clear();
  }

  private async tryConnect(url: string): Promise<{ ok: boolean; error: string }> {
    const password = this.resolvePassword(url);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (password) headers.Authorization = basicAuth(password);
    let res: Response;
    try {
      res = await this.rawFetch(`${url}/api/location`, { headers, timeoutMs: 2500 });
    } catch {
      return { ok: false, error: `Sin respuesta en ${url}` };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: `OpenCode en ${url} requiere contraseña válida` };
    }
    if (!res.ok) {
      return { ok: false, error: `OpenCode en ${url} respondió HTTP ${res.status}` };
    }
    let location: Raw = {};
    try {
      location = (await res.json()) as Raw;
    } catch {
      location = {};
    }

    let dialect: OpenCodeDialect;
    if (this.options.forceDialect) {
      dialect = this.options.forceDialect;
    } else {
      try {
        const probe = await this.rawFetch(`${url}/api/question/request`, {
          headers,
          timeoutMs: 2500,
        });
        dialect = probe.status === 404 ? 'rune' : probe.ok ? 'cli' : 'rune';
      } catch {
        return { ok: false, error: `No se pudo detectar el dialecto de OpenCode en ${url}` };
      }
    }

    this.baseUrl = url;
    this.dialect = dialect;
    this.activePassword = password;
    this.serverDirectory = typeof location.directory === 'string' ? location.directory : '';
    this.lastConnectError = '';
    this.startEventStream(url);
    return { ok: true, error: '' };
  }

  private async connect(force = false): Promise<boolean> {
    if (this.disposed) return false;
    if (!force && this.baseUrl && this.dialect) return true;
    if (this.connecting) return this.connecting;

    const gen = this.generation;
    this.connecting = (async () => {
      const candidates = await this.candidateUrls();
      const errors: string[] = [];
      for (const url of candidates) {
        if (this.disposed || gen !== this.generation) return false;
        const attempt = await this.tryConnect(url);
        if (attempt.ok) return true;
        errors.push(attempt.error);
      }

      const mode = this.cfgString('mode', 'auto') || 'auto';
      if (mode === 'auto' && this.cfgBool('autoStart', false) && !this.options.skipDiscovery) {
        const port = this.port();
        const started = await this.ensureServe(port);
        if (started) {
          const attempt = await this.tryConnect(`http://127.0.0.1:${port}`);
          if (attempt.ok) return true;
          errors.push(attempt.error);
        } else if (this.serveError) {
          errors.push(this.serveError);
        }
      }

      this.lastConnectError = errors[0] || 'OpenCode no detectado en este PC';
      return false;
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async ensureServe(port: number): Promise<boolean> {
    if (this.options.skipDiscovery) return false;
    const url = `http://127.0.0.1:${port}`;
    if (await this.quickHealthy(url)) return true;

    if (this.serveChild && !this.serveChild.killed) {
      if (await this.waitHealthy(url, 4000)) return true;
      this.stopServeChild();
    }

    const exe = resolveOpenCodeExe(this.homeDir);
    if (!exe) {
      this.serveError = 'No se encontró el ejecutable opencode para iniciar el servidor';
      return false;
    }
    const configuredDir = this.directory();
    if (configuredDir && !fs.existsSync(configuredDir)) {
      this.serveError = `La carpeta de trabajo configurada no existe: ${configuredDir}`;
      return false;
    }
    try {
      const cwd = configuredDir || this.serverDirectory || this.homeDir;
      const child = spawn(exe, ['serve', '--port', String(port), '--hostname', '127.0.0.1'], {
        cwd: fs.existsSync(cwd) ? cwd : this.homeDir,
        windowsHide: true,
        stdio: 'ignore',
      });
      this.serveChild = child;
      child.on('exit', () => {
        if (this.serveChild === child) this.serveChild = null;
      });
      child.on('error', (err) => {
        this.serveError = err.message;
      });
      const ok = await this.waitHealthy(url, this.options.spawnTimeoutMs ?? 9000);
      if (!ok) {
        this.serveError = 'No se pudo iniciar opencode serve a tiempo';
        this.stopServeChild();
        return false;
      }
      this.serveError = '';
      return true;
    } catch (err) {
      this.serveError = err instanceof Error ? err.message : String(err);
      this.stopServeChild();
      return false;
    }
  }

  private stopServeChild(): void {
    const child = this.serveChild;
    this.serveChild = null;
    stopOpenCodeChild(child);
  }

  private async quickHealthy(url: string): Promise<boolean> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const password = this.resolvePassword(url);
    if (password) headers.Authorization = basicAuth(password);
    try {
      const res = await this.rawFetch(`${url}/api/location`, { headers, timeoutMs: 1000 });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async waitHealthy(url: string, timeoutMs: number): Promise<boolean> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (this.disposed) return false;
      if (await this.quickHealthy(url)) return true;
      await sleep(350);
    }
    return false;
  }

  subscribeEvents(listener: (event: AgentHarnessEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private emitEvent(ev: AgentHarnessEvent): void {
    for (const listener of Array.from(this.eventListeners)) {
      try {
        listener(ev);
      } catch {
        // ignore listener errors
      }
    }
  }

  private startEventStream(baseUrl: string): void {
    if (this.options.sseEnabled === false || this.disposed) return;
    if (this.sseBaseUrl === baseUrl && this.sseAbort && !this.sseAbort.signal.aborted) return;
    this.sseAbort?.abort();
    const controller = new AbortController();
    this.sseAbort = controller;
    this.sseBaseUrl = baseUrl;
    const gen = this.generation;
    this.liveStatus.clear();

    this.sseTask = runOpenCodeSseLoop({
      baseUrl,
      password: this.activePassword,
      fetchFn: this.fetchFn,
      signal: controller.signal,
      isActive: () => !this.disposed && gen === this.generation,
      onEvent: (rawEvent) => this.handleSseEvent(rawEvent),
    }).catch(() => {});
  }

  private handleSseEvent(rawEvent: Raw): void {
    const translated = translateOpenCodeEvent(rawEvent);
    if (!translated) return;
    const { type, sessionId, outcome, formSessionId } = translated;
    const now = Date.now();

    if (type === 'session.status') {
      const data = (rawEvent.data && typeof rawEvent.data === 'object' ? rawEvent.data : rawEvent.properties) as Raw | undefined;
      const statusType = String(data?.status?.type || '');
      if (sessionId) {
        const running = statusType === 'busy' || statusType === 'retry';
        this.liveStatus.set(sessionId, { state: running ? 'running' : 'idle', at: now });
      }
    } else if (type === 'session.execution.started') {
      if (sessionId) this.liveStatus.set(sessionId, { state: 'running', at: now });
    } else if (
      type === 'session.execution.succeeded' ||
      type === 'session.execution.failed' ||
      type === 'session.execution.interrupted' ||
      type === 'session.idle'
    ) {
      if (sessionId) {
        this.liveStatus.set(sessionId, { state: 'idle', at: now });
        if (outcome) this.liveOutcome.set(sessionId, outcome);
      }
    } else if (
      (type === 'form.created' || type === 'form.replied' || type === 'form.cancelled') &&
      formSessionId
    ) {
      this.formSessions.add(formSessionId);
    }

    if (sessionId && outcome) this.liveOutcome.set(sessionId, outcome);
    this.emitEvent({ type, sessionId, outcome });
  }

  getCapabilities(): string[] {
    return [
      'chat',
      'send_prompt',
      'create_session',
      'focus',
      'pending_requests',
      'permissions',
      'questions',
      'models',
      'agents',
      'interrupt',
      'sse_events',
      'local_annotations',
    ];
  }

  getFocusHints(): AgentFocusHints {
    return {
      processes: ['OpenCode', 'opencode-desktop', 'opencode-cli'],
      titles: ['OpenCode'],
    };
  }

  async launch(): Promise<{ ok: boolean; message: string }> {
    const desktopExe = resolveOpenCodeDesktopExe();
    if (desktopExe) {
      try {
        const safeExe = isSafeLocalExecutablePath(desktopExe);
        if (!safeExe) {
          return { ok: false, message: 'Ruta de ejecutable de OpenCode no válida' };
        }
        const child =
          process.platform === 'win32'
            ? spawn('explorer.exe', [safeExe], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
              })
            : spawn(safeExe, [], {
                detached: true,
                stdio: 'ignore',
                windowsHide: false,
              });
        child.unref();
        await sleep(2500);
        await this.connect(true);
        return { ok: true, message: 'OpenCode Desktop iniciado' };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'No se pudo abrir OpenCode Desktop',
        };
      }
    }

    const started = await this.ensureServe(this.port());
    if (started) {
      await this.connect(true);
      return { ok: true, message: `OpenCode iniciado en puerto ${this.port()}` };
    }
    return {
      ok: false,
      message: this.serveError || 'No se encontró OpenCode para iniciar en este PC',
    };
  }

  async getRuntimeStatus(): Promise<AgentRuntimeStatus> {
    if (!this.isEnabled()) {
      return { available: false, mode: 'disabled', detail: 'Desactivado en configuración' };
    }
    const ok = await this.connect();
    if (!ok) {
      return {
        available: false,
        mode: 'offline',
        detail: this.lastConnectError || 'OpenCode no detectado en este PC',
      };
    }
    const label = this.dialect === 'cli' ? 'openCode CLI' : 'OpenCode Desktop';
    return {
      available: true,
      mode: this.dialect === 'cli' ? 'cli' : 'desktop',
      detail: `${label} (${this.baseUrl})`,
    };
  }

  reloadConfig(): void {
    this.generation += 1;
    this.sseAbort?.abort();
    this.sseAbort = null;
    this.sseBaseUrl = null;
    this.sseTask = null;
    this.stopServeChild();
    this.baseUrl = null;
    this.dialect = null;
    this.activePassword = '';
    this.lastConnectError = '';
    this.connecting = null;
    this.modelsCache = null;
    this.agentsCache = null;
    this.serviceCache = null;
    this.processPortsCache = null;
    this.formSessions.clear();
    this.liveStatus.clear();
    this.liveOutcome.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.reloadConfig();
    this.eventListeners.clear();
  }

  async listConversations(pageSize = 30): Promise<AgentConversation[]> {
    if (!(await this.connect())) {
      throw new Error(this.lastConnectError || 'OpenCode no conectado');
    }
    const limit = Math.max(1, Math.min(100, pageSize));
    const res = await this.api<{ data?: Raw[] }>(`/api/session?limit=${limit}&order=desc`);
    const rawList = Array.isArray(res?.data) ? res.data.filter((x) => x && x.id) : [];

    let activeIds = new Set<string>();
    let activeLookupOk = false;
    try {
      const active = await this.api<{ data?: Record<string, Raw> }>('/api/session/active');
      activeIds = new Set<string>();
      if (active?.data && typeof active.data === 'object') {
        for (const [id, value] of Object.entries(active.data)) {
          if (value && value.type === 'running') activeIds.add(id);
        }
      }
      activeLookupOk = true;
    } catch {
      activeLookupOk = false;
    }

    return rawList
      .slice(0, limit)
      .map((raw) => mapOpenCodeSession(raw, activeIds, activeLookupOk, this.liveStatus, this.liveOutcome));
  }

  async getMessages(conversationId: string, limit = 25): Promise<AgentMessage[]> {
    if (!conversationId) return [];
    if (!(await this.connect())) return [];
    const lim = Math.max(1, Math.min(100, limit));
    const res = await this.api<{ data?: Raw[] } | Raw[]>(
      `/api/session/${encodeURIComponent(conversationId)}/message?limit=${lim}&order=desc`
    );
    const rawList: Raw[] = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
    const messages: AgentMessage[] = [];
    for (const raw of rawList) {
      const normalized = normalizeOpenCodeMessage(raw);
      if (normalized) messages.push(normalized);
    }
    return messages.reverse().slice(-lim);
  }

  async getConversationMessages(conversationId: string, limit = 25): Promise<AgentMessage[]> {
    return this.getMessages(conversationId, limit);
  }

  private optionKey(providerID: string | undefined, modelId: string): string {
    return `${providerID || 'opencode'}::${modelId}`;
  }

  private modelsCacheKey(): string {
    return `${this.baseUrl || ''}|${this.dialect || ''}`;
  }

  async listModels(): Promise<AgentModelOption[]> {
    if (!(await this.connect())) return [];
    const key = this.modelsCacheKey();
    const now = Date.now();
    const ttl = this.options.modelsCacheMs ?? 30_000;
    if (this.modelsCache && this.modelsCache.key === key && now - this.modelsCache.at < ttl) {
      return this.modelsCache.models.map((m) => ({ ...m }));
    }

    let models: AgentModelOption[] = [];

    if (this.dialect === 'cli') {
      try {
        const providers = await this.api<{ providers?: Raw[] }>('/config/providers');
        const list = Array.isArray(providers?.providers) ? providers.providers : [];
        for (const provider of list) {
          const providerID = String(provider.id || '');
          const providerName = String(provider.name || providerID || 'Proveedor');
          const providerModels = provider.models;
          const entries: Raw[] = Array.isArray(providerModels)
            ? providerModels
            : providerModels && typeof providerModels === 'object'
              ? Object.entries(providerModels).map(([modelKey, m]) => ({
                  ...(m && typeof m === 'object' ? (m as Raw) : {}),
                  id: (m as Raw)?.id || modelKey,
                }))
              : [];
          for (const m of entries) {
            const modelId = String(m.modelID || m.id || '');
            if (!modelId) continue;
            const label = String(m.name || modelId);
            models.push({
              id: this.optionKey(providerID, modelId),
              label: `${label} (${providerName})`,
              providerID,
              modelId,
            });
          }
        }
      } catch {
        models = [];
      }
    }

    if (models.length === 0) {
      try {
        const res = await this.api<{ data?: Raw[] }>('/api/model');
        const rawModels = Array.isArray(res?.data) ? res.data : [];
        const seen = new Set<string>();
        for (const m of rawModels) {
          if (!m || m.enabled === false || m.status === 'deprecated') continue;
          const modelId = String(m.modelID || m.id || '');
          if (!modelId) continue;
          const providerID = typeof m.providerID === 'string' ? m.providerID : undefined;
          const unique = this.optionKey(providerID, modelId);
          if (seen.has(unique)) continue;
          seen.add(unique);
          const label = String(m.name || modelId);
          models.push({
            id: unique,
            label: providerID ? `${label} (${providerID})` : label,
            providerID,
            modelId,
          });
        }
      } catch {
        models = [];
      }
    }

    if (models.length > MAX_MODEL_OPTIONS) {
      const selected = this.cfgString('model');
      const preferred = models.find((m) => m.id === selected);
      const sorted = [...models].sort((a, b) => a.label.localeCompare(b.label));
      const trimmed = sorted.slice(0, MAX_MODELS_FALLBACK);
      if (preferred && !trimmed.some((m) => m.id === preferred.id)) {
        trimmed.unshift(preferred);
        trimmed.pop();
      }
      models = trimmed;
    }

    this.modelsCache = { at: now, key, models };
    return models.map((m) => ({ ...m }));
  }

  async listAgents(): Promise<string[]> {
    if (!(await this.connect())) return [];
    const key = this.modelsCacheKey();
    const now = Date.now();
    const ttl = this.options.modelsCacheMs ?? 60_000;
    if (this.agentsCache && this.agentsCache.key === key && now - this.agentsCache.at < ttl) {
      return [...this.agentsCache.agents];
    }
    const res = await this.api<{ data?: Raw[] } | Raw[]>('/api/agent');
    const rawList: Raw[] = Array.isArray(res)
      ? res
      : Array.isArray((res as { data?: Raw[] })?.data)
        ? (res as { data: Raw[] }).data
        : [];
    const agents: string[] = [];
    for (const a of rawList) {
      if (!a || a.hidden === true) continue;
      const id = typeof a.id === 'string' ? a.id : typeof a.name === 'string' ? a.name : '';
      if (id && !agents.includes(id)) agents.push(id);
    }
    this.agentsCache = { at: now, key, agents };
    return [...agents];
  }

  private async resolveModelRef(selection?: string): Promise<{ id: string; providerID: string } | null> {
    const rawSelection = (selection || '').trim();
    if (!rawSelection) return null;
    if (rawSelection.includes('::')) {
      const [providerID, ...rest] = rawSelection.split('::');
      const modelId = rest.join('::');
      if (providerID && modelId) return { id: modelId, providerID };
    }
    const catalog = await this.listModels();
    const found =
      catalog.find((m) => m.id === rawSelection) ||
      catalog.find((m) => m.modelId === rawSelection);
    if (found && found.modelId && found.providerID) {
      return { id: found.modelId, providerID: found.providerID };
    }
    return null;
  }

  async setModel(model: string, conversationId?: string): Promise<void> {
    if (!(await this.connect())) throw new Error('OpenCode no conectado');
    const ref = await this.resolveModelRef(model);
    if (!ref) throw new Error('Modelo no encontrado en OpenCode');
    if (!conversationId) return;
    await this.api(`/api/session/${encodeURIComponent(conversationId)}/model`, {
      method: 'POST',
      body: JSON.stringify({ model: { id: ref.id, providerID: ref.providerID } }),
    });
  }

  async setAgent(agent: string, conversationId?: string): Promise<void> {
    if (!(await this.connect())) throw new Error('OpenCode no conectado');
    const clean = (agent || '').trim();
    if (!clean || !conversationId) return;
    await this.api(`/api/session/${encodeURIComponent(conversationId)}/agent`, {
      method: 'POST',
      body: JSON.stringify({ agent: clean }),
    });
  }

  private markLocalRunning(sessionId: string, outcome?: AgentTaskOutcome): void {
    this.liveStatus.set(sessionId, { state: outcome ? 'idle' : 'running', at: Date.now() });
    if (outcome) this.liveOutcome.set(sessionId, outcome);
  }

  private async deliverPrompt(sessionId: string, prompt: string, clientMsgId?: string): Promise<void> {
    const delivery = this.delivery();
    const body: Raw =
      this.dialect === 'cli'
        ? { prompt: { text: prompt }, delivery }
        : { text: prompt, delivery, prompt: { text: prompt } };
    const cleanMsgId = (clientMsgId || '').trim();
    if (cleanMsgId && /^msg_/.test(cleanMsgId)) body.id = cleanMsgId;

    await this.api(`/api/session/${encodeURIComponent(sessionId)}/prompt`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    this.markLocalRunning(sessionId);
  }

  private async createSessionOnly(
    input: CreateAgentConversationInput
  ): Promise<{ id: string; conversation: AgentConversation }> {
    if (!(await this.connect())) {
      throw new Error(this.lastConnectError || 'OpenCode no conectado');
    }
    const modelSelection = input.model?.trim() || this.cfgString('model');
    const modelRef = await this.resolveModelRef(modelSelection);
    const agent = input.agent?.trim() || this.cfgString('agent');

    const body: Raw = {};
    if (agent) body.agent = agent;
    if (modelRef) body.model = { id: modelRef.id, providerID: modelRef.providerID };
    if (this.dialect === 'rune') {
      const title =
        input.title?.trim() ||
        (input.prompt ? input.prompt.replace(/\s+/g, ' ').trim().slice(0, 60) : '');
      if (title) body.title = title;
    }
    const directory = this.directory();
    if (directory) body.location = { directory };

    const res = await this.api<{ data?: Raw }>('/api/session', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const raw = (res?.data ?? res) as Raw;
    if (!raw || !raw.id) throw new Error('OpenCode no devolvió la sesión creada');
    const now = Date.now();
    const merged: Raw = {
      ...raw,
      title:
        raw.title ||
        input.title?.trim() ||
        (input.prompt ? input.prompt.replace(/\s+/g, ' ').trim().slice(0, 60) : 'Nueva conversación'),
      agent: raw.agent || agent,
      model: raw.model || (modelRef ? { id: modelRef.id, providerID: modelRef.providerID } : undefined),
      time: raw.time || { created: now, updated: now },
    };
    const conversation = mapOpenCodeSession(merged, new Set(), true, this.liveStatus, this.liveOutcome);
    return { id: String(raw.id), conversation };
  }

  async createConversation(input: CreateAgentConversationInput): Promise<AgentConversation> {
    const { id, conversation } = await this.createSessionOnly(input);
    if (input.prompt && input.prompt.trim()) {
      await this.deliverPrompt(id, input.prompt.trim());
    }
    return conversation;
  }

  async sendPrompt(input: SendAgentPromptInput): Promise<void> {
    const prompt = (input.prompt || '').trim();
    if (!prompt) throw new Error('Prompt vacío');
    if (!(await this.connect())) {
      throw new Error(this.lastConnectError || 'OpenCode no conectado');
    }
    let conversationId = (input.conversationId || '').trim();
    if (!conversationId) {
      const created = await this.createSessionOnly({ prompt });
      conversationId = created.id;
    }
    await this.deliverPrompt(conversationId, prompt, input.clientMsgId);
  }

  async sendPromptToActiveWindow(prompt: string): Promise<void> {
    await this.sendPrompt({ prompt });
  }

  async interrupt(conversationId: string): Promise<void> {
    if (!(await this.connect())) throw new Error('OpenCode no conectado');
    await this.api(`/api/session/${encodeURIComponent(conversationId)}/interrupt`, {
      method: 'POST',
    });
    this.markLocalRunning(conversationId, 'interrupted');
  }

  async updateConversation(
    conversationId: string,
    annotations: AgentConversationAnnotations
  ): Promise<void> {
    if (this.dialect !== 'rune' || typeof annotations.archived !== 'boolean') return;
    if (!(await this.connect())) throw new Error('OpenCode no conectado');
    await this.api(`/api/session/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: annotations.archived }),
    });
  }

  async listPendingRequests(conversations: AgentConversation[]): Promise<AgentPendingRequest[]> {
    if (!(await this.connect())) return [];
    const requests: AgentPendingRequest[] = [];
    const seen = new Set<string>();
    const push = (item: AgentPendingRequest | null) => {
      if (!item || !item.id || seen.has(item.id)) return;
      seen.add(item.id);
      requests.push(item);
    };

    try {
      const perms = await this.api<{ data?: Raw[] }>('/api/permission/request');
      for (const raw of Array.isArray(perms?.data) ? perms.data : []) {
        if (raw && raw.id) push(mapOpenCodePermission(raw, conversations));
      }
    } catch {
      // retry on next poll
    }

    if (this.dialect === 'cli') {
      try {
        const qs = await this.api<{ data?: Raw[] }>('/api/question/request');
        for (const raw of Array.isArray(qs?.data) ? qs.data : []) {
          if (raw && raw.id) push(mapOpenCodeQuestion(raw, conversations));
        }
      } catch {
        // ignore
      }
    } else if (this.dialect === 'rune') {
      const candidateIds: string[] = [];
      for (const conv of conversations) {
        if (conv.runState === 'running' || this.formSessions.has(conv.id)) {
          candidateIds.push(conv.id);
        }
      }
      const ids = dedupeStrings(candidateIds).slice(0, 6);
      const found = new Set<string>();
      for (const sessionId of ids) {
        try {
          const res = await this.api<{ data?: Raw[] }>(
            `/api/session/${encodeURIComponent(sessionId)}/form`
          );
          const forms = Array.isArray(res?.data) ? res.data : [];
          if (forms.length > 0) found.add(sessionId);
          for (const raw of forms) {
            if (raw && raw.id) push(mapOpenCodeForm(raw, conversations));
          }
        } catch {
          // ignore busy or deleted session
        }
      }
      for (const sid of ids) {
        if (found.has(sid)) this.formSessions.add(sid);
        else this.formSessions.delete(sid);
      }
    }

    return requests;
  }

  async respondRequest(request: AgentPendingRequest, answer: AgentRequestAnswer): Promise<void> {
    if (!(await this.connect())) throw new Error('OpenCode no conectado');
    const id = request.id || '';

    if (id.startsWith('oc_perm_')) {
      const requestId = id.slice('oc_perm_'.length);
      const rawValue = (answer.value || '').trim();
      const reply =
        rawValue === 'once' || rawValue === 'always' || rawValue === 'reject'
          ? rawValue
          : answer.kind === 'always'
            ? 'always'
            : answer.kind === 'reject' || answer.kind === 'deny'
              ? 'reject'
              : 'once';
      const body = this.dialect === 'cli' ? { reply } : { decision: reply };
      await this.api(
        `/api/session/${encodeURIComponent(request.conversationId)}/permission/${encodeURIComponent(requestId)}/reply`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      return;
    }

    if (id.startsWith('oc_q_')) {
      const requestId = id.slice('oc_q_'.length);
      const fieldKey = answer.fieldKey || 'q:0';
      const match = /^q:(\d+)$/.exec(fieldKey);
      const index = match ? Number(match[1]) : 0;
      const value = answer.value ?? '';
      let maxIndex = index;
      for (const opt of request.options || []) {
        const m = opt.fieldKey ? /^q:(\d+)$/.exec(opt.fieldKey) : null;
        if (m) maxIndex = Math.max(maxIndex, Number(m[1]));
      }
      const answers: string[][] = Array.from({ length: maxIndex + 1 }, () => []);
      answers[index] = value ? [String(value)] : [];
      await this.api(
        `/api/session/${encodeURIComponent(request.conversationId)}/question/${encodeURIComponent(requestId)}/reply`,
        { method: 'POST', body: JSON.stringify({ answers }) }
      );
      return;
    }

    if (id.startsWith('oc_form_')) {
      const formId = id.slice('oc_form_'.length);
      const fieldKey = answer.fieldKey || '';
      const value = answer.value ?? '';
      let parsed: unknown = String(value);
      try {
        const formsRes = await this.api<{ data?: Raw[] }>(
          `/api/session/${encodeURIComponent(request.conversationId)}/form`
        );
        const forms = Array.isArray(formsRes?.data) ? formsRes.data : [];
        const form = forms.find((f) => String(f?.id || '') === formId);
        const field = Array.isArray(form?.fields)
          ? (form!.fields as Raw[]).find((f) => String(f?.key || '') === fieldKey)
          : undefined;
        if (field) {
          if (field.type === 'boolean') parsed = value === 'true' || value === '1';
          else if (field.type === 'number' || field.type === 'integer') parsed = Number(value);
          else if (field.type === 'multiselect') parsed = [String(value)];
          else parsed = String(value);
        }
      } catch {
        // send as string if form metadata unavailable
      }
      await this.api(
        `/api/session/${encodeURIComponent(request.conversationId)}/form/${encodeURIComponent(formId)}/reply`,
        { method: 'POST', body: JSON.stringify({ answer: { [fieldKey]: parsed } }) }
      );
      return;
    }

    throw new Error('Solicitud de OpenCode no reconocida');
  }
}
