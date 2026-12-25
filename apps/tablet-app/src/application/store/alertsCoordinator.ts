import type { CamerasState, DevicesState, SteamState } from '@artag/contracts';
import type { ActiveAlert } from './types';

export type NotifyCallback = (title: string, detail: string) => void;

export class AlertsCoordinator {
  private lastSeenSteamDlId: string | null = null;
  private lastSeenMotionId: string | null = null;
  private readonly seenDeviceAlertIds = new Set<string>();
  private devicesAlertsSeeded = false;

  seedInitial(steam?: SteamState, cameras?: CamerasState, devices?: DevicesState): void {
    if (steam?.lastDownloadNotification?.id && !this.lastSeenSteamDlId) {
      this.lastSeenSteamDlId = steam.lastDownloadNotification.id;
    }
    if (cameras?.lastMotionNotification?.id && !this.lastSeenMotionId) {
      this.lastSeenMotionId = cameras.lastMotionNotification.id;
    }
    if (devices?.alerts && !this.devicesAlertsSeeded) {
      this.devicesAlertsSeeded = true;
      for (const a of devices.alerts) {
        if (a?.id) this.seenDeviceAlertIds.add(a.id);
      }
    }
  }

  handleSteamState(
    st: SteamState,
    currentAlert: ActiveAlert | null,
    notify: NotifyCallback
  ): ActiveAlert | null {
    const dl = st?.lastDownloadNotification;
    if (!dl || dl.id === this.lastSeenSteamDlId) return currentAlert;
    this.lastSeenSteamDlId = dl.id;
    notify(`Juego descargado: ${dl.gameName}`, 'Ya esta instalado en Steam y listo para jugar.');
    return {
      id: dl.id,
      conversationId: 'steam',
      title: `${dl.gameName} listo para jugar`,
      finishedAt: dl.finishedAt,
    };
  }

  handleCamerasState(
    camSt: CamerasState,
    currentAlert: ActiveAlert | null,
    notify: NotifyCallback
  ): ActiveAlert | null {
    const mNotif = camSt?.lastMotionNotification;
    if (!mNotif?.id) return currentAlert;
    if (!this.lastSeenMotionId) {
      this.lastSeenMotionId = mNotif.id;
      return currentAlert;
    }
    if (mNotif.id === this.lastSeenMotionId) return currentAlert;
    this.lastSeenMotionId = mNotif.id;
    notify(
      `Movimiento detectado: ${mNotif.cameraName}`,
      `Cambio en escena: ${mNotif.score}% - Toca para ver camara en vivo`
    );
    return {
      id: mNotif.id,
      conversationId: 'cameras',
      title: `Movimiento en ${mNotif.cameraName} (${mNotif.score}%)`,
      finishedAt: mNotif.detectedAt,
    };
  }

  handleDevicesState(
    devSt: DevicesState,
    currentAlert: ActiveAlert | null,
    notify: NotifyCallback
  ): ActiveAlert | null {
    const alerts = devSt?.alerts || [];
    if (!this.devicesAlertsSeeded) {
      this.devicesAlertsSeeded = true;
      for (const a of alerts) {
        if (a?.id) this.seenDeviceAlertIds.add(a.id);
      }
      return currentAlert;
    }
    let nextAlert = currentAlert;
    for (const a of alerts) {
      if (!a?.id || this.seenDeviceAlertIds.has(a.id)) continue;
      this.seenDeviceAlertIds.add(a.id);
      const title =
        a.kind === 'critical_battery'
          ? `Bateria critica: ${a.deviceName}`
          : `Bateria baja: ${a.deviceName}`;
      nextAlert = {
        id: a.id,
        conversationId: 'devices',
        title: a.message,
        finishedAt: a.createdAt,
      };
      notify(title, a.message);
    }
    return nextAlert;
  }
}
