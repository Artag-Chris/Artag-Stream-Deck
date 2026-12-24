import { execFile } from 'child_process';
import os from 'os';
import { promisify } from 'util';
import type {
  BatteryStatus,
  DeviceInspection,
  HostDevice,
  PeripheralCategory,
  PeripheralDevice,
  PeripheralTransport,
} from '@artag/contracts';
import type { BtControlResult, DevicesPort } from '../../../../domain/ports/out/DevicesPort.js';

const execFileAsync = promisify(execFile);

interface RawPnpEntry {
  InstanceId?: string;
  FriendlyName?: string;
  Class?: string;
  Manufacturer?: string;
  Status?: string;
  Battery?: number | null;
}

interface RawScanOutput {
  hostBattery?: number | null;
  hostCharging?: boolean | null;
  devices?: RawPnpEntry[];
}

interface RawInspectOutput {
  InstanceId?: string;
  FriendlyName?: string;
  Class?: string;
  Manufacturer?: string;
  Status?: string;
  Battery?: number | null;
  Properties?: Record<string, string>;
}

const NOISE_NAME_PATTERNS = [
  /^microsoft bluetooth/i,
  /^enumerador de bluetooth/i,
  /^bluetooth device \(rfcomm/i,
  /^bluetooth device \(personal area/i,
  /^bluetooth le enumerator/i,
  /^bluetooth le generic attribute/i,
  /^service discovery service/i,
  /^generic access profile/i,
  /^generic attribute profile/i,
  /^device information service/i,
  /^servicio (cdp|de identificaci|de red de|nap de red)/i,
  /^proxy de servicio de streaming/i,
  /\btransporte avrcp\b/i,
  /\ba2dp snk\b/i,
  /^hid-compliant (vendor-defined|system|consumer|wireless radio)/i,
  /^dispositivo (compatible con hid|definido por el proveedor)/i,
  /^dispositivo de control del consumidor/i,
  /^controlador del sistema compatible con hid/i,
  /^usb composite device/i,
  /^usb input device/i,
  /^dispositivo de entrada usb/i,
  /^intel\(r\)|^amd |^realtek.*virtual/i,
  /^nvidia (virtual|high definition) audio/i,
  /^steam streaming/i,
  /^vb-audio/i,
  /^fxsound audio enhancer/i,
  /^iriun webcam/i,
  /^root\s+hub/i,
];

function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function slugId(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

function extractVidPid(instanceId: string): { vid?: string; pid?: string } {
  const vidMatch = instanceId.match(/VID[_&]([0-9A-Fa-f]{4})/);
  const pidMatch = instanceId.match(/PID[_&]([0-9A-Fa-f]{4})/);
  return {
    vid: vidMatch ? vidMatch[1].toUpperCase() : undefined,
    pid: pidMatch ? pidMatch[1].toUpperCase() : undefined,
  };
}

function extractBtAddress(instanceId: string): string | undefined {
  const match =
    instanceId.match(/DEV_([0-9A-Fa-f]{12})/i) ||
    instanceId.match(/BLUETOOTHDEVICE_([0-9A-Fa-f]{12})/i) ||
    instanceId.match(/[&_]([0-9A-Fa-f]{12})_C00000000/i);
  return match ? match[1].toUpperCase() : undefined;
}

function inferCategory(name: string, deviceClass: string): PeripheralCategory {
  const cls = deviceClass.toLowerCase();
  const n = name.toLowerCase();
  if (cls === 'wpd' || /iphone|android|pixel|galaxy|redmi|xiaomi|tablet|phone|celular/.test(n)) {
    return 'phone';
  }
  if (cls === 'diskdrive' || /flash|sd card|mass storage|usb drive|sandisk|kingston/.test(n)) {
    return 'storage';
  }
  if (cls === 'xboxcomposite' || cls === 'xboxperipherals' || /xbox|dualsense|dualshock|gamepad|controller|mando|control|joystick|8bitdo/.test(n)) {
    return 'gamepad';
  }
  if (cls === 'mouse' || /\bmouse\b|rat[oó]n|trackpad|touchpad/.test(n)) {
    return 'mouse';
  }
  if (cls === 'keyboard' || /keyboard|teclado/.test(n)) {
    return 'keyboard';
  }
  if (cls === 'media' || /headset|headphone|aud[ií]fono|airpod|buds|speaker|bafle|altavoz|soundbar|micr[oó]fono|mic\b|jbl|sony|bose|logitech.*g7|hyperx/.test(n)) {
    return 'audio';
  }
  if (/monitor|display|pantalla/.test(n)) {
    return 'display';
  }
  return 'other';
}

function inferTransport(instanceId: string, name: string, deviceClass: string): PeripheralTransport {
  const id = instanceId.toUpperCase();
  const n = name.toLowerCase();
  if (id.startsWith('BTHLE\\') || id.startsWith('BTHLEDEVICE\\')) return 'ble';
  if (id.startsWith('BTHENUM\\') || id.startsWith('BTH\\') || deviceClass.toLowerCase() === 'bluetooth') {
    return 'bluetooth';
  }
  if (/2\.4g|lightspeed|hyperspeed|slipstream|wireless receiver|nano receiver|unifying|bolt|dongle/.test(n)) {
    return 'dongle_24g';
  }
  if (id.startsWith('USB\\') || id.startsWith('HID\\VID_')) {
    return 'usb';
  }
  if (id.startsWith('ACPI\\') || id.startsWith('PS2')) {
    return 'wired';
  }
  return 'unknown';
}

function computeBatteryStatus(
  batteryPercent: number | null,
  transport: PeripheralTransport,
  charging = false,
): BatteryStatus {
  if (charging) return 'charging';
  if (batteryPercent !== null && Number.isFinite(batteryPercent)) {
    if (batteryPercent <= 10) return 'critical';
    if (batteryPercent <= 20) return 'low';
    return 'ok';
  }
  if (transport === 'wired') return 'not_applicable';
  return 'unknown';
}

function isNoiseDevice(entry: RawPnpEntry): boolean {
  const name = (entry.FriendlyName || '').trim();
  if (!name) return true;
  if ((entry.Class || '').toLowerCase() === 'diskdrive' && !/^USBSTOR\\/i.test(entry.InstanceId || '')) {
    return true;
  }
  return NOISE_NAME_PATTERNS.some((re) => re.test(name));
}

export class WindowsDevicesAdapter implements DevicesPort {
  private readonly hostId: string;
  private readonly hostName: string;

  constructor(hostName?: string) {
    this.hostName = hostName || os.hostname() || 'PC Windows';
    this.hostId = `pc_${slugId(this.hostName) || 'local'}`;
  }

  private async runPsJson<T>(script: string, timeoutMs = 15_000): Promise<T | null> {
    const encoded = encodePowerShell(script);
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return null;
    return JSON.parse(trimmed) as T;
  }

  async scanLocalHost(): Promise<HostDevice> {
    const now = Date.now();
    const script = `
$ErrorActionPreference = 'SilentlyContinue'
$battKey = '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2'
$hostBatt = $null
$hostChg = $null
$wmiBatt = Get-CimInstance -ClassName Win32_Battery | Select-Object -First 1
if ($wmiBatt) {
  $hostBatt = [int]$wmiBatt.EstimatedChargeRemaining
  $hostChg = ($wmiBatt.BatteryStatus -eq 2 -or $wmiBatt.BatteryStatus -eq 6)
}
$classes = @('Bluetooth','Mouse','Keyboard','HIDClass','MEDIA','XboxComposite','XboxPeripherals','WPD','DiskDrive')
$allDevs = @(Get-PnpDevice -PresentOnly | Where-Object { $classes -contains $_.Class })
$hfpDevs = @(Get-PnpDevice -PresentOnly -Class System | Where-Object { $_.InstanceId -like 'BTHENUM\\{0000111E-*' })
$battTargets = @(
  @($allDevs | Where-Object {
    $_.InstanceId -match '^(BTHENUM\\\\DEV_|BTHLE\\\\DEV_|BTHLEDEVICE\\\\|HID\\\\VID_|USB\\\\VID_)' -and
    $_.Class -in @('Bluetooth','Mouse','Keyboard','XboxComposite','XboxPeripherals')
  } | Select-Object -ExpandProperty InstanceId) +
  @($hfpDevs | Select-Object -ExpandProperty InstanceId)
) | Select-Object -Unique
$battMap = @{}
$macBattMap = @{}
if ($battTargets.Count -gt 0) {
  Get-PnpDeviceProperty -InstanceId $battTargets -KeyName $battKey -ErrorAction SilentlyContinue | ForEach-Object {
    if ($null -ne $_.Data) {
      $pct = [int]$_.Data
      $battMap[$_.InstanceId] = $pct
      if ($_.InstanceId -match '[&_]([0-9A-Fa-f]{12})_C00000000') {
        $macBattMap[$matches[1].ToUpper()] = $pct
      } elseif ($_.InstanceId -match 'DEV_([0-9A-Fa-f]{12})') {
        $macBattMap[$matches[1].ToUpper()] = $pct
      }
    }
  }
}
$devs = $allDevs | ForEach-Object {
  $b = $null
  if ($battMap.ContainsKey($_.InstanceId)) {
    $b = $battMap[$_.InstanceId]
  } elseif ($_.InstanceId -match 'DEV_([0-9A-Fa-f]{12})' -and $macBattMap.ContainsKey($matches[1].ToUpper())) {
    $b = $macBattMap[$matches[1].ToUpper()]
  } elseif ($_.InstanceId -match '[&_]([0-9A-Fa-f]{12})_C00000000' -and $macBattMap.ContainsKey($matches[1].ToUpper())) {
    $b = $macBattMap[$matches[1].ToUpper()]
  }
  [PSCustomObject]@{
    InstanceId = $_.InstanceId
    FriendlyName = $_.FriendlyName
    Class = $_.Class
    Manufacturer = $_.Manufacturer
    Status = $_.Status
    Battery = $b
  }
}
[PSCustomObject]@{
  hostBattery = $hostBatt
  hostCharging = $hostChg
  devices = @($devs)
} | ConvertTo-Json -Depth 4 -Compress
`;

    const raw = await this.runPsJson<RawScanOutput>(script, 30_000);
    const devices = raw?.devices ?? [];
    const seen = new Set<string>();
    const peripherals: PeripheralDevice[] = [];

    for (const entry of devices) {
      if (isNoiseDevice(entry)) continue;
      const name = (entry.FriendlyName || '').trim();
      const instanceId = (entry.InstanceId || '').trim();
      const deviceClass = (entry.Class || '').trim();
      const category = inferCategory(name, deviceClass);
      const transport = inferTransport(instanceId, name, deviceClass);

      // Deduplicate repeated child interfaces by normalized name + transport, keeping battery if present
      const dedupeKey = `${name.toLowerCase()}__${transport}`;
      if (seen.has(dedupeKey)) {
        const existing = peripherals.find(
          (p) => `${p.name.toLowerCase()}__${p.transport}` === dedupeKey,
        );
        if (existing && existing.batteryPercent === null && typeof entry.Battery === 'number') {
          existing.batteryPercent = Math.max(0, Math.min(100, entry.Battery));
          existing.batteryStatus = computeBatteryStatus(existing.batteryPercent, existing.transport);
          existing.source = 'pnp_battery';
        }
        continue;
      }
      seen.add(dedupeKey);

      const { vid, pid } = extractVidPid(instanceId);
      const address = extractBtAddress(instanceId);
      const batteryPercent =
        typeof entry.Battery === 'number' && Number.isFinite(entry.Battery)
          ? Math.max(0, Math.min(100, Math.round(entry.Battery)))
          : null;
      const hasStorage =
        deviceClass.toLowerCase() === 'wpd' ||
        (deviceClass.toLowerCase() === 'diskdrive' && /^USBSTOR\\/i.test(instanceId));

      peripherals.push({
        id: `${this.hostId}_${slugId(instanceId || name)}`,
        hostId: this.hostId,
        name,
        category,
        transport,
        connected: (entry.Status || 'OK').toUpperCase() === 'OK',
        batteryPercent,
        batteryStatus: computeBatteryStatus(batteryPercent, transport),
        source: batteryPercent !== null ? 'pnp_battery' : 'pnp',
        instanceId: instanceId || undefined,
        address,
        manufacturer: entry.Manufacturer?.trim() || undefined,
        vid,
        pid,
        hasStorage,
        updatedAt: now,
      });
    }

    peripherals.sort((a, b) => {
      if (a.batteryPercent !== null && b.batteryPercent === null) return -1;
      if (a.batteryPercent === null && b.batteryPercent !== null) return 1;
      return a.name.localeCompare(b.name);
    });

    return {
      id: this.hostId,
      name: this.hostName,
      kind: 'pc',
      online: true,
      batteryPercent:
        typeof raw?.hostBattery === 'number'
          ? Math.max(0, Math.min(100, Math.round(raw.hostBattery)))
          : null,
      charging: typeof raw?.hostCharging === 'boolean' ? raw.hostCharging : null,
      updatedAt: now,
      peripherals,
    };
  }

  async inspectDevice(instanceId: string, hostId: string): Promise<DeviceInspection | null> {
    if (!instanceId.trim()) return null;
    const escapedId = instanceId.replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'SilentlyContinue'
$id = '${escapedId}'
$dev = Get-PnpDevice -InstanceId $id | Select-Object -First 1
if (-not $dev) { return }
$battKey = '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2'
$b = $null
$propMap = @{}
$props = Get-PnpDeviceProperty -InstanceId $id -ErrorAction SilentlyContinue | Where-Object { $null -ne $_.Data -and $_.Data -ne '' }
foreach ($p in $props) {
  if ($p.KeyName -eq $battKey) { $b = [int]$p.Data }
  $k = $p.KeyName
  if ($k -in @('DEVPKEY_Device_DeviceDesc','DEVPKEY_Device_HardwareIds','DEVPKEY_Device_Service','DEVPKEY_Device_BusReportedDeviceDesc','DEVPKEY_Device_Manufacturer','DEVPKEY_Device_DriverVersion','DEVPKEY_Device_EnumeratorName','DEVPKEY_Device_PhysicalDeviceObjectName')) {
    $val = ($p.Data | Out-String).Trim()
    if ($val.Length -gt 240) { $val = $val.Substring(0, 240) }
    $propMap[$k] = $val
  }
}
[PSCustomObject]@{
  InstanceId = $dev.InstanceId
  FriendlyName = $dev.FriendlyName
  Class = $dev.Class
  Manufacturer = $dev.Manufacturer
  Status = $dev.Status
  Battery = $b
  Properties = $propMap
} | ConvertTo-Json -Depth 4 -Compress
`;
    const raw = await this.runPsJson<RawInspectOutput>(script, 15_000);
    if (!raw) return null;

    const name = (raw.FriendlyName || instanceId).trim();
    const deviceClass = (raw.Class || '').trim();
    const transport = inferTransport(raw.InstanceId || instanceId, name, deviceClass);
    const { vid, pid } = extractVidPid(raw.InstanceId || instanceId);
    const hasStorage =
      deviceClass.toLowerCase() === 'wpd' ||
      (deviceClass.toLowerCase() === 'diskdrive' && /^USBSTOR\\/i.test(raw.InstanceId || instanceId));
    const protocols = ['PnP'];
    if (transport === 'bluetooth' || transport === 'ble') protocols.push(transport.toUpperCase());
    if (deviceClass.toLowerCase() === 'hidclass' || /^HID\\/i.test(raw.InstanceId || instanceId)) {
      protocols.push('HID');
    }
    if (hasStorage) {
      protocols.push(deviceClass.toLowerCase() === 'wpd' ? 'MTP/WPD' : 'USB Mass Storage');
    }
    const batteryPercent =
      typeof raw.Battery === 'number' && Number.isFinite(raw.Battery)
        ? Math.max(0, Math.min(100, Math.round(raw.Battery)))
        : null;

    return {
      deviceId: `${hostId}_${slugId(raw.InstanceId || name)}`,
      hostId,
      name,
      category: inferCategory(name, deviceClass),
      transport,
      connected: (raw.Status || 'OK').toUpperCase() === 'OK',
      instanceId: raw.InstanceId || instanceId,
      deviceClass: deviceClass || undefined,
      manufacturer: raw.Manufacturer?.trim() || undefined,
      vid,
      pid,
      batteryPercent,
      batterySource: batteryPercent !== null ? 'DEVPKEY_Device_BatteryPercentage' : undefined,
      hasStorage,
      storageNote: hasStorage
        ? 'Expone almacenamiento accesible desde el Explorador de archivos del módulo System.'
        : 'Este periférico no expone sistema de archivos por USB/BT.',
      protocols,
      rawProperties: raw.Properties ?? {},
      inspectedAt: Date.now(),
    };
  }

  async disconnectDevice(instanceId?: string, address?: string): Promise<BtControlResult> {
    const cleanId = (instanceId || '').trim().replace(/'/g, "''");
    const cleanMac = (address || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
    const script = `
$ErrorActionPreference = 'SilentlyContinue'
$id = '${cleanId}'
$mac = '${cleanMac}'
$result = [PSCustomObject]@{ ok = $false; message = ''; needsUserAction = $false; openedSettings = $false }

$btcom = Get-Command btcom.exe -ErrorAction SilentlyContinue
if (-not $btcom) {
  $btFallback = 'C:\\Program Files (x86)\\Bluetooth Command Line Tools\\bin\\btcom.exe'
  if (Test-Path $btFallback) { $btcom = [PSCustomObject]@{ Source = $btFallback } }
}
if ($btcom -and $mac.Length -eq 12) {
  $fmtMac = ($mac -replace '(..)(?!$)','$1:')
  & $btcom.Source -b $fmtMac -r -s110b | Out-Null
  & $btcom.Source -b $fmtMac -r -s111e | Out-Null
  $result.ok = $true
  $result.message = 'Desconectado vía btcom en Windows'
  $result | ConvertTo-Json -Compress
  return
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin -and ($id -or $mac.Length -eq 12)) {
  $targets = @()
  if ($mac.Length -eq 12) {
    $targets = @(Get-PnpDevice -PresentOnly | Where-Object {
      $_.InstanceId -like "*$mac*" -and ($_.Class -in @('MEDIA','System','Bluetooth') -or $_.InstanceId -like "BTHENUM\\DEV_*")
    } | Select-Object -ExpandProperty InstanceId -Unique)
  }
  if ($targets.Count -eq 0 -and $id) { $targets = @($id) }

  foreach ($t in $targets) {
    & pnputil.exe /disable-device "$t" | Out-Null
  }

  $escapedList = ($targets | ForEach-Object { "'" + ($_ -replace "'","''") + "'" }) -join ','
  $reScript = 'Start-Sleep -Seconds 12; foreach ($t in @(' + $escapedList + ')) { pnputil.exe /enable-device $t | Out-Null }'
  $reEncoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($reScript))
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand',$reEncoded)

  $result.ok = $true
  $result.message = "Enlace liberado en Windows ($($targets.Count) nodo(s), ventana 12 s)"
  $result | ConvertTo-Json -Compress
  return
}

$result.ok = $false
$result.needsUserAction = $true
$result.openedSettings = $false
$result.message = 'Windows requiere btcom.exe o permisos de admin para desconectar en silencio. Intentando tomar conexión desde el otro equipo...'
$result | ConvertTo-Json -Compress
`;
    const res = await this.runPsJson<BtControlResult>(script, 25_000);
    return (
      res ?? {
        ok: false,
        needsUserAction: true,
        message: 'No se pudo desconectar el dispositivo en Windows.',
      }
    );
  }

  async connectDevice(instanceId?: string, address?: string): Promise<BtControlResult> {
    const cleanMac = (address || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
    const cleanId = (instanceId || '').trim();
    const effectiveMac = cleanMac || (cleanId ? extractBtAddress(cleanId) || '' : '');

    if (effectiveMac.length !== 12) {
      await this.openBluetoothSettings();
      return {
        ok: false,
        needsUserAction: true,
        openedSettings: true,
        message: 'No se encontró la dirección MAC Bluetooth. Se abrió Configuración de Bluetooth en el PC.',
      };
    }

    const script = `
$ErrorActionPreference = 'SilentlyContinue'
$macHex = '${effectiveMac}'
$result = [PSCustomObject]@{ ok = $false; message = ''; needsUserAction = $false; openedSettings = $false }

$btcom = Get-Command btcom.exe -ErrorAction SilentlyContinue
if (-not $btcom) {
  $btFallback = 'C:\\Program Files (x86)\\Bluetooth Command Line Tools\\bin\\btcom.exe'
  if (Test-Path $btFallback) { $btcom = [PSCustomObject]@{ Source = $btFallback } }
}
if ($btcom) {
  $fmtMac = ($macHex -replace '(..)(?!$)','$1:')
  & $btcom.Source -b $fmtMac -c -s110b | Out-Null
  & $btcom.Source -b $fmtMac -c -s111e | Out-Null
  Start-Sleep -Milliseconds 800
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(6000) | Out-Null
    if ($netTask.IsCompleted) { return $netTask.Result }
    return $null
  }
  [Windows.Devices.Bluetooth.BluetoothDevice,Windows.Devices.Bluetooth,ContentType=WindowsRuntime] | Out-Null
  [Windows.Devices.Bluetooth.BluetoothLEDevice,Windows.Devices.Bluetooth,ContentType=WindowsRuntime] | Out-Null
  [Windows.Devices.Bluetooth.Rfcomm.RfcommDeviceServicesResult,Windows.Devices.Bluetooth,ContentType=WindowsRuntime] | Out-Null
  $addr = [Convert]::ToUInt64($macHex, 16)
  $bt = Await ([Windows.Devices.Bluetooth.BluetoothDevice]::FromBluetoothAddressAsync($addr)) ([Windows.Devices.Bluetooth.BluetoothDevice])
  if ($bt) {
    # Querying uncached RFCOMM services forces Windows to page/wake Classic BT headphones & speakers
    $null = Await ($bt.GetRfcommServicesAsync([Windows.Devices.Bluetooth.BluetoothCacheMode]::Uncached)) ([Windows.Devices.Bluetooth.Rfcomm.RfcommDeviceServicesResult])
    Start-Sleep -Milliseconds 900
    $bt2 = Await ([Windows.Devices.Bluetooth.BluetoothDevice]::FromBluetoothAddressAsync($addr)) ([Windows.Devices.Bluetooth.BluetoothDevice])
    if ($bt2 -and $bt2.ConnectionStatus -eq 'Connected') {
      $result.ok = $true
      $result.message = "Conectado en Windows ($($bt2.Name))"
      $result | ConvertTo-Json -Compress
      return
    }
  }
  $ble = Await ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromBluetoothAddressAsync($addr)) ([Windows.Devices.Bluetooth.BluetoothLEDevice])
  if ($ble -and $ble.ConnectionStatus -eq 'Connected') {
    $result.ok = $true
    $result.message = "Conectado en Windows ($($ble.Name))"
    $result | ConvertTo-Json -Compress
    return
  }
} catch {}

Start-Process 'ms-settings:bluetooth'
$result.ok = $false
$result.needsUserAction = $true
$result.openedSettings = $true
$result.message = 'Intento de conexión enviado al PC. Si el periférico no reconecta solo, pulsa Conectar en la ventana de Bluetooth abierta.'
$result | ConvertTo-Json -Compress
`;
    const res = await this.runPsJson<BtControlResult>(script, 25_000);
    return (
      res ?? {
        ok: false,
        needsUserAction: true,
        message: 'No se pudo verificar la conexión en Windows.',
      }
    );
  }

  async openBluetoothSettings(): Promise<BtControlResult> {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "Start-Process 'ms-settings:bluetooth'"],
      { timeout: 5000, windowsHide: true },
    ).catch(() => {});
    return {
      ok: true,
      openedSettings: true,
      message: 'Configuración de Bluetooth abierta en el PC',
    };
  }

  dispose(): void {
    // Nothing persistent to clean up
  }
}
