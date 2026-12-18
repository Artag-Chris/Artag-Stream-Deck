import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import type {
  MacroItem,
  MacroKind,
  MacroRunEvent,
  MacrosState,
} from '@artag/contracts';
import type {
  ExecuteMacroResult,
  MacrosPort,
  SaveMacroInput,
} from '../../../../domain/ports/out/MacrosPort.js';

const VALID_KINDS: MacroKind[] = ['app', 'url', 'folder', 'hotkey', 'text'];
const MAX_RECENT_RUNS = 12;
const ICON_PATTERN = /^[a-z0-9_-]{1,24}$/i;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const KIND_DEFAULT_SUBTITLE: Record<MacroKind, string> = {
  app: 'Abrir aplicación',
  url: 'Abrir sitio web',
  folder: 'Abrir carpeta',
  hotkey: 'Atajo de teclado',
  text: 'Escribir texto',
};

interface PersistedMacrosStore {
  macros: MacroItem[];
  recentRuns: MacroRunEvent[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeKind(raw: unknown): MacroKind {
  return VALID_KINDS.includes(raw as MacroKind) ? (raw as MacroKind) : 'app';
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}

function normalizeMacro(input: SaveMacroInput, existing?: MacroItem, now = Date.now()): MacroItem {
  const kind = normalizeKind(input.kind);
  const candidateId = input.id || existing?.id || `macro_${crypto.randomBytes(4).toString('hex')}`;
  const id = sanitizeId(candidateId) || `macro_${crypto.randomBytes(4).toString('hex')}`;
  const name = (input.name || existing?.name || 'Macro').trim().slice(0, 60) || 'Macro';
  const subtitle = (input.subtitle ?? existing?.subtitle ?? '').trim().slice(0, 90);
  const iconRaw = (input.icon ?? existing?.icon ?? 'rocket').trim();
  const icon = ICON_PATTERN.test(iconRaw) ? iconRaw : 'rocket';
  const colorRaw = (input.color ?? existing?.color ?? '#f59e0b').trim();
  const color = COLOR_PATTERN.test(colorRaw) ? colorRaw : '#f59e0b';
  const target = (input.target || existing?.target || '').trim().slice(0, 2000);
  const args = Array.isArray(input.args)
    ? input.args
        .map((a) => String(a).trim())
        .filter(Boolean)
        .slice(0, 12)
        .map((a) => a.slice(0, 200))
    : (existing?.args || []);
  const workingDir = (input.workingDir ?? existing?.workingDir ?? '').trim().slice(0, 512);

  return {
    id,
    name,
    subtitle: subtitle || KIND_DEFAULT_SUBTITLE[kind],
    icon,
    color,
    kind,
    target,
    args,
    workingDir,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    runCount: existing?.runCount || 0,
    lastRunAt: existing?.lastRunAt || 0,
  };
}

function loadMacroRecord(raw: unknown): MacroItem | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? sanitizeId(raw.id) : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const target = typeof raw.target === 'string' ? raw.target.trim() : '';
  if (!id || !name || !target) return null;

  const normalized = normalizeMacro(
    {
      id,
      name,
      subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : undefined,
      icon: typeof raw.icon === 'string' ? raw.icon : undefined,
      color: typeof raw.color === 'string' ? raw.color : undefined,
      kind: normalizeKind(raw.kind),
      target,
      args: Array.isArray(raw.args) ? raw.args.map((a) => String(a)) : [],
      workingDir: typeof raw.workingDir === 'string' ? raw.workingDir : undefined,
    },
    undefined,
    typeof raw.createdAt === 'number' ? raw.createdAt : Date.now()
  );
  normalized.updatedAt = typeof raw.updatedAt === 'number' ? raw.updatedAt : normalized.updatedAt;
  normalized.runCount = typeof raw.runCount === 'number' && raw.runCount >= 0 ? raw.runCount : 0;
  normalized.lastRunAt =
    typeof raw.lastRunAt === 'number' && raw.lastRunAt >= 0 ? raw.lastRunAt : 0;
  return normalized;
}

function loadRecentRun(raw: unknown): MacroRunEvent | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id : '';
  const macroId = typeof raw.macroId === 'string' ? raw.macroId : '';
  const macroName = typeof raw.macroName === 'string' ? raw.macroName : '';
  const message = typeof raw.message === 'string' ? raw.message : '';
  const at = typeof raw.at === 'number' ? raw.at : 0;
  if (!id || !macroName || !at) return null;
  return {
    id,
    macroId,
    macroName,
    success: Boolean(raw.success),
    message: message.slice(0, 200),
    at,
  };
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function expandPathVars(raw: string): string {
  let out = raw.trim();
  if (out === '~' || out.startsWith('~\\') || out.startsWith('~/')) {
    out = path.join(os.homedir(), out.slice(1).replace(/^[\\/]/, ''));
  }
  out = out.replace(/%([^%\\/]+)%/g, (full, name: string) => process.env[name] ?? full);
  return out;
}

const VK_MAP: Record<string, number> = {
  ctrl: 0x11,
  control: 0x11,
  shift: 0x10,
  alt: 0x12,
  win: 0x5b,
  meta: 0x5b,
  cmd: 0x5b,
  enter: 0x0d,
  return: 0x0d,
  esc: 0x1b,
  escape: 0x1b,
  tab: 0x09,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  del: 0x2e,
  insert: 0x2d,
  ins: 0x2d,
  up: 0x26,
  down: 0x28,
  left: 0x25,
  right: 0x27,
  home: 0x24,
  end: 0x23,
  pgup: 0x21,
  pageup: 0x21,
  pgdn: 0x22,
  pagedown: 0x22,
  caps: 0x14,
  capslock: 0x14,
  printscreen: 0x2c,
  prtsc: 0x2c,
  plus: 0xbb,
  minus: 0xbd,
  comma: 0xbc,
  period: 0xbe,
  slash: 0xbf,
  backslash: 0xdc,
  semicolon: 0xba,
  quote: 0xde,
};
for (let i = 1; i <= 12; i++) {
  VK_MAP[`f${i}`] = 0x6f + i;
}

function parseHotkey(combo: string): number[] {
  const tokens = combo
    .split('+')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) {
    throw new Error('Atajo vacío. Ejemplo: ctrl+shift+s');
  }
  if (tokens.length > 4) {
    throw new Error('Máximo 4 teclas por atajo');
  }
  return tokens.map((token) => {
    if (VK_MAP[token] !== undefined) return VK_MAP[token];
    if (/^[a-z]$/.test(token)) return token.toUpperCase().charCodeAt(0);
    if (/^[0-9]$/.test(token)) return token.charCodeAt(0);
    throw new Error(
      `Tecla no soportada en el atajo: "${token}" (usa letras, números, F1-F12, ctrl, shift, alt, win, enter, tab, esc...)`
    );
  });
}

const KEY_PRESS_CS = `Add-Type -TypeDefinition @"
using System;
using System.Threading;
using System.Runtime.InteropServices;
public class ArtagMacroKeys {
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void Press(int[] keys) {
    for (int i = 0; i < keys.Length; i++) {
      keybd_event((byte)keys[i], 0, 0, UIntPtr.Zero);
      Thread.Sleep(18);
    }
    for (int i = keys.Length - 1; i >= 0; i--) {
      Thread.Sleep(18);
      keybd_event((byte)keys[i], 0, 2, UIntPtr.Zero);
    }
  }
}
"@`;

export class LocalMacrosAdapter implements MacrosPort {
  private readonly storePath: string;
  private store: PersistedMacrosStore;

  constructor(customStorePath?: string) {
    const baseDir = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const dir = customStorePath
      ? path.dirname(customStorePath)
      : path.join(baseDir, 'ArtagStreamDeck');
    fs.mkdirSync(dir, { recursive: true });
    this.storePath = customStorePath || path.join(dir, 'macros.json');
    this.store = this.loadStore();
  }

  private loadStore(): PersistedMacrosStore {
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as {
          macros?: unknown;
          recentRuns?: unknown;
        };
        const macros = Array.isArray(parsed.macros)
          ? parsed.macros.map(loadMacroRecord).filter((m): m is MacroItem => Boolean(m))
          : [];
        const recentRuns = Array.isArray(parsed.recentRuns)
          ? parsed.recentRuns
              .map(loadRecentRun)
              .filter((r): r is MacroRunEvent => Boolean(r))
              .slice(0, MAX_RECENT_RUNS)
          : [];
        return { macros, recentRuns };
      }
    } catch {
      // Fall back to empty store
    }
    return { macros: [], recentRuns: [] };
  }

  private saveStore(): void {
    try {
      fs.writeFileSync(this.storePath, JSON.stringify(this.store, null, 2), 'utf8');
    } catch {
      // Ignore write failures
    }
  }

  private runPs(script: string, timeout = 12000): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-Command',
          script,
        ],
        { timeout, windowsHide: true, maxBuffer: 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            const detail = String(stderr || err.message || 'Error ejecutando PowerShell')
              .replace(/\r?\n+/g, ' ')
              .trim();
            reject(new Error(detail || 'Error ejecutando PowerShell'));
          } else {
            resolve(String(stdout || '').trim());
          }
        }
      );
    });
  }

  async getSnapshot(): Promise<MacrosState> {
    return {
      macros: this.store.macros.map((m) => ({ ...m, args: [...m.args] })),
      recentRuns: this.store.recentRuns.map((r) => ({ ...r })),
      updatedAt: Date.now(),
    };
  }

  async saveMacro(input: SaveMacroInput): Promise<MacroItem> {
    const idx = input.id
      ? this.store.macros.findIndex((m) => m.id === input.id)
      : -1;
    const existing = idx >= 0 ? this.store.macros[idx] : undefined;
    const macro = normalizeMacro(input, existing);
    if (idx >= 0) {
      this.store.macros[idx] = macro;
    } else {
      this.store.macros.push(macro);
    }
    this.saveStore();
    return { ...macro, args: [...macro.args] };
  }

  async deleteMacro(id: string): Promise<void> {
    this.store.macros = this.store.macros.filter((m) => m.id !== id);
    this.saveStore();
  }

  async reorderMacros(ids: string[]): Promise<void> {
    const byId = new Map(this.store.macros.map((m) => [m.id, m]));
    const ordered: MacroItem[] = [];
    for (const id of ids) {
      const found = byId.get(id);
      if (found) {
        ordered.push(found);
        byId.delete(id);
      }
    }
    for (const remaining of byId.values()) {
      ordered.push(remaining);
    }
    this.store.macros = ordered;
    this.saveStore();
  }

  async runMacro(macro: MacroItem): Promise<ExecuteMacroResult> {
    let result: ExecuteMacroResult;
    try {
      const message = await this.executeMacro(macro);
      result = { ok: true, message };
    } catch (err) {
      result = {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const finishedAt = Date.now();
    const event: MacroRunEvent = {
      id: `run_${finishedAt}_${crypto.randomBytes(3).toString('hex')}`,
      macroId: macro.id,
      macroName: macro.name,
      success: result.ok,
      message: (result.ok ? result.message || 'Ejecutado' : result.error || 'Error').slice(0, 200),
      at: finishedAt,
    };

    this.store.recentRuns = [event, ...this.store.recentRuns].slice(0, MAX_RECENT_RUNS);
    this.store.macros = this.store.macros.map((m) =>
      m.id === macro.id
        ? { ...m, runCount: m.runCount + 1, lastRunAt: finishedAt }
        : m
    );
    this.saveStore();
    return result;
  }

  private async executeMacro(macro: MacroItem): Promise<string> {
    switch (macro.kind) {
      case 'url': {
        const url = macro.target.trim();
        if (!/^https?:\/\//i.test(url)) {
          throw new Error('URL inválida: debe empezar con http:// o https://');
        }
        await this.runPs(`Start-Process -FilePath ${psQuote(url)}; Write-Output 'OK'`);
        return `Abriendo ${macro.name}`;
      }

      case 'folder': {
        const folder = expandPathVars(macro.target);
        if (!fs.existsSync(folder)) {
          throw new Error(`La carpeta no existe: ${folder}`);
        }
        if (!fs.statSync(folder).isDirectory()) {
          throw new Error(`No es una carpeta: ${folder}`);
        }
        await this.runPs(`Start-Process -FilePath ${psQuote(folder)}; Write-Output 'OK'`);
        return `Abriendo ${macro.name}`;
      }

      case 'app': {
        const target = expandPathVars(macro.target);
        const hasDirPart = /[\\/]/.test(target) || /^[a-zA-Z]:/.test(target);
        if (hasDirPart && !fs.existsSync(target)) {
          throw new Error(`No se encontró el programa: ${target}`);
        }
        const filePath = hasDirPart ? target : macro.target.trim();
        let workingDir = macro.workingDir ? expandPathVars(macro.workingDir) : '';
        if (workingDir) {
          if (!fs.existsSync(workingDir) || !fs.statSync(workingDir).isDirectory()) {
            throw new Error(`Carpeta de trabajo no encontrada: ${workingDir}`);
          }
        }
        const argStr = macro.args
          .map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
          .join(' ');
        let cmd = `Start-Process -FilePath ${psQuote(filePath)}`;
        if (argStr) cmd += ` -ArgumentList ${psQuote(argStr)}`;
        if (workingDir) cmd += ` -WorkingDirectory ${psQuote(workingDir)}`;
        cmd += `; Write-Output 'OK'`;
        await this.runPs(cmd);
        return `Abriendo ${macro.name}`;
      }

      case 'hotkey': {
        const keys = parseHotkey(macro.target);
        const script = `${KEY_PRESS_CS}\n[ArtagMacroKeys]::Press([int[]]@(${keys.join(',')})); Write-Output 'OK'`;
        await this.runPs(script);
        return `Atajo ${macro.target} enviado`;
      }

      case 'text': {
        const text = macro.target;
        if (!text) throw new Error('El texto del botón está vacío');
        const script = [
          'Add-Type -AssemblyName System.Windows.Forms',
          `Set-Clipboard -Value ${psQuote(text)}`,
          'Start-Sleep -Milliseconds 80',
          "[System.Windows.Forms.SendKeys]::SendWait('^v')",
          "Write-Output 'OK'",
        ].join('\n');
        await this.runPs(script);
        return `Texto escrito (${text.length} caracteres)`;
      }

      default:
        throw new Error(`Tipo de botón no soportado: ${String(macro.kind)}`);
    }
  }

  dispose(): void {
    // Nothing persistent to tear down
  }
}
