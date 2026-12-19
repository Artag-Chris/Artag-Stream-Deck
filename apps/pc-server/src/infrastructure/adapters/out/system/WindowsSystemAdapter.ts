import { execFile } from 'child_process';
import type {
  AudioStateSnapshot,
  SystemControlPort,
} from '../../../../domain/ports/out/SystemControlPort.js';

const CORE_AUDIO_CS = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class ArtagCoreAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  private class MMDeviceEnumeratorComObject {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceEnumerator {
    int NotImpl1();
    [PreserveSig]
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDevice {
    [PreserveSig]
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
  }

  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out int pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
    int GetMute(out bool pbMute);
  }

  private static IAudioEndpointVolume GetEndpoint(int dataFlow) {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
    IMMDevice dev;
    int hr = enumerator.GetDefaultAudioEndpoint(dataFlow, 1, out dev);
    if (hr != 0 || dev == null) return null;
    Guid iid = typeof(IAudioEndpointVolume).GUID;
    object obj;
    hr = dev.Activate(ref iid, 23, IntPtr.Zero, out obj);
    if (hr != 0 || obj == null) return null;
    return (IAudioEndpointVolume)obj;
  }

  public static string GetState() {
    int vol = 50;
    bool muted = false;
    bool micMuted = false;
    try {
      var render = GetEndpoint(0);
      if (render != null) {
        float level;
        render.GetMasterVolumeLevelScalar(out level);
        render.GetMute(out muted);
        vol = (int)Math.Round(level * 100);
      }
    } catch {}
    try {
      var capture = GetEndpoint(1);
      if (capture != null) {
        capture.GetMute(out micMuted);
      }
    } catch {}
    return vol + "|" + (muted ? "1" : "0") + "|" + (micMuted ? "1" : "0");
  }

  public static string SetVolume(int percent) {
    try {
      var render = GetEndpoint(0);
      if (render != null) {
        float scalar = Math.Max(0f, Math.Min(1f, percent / 100f));
        render.SetMasterVolumeLevelScalar(scalar, Guid.Empty);
        if (percent > 0) render.SetMute(false, Guid.Empty);
      }
    } catch {}
    return GetState();
  }

  public static string ToggleMute() {
    try {
      var render = GetEndpoint(0);
      if (render != null) {
        bool muted;
        render.GetMute(out muted);
        render.SetMute(!muted, Guid.Empty);
      }
    } catch {}
    return GetState();
  }

  public static string ToggleMicMute() {
    try {
      var capture = GetEndpoint(1);
      if (capture != null) {
        bool muted;
        capture.GetMute(out muted);
        capture.SetMute(!muted, Guid.Empty);
      }
    } catch {}
    return GetState();
  }
}
"@
`;

function runPs(script: string, timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout.trim());
      }
    );
  });
}

function parseAudioOutput(out: string): AudioStateSnapshot {
  const parts = out.trim().split('|');
  return {
    volume: Number(parts[0]) || 0,
    muted: parts[1] === '1',
    micMuted: parts[2] === '1',
  };
}

export class WindowsSystemAdapter implements SystemControlPort {
  async getAudioState(): Promise<AudioStateSnapshot> {
    const out = await runPs(`${CORE_AUDIO_CS}\n[ArtagCoreAudio]::GetState()`);
    return parseAudioOutput(out);
  }

  async setMasterVolume(volume: number): Promise<AudioStateSnapshot> {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    const out = await runPs(`${CORE_AUDIO_CS}\n[ArtagCoreAudio]::SetVolume(${clamped})`);
    return parseAudioOutput(out);
  }

  async adjustMasterVolume(delta: number): Promise<AudioStateSnapshot> {
    const cur = await this.getAudioState();
    return this.setMasterVolume(cur.volume + delta);
  }

  async toggleMasterMute(): Promise<AudioStateSnapshot> {
    const out = await runPs(`${CORE_AUDIO_CS}\n[ArtagCoreAudio]::ToggleMute()`);
    return parseAudioOutput(out);
  }

  async toggleMicMute(): Promise<AudioStateSnapshot> {
    const out = await runPs(`${CORE_AUDIO_CS}\n[ArtagCoreAudio]::ToggleMicMute()`);
    return parseAudioOutput(out);
  }

  async openTarget(target: string): Promise<void> {
    const safe = target.replace(/'/g, "''");
    await runPs(`Start-Process -FilePath '${safe}'`);
  }

  async monitorsOff(): Promise<void> {
    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ArtagMonitors {
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  public static void Off() {
    SendMessage(new IntPtr(0xffff), 0x0112, new IntPtr(0xF170), new IntPtr(2));
  }
}
"@
[ArtagMonitors]::Off()
`;
    await runPs(ps);
  }

  async minimizeAll(): Promise<void> {
    await runPs(`(New-Object -ComObject Shell.Application).MinimizeAll()`);
  }

  async closeActiveWindow(): Promise<void> {
    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ActiveWinClose {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  public static void Close() {
    IntPtr h = GetForegroundWindow();
    if (h != IntPtr.Zero) PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }
}
"@
[ActiveWinClose]::Close()
`;
    await runPs(ps);
  }

  async emptyRecycleBin(): Promise<void> {
    await runPs(`Clear-RecycleBin -Force -ErrorAction SilentlyContinue`);
  }

  async lockPc(): Promise<void> {
    await runPs(`rundll32.exe user32.dll,LockWorkStation`);
  }

  async sleepPc(): Promise<void> {
    await runPs(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)`
    );
  }

  async restartPc(): Promise<void> {
    await runPs(`shutdown /r /t 2`);
  }

  async shutdownPc(): Promise<void> {
    await runPs(`shutdown /s /t 2`);
  }

  async scheduleShutdown(minutes: number): Promise<void> {
    const secs = Math.max(60, Math.round(minutes * 60));
    await runPs(`shutdown /a 2>$null; shutdown /s /t ${secs}`);
  }

  async cancelShutdown(): Promise<void> {
    await runPs(`shutdown /a 2>$null`);
  }

  async restartSunshine(): Promise<void> {
    const ps = `
$svc = Get-Service -Name '*sunshine*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($svc) {
  Restart-Service -Name $svc.Name -Force -ErrorAction Stop
} else {
  Stop-Process -Name 'sunshine' -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  $exe = 'C:\\Program Files\\Sunshine\\sunshine.exe'
  if (Test-Path $exe) {
    Start-Process -FilePath $exe -WindowStyle Hidden
  } else {
    throw 'Sunshine no esta instalado en este PC'
  }
}
`;
    await runPs(ps, 15000);
  }
}
