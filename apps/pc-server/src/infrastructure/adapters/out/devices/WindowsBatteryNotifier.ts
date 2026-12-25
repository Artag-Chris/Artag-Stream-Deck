import { execFile } from 'child_process';

const TOAST_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$title = [System.Security.SecurityElement]::Escape($env:ARTAG_TOAST_TITLE)
$body = [System.Security.SecurityElement]::Escape($env:ARTAG_TOAST_BODY)
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$title</text><text>$body</text></binding></visual></toast>")
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Artag Stream Deck')
$notifier.Show($toast)
`;

export function notifyWindowsLowBattery(
  title: string,
  message: string
): void {
  if (process.platform !== 'win32') return;
  try {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', TOAST_SCRIPT],
      {
        timeout: 6000,
        windowsHide: true,
        env: {
          ...process.env,
          ARTAG_TOAST_TITLE: title,
          ARTAG_TOAST_BODY: message,
        },
      },
      () => {
        // best effort
      }
    );
  } catch {
    // ignore notifier errors
  }
}
