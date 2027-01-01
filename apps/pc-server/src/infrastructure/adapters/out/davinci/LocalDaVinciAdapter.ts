import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  INITIAL_DAVINCI_STATE,
  type DaVinciEditOp,
  type DaVinciMarkerColor,
  type DaVinciPage,
  type DaVinciState,
  type DaVinciTransportAction,
} from '@artag/contracts';
import type { DaVinciPort } from '../../../../domain/ports/out/DaVinciPort.js';

const RESOLVE_CANDIDATE_PATHS = [
  'C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe',
  'C:\\Program Files (x86)\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe',
];

// Win32 Virtual-Key codes (layout-independent, never leaves Shift/Caps stuck)
const VK = {
  BACK: 0x08,
  SHIFT: 0x10,
  CONTROL: 0x11,
  MENU: 0x12, // Alt
  SPACE: 0x20,
  UP: 0x26,
  DOWN: 0x28,
  D2: 0x32,
  D3: 0x33,
  D4: 0x34,
  D5: 0x35,
  D6: 0x36,
  D7: 0x37,
  D8: 0x38,
  A: 0x41,
  B: 0x42,
  D: 0x44,
  F: 0x46,
  G: 0x47,
  I: 0x49,
  J: 0x4a,
  K: 0x4b,
  L: 0x4c,
  M: 0x4d,
  N: 0x4e,
  O: 0x4f,
  S: 0x53,
  Z: 0x5a,
} as const;

interface KeyChord {
  mods?: number[];
  key: number;
}

const PAGE_CHORDS: Record<DaVinciPage, KeyChord> = {
  media: { mods: [VK.SHIFT], key: VK.D2 },
  cut: { mods: [VK.SHIFT], key: VK.D3 },
  edit: { mods: [VK.SHIFT], key: VK.D4 },
  fusion: { mods: [VK.SHIFT], key: VK.D5 },
  color: { mods: [VK.SHIFT], key: VK.D6 },
  fairlight: { mods: [VK.SHIFT], key: VK.D7 },
  deliver: { mods: [VK.SHIFT], key: VK.D8 },
};

const TRANSPORT_CHORDS: Record<DaVinciTransportAction, KeyChord> = {
  play_pause: { key: VK.SPACE },
  stop: { key: VK.K },
  shuttle_back: { key: VK.J },
  shuttle_forward: { key: VK.L },
  prev_edit: { key: VK.UP },
  next_edit: { key: VK.DOWN },
  mark_in: { key: VK.I },
  mark_out: { key: VK.O },
};

const EDIT_CHORDS: Record<DaVinciEditOp, KeyChord> = {
  razor: { mods: [VK.CONTROL], key: VK.B },
  undo: { mods: [VK.CONTROL], key: VK.Z },
  redo: { mods: [VK.CONTROL, VK.SHIFT], key: VK.Z },
  ripple_delete: { key: VK.BACK },
  zoom_fit: { mods: [VK.SHIFT], key: VK.Z },
  tool_select: { key: VK.A },
  tool_blade: { key: VK.B },
  toggle_snap: { key: VK.N },
  bypass_color: { mods: [VK.SHIFT], key: VK.D },
  fullscreen: { mods: [VK.CONTROL], key: VK.F },
  save_project: { mods: [VK.CONTROL], key: VK.S },
};

function findResolveExe(): string | null {
  for (const p of RESOLVE_CANDIDATE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function isResolveRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'tasklist',
      ['/FI', 'IMAGENAME eq Resolve.exe', '/NH'],
      { windowsHide: true, timeout: 4000 },
      (err, stdout) => {
        if (err) {
          resolve(false);
          return;
        }
        resolve(stdout.toLowerCase().includes('resolve.exe'));
      }
    );
  });
}

/**
 * Focuses DaVinci Resolve and sends an exact Win32 Virtual-Key chord.
 * Guarantees modifier KEYUP in finally{} so Shift/Ctrl/Alt/CapsLock never get stuck.
 */
function sendResolveChord(chord: KeyChord | null): Promise<boolean> {
  const modsCsv = (chord?.mods || []).join(',');
  const mainKey = chord ? String(chord.key) : '0';

  const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ArtagDvInput {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const uint KEYEVENTF_KEYUP = 0x0002;
  public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
  public static void SendDown(byte vk) {
    byte scan = (byte)MapVirtualKey(vk, 0);
    uint ext = (vk == 0x26 || vk == 0x28) ? KEYEVENTF_EXTENDEDKEY : 0;
    keybd_event(vk, scan, ext, UIntPtr.Zero);
  }
  public static void SendUp(byte vk) {
    byte scan = (byte)MapVirtualKey(vk, 0);
    uint ext = (vk == 0x26 || vk == 0x28) ? KEYEVENTF_EXTENDEDKEY : 0;
    keybd_event(vk, scan, ext | KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
"@
$p = Get-Process -Name "Resolve" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { exit 2 }
[void][ArtagDvInput]::ShowWindow($p.MainWindowHandle, 9)
[void][ArtagDvInput]::SetForegroundWindow($p.MainWindowHandle)
Start-Sleep -Milliseconds 140
$key = [int]$env:ARTAG_DV_KEY
if ($key -gt 0) {
  $mods = @()
  if ($env:ARTAG_DV_MODS) {
    $mods = $env:ARTAG_DV_MODS -split ',' | Where-Object { $_ -ne '' } | ForEach-Object { [byte][int]$_ }
  }
  try {
    foreach ($m in $mods) { [ArtagDvInput]::SendDown($m); Start-Sleep -Milliseconds 20 }
    [ArtagDvInput]::SendDown([byte]$key)
    Start-Sleep -Milliseconds 40
    [ArtagDvInput]::SendUp([byte]$key)
  } finally {
    [Array]::Reverse($mods)
    foreach ($m in $mods) { [ArtagDvInput]::SendUp($m) }
  }
}
exit 0
`;
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        timeout: 6000,
        env: { ...process.env, ARTAG_DV_MODS: modsCsv, ARTAG_DV_KEY: mainKey },
      },
      (err) => resolve(!err)
    );
  });
}

/**
 * Local Windows adapter for DaVinci Resolve Free.
 * Uses process detection + layout-independent Win32 keybd_event chords.
 */
export class LocalDaVinciAdapter implements DaVinciPort {
  private readonly exePath: string | null;

  constructor() {
    this.exePath = findResolveExe();
  }

  isInstalled(): boolean {
    return Boolean(this.exePath);
  }

  async getStatus(): Promise<DaVinciState> {
    const installed = this.isInstalled();
    const running = installed ? await isResolveRunning() : false;
    return {
      ...INITIAL_DAVINCI_STATE,
      installed,
      running,
      connected: running,
      updatedAt: Date.now(),
    };
  }

  async launch(): Promise<boolean> {
    if (!this.exePath) return false;
    try {
      const child = spawn(this.exePath, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
      return true;
    } catch {
      return false;
    }
  }

  async focus(): Promise<boolean> {
    return sendResolveChord(null);
  }

  async switchPage(page: DaVinciPage): Promise<boolean> {
    const chord = PAGE_CHORDS[page];
    if (!chord) return false;
    return sendResolveChord(chord);
  }

  async transport(action: DaVinciTransportAction): Promise<boolean> {
    const chord = TRANSPORT_CHORDS[action];
    if (!chord) return false;
    return sendResolveChord(chord);
  }

  async editOp(op: DaVinciEditOp): Promise<boolean> {
    const chord = EDIT_CHORDS[op];
    if (!chord) return false;
    return sendResolveChord(chord);
  }

  async addMarker(_color: DaVinciMarkerColor, _note?: string): Promise<boolean> {
    return sendResolveChord({ key: VK.M });
  }

  async startRender(): Promise<boolean> {
    return sendResolveChord(PAGE_CHORDS.deliver);
  }

  async captureStill(): Promise<boolean> {
    return sendResolveChord({ mods: [VK.CONTROL, VK.MENU], key: VK.G });
  }

  async openVideosFolder(): Promise<boolean> {
    try {
      const dir = path.join(os.homedir(), 'Videos');
      const child = spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' });
      child.unref();
      return true;
    } catch {
      return false;
    }
  }
}
