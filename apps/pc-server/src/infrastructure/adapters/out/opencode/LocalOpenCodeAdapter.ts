import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn, type ChildProcess } from 'child_process';
import type {
  AgentConversation,
  AgentMessage,
  AgentModelOption,
  AgentPendingRequest,
  AgentRequestOption,
  AgentRunState,
  AgentTaskOutcome,
} from '@artag/contracts';
import type {
  AgentConversationAnnotations,
  AgentHarnessEvent,
  AgentHarnessPort,
  AgentRequestAnswer,
  AgentRuntimeStatus,
  AgentFocusHints,
  CreateAgentConversationInput,
  SendAgentPromptInput,
} from '../../../../domain/ports/out/AgentHarnessPort.js';
import type { HarnessConfigPort } from '../../../../domain/ports/out/HarnessConfigPort.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

export type OpenCodeDialect = 'cli' | 'rune';
export type OpenCodeHarnessEventType = string;

export interface LocalOpenCodeOptions {
  homeDir?: string;
  /** URL fija (tests o configuración explícita). */
  baseUrl?: string;
  /** Contraseña forzada (tests). Si se omite se usa config/service.json. */
  password?: string;
  /** No buscar procesos/servidores: usar solo options.baseUrl o config.url. */
  skipDiscovery?: boolean;
  skipProcessDiscovery?: boolean;
  spawnTimeoutMs?: number;
  requestTimeoutMs?: number;
  modelsCacheMs?: number;
  sseEnabled?: boolean;
  fetchImpl?: typeof fetch;
  /** Fuerza dialecto (tests); en producción se detecta por API. */
  forceDialect?: OpenCodeDialect;
}

const MAX_MODEL_OPTIONS = 400;
const MAX_MODELS_FALLBACK = 400;
const MAX_DETAIL_LEN = 600;
const MAX_TEXT_LEN = 3500;

function basicAuth(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`, 'utf8').toString('base64')}`;
}

function normalizeUrl(raw: string): string {
  let clean = (raw || '').trim();
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) clean = `http://${clean}`;
  return clean.replace(/\/+$/, '');
}

function dedupeStrings(list: string[]): string[] {
  return Array.from(new Set(list.filter((x) => Boolean(x))));
}

function toIsoTime(value: unknown): string {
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

function extractTextFromParts(parts: unknown): string {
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

function summarizeMetadata(meta: unknown): string {
  if (!meta || typeof meta !== 'object') return '';
  const entries = Object.entries(meta as Raw)
    .filter(([, v]) => v !== undefined && v !== null && typeof v !== 'object')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${String(v)}`);
  return entries.join('\n').slice(0, MAX_DETAIL_LEN);
}

function optionText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const r = raw as Raw;
    return String(r.label ?? r.value ?? r.title ?? r.id ?? '');
  }
  return String(raw ?? '');
}

function optionValue(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const r = raw as Raw;
    return String(r.value ?? r.id ?? r.label ?? r.title ?? '');
  }
  return String(raw ?? '');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    (t as { unref?: () => void }).unref?.();
  });
}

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

  private serviceCache: { mtimeMs: number; password: string; url: string } | null = null;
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

  // ---------------------------------------------------------------------------
  // Configuración
  // ---------------------------------------------------------------------------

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
    const d = this.cfgString('delivery', 'steer');
    return d === 'queue' ? 'queue' : 'steer';
  }

  private directory(): string {
    const dir = this.cfgString('directory', '');
    if (dir) return dir;
    return '';
  }

  private readServiceJson(): { password: string; url: string } {
    const filePath = path.join(this.homeDir, '.config', 'opencode', 'service.json');
    try {
      const stat = fs.statSync(filePath);
      if (this.serviceCache && this.serviceCache.mtimeMs === stat.mtimeMs) {
        return { password: this.serviceCache.password, url: this.serviceCache.url };
      }
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Raw;
      const password = typeof parsed.password === 'string' ? parsed.password : '';
      let url = '';
      if (typeof parsed.url === 'string') url = normalizeUrl(parsed.url);
      else if (typeof parsed.address === 'string') url = normalizeUrl(parsed.address);
      else if (typeof parsed.port === 'number') {
        url = normalizeUrl(`http://${typeof parsed.host === 'string' ? parsed.host : '127.0.0.1'}:${parsed.port}`);
      }
      this.serviceCache = { mtimeMs: stat.mtimeMs, password, url };
      return { password, url };
    } catch {
      return { password: '', url: '' };
    }
  }

  private resolvePassword(): string {
    if (this.options.password !== undefined) return this.options.password;
    let configured = '';
    try {
      configured = this.config.getSecret('opencode', 'password');
    } catch {
      configured = '';
    }
    if (configured) return configured;
    return this.readServiceJson().password;
  }

  // ---------------------------------------------------------------------------
  // Descubrimiento y conexión
  // ---------------------------------------------------------------------------

  private async discoverProcessPorts(): Promise<number[]> {
    if (process.platform !== 'win32' || this.options.skipDiscovery || this.options.skipProcessDiscovery) {
      return [];
    }
    const now = Date.now();
    if (this.processPortsCache && now - this.processPortsCache.at < 5000) {
      return this.processPortsCache.ports;
    }
    const script =
      "$ErrorActionPreference='SilentlyContinue'; Get-Process -Name 'opencode-cli','opencode-desktop','opencode' -ErrorAction SilentlyContinue | ForEach-Object { Get-NetTCPConnection -OwningProcess $_.Id -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort } | Sort-Object -Unique; exit 0";
    const ports = await new Promise<number[]>((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
        { timeout: 2500, windowsHide: true, maxBuffer: 64 * 1024 },
        (err, stdout) => {
          // Aunque PowerShell devuelva código de error (p. ej. si falta un proceso),
          // stdout puede contener los puertos válidos.
          const parsed = String(stdout || '')
            .split(/\r?\n/)
            .map((l) => Number(l.trim()))
            .filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);
          resolve(Array.from(new Set(parsed)));
        }
      );
    });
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

    // Auto: URL explícita, service.json de Rune, procesos abiertos y puerto por defecto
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
    const password = this.resolvePassword();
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
        if (probe.status === 404) dialect = 'rune';
        else if (probe.ok) dialect = 'cli';
        else dialect = 'rune';
      } catch {
        return { ok: false, error: `No se pudo detectar el dialecto de OpenCode en ${url}` };
      }
    }

    this.baseUrl = url;
    this.dialect = dialect;
    this.activePassword = password;
    this.serverDirectory =
      typeof location.directory === 'string' ? location.directory : '';
    this.lastConnectError = '';
    this.startEventStream(url, dialect);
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
        const autoUrl = `http://127.0.0.1:${port}`;
        if (started) {
          const attempt = await this.tryConnect(autoUrl);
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

    const exe = this.resolveOpencodeExe();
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
      const child = spawn(
        exe,
        ['serve', '--port', String(port), '--hostname', '127.0.0.1'],
        {
          cwd: fs.existsSync(cwd) ? cwd : this.homeDir,
          windowsHide: true,
          stdio: 'ignore',
        }
      );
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

  private resolveOpencodeExe(): string | null {
    const candidates: string[] = [];
    if (process.env.OPENCODE_BIN) candidates.push(process.env.OPENCODE_BIN);
    if (process.env.APPDATA) {
      candidates.push(
        path.join(process.env.APPDATA, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe')
      );
    }
    candidates.push(path.join(this.homeDir, '.opencode', 'bin', 'opencode.exe'));
    for (const c of candidates) {
      try {
        if (c && fs.existsSync(c)) return c;
      } catch {
        // ignore
      }
    }
    if (process.platform === 'win32') {
      try {
        // where.exe es un binario del sistema: no usa PowerShell.
        const out = require('child_process').execFileSync('where.exe', ['opencode'], {
          encoding: 'utf8',
          timeout: 2000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }) as string;
        for (const line of out.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed.toLowerCase().endsWith('.exe') && fs.existsSync(trimmed)) return trimmed;
        }
      } catch {
        // ignore
      }
    }
    return null;
  }

  private stopServeChild(): void {
    const child = this.serveChild;
    this.serveChild = null;
    if (!child || !child.pid) return;
    try {
      child.kill();
    } catch {
      // ignore
    }
    if (process.platform === 'win32') {
      try {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      } catch {
        // ignore
      }
    }
  }

  private async quickHealthy(url: string): Promise<boolean> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const password = this.resolvePassword();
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

  // ---------------------------------------------------------------------------
  // Eventos SSE (reconciliación inmediata; el polling sigue siendo la verdad)
  // ---------------------------------------------------------------------------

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
        // ignorar errores de listeners
      }
    }
  }

  private startEventStream(baseUrl: string, dialect: OpenCodeDialect): void {
    if (this.options.sseEnabled === false || this.disposed) return;
    if (this.sseBaseUrl === baseUrl && this.sseAbort && !this.sseAbort.signal.aborted) return;
    this.sseAbort?.abort();
    const controller = new AbortController();
    this.sseAbort = controller;
    this.sseBaseUrl = baseUrl;
    const gen = this.generation;
    this.liveStatus.clear();

    const run = async () => {
      let backoff = 900;
      while (!this.disposed && gen === this.generation && !controller.signal.aborted) {
        try {
          const headers: Record<string, string> = { Accept: 'text/event-stream' };
          if (this.activePassword) headers.Authorization = basicAuth(this.activePassword);
          const res = await this.fetchFn(`${baseUrl}/api/event`, {
            headers,
            signal: controller.signal,
          });
          if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`);
          backoff = 900;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          // eslint-disable-next-line no-constant-condition
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let boundary = /\r?\n\r?\n/.exec(buffer);
            while (boundary && boundary.index !== undefined) {
              const block = buffer.slice(0, boundary.index);
              buffer = buffer.slice(boundary.index + boundary[0].length);
              const rawEvent = parseOpenCodeSseBlock(block);
              if (rawEvent) this.handleSseEvent(rawEvent);
              boundary = /\r?\n\r?\n/.exec(buffer);
            }
          }
        } catch {
          if (controller.signal.aborted || this.disposed) break;
        }
        if (this.disposed || gen !== this.generation || controller.signal.aborted) break;
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 7000);
      }
    };
    this.sseTask = run().catch(() => {});
    void dialect;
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
        else if (type === 'session.idle') {
          // session.idle no trae outcome; si había uno en vuelo se conserva
        }
      }
    } else if (type === 'form.created' && formSessionId) {
      this.formSessions.add(formSessionId);
    } else if ((type === 'form.replied' || type === 'form.cancelled') && formSessionId) {
      // se confirmará en el siguiente listado de formularios
      this.formSessions.add(formSessionId);
    }

    if (sessionId && outcome) this.liveOutcome.set(sessionId, outcome);
    this.emitEvent({ type, sessionId, outcome });
  }

  // ---------------------------------------------------------------------------
  // AgentHarnessPort: estado y capacidades
  // ---------------------------------------------------------------------------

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

  // ---------------------------------------------------------------------------
  // Sesiones y mensajes
  // ---------------------------------------------------------------------------

  private findConversationTitle(conversations: AgentConversation[], id: string, fallback = 'OpenCode'): string {
    const found = conversations.find((c) => c.id === id);
    return found?.title || fallback;
  }

  private mapSession(raw: Raw, activeIds: Set<string>, activeLookupOk: boolean): AgentConversation {
    const id = String(raw.id || '');
    const updatedMs =
      typeof raw.time?.updated === 'number'
        ? raw.time.updated
        : typeof raw.time?.created === 'number'
          ? raw.time.created
          : 0;
    const updatedIso =
      updatedMs > 0 ? new Date(updatedMs).toISOString() : toIsoTime(raw.time?.updated || raw.time?.created);

    let runState: AgentRunState = 'idle';
    if (activeIds.has(id)) {
      runState = 'running';
    } else if (!activeLookupOk) {
      const live = this.liveStatus.get(id);
      if (live && live.state === 'running' && Date.now() - live.at < 90_000) runState = 'running';
    }

    const outcome =
      normalizeOpenCodeOutcome(raw.outcome) ||
      (runState === 'idle' ? this.liveOutcome.get(id) : undefined);

    const title =
      (typeof raw.title === 'string' && raw.title.trim()) ||
      `Sesión ${id.slice(0, 8) || 'OpenCode'}`;

    let summary = '';
    if (raw.agent || raw.model?.id) {
      const parts: string[] = [];
      if (raw.agent) parts.push(String(raw.agent));
      if (raw.model?.id) parts.push(String(raw.model.id));
      summary = parts.join(' · ');
    } else if (typeof raw.location?.directory === 'string') {
      summary = raw.location.directory;
    }
    summary = summary.replace(/\s+/g, ' ').trim().slice(0, 90);

    const tags: string[] = [];
    if (Array.isArray(raw.metadata?.tags)) {
      for (const t of raw.metadata.tags) {
        if (typeof t === 'string' && t.trim()) tags.push(t.trim());
      }
    }

    return {
      id,
      harnessId: 'opencode',
      title,
      summary,
      runState,
      pinned: false,
      starred: false,
      archived: raw.time?.archived != null || raw.archived === true,
      tags,
      updateTime: updatedIso,
      ...(outcome ? { outcome } : {}),
    };
  }

  async listConversations(pageSize = 30): Promise<AgentConversation[]> {
    if (!(await this.connect())) {
      throw new Error(this.lastConnectError || 'OpenCode no conectado');
    }
    const limit = Math.max(1, Math.min(100, pageSize));
    const res = await this.api<{ data?: Raw[] }>(
      `/api/session?limit=${limit}&order=desc`
    );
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

    return rawList.slice(0, limit).map((raw) => this.mapSession(raw, activeIds, activeLookupOk));
  }

  async getMessages(conversationId: string, limit = 25): Promise<AgentMessage[]> {
    if (!conversationId) return [];
    if (!(await this.connect())) return [];
    const lim = Math.max(1, Math.min(100, limit));
    const res = await this.api<{ data?: Raw[] } | Raw[]>(
      `/api/session/${encodeURIComponent(conversationId)}/message?limit=${lim}&order=asc`
    );
    const rawList: Raw[] = Array.isArray(res)
      ? res
      : Array.isArray(res?.data)
        ? res.data
        : [];
    const messages: AgentMessage[] = [];
    for (const raw of rawList) {
      const normalized = normalizeOpenCodeMessage(raw);
      if (normalized) messages.push(normalized);
    }
    return messages.slice(-lim);
  }

  async getConversationMessages(conversationId: string, limit = 25): Promise<AgentMessage[]> {
    return this.getMessages(conversationId, limit);
  }

  // ---------------------------------------------------------------------------
  // Modelos y agentes
  // ---------------------------------------------------------------------------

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
          if (!m) continue;
          if (m.enabled === false) continue;
          if (m.status === 'deprecated') continue;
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
    if (!clean) return;
    if (!conversationId) return;
    await this.api(`/api/session/${encodeURIComponent(conversationId)}/agent`, {
      method: 'POST',
      body: JSON.stringify({ agent: clean }),
    });
  }

  // ---------------------------------------------------------------------------
  // Envío de prompts y creación de sesiones
  // ---------------------------------------------------------------------------

  private markLocalRunning(sessionId: string, outcome?: AgentTaskOutcome): void {
    this.liveStatus.set(sessionId, {
      state: outcome ? 'idle' : 'running',
      at: Date.now(),
    });
    if (outcome) this.liveOutcome.set(sessionId, outcome);
  }

  private async deliverPrompt(
    sessionId: string,
    prompt: string,
    clientMsgId?: string
  ): Promise<void> {
    const delivery = this.delivery();
    let body: Raw;
    if (this.dialect === 'cli') {
      body = { prompt: { text: prompt }, delivery };
    } else {
      body = { text: prompt, delivery };
    }
    if (!body.prompt && typeof prompt === 'string') body.prompt = { text: prompt };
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
    const conversation = this.mapSession(merged, new Set(), true);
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
    if (this.dialect !== 'rune') return;
    if (typeof annotations.archived !== 'boolean') return;
    if (!(await this.connect())) throw new Error('OpenCode no conectado');
    await this.api(`/api/session/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: annotations.archived }),
    });
  }

  // ---------------------------------------------------------------------------
  // Permisos, preguntas y formularios pendientes
  // ---------------------------------------------------------------------------

  private mapPermission(raw: Raw, conversations: AgentConversation[]): AgentPendingRequest {
    const sessionID = String(raw.sessionID || '');
    const action = String(raw.action || 'acción');
    const resources: string[] = Array.isArray(raw.resources)
      ? raw.resources.map((x: unknown) => String(x))
      : Array.isArray(raw.patterns)
        ? raw.patterns.map((x: unknown) => String(x))
        : [];
    const meta = raw.metadata;
    const metaCommand =
      meta && typeof meta === 'object'
        ? (meta as Raw).command || (meta as Raw).cmd || (meta as Raw).filePath || ''
        : '';
    const detailParts: string[] = [];
    if (metaCommand) detailParts.push(String(metaCommand));
    if (resources.length > 0) detailParts.push(resources.join('\n'));
    if (typeof raw.message === 'string' && raw.message.trim()) detailParts.push(raw.message.trim());
    const metaSummary = summarizeMetadata(meta);
    if (metaSummary && detailParts.length === 0) detailParts.push(metaSummary);

    const title =
      typeof raw.message === 'string' && raw.message.trim()
        ? raw.message.trim()
        : `Permiso: ${action}`;

    return {
      id: `oc_perm_${String(raw.id || '')}`,
      harnessId: 'opencode',
      harnessName: 'OpenCode',
      conversationId: sessionID,
      conversationTitle: this.findConversationTitle(conversations, sessionID, 'OpenCode'),
      kind: 'permission',
      title: title.slice(0, 160),
      detail: detailParts.join('\n').slice(0, MAX_DETAIL_LEN),
      options: [
        { id: 'oc_allow_once', label: '✅ Permitir una vez', style: 'primary', kind: 'approve', value: 'once' },
        { id: 'oc_allow_always', label: '♾️ Permitir siempre', style: 'neutral', kind: 'always', value: 'always' },
        { id: 'oc_reject', label: '⛔ Rechazar', style: 'danger', kind: 'reject', value: 'reject' },
      ],
      createdAt: Date.now(),
    };
  }

  private mapQuestion(raw: Raw, conversations: AgentConversation[]): AgentPendingRequest | null {
    const sessionID = String(raw.sessionID || '');
    const questions: Raw[] = Array.isArray(raw.questions) ? raw.questions : [];
    if (questions.length === 0) return null;
    const options: AgentRequestOption[] = [];
    const details: string[] = [];
    let optionIndex = 0;

    questions.forEach((q, qi) => {
      const question = String(q?.question || q?.header || 'Pregunta');
      details.push(questions.length > 1 ? `${qi + 1}. ${question}` : question);
      const qOptions: unknown[] = Array.isArray(q?.options) ? q.options : [];
      qOptions.forEach((o) => {
        const label = optionText(o);
        const value = optionValue(o);
        const description =
          o && typeof o === 'object' && (o as Raw).description
            ? String((o as Raw).description)
            : undefined;
        options.push({
          id: `oc_q_${qi}_${optionIndex++}`,
          label: questions.length > 1 ? `${String(q?.header || qi + 1)}: ${label}` : label,
          description,
          style: optionIndex === 1 ? 'primary' : 'neutral',
          kind: 'choice',
          value,
          fieldKey: `q:${qi}`,
          multi: Boolean(q?.multiple),
        });
      });
      if (qOptions.length === 0) {
        options.push({
          id: `oc_q_${qi}_custom_${optionIndex++}`,
          label: `✏️ Responder: ${String(q?.header || 'respuesta')}`,
          style: 'primary',
          kind: 'choice',
          value: '',
          fieldKey: `q:${qi}`,
        });
      }
    });

    const first = questions[0];
    const title =
      questions.length === 1
        ? String(first?.header || 'OpenCode necesita tu respuesta')
        : 'OpenCode necesita tu respuesta';
    return {
      id: `oc_q_${String(raw.id || '')}`,
      harnessId: 'opencode',
      harnessName: 'OpenCode',
      conversationId: sessionID,
      conversationTitle: this.findConversationTitle(conversations, sessionID, 'OpenCode'),
      kind: 'question',
      title: title.slice(0, 160),
      detail: details.join('\n').slice(0, MAX_DETAIL_LEN),
      options,
      createdAt: Date.now(),
    };
  }

  private mapForm(raw: Raw, conversations: AgentConversation[]): AgentPendingRequest | null {
    const sessionID = String(raw.sessionID || '');
    const fields: Raw[] = Array.isArray(raw.fields) ? raw.fields : [];
    const options: AgentRequestOption[] = [];
    const details: string[] = [];
    let optionIndex = 0;

    for (const field of fields) {
      if (!field || field.type === 'external' || field.hidden === true) continue;
      const key = String(field.key || '');
      if (!key) continue;
      const label = String(field.title || field.description || key);
      if (field.description) details.push(`${label}: ${String(field.description)}`);
      else details.push(label);
      const fOptions: unknown[] = Array.isArray(field.options) ? field.options : [];

      if (field.type === 'boolean') {
        options.push({
          id: `oc_form_${optionIndex++}`,
          label: `${label}: Sí`,
          style: 'primary',
          kind: 'choice',
          value: 'true',
          fieldKey: key,
        });
        options.push({
          id: `oc_form_${optionIndex++}`,
          label: `${label}: No`,
          style: 'danger',
          kind: 'reject',
          value: 'false',
          fieldKey: key,
        });
      } else if (fOptions.length > 0) {
        for (const o of fOptions) {
          const value = optionValue(o);
          const optLabel = optionText(o);
          const description =
            o && typeof o === 'object' && (o as Raw).description
              ? String((o as Raw).description)
              : undefined;
          options.push({
            id: `oc_form_${optionIndex++}`,
            label: fields.length > 1 ? `${label}: ${optLabel}` : optLabel,
            description,
            style: optionIndex === 1 ? 'primary' : 'neutral',
            kind: 'choice',
            value,
            fieldKey: key,
            multi: field.type === 'multiselect',
          });
        }
      } else {
        options.push({
          id: `oc_form_${optionIndex++}`,
          label: `✏️ Responder: ${label}`,
          style: 'primary',
          kind: 'choice',
          value: '',
          fieldKey: key,
        });
      }
    }

    if (options.length === 0) return null;
    return {
      id: `oc_form_${String(raw.id || '')}`,
      harnessId: 'opencode',
      harnessName: 'OpenCode',
      conversationId: sessionID,
      conversationTitle: this.findConversationTitle(conversations, sessionID, 'OpenCode'),
      kind: 'question',
      title: (typeof raw.title === 'string' && raw.title.trim()) || 'OpenCode necesita tu respuesta',
      detail: details.join('\n').slice(0, MAX_DETAIL_LEN),
      options,
      createdAt: Date.now(),
    };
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
        if (raw && raw.id) push(this.mapPermission(raw, conversations));
      }
    } catch {
      // el siguiente poll reintenta
    }

    if (this.dialect === 'cli') {
      try {
        const qs = await this.api<{ data?: Raw[] }>('/api/question/request');
        for (const raw of Array.isArray(qs?.data) ? qs.data : []) {
          if (raw && raw.id) push(this.mapQuestion(raw, conversations));
        }
      } catch {
        // ignorar
      }
    } else if (this.dialect === 'rune') {
      const candidateIds: string[] = [];
      for (const conv of conversations) {
        if (conv.runState === 'running') candidateIds.push(conv.id);
        else if (this.formSessions.has(conv.id)) candidateIds.push(conv.id);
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
            if (raw && raw.id) push(this.mapForm(raw, conversations));
          }
        } catch {
          // sesión ocupada/eliminada: ignorar en este ciclo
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
        // si no se pudo leer el formulario, se envía como texto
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
