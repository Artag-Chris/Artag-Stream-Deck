export function buildSteamModalInstallerScript(driveIndex: number): string {
  const idx = Math.min(10, Math.max(0, Math.floor(driveIndex)));
  return `
$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class SteamModalInstaller {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT pt);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);

  private static IntPtr FindMainSteamWindow() {
    IntPtr best = IntPtr.Zero;
    int bestArea = 0;
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      try {
        var proc = Process.GetProcessById((int)pid);
        var pn = proc.ProcessName.ToLowerInvariant();
        if (pn != "steamwebhelper" && pn != "steam") return true;
      } catch { return true; }

      var cb = new StringBuilder(128);
      GetClassName(hWnd, cb, cb.Capacity);
      if (cb.ToString() != "SDL_app") return true;

      RECT r;
      if (!GetWindowRect(hWnd, out r)) return true;
      int w = r.Right - r.Left;
      int h = r.Bottom - r.Top;
      if (w >= 700 && h >= 500 && (w * h) > bestArea) {
        bestArea = w * h;
        best = hWnd;
      }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  private static void ClickAt(int x, int y) {
    SetCursorPos(x, y);
    Thread.Sleep(70);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    Thread.Sleep(35);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }

  public static void Run(int driveIndex) {
    SetProcessDPIAware();
    IntPtr steamWin = IntPtr.Zero;
    for (int i = 0; i < 15; i++) {
      steamWin = FindMainSteamWindow();
      if (steamWin != IntPtr.Zero) break;
      Thread.Sleep(200);
    }
    if (steamWin == IntPtr.Zero) return;

    if (IsIconic(steamWin)) ShowWindow(steamWin, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(steamWin);
    Thread.Sleep(450);

    int clickDriveX = -99999, clickDriveY = -99999;
    int clickBtnX = -99999, clickBtnY = -99999;

    for (int attempt = 0; attempt < 24; attempt++) {
      SetForegroundWindow(steamWin);
      RECT r;
      if (!GetWindowRect(steamWin, out r)) { Thread.Sleep(250); continue; }
      int w = r.Right - r.Left;
      int hgt = r.Bottom - r.Top;
      if (w < 700 || hgt < 500) { Thread.Sleep(250); continue; }

      using (var bmp = new Bitmap(w, hgt)) {
        using (var g = Graphics.FromImage(bmp)) {
          g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(w, hgt));
        }

        int cx = w / 2;
        int cy = hgt / 2;
        var bgTop = bmp.GetPixel(cx, 75);
        var bgLeft = bmp.GetPixel(65, cy);
        bool isDimmed = (bgTop.R < 22 && bgTop.G < 22 && bgTop.B < 26) &&
                        (bgLeft.R < 22 && bgLeft.G < 22 && bgLeft.B < 26);
        if (!isDimmed) { Thread.Sleep(250); continue; }

        int tE = -1, bE = -1, lE = -1, rE = -1;
        for (int y = 60; y < hgt - 40; y++) {
          var c = bmp.GetPixel(cx, y);
          if (c.R > 25 && c.G > 25 && c.B > 30) { tE = y; break; }
        }
        for (int y = hgt - 40; y > 60; y--) {
          var c = bmp.GetPixel(cx, y);
          if (c.R > 25 && c.G > 25 && c.B > 30) { bE = y; break; }
        }
        if (tE < 0 || bE < 0 || (bE - tE) < 280) { Thread.Sleep(250); continue; }

        int midY = (tE + bE) / 2;
        for (int x = 40; x < w - 40; x++) {
          var c = bmp.GetPixel(x, midY);
          if (c.R > 25 && c.G > 25 && c.B > 30) { lE = x; break; }
        }
        for (int x = w - 40; x > 40; x--) {
          var c = bmp.GetPixel(x, midY);
          if (c.R > 25 && c.G > 25 && c.B > 30) { rE = x; break; }
        }
        int mW = rE - lE;
        int mH = bE - tE;
        if (mW < 400 || mW > 950 || mH < 280 || mH > 820) { Thread.Sleep(250); continue; }

        long sumX = 0, sumY = 0, cnt = 0;
        for (int y = bE - 90; y < bE - 15; y += 2) {
          for (int x = lE + 35; x < lE + (int)(mW * 0.56); x += 4) {
            var c = bmp.GetPixel(x, y);
            if (c.B > 165 && (c.B - c.R) > 65) {
              sumX += x; sumY += y; cnt++;
            }
          }
        }
        if (cnt < 80) { Thread.Sleep(250); continue; }

        int sampleX = lE + (int)(mW * 0.45);
        var rows = new List<int>();
        int inRowStart = -1;
        for (int y = tE + (int)(mH * 0.38); y < bE - 85; y++) {
          var c = bmp.GetPixel(sampleX, y);
          bool isCard = (c.B > 180 && (c.B - c.R) > 80) || (c.R >= 55 && c.G >= 60 && c.B >= 72);
          if (isCard) {
            if (inRowStart < 0) inRowStart = y;
          } else {
            if (inRowStart >= 0 && (y - inRowStart) >= 24) {
              rows.Add((inRowStart + y) / 2);
            }
            inRowStart = -1;
          }
        }
        if (inRowStart >= 0 && (bE - 85 - inRowStart) >= 24) {
          rows.Add((inRowStart + bE - 85) / 2);
        }

        int chosenLocalY = rows.Count > 0
          ? rows[Math.Min(driveIndex, rows.Count - 1)]
          : tE + (int)(mH * 0.555) + (driveIndex * 54);

        clickDriveX = r.Left + sampleX;
        clickDriveY = r.Top + chosenLocalY;
        clickBtnX = r.Left + (int)(sumX / cnt);
        clickBtnY = r.Top + (int)(sumY / cnt);
        break;
      }
    }

    if (clickBtnX == -99999) return;

    POINT orig;
    GetCursorPos(out orig);
    ClickAt(clickDriveX, clickDriveY);
    Thread.Sleep(320);
    ClickAt(clickBtnX, clickBtnY);
    Thread.Sleep(120);
    SetCursorPos(orig.X, orig.Y);
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
[SteamModalInstaller]::Run(${idx})
`;
}

export function buildSteamChatSenderScript(cleanSteamId: string, message: string): string {
  const b64 = Buffer.from(message, 'utf8').toString('base64');
  return `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class SteamChatSender {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void PasteAndSend() {
    Thread.Sleep(700);
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x56, 0, 0, UIntPtr.Zero);
    keybd_event(0x56, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
    Thread.Sleep(150);
    keybd_event(0x0D, 0, 0, UIntPtr.Zero);
    keybd_event(0x0D, 0, 2, UIntPtr.Zero);
  }
}
"@
$bytes = [System.Convert]::FromBase64String('${b64}')
$text = [System.Text.Encoding]::UTF8.GetString($bytes)
Set-Clipboard -Value $text
Start-Process 'steam://friends/message/${cleanSteamId}'
[SteamChatSender]::PasteAndSend()
`;
}
