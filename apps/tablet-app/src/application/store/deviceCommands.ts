import type { ActionResult, DeviceRemoteCommand } from '@artag/contracts';
import { getNativeBridge } from './urlUtils';

export class DeviceCommandsCoordinator {
  private readonly executedCommandIds = new Set<string>();
  private localHostId: string | null = null;

  getLocalHostId(): string | null {
    if (this.localHostId) return this.localHostId;
    const bridge = getNativeBridge();
    if (!bridge?.getLocalDevicesReport) return null;
    try {
      const raw = bridge.getLocalDevicesReport();
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { id?: string };
      if (parsed.id) {
        this.localHostId = parsed.id;
        return parsed.id;
      }
    } catch {
      // ignore bridge parse errors
    }
    return null;
  }

  async reportLocalDevices(
    isConnected: boolean,
    triggerAction: (
      moduleId: string,
      action: string,
      payload?: Record<string, unknown>
    ) => Promise<ActionResult>
  ): Promise<void> {
    if (!isConnected) return;
    const bridge = getNativeBridge();
    if (!bridge?.getLocalDevicesReport) return;
    try {
      const raw = bridge.getLocalDevicesReport();
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed.id || !parsed.name) return;
      this.localHostId = String(parsed.id);
      await triggerAction('devices', 'report_host', parsed);
    } catch {
      // ignore local report errors
    }
  }

  executePendingCommands(
    commands: DeviceRemoteCommand[],
    triggerAction: (
      moduleId: string,
      action: string,
      payload?: Record<string, unknown>
    ) => Promise<ActionResult>,
    onAfterAction: () => void
  ): void {
    const myId = this.getLocalHostId();
    if (!myId || !commands.length) return;
    const bridge = getNativeBridge();

    for (const cmd of commands) {
      if (!cmd?.id || cmd.targetHostId !== myId || this.executedCommandIds.has(cmd.id)) {
        continue;
      }
      this.executedCommandIds.add(cmd.id);
      try {
        if (cmd.action === 'disconnect' && bridge?.disconnectBluetoothDevice) {
          bridge.disconnectBluetoothDevice(cmd.address);
        } else if (cmd.action === 'connect' && bridge?.connectBluetoothDevice) {
          bridge.connectBluetoothDevice(cmd.address);
        }
      } catch {
        // ignore native execution errors
      }
      void triggerAction('devices', 'ack_command', { commandId: cmd.id });
      setTimeout(onAfterAction, 1500);
    }
  }
}
