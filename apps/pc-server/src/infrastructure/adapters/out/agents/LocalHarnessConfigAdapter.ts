import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import type {
  AgentHarnessConfigField,
  AgentHarnessConfigValue,
  AgentHarnessId,
} from '@artag/contracts';
import type {
  HarnessConfigPort,
  HarnessConfigSnapshot,
  HarnessConfigUpdateResult,
} from '../../../../domain/ports/out/HarnessConfigPort.js';

type ConfigValues = Record<string, AgentHarnessConfigValue>;

interface HarnessDefinition {
  fields: (homeDir: string) => AgentHarnessConfigField[];
  secrets: string[];
  fixedSelectOptions: Record<string, string[]>;
}

const ANTIGRAVITY_MODEL_OPTIONS = [
  { value: 'helium_medium', label: 'Gemini Helium (Medium)' },
  { value: 'helium_high', label: 'Gemini Helium (High)' },
  { value: 'helium_low', label: 'Gemini Helium (Low)' },
  { value: 'neon_medium', label: 'Gemini Neon (Medium)' },
  { value: 'neon_high', label: 'Gemini Neon (High)' },
  { value: 'carbon_medium', label: 'Gemini Carbon (Medium)' },
  { value: 'carbon_high', label: 'Gemini Carbon (High)' },
  { value: 'orchestrator_neon', label: 'Orchestrator (Neon)' },
  { value: 'orchestrator_carbon', label: 'Orchestrator (Carbon)' },
  { value: 'flash', label: 'Flash' },
  { value: 'pro', label: 'Pro' },
  { value: 'flash_lite', label: 'Lite' },
];

const ANTIGRAVITY_MODELS = ANTIGRAVITY_MODEL_OPTIONS.map((o) => o.value);

function buildDefinitions(homeDir: string): Record<string, HarnessDefinition> {
  const defaultBrain = path.join(homeDir, '.gemini', 'antigravity', 'brain');
  return {
    antigravity: {
      secrets: ['csrfToken'],
      fixedSelectOptions: { model: ANTIGRAVITY_MODELS },
      fields: () => [
        {
          key: 'enabled',
          label: 'Activado',
          type: 'boolean',
          description: 'Permite leer conversaciones y recibir alertas de este harness.',
        },
        {
          key: 'remoteAddress',
          label: 'Servicio remoto (LS)',
          type: 'text',
          placeholder: '127.0.0.1:puerto',
          description:
            'Dirección del servicio local de Antigravity. También se usa ANTIGRAVITY_LS_ADDRESS como respaldo.',
        },
        {
          key: 'csrfToken',
          label: 'Token CSRF',
          type: 'password',
          description:
            'Se guarda solo en este PC (archivo de secretos local), nunca se envía a la tablet ni a Git.',
        },
        {
          key: 'brainDir',
          label: 'Carpeta de transcripciones',
          type: 'text',
          placeholder: defaultBrain,
          description: 'Carpeta local con las conversaciones de Antigravity.',
        },
        {
          key: 'projectId',
          label: 'Project ID',
          type: 'text',
          placeholder: 'Opcional',
          description: 'ID de proyecto para crear conversaciones nuevas.',
        },
        {
          key: 'model',
          label: 'Modelo por defecto',
          type: 'select',
          options: ANTIGRAVITY_MODEL_OPTIONS,
        },
        {
          key: 'processName',
          label: 'Proceso de la ventana',
          type: 'text',
          placeholder: 'Antigravity',
          description: 'Nombre del proceso usado para enfocar la ventana en Windows.',
        },
        {
          key: 'pollIntervalMs',
          label: 'Frecuencia de actualización (ms)',
          type: 'number',
          min: 500,
          max: 60000,
        },
      ],
    },
    opencode: {
      secrets: ['password'],
      fixedSelectOptions: {
        mode: ['auto', 'url', 'serve'],
        delivery: ['steer', 'queue'],
      },
      fields: () => [
        {
          key: 'enabled',
          label: 'Activado',
          type: 'boolean',
          description: 'Permite leer sesiones y recibir alertas de OpenCode.',
        },
        {
          key: 'mode',
          label: 'Modo de conexión',
          type: 'select',
          options: [
            { value: 'auto', label: 'Auto-detectar OpenCode abierto' },
            { value: 'url', label: 'URL manual' },
            { value: 'serve', label: 'Iniciar opencode serve' },
          ],
          description:
            'Auto busca la app OpenCode Desktop o un servidor local; URL usa la dirección indicada; serve inicia el servidor en el puerto configurado.',
        },
        {
          key: 'url',
          label: 'URL del servidor OpenCode',
          type: 'text',
          placeholder: 'http://127.0.0.1:28894',
          description:
            'Dirección HTTP del servidor de OpenCode (para modo URL o como preferida en Auto).',
        },
        {
          key: 'port',
          label: 'Puerto para opencode serve',
          type: 'number',
          min: 1,
          max: 65535,
        },
        {
          key: 'directory',
          label: 'Carpeta de trabajo',
          type: 'text',
          placeholder: 'C:\\ruta\\proyecto (opcional)',
          description: 'Carpeta usada al iniciar opencode serve y al crear sesiones nuevas.',
        },
        {
          key: 'model',
          label: 'Modelo por defecto',
          type: 'select',
          description: 'Modelo para nuevos hilos y para el hilo seleccionado.',
        },
        {
          key: 'agent',
          label: 'Agente por defecto',
          type: 'select',
          description: 'Agente de OpenCode (build, plan, etc.).',
        },
        {
          key: 'delivery',
          label: 'Entrega de prompts',
          type: 'select',
          options: [
            { value: 'steer', label: 'En caliente (steer)' },
            { value: 'queue', label: 'En cola (queue)' },
          ],
        },
        {
          key: 'autoStart',
          label: 'Iniciar servidor automáticamente (modo Auto)',
          type: 'boolean',
          description:
            'Si no hay OpenCode abierto, ejecuta opencode serve en el puerto configurado.',
        },
        {
          key: 'password',
          label: 'Contraseña del servidor',
          type: 'password',
          description:
            'Opcional. Si se deja vacío, se lee service.json de OpenCode cuando el servidor la requiere.',
        },
        {
          key: 'pollIntervalMs',
          label: 'Frecuencia de actualización (ms)',
          type: 'number',
          min: 500,
          max: 60000,
        },
      ],
    },
  };
}

function emptyFile<T>(fallback: T): T {
  return fallback;
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return emptyFile(fallback);
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return emptyFile(fallback);
    const parsed = JSON.parse(raw) as T;
    return parsed ?? emptyFile(fallback);
  } catch {
    return emptyFile(fallback);
  }
}

function writeJsonFile(filePath: string, data: unknown, secret = false): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: secret ? 0o600 : 0o644 });
  fs.renameSync(tmp, filePath);
  if (secret) {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore on filesystems without POSIX permissions
    }
    if (process.platform === 'win32') {
      try {
        const user = process.env.USERNAME || os.userInfo().username;
        execFileSync(
          'icacls',
          [filePath, '/inheritance:r', '/grant:r', `${user}:F`],
          { stdio: 'ignore', timeout: 3000 }
        );
      } catch {
        // best effort: never block saving local configuration
      }
    }
  }
}

export interface LocalHarnessConfigOptions {
  baseDir?: string;
  homeDir?: string;
}

export class LocalHarnessConfigAdapter implements HarnessConfigPort {
  private readonly baseDir: string;
  private readonly homeDir: string;
  private readonly configFile: string;
  private readonly secretsFile: string;
  private readonly definitions: Record<string, HarnessDefinition>;

  constructor(options: LocalHarnessConfigOptions = {}) {
    this.baseDir =
      options.baseDir ||
      (process.env.APPDATA
        ? path.join(process.env.APPDATA, 'ArtagStreamDeck')
        : path.join(os.homedir(), '.config', 'artag-stream-deck'));
    this.homeDir = options.homeDir || os.homedir();
    this.configFile = path.join(this.baseDir, 'harnesses.json');
    this.secretsFile = path.join(this.baseDir, 'harness-secrets.json');
    this.definitions = buildDefinitions(this.homeDir);
  }

  getFields(harnessId: AgentHarnessId): AgentHarnessConfigField[] {
    const def = this.definitions[harnessId];
    return def ? def.fields(this.homeDir).map((f) => ({ ...f })) : [];
  }

  private defaultsFor(harnessId: string): ConfigValues {
    if (harnessId === 'antigravity') {
      return {
        enabled: true,
        pollIntervalMs: 2500,
        remoteAddress: '',
        brainDir: path.join(this.homeDir, '.gemini', 'antigravity', 'brain'),
        projectId: '',
        model: 'flash',
        processName: 'Antigravity',
      };
    }
    if (harnessId === 'opencode') {
      return {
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
      };
    }
    return { enabled: true, pollIntervalMs: 3000 };
  }

  private loadAllValues(): Record<string, Record<string, unknown>> {
    const parsed = readJsonFile<{ harnesses?: Record<string, Record<string, unknown>> }>(
      this.configFile,
      {}
    );
    return parsed.harnesses && typeof parsed.harnesses === 'object' ? parsed.harnesses : {};
  }

  private loadAllSecrets(): Record<string, Record<string, string>> {
    const parsed = readJsonFile<{ harnesses?: Record<string, Record<string, string>> }>(
      this.secretsFile,
      {}
    );
    const out: Record<string, Record<string, string>> = {};
    if (!parsed.harnesses || typeof parsed.harnesses !== 'object') return out;
    for (const [harnessId, values] of Object.entries(parsed.harnesses)) {
      if (!values || typeof values !== 'object') continue;
      out[harnessId] = {};
      for (const [key, value] of Object.entries(values)) {
        if (typeof value === 'string' && value) out[harnessId][key] = value;
      }
    }
    return out;
  }

  private normalizeValues(
    harnessId: string,
    raw: Record<string, unknown> | undefined
  ): ConfigValues {
    const defaults = this.defaultsFor(harnessId);
    const def = this.definitions[harnessId];
    const fields = def ? def.fields(this.homeDir) : [];
    const result: ConfigValues = { ...defaults };
    if (!raw) return result;

    for (const field of fields) {
      if (field.type === 'password') continue;
      const value = raw[field.key];
      if (value === undefined || value === null) continue;
      if (field.type === 'boolean') {
        result[field.key] = typeof value === 'boolean' ? value : value === 'true' || value === 1;
      } else if (field.type === 'number') {
        const n = typeof value === 'number' ? value : Number(value);
        if (Number.isFinite(n)) result[field.key] = n;
      } else if (field.type === 'select') {
        const str = String(value);
        const fixed = def?.fixedSelectOptions[field.key];
        if (fixed && !fixed.includes(str)) continue;
        result[field.key] = str;
      } else {
        result[field.key] = String(value);
      }
    }
    return result;
  }

  get(harnessId: AgentHarnessId): HarnessConfigSnapshot {
    const def = this.definitions[harnessId];
    const values = this.normalizeValues(harnessId, this.loadAllValues()[harnessId]);
    const secrets = this.loadAllSecrets()[harnessId] || {};
    const secretsSet: Record<string, boolean> = {};
    for (const key of def?.secrets || []) {
      secretsSet[key] = Boolean(secrets[key]);
    }
    return { harnessId, values, secretsSet };
  }

  getSecret(harnessId: AgentHarnessId, key: string): string {
    const def = this.definitions[harnessId];
    if (!def || !def.secrets.includes(key)) return '';
    const secret = this.loadAllSecrets()[harnessId]?.[key];
    return typeof secret === 'string' ? secret : '';
  }

  update(
    harnessId: AgentHarnessId,
    patch: Record<string, unknown>
  ): HarnessConfigUpdateResult {
    const def = this.definitions[harnessId];
    if (!def) {
      return {
        snapshot: { harnessId, values: {}, secretsSet: {} },
        changed: false,
        error: `Harness desconocido: ${harnessId}`,
      };
    }

    const fields = def.fields(this.homeDir);
    const knownKeys = new Set([...fields.map((f) => f.key), ...def.secrets]);
    const allValues = this.loadAllValues();
    const current = this.normalizeValues(harnessId, allValues[harnessId]);
    const next: ConfigValues = { ...current };
    const allSecrets = this.loadAllSecrets();
    const nextSecrets: Record<string, string> = { ...(allSecrets[harnessId] || {}) };
    let valuesChanged = false;
    let secretsChanged = false;

    for (const [key, rawValue] of Object.entries(patch || {})) {
      if (!knownKeys.has(key)) continue;
      if (rawValue === undefined || rawValue === null) continue;

      if (def.secrets.includes(key)) {
        const str = String(rawValue).trim();
        if (!str) continue; // vacío = conservar el secreto actual
        if (str === '__clear__') {
          if (nextSecrets[key] !== undefined) {
            delete nextSecrets[key];
            secretsChanged = true;
          }
          continue;
        }
        if (str.length > 4096) {
          return { snapshot: this.get(harnessId), changed: false, error: `Valor demasiado largo en ${key}` };
        }
        if (nextSecrets[key] !== str) {
          nextSecrets[key] = str;
          secretsChanged = true;
        }
        continue;
      }

      const field = fields.find((f) => f.key === key);
      if (!field) continue;
      let value: AgentHarnessConfigValue;

      if (field.type === 'boolean') {
        if (typeof rawValue === 'boolean') value = rawValue;
        else if (rawValue === 'true' || rawValue === 'false') value = rawValue === 'true';
        else if (rawValue === 1 || rawValue === 0) value = rawValue === 1;
        else return { snapshot: this.get(harnessId), changed: false, error: `${field.label}: valor booleano inválido` };
      } else if (field.type === 'number') {
        const n = typeof rawValue === 'number' ? rawValue : Number(rawValue);
        if (!Number.isFinite(n)) {
          return { snapshot: this.get(harnessId), changed: false, error: `${field.label}: número inválido` };
        }
        if (field.min !== undefined && n < field.min) {
          return { snapshot: this.get(harnessId), changed: false, error: `${field.label}: mínimo ${field.min}` };
        }
        if (field.max !== undefined && n > field.max) {
          return { snapshot: this.get(harnessId), changed: false, error: `${field.label}: máximo ${field.max}` };
        }
        value = Math.round(n);
      } else if (field.type === 'select') {
        const str = String(rawValue).trim();
        const fixed = def.fixedSelectOptions[key];
        if (fixed && !fixed.includes(str)) {
          return { snapshot: this.get(harnessId), changed: false, error: `${field.label}: opción inválida` };
        }
        if (str.length > 512) {
          return { snapshot: this.get(harnessId), changed: false, error: `${field.label}: valor demasiado largo` };
        }
        value = str;
      } else {
        const str = String(rawValue).trim();
        if (str.length > 4096) {
          return { snapshot: this.get(harnessId), changed: false, error: `${field.label}: valor demasiado largo` };
        }
        if (field.key === 'remoteAddress' || field.key === 'url') {
          // sin saltos de línea ni caracteres de control
          value = str.replace(/[\r\n\t]/g, '');
        } else {
          value = str;
        }
      }

      if (next[key] !== value) {
        next[key] = value;
        valuesChanged = true;
      }
    }

    if (valuesChanged) {
      allValues[harnessId] = { ...next };
      writeJsonFile(this.configFile, { version: 1, harnesses: allValues }, false);
    }
    if (secretsChanged) {
      if (Object.keys(nextSecrets).length > 0) allSecrets[harnessId] = nextSecrets;
      else delete allSecrets[harnessId];
      writeJsonFile(this.secretsFile, { version: 1, harnesses: allSecrets }, true);
    }

    return {
      snapshot: this.get(harnessId),
      changed: valuesChanged || secretsChanged,
    };
  }
}
