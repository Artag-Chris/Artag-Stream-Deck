import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { resolveFfmpegBinary } from './LocalScreenshotAdapter.js';
import type {
  DesktopFrame,
  DesktopMouseButton,
  RemoteDesktopPort,
} from '../../../../domain/ports/out/RemoteDesktopPort.js';

const FIRST_FRAME_TIMEOUT_MS = 8000;
const FRAME_IDLE_MS = 15000;
const INPUT_TIMEOUT_MS = 6000;
const MAX_TEXT_LENGTH = 300;

const JPEG_SOI = Buffer.from([0xff, 0xd8]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);

const FFMPEG_STREAM_ARGS = [
  '-hide_banner',
  '-loglevel',
  'error',
  '-nostdin',
  '-f',
  'gdigrab',
  '-framerate',
  '5',
  '-draw_mouse',
  '1',
  '-i',
  'desktop',
  '-vf',
  'scale=1024:-2',
  '-c:v',
  'mjpeg',
  '-q:v',
  '7',
  '-f',
  'mjpeg',
  'pipe:1',
];

/** Teclas lógicas permitidas (lista blanca) → código virtual de Windows y modificador opcional. */
export const DESKTOP_KEY_CODES: Record<string, { vk: number; mod?: number }> = {
  enter: { vk: 0x0d },
  esc: { vk: 0x1b },
  tab: { vk: 0x09 },
  backspace: { vk: 0x08 },
  delete: { vk: 0x2e },
  space: { vk: 0x20 },
  up: { vk: 0x26 },
  down: { vk: 0x28 },
  left: { vk: 0x25 },
  right: { vk: 0x27 },
  home: { vk: 0x24 },
  end: { vk: 0x23 },
  f2: { vk: 0x71 },
  f5: { vk: 0x74 },
  ctrl_a: { vk: 0x41, mod: 0x11 },
  ctrl_c: { vk: 0x43, mod: 0x11 },
  ctrl_v: { vk: 0x56, mod: 0x11 },
  ctrl_x: { vk: 0x58, mod: 0x11 },
  ctrl_z: { vk: 0x5a, mod: 0x11 },
  ctrl_s: { vk: 0x53, mod: 0x11 },
  alt_f4: { vk: 0x73, mod: 0x12 },
  shift_delete: { vk: 0x2e, mod: 0x10 },
};

const INPUT_HELPER_INIT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class ArtagDesktopInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)]
  public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll", SetLastError = true)]
  public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  static ArtagDesktopInput() { SetProcessDPIAware(); }

  public static void MoveMicro(int mx, int my) {
    double nx = Math.Max(0, Math.Min(100000, mx)) / 100000.0;
    double ny = Math.Max(0, Math.Min(100000, my)) / 100000.0;
    int w = GetSystemMetrics(0);
    int h = GetSystemMetrics(1);
    if (w < 2) w = 1920;
    if (h < 2) h = 1080;
    int x = (int)Math.Round(nx * (w - 1));
    int y = (int)Math.Round(ny * (h - 1));
    SetCursorPos(x, y);
  }

  public static void Button(string btn, bool down) {
    uint flag;
    if (btn == "right") flag = down ? 0x0008u : 0x0010u;
    else flag = down ? 0x0002u : 0x0004u;
    mouse_event(flag, 0, 0, 0, UIntPtr.Zero);
  }

  public static void ButtonAt(string btn, bool down, int mx, int my) {
    MoveMicro(mx, my);
    System.Threading.Thread.Sleep(15);
    Button(btn, down);
  }

  public static void ClickMicro(string btn, int mx, int my) {
    MoveMicro(mx, my);
    System.Threading.Thread.Sleep(25);
    Button(btn, true);
    System.Threading.Thread.Sleep(25);
    Button(btn, false);
  }

  public static void DoubleClickMicro(int mx, int my) {
    ClickMicro("left", mx, my);
    System.Threading.Thread.Sleep(90);
    ClickMicro("left", mx, my);
  }

  public static void ScrollMicro(int delta, int mx, int my) {
    MoveMicro(mx, my);
    System.Threading.Thread.Sleep(20);
    mouse_event(0x0800u, 0, 0, unchecked((uint)delta), UIntPtr.Zero);
  }

  public static void Key(int vk, int mod) {
    if (mod != 0) keybd_event((byte)mod, 0, 0, UIntPtr.Zero);
    keybd_event((byte)vk, 0, 0, UIntPtr.Zero);
    keybd_event((byte)vk, 0, 2, UIntPtr.Zero);
    if (mod != 0) keybd_event((byte)mod, 0, 2, UIntPtr.Zero);
  }

  private static void SendUnicodeChar(char ch) {
    INPUT[] inputs = new INPUT[2];
    inputs[0].type = 1;
    inputs[0].u.ki.wVk = 0;
    inputs[0].u.ki.wScan = ch;
    inputs[0].u.ki.dwFlags = 0x0004;
    inputs[1] = inputs[0];
    inputs[1].u.ki.dwFlags = 0x0004 | 0x0002;
    SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void TypeText(string text) {
    if (text == null) return;
    foreach (char ch in text) {
      if (ch == '\\r') continue;
      if (ch == '\\n') { Key(0x0D, 0); System.Threading.Thread.Sleep(25); continue; }
      SendUnicodeChar(ch);
      System.Threading.Thread.Sleep(8);
    }
  }
}
"@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output "__READY__"
`;

interface FrameWaiter {
  resolve: (frame: DesktopFrame) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

interface InputTask {
  script: string;
  marker: string;
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface LocalRemoteDesktopAdapterOptions {
  /** Ruta explícita a ffmpeg; por defecto se usa el del PATH o el enlace de WinGet. */
  ffmpegPath?: string;
}

/** Lee las dimensiones (SOF) de un JPEG sin necesitar librerías externas. */
export function parseJpegSize(buf: Uint8Array): { width: number; height: number } {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const len = b.readUInt16BE(i + 2);
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return { width: 0, height: 0 };
}

function toMicro(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} inválida`);
  }
  return Math.round(Math.max(0, Math.min(1, value)) * 100000);
}

function normalizeButton(button: string): DesktopMouseButton {
  if (button === 'left' || button === 'right') return button;
  throw new Error('Botón de ratón inválido');
}

/**
 * Escritorio remoto local para Windows:
 * - Vídeo: proceso ffmpeg (gdigrab → MJPEG escalado a 1024px) con último fotograma cacheado.
 * - Entrada: helper PowerShell persistente con P/Invoke (ratón, rueda, teclado y texto Unicode).
 */
export class LocalRemoteDesktopAdapter implements RemoteDesktopPort {
  private readonly ffmpeg: string;
  private disposed = false;

  private ffmpegProc: ChildProcessWithoutNullStreams | null = null;
  private ffmpegBuffer: Buffer = Buffer.alloc(0);
  private ffmpegStderr = '';
  private ffmpegError: Error | null = null;
  private latestFrame: DesktopFrame | null = null;
  private frameWaiters: FrameWaiter[] = [];
  private lastFrameAccess = 0;
  private idleTimer: ReturnType<typeof setInterval> | null = null;

  private inputProc: ChildProcessWithoutNullStreams | null = null;
  private inputReady = false;
  private inputReadyPromise: Promise<void> | null = null;
  private inputRejectReady: ((err: Error) => void) | null = null;
  private inputBuffer = '';
  private inputQueue: InputTask[] = [];
  private inputActive: InputTask | null = null;
  private inputCounter = 0;

  constructor(options: LocalRemoteDesktopAdapterOptions = {}) {
    this.ffmpeg = resolveFfmpegBinary(options.ffmpegPath);
    this.idleTimer = setInterval(() => this.checkIdle(), 3000);
    this.idleTimer.unref?.();
  }

  private checkIdle(): void {
    if (!this.ffmpegProc) return;
    if (this.frameWaiters.length > 0) return;
    if (Date.now() - this.lastFrameAccess < FRAME_IDLE_MS) return;
    this.stopFfmpeg();
  }

  private ensureFfmpeg(): void {
    if (this.disposed) throw new Error('El escritorio remoto no está disponible');
    if (this.ffmpegProc) return;

    this.ffmpegError = null;
    this.ffmpegStderr = '';
    this.ffmpegBuffer = Buffer.alloc(0);
    this.latestFrame = null;

    const proc = spawn(this.ffmpeg, FFMPEG_STREAM_ARGS, { windowsHide: true });
    this.ffmpegProc = proc;

    proc.stdout.on('data', (chunk: Buffer) => {
      if (this.ffmpegProc !== proc) return;
      this.appendFfmpegData(chunk);
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      this.ffmpegStderr = (this.ffmpegStderr + chunk.toString('utf8')).slice(-600);
    });
    proc.on('error', (err: NodeJS.ErrnoException) => {
      if (this.ffmpegProc !== proc) return;
      const message =
        err.code === 'ENOENT'
          ? 'No se encontró ffmpeg para ver el escritorio. Instálalo con: winget install Gyan.FFmpeg'
          : err.message || 'No se pudo iniciar la captura del escritorio';
      this.failFfmpeg(new Error(message));
    });
    proc.on('exit', () => {
      if (this.ffmpegProc !== proc) return;
      const detail = this.ffmpegStderr.trim().split(/\r?\n/).pop() || '';
      this.failFfmpeg(new Error(detail || 'La vista en vivo del escritorio se detuvo'));
    });
  }

  private failFfmpeg(err: Error): void {
    const proc = this.ffmpegProc;
    this.ffmpegProc = null;
    this.ffmpegError = err;
    this.latestFrame = null;
    this.ffmpegBuffer = Buffer.alloc(0);
    if (proc && !proc.killed) {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
    const waiters = this.frameWaiters.splice(0);
    for (const waiter of waiters) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(err);
    }
  }

  private stopFfmpeg(): void {
    const proc = this.ffmpegProc;
    this.ffmpegProc = null;
    this.latestFrame = null;
    this.ffmpegBuffer = Buffer.alloc(0);
    if (proc && !proc.killed) {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
  }

  private appendFfmpegData(chunk: Buffer): void {
    this.ffmpegBuffer =
      this.ffmpegBuffer.length > 0 ? Buffer.concat([this.ffmpegBuffer, chunk]) : chunk;
    let offset = 0;
    while (this.ffmpegBuffer.length - offset >= 4) {
      const soi = this.ffmpegBuffer.indexOf(JPEG_SOI, offset);
      if (soi === -1) {
        offset = Math.max(offset, this.ffmpegBuffer.length - 1);
        break;
      }
      const eoi = this.ffmpegBuffer.indexOf(JPEG_EOI, soi + 2);
      if (eoi === -1) {
        offset = soi;
        break;
      }
      this.handleJpeg(this.ffmpegBuffer.subarray(soi, eoi + 2));
      offset = eoi + 2;
    }
    this.ffmpegBuffer =
      offset >= this.ffmpegBuffer.length
        ? Buffer.alloc(0)
        : Buffer.from(this.ffmpegBuffer.subarray(offset));
  }

  private handleJpeg(jpeg: Buffer): void {
    const size = parseJpegSize(jpeg);
    if (!size.width || !size.height) return;
    const frame: DesktopFrame = {
      data: Uint8Array.from(jpeg),
      contentType: 'image/jpeg',
      width: size.width,
      height: size.height,
      capturedAt: Date.now(),
    };
    this.latestFrame = frame;
    this.ffmpegError = null;
    const waiters = this.frameWaiters.splice(0);
    for (const waiter of waiters) waiter.resolve(frame);
  }

  async getFrame(): Promise<DesktopFrame> {
    if (this.disposed) throw new Error('El escritorio remoto no está disponible');
    this.lastFrameAccess = Date.now();
    this.ensureFfmpeg();
    if (this.latestFrame) return this.latestFrame;

    return new Promise<DesktopFrame>((resolve, reject) => {
      const waiter: FrameWaiter = {
        resolve: (frame) => {
          if (waiter.timer) clearTimeout(waiter.timer);
          resolve(frame);
        },
        reject: (err) => {
          if (waiter.timer) clearTimeout(waiter.timer);
          reject(err);
        },
        timer: null,
      };
      waiter.timer = setTimeout(() => {
        const idx = this.frameWaiters.indexOf(waiter);
        if (idx >= 0) this.frameWaiters.splice(idx, 1);
        reject(
          new Error(this.ffmpegError?.message || 'El escritorio del PC no respondió a tiempo')
        );
      }, FIRST_FRAME_TIMEOUT_MS);
      this.frameWaiters.push(waiter);
    });
  }

  // ------------------------- Entrada (ratón / teclado) -------------------------

  private ensureInput(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('El escritorio remoto no está disponible'));
    if (this.inputProc && this.inputReadyPromise) return this.inputReadyPromise;

    this.inputReady = false;
    this.inputBuffer = '';
    const proc = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', '-'],
      { windowsHide: true }
    );
    this.inputProc = proc;
    let stderrText = '';
    proc.stdin.on('error', () => {});
    proc.stderr.on('data', (chunk: Buffer) => {
      stderrText = (stderrText + chunk.toString('utf8')).slice(-500);
    });

    const readyPromise = new Promise<void>((resolve, reject) => {
      this.inputRejectReady = reject;
      let readyResolved = false;

      proc.stdout.on('data', (chunk: Buffer) => {
        if (this.inputProc !== proc) return;
        this.inputBuffer += chunk.toString('utf8');
        let idx: number;
        while ((idx = this.inputBuffer.indexOf('\n')) !== -1) {
          const line = this.inputBuffer.slice(0, idx).replace(/\r$/, '');
          this.inputBuffer = this.inputBuffer.slice(idx + 1);
          if (!this.inputReady) {
            if (line === '__READY__') {
              this.inputReady = true;
              this.inputRejectReady = null;
              readyResolved = true;
              resolve();
              this.pumpInput();
            }
            continue;
          }
          const active = this.inputActive;
          if (active && line.startsWith(active.marker)) {
            this.inputActive = null;
            if (active.timer) clearTimeout(active.timer);
            const payload = line.slice(active.marker.length);
            if (payload.startsWith('__ERR__:')) {
              active.reject(new Error(payload.slice('__ERR__:'.length)));
            } else {
              active.resolve();
            }
            this.pumpInput();
          }
        }
      });
      proc.stderr.on('data', () => {});
      proc.on('error', (err: Error) => {
        if (this.inputProc !== proc) return;
        if (!readyResolved) {
          readyResolved = true;
          reject(err);
        }
        this.failInput(new Error(err.message || 'No se pudo iniciar PowerShell'));
      });
      proc.on('exit', () => {
        if (this.inputProc !== proc) return;
        const err = new Error(
          stderrText.trim().split(/\r?\n/).pop() ||
            'El control de entrada del escritorio se cerró'
        );
        if (!readyResolved) {
          readyResolved = true;
          reject(err);
        }
        this.failInput(err);
      });
      proc.stdin.write(INPUT_HELPER_INIT + '\n');
    });
    this.inputReadyPromise = readyPromise;
    // Evita rechazos sin manejar si el proceso falla antes de que alguien espere.
    readyPromise.catch(() => {});
    return readyPromise;
  }

  private failInput(err: Error): void {
    const proc = this.inputProc;
    const readyReject = this.inputRejectReady;
    this.inputProc = null;
    this.inputReady = false;
    this.inputReadyPromise = null;
    this.inputRejectReady = null;
    this.inputBuffer = '';
    if (proc && !proc.killed) {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
    readyReject?.(err);
    const active = this.inputActive;
    this.inputActive = null;
    const queued = this.inputQueue.splice(0);
    if (active) this.rejectInputTask(active, err);
    for (const task of queued) this.rejectInputTask(task, err);
  }

  private rejectInputTask(task: InputTask, err: Error): void {
    if (task.timer) clearTimeout(task.timer);
    task.reject(err);
  }

  private pumpInput(): void {
    if (!this.inputReady || !this.inputProc || this.inputActive || this.inputQueue.length === 0) {
      return;
    }
    const task = this.inputQueue.shift()!;
    task.marker = `__ARTAG_DESK_${++this.inputCounter}__:`;
    this.inputActive = task;
    const wrapped = `
try {
  $__res = & { ${task.script} }
  Write-Output ("${task.marker}" + ($__res -join ""))
} catch {
  Write-Output ("${task.marker}__ERR__:" + $_.Exception.Message)
}
`;
    this.inputProc.stdin.write(wrapped + '\n');
  }

  private async runInput(script: string): Promise<void> {
    await this.ensureInput();
    await new Promise<void>((resolve, reject) => {
      const task: InputTask = { script, marker: '', resolve, reject, timer: null };
      task.timer = setTimeout(() => {
        const err = new Error('El PC no respondió a la orden de entrada');
        if (this.inputActive === task) {
          this.failInput(err);
        } else {
          const idx = this.inputQueue.indexOf(task);
          if (idx >= 0) this.inputQueue.splice(idx, 1);
          this.rejectInputTask(task, err);
        }
      }, INPUT_TIMEOUT_MS);
      this.inputQueue.push(task);
      this.pumpInput();
    });
  }

  async movePointer(nx: number, ny: number): Promise<void> {
    const mx = toMicro(nx, 'Coordenada X');
    const my = toMicro(ny, 'Coordenada Y');
    await this.runInput(`[ArtagDesktopInput]::MoveMicro(${mx}, ${my}); 'OK'`);
  }

  async pointerButton(
    button: DesktopMouseButton,
    down: boolean,
    nx: number,
    ny: number
  ): Promise<void> {
    const btn = normalizeButton(button);
    const mx = toMicro(nx, 'Coordenada X');
    const my = toMicro(ny, 'Coordenada Y');
    await this.runInput(
      `[ArtagDesktopInput]::ButtonAt('${btn}', ${down ? '$true' : '$false'}, ${mx}, ${my}); 'OK'`
    );
  }

  async click(button: DesktopMouseButton, nx: number, ny: number): Promise<void> {
    const btn = normalizeButton(button);
    const mx = toMicro(nx, 'Coordenada X');
    const my = toMicro(ny, 'Coordenada Y');
    await this.runInput(`[ArtagDesktopInput]::ClickMicro('${btn}', ${mx}, ${my}); 'OK'`);
  }

  async doubleClick(nx: number, ny: number): Promise<void> {
    const mx = toMicro(nx, 'Coordenada X');
    const my = toMicro(ny, 'Coordenada Y');
    await this.runInput(`[ArtagDesktopInput]::DoubleClickMicro(${mx}, ${my}); 'OK'`);
  }

  async scroll(nx: number, ny: number, delta: number): Promise<void> {
    if (typeof delta !== 'number' || !Number.isFinite(delta) || Math.round(delta) === 0) {
      throw new Error('Delta de rueda inválido');
    }
    const mx = toMicro(nx, 'Coordenada X');
    const my = toMicro(ny, 'Coordenada Y');
    const d = Math.max(-1200, Math.min(1200, Math.round(delta)));
    await this.runInput(`[ArtagDesktopInput]::ScrollMicro(${d}, ${mx}, ${my}); 'OK'`);
  }

  async typeText(text: string): Promise<void> {
    if (typeof text !== 'string' || text.length === 0) throw new Error('Texto vacío');
    if (text.length > MAX_TEXT_LENGTH) {
      throw new Error(`Texto demasiado largo (máx. ${MAX_TEXT_LENGTH} caracteres)`);
    }
    const b64 = Buffer.from(text, 'utf8').toString('base64');
    await this.runInput(
      `[ArtagDesktopInput]::TypeText([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))); 'OK'`
    );
  }

  async pressKey(key: string): Promise<void> {
    const def = DESKTOP_KEY_CODES[String(key || '').toLowerCase()];
    if (!def) throw new Error(`Tecla no soportada: ${key}`);
    await this.runInput(`[ArtagDesktopInput]::Key(${def.vk}, ${def.mod ?? 0}); 'OK'`);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    const waiters = this.frameWaiters.splice(0);
    for (const waiter of waiters) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(new Error('Escritorio remoto cerrado'));
    }
    this.stopFfmpeg();
    this.failInput(new Error('Escritorio remoto cerrado'));
  }
}
