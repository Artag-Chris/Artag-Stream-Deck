import { getNativeBridge, type AppStore } from '../../../../application/AppStore';

export interface HandoffRetryTarget {
  targetHostId: string;
  targetDeviceId: string;
  targetIsLocalPc: boolean;
  address: string;
}

export interface HandoffUndoTarget {
  sourceHostId: string;
  targetHostId: string;
  deviceId: string;
  fromName: string;
  toName: string;
}

export interface HandoffBannerState {
  deviceName: string;
  fromName: string;
  toName: string;
  status: string;
  tone: 'info' | 'ok' | 'warn';
  retryTarget?: HandoffRetryTarget;
  undoTarget?: HandoffUndoTarget;
}

export function parseNativeBtResult(raw: string | undefined): { ok: boolean; message: string } {
  if (!raw) return { ok: false, message: 'Puente nativo Android no disponible.' };
  try {
    const parsed = JSON.parse(raw) as { ok?: boolean; message?: string };
    return {
      ok: Boolean(parsed.ok),
      message: parsed.message || (parsed.ok ? 'OK' : 'Error Bluetooth'),
    };
  } catch {
    return { ok: false, message: 'Respuesta inválida del puente Bluetooth.' };
  }
}

async function waitForDeviceConnected(
  store: AppStore,
  targetHostId: string,
  targetDeviceId: string,
  address: string,
  deviceName: string,
  timeoutMs = 6000
): Promise<boolean> {
  const cleanAddr = address.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  const targetName = deviceName.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const host = store.getDevicesState().hosts.find((h) => h.id === targetHostId);
    const matched = host?.peripherals.find(
      (p) =>
        p.connected &&
        ((targetDeviceId && p.id === targetDeviceId) ||
          (cleanAddr && p.address?.toUpperCase() === cleanAddr) ||
          p.name.trim().toLowerCase() === targetName ||
          (p.originalName && p.originalName.trim().toLowerCase() === targetName))
    );
    if (matched) return true;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return false;
}

export async function runDisconnectAction(params: {
  store: AppStore;
  hostId: string;
  hostName: string;
  deviceId: string;
  deviceName: string;
  address: string;
  setBanner: (banner: HandoffBannerState) => void;
}): Promise<void> {
  const { store, hostId, hostName, deviceId, deviceName, address, setBanner } = params;
  const myHostId = store.getLocalHostId();
  const bridge = getNativeBridge();

  if (myHostId && hostId === myHostId && address && bridge?.disconnectBluetoothDevice) {
    const disc = parseNativeBtResult(bridge.disconnectBluetoothDevice(address));
    setBanner({
      deviceName,
      fromName: hostName,
      toName: 'Desconectado',
      status: disc.message,
      tone: disc.ok ? 'ok' : 'warn',
    });
    if (!disc.ok) bridge.openBluetoothSettings?.();
    void store.reportLocalDevices();
    return;
  }

  setBanner({
    deviceName,
    fromName: hostName,
    toName: 'Desconectando',
    status: `Enviando orden de desconexión a ${hostName}...`,
    tone: 'info',
  });
  const res = await store.triggerAction('devices', 'disconnect_device', {
    hostId,
    deviceId,
  });
  setBanner({
    deviceName,
    fromName: hostName,
    toName: 'Desconectado',
    status: res.ok
      ? res.message || `Orden de desconexión enviada a ${hostName}`
      : res.error || `No se pudo desconectar en ${hostName}`,
    tone: res.ok ? 'ok' : 'warn',
  });
  void store.triggerAction('devices', 'refresh');
}

export async function runConnectStep(params: {
  store: AppStore;
  targetHostId: string;
  targetDeviceId: string;
  targetIsLocalPc: boolean;
  address: string;
  deviceName: string;
  fromName: string;
  toName: string;
  sourceNote: string;
  attempts: number;
  undoTarget?: HandoffUndoTarget;
  setBanner: (banner: HandoffBannerState) => void;
}): Promise<void> {
  const {
    store,
    targetHostId,
    targetDeviceId,
    targetIsLocalPc,
    address,
    deviceName,
    fromName,
    toName,
    sourceNote,
    attempts,
    undoTarget,
    setBanner,
  } = params;
  const bridge = getNativeBridge();
  const retryTarget: HandoffRetryTarget = {
    targetHostId,
    targetDeviceId,
    targetIsLocalPc,
    address,
  };
  const setStatus = (
    status: string,
    tone: 'info' | 'ok' | 'warn',
    showRetry = false,
    showUndo = false
  ) => {
    setBanner({
      deviceName,
      fromName,
      toName,
      status,
      tone,
      retryTarget: showRetry ? retryTarget : undefined,
      undoTarget: showUndo ? undoTarget : undefined,
    });
  };

  for (let i = 1; i <= attempts; i++) {
    if (i > 1) {
      const waitMs = i === 2 ? 2500 : 3000;
      setStatus(`Reintentando conexión en ${toName} (${i}/${attempts})...`, 'info');
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    if (targetIsLocalPc) {
      const connRes = await store.triggerAction('devices', 'connect_device', {
        hostId: targetHostId,
        deviceId: targetDeviceId,
        deviceName,
        address,
      });
      if (connRes.ok) {
        setStatus(`Listo en ${toName}: ${connRes.message || 'Conectado'}`, 'ok', false, Boolean(undoTarget));
        void store.triggerAction('devices', 'refresh');
        return;
      }
      if (i === attempts) {
        const msg = connRes.message || connRes.error || 'No se confirmó conexión.';
        setStatus(`${sourceNote ? `${sourceNote} · ` : ''}${msg}`, 'warn', true);
      }
    } else {
      const myHostId = store.getLocalHostId();
      if (myHostId && targetHostId !== myHostId) {
        const remoteRes = await store.triggerAction('devices', 'connect_device', {
          hostId: targetHostId,
          deviceId: targetDeviceId,
          deviceName,
          address,
        });
        if (remoteRes.ok) {
          setStatus(`Orden enviada a ${toName}. Verificando conexión...`, 'info');
          const confirmed = await waitForDeviceConnected(
            store,
            targetHostId,
            targetDeviceId,
            address,
            deviceName
          );
          setStatus(
            confirmed
              ? `Conexión confirmada en ${toName}.`
              : `${remoteRes.message || `Orden enviada a ${toName}`} (sin confirmar aún).`,
            confirmed ? 'ok' : 'warn',
            !confirmed,
            Boolean(undoTarget)
          );
          return;
        }
        setStatus(
          `${sourceNote ? `${sourceNote} · ` : ''}${remoteRes.error || 'No se pudo enviar orden.'}`,
          'warn',
          true
        );
        return;
      }
      if (address && bridge?.connectBluetoothDevice) {
        const conn = parseNativeBtResult(bridge.connectBluetoothDevice(address));
        if (conn.ok) {
          setStatus(`Conexión iniciada en ${toName}.`, 'ok', false, Boolean(undoTarget));
          void store.reportLocalDevices();
          return;
        }
        if (i === attempts) {
          setStatus(`${sourceNote ? `${sourceNote} · ` : ''}${conn.message}`, 'warn', true);
        }
      } else {
        bridge?.openBluetoothSettings?.();
        setStatus(
          `${sourceNote ? `${sourceNote} · ` : ''}Ajustes de Bluetooth abiertos en ${toName}.`,
          'warn',
          true
        );
        return;
      }
    }
  }
}

export async function runRealHandoff(params: {
  store: AppStore;
  sourceHostId: string;
  targetHostId: string;
  deviceId: string;
  deviceName: string;
  fromName: string;
  toName: string;
  setBanner: (banner: HandoffBannerState) => void;
}): Promise<void> {
  const { store, sourceHostId, targetHostId, deviceId, deviceName, fromName, toName, setBanner } = params;
  const setStatus = (status: string, tone: 'info' | 'ok' | 'warn') => {
    setBanner({ deviceName, fromName, toName, status, tone });
  };

  try {
    setStatus(`Paso 1/2: Desconectando de ${fromName}...`, 'info');
    const startRes = await store.triggerAction('devices', 'handoff_device', {
      sourceHostId,
      targetHostId,
      deviceId,
      requesterHostId: store.getLocalHostId() || '',
    });

    const data = (startRes.data || {}) as {
      phase?: string;
      address?: string;
      sourceDisconnected?: boolean;
      sourceMessage?: string;
      targetDeviceId?: string;
      targetIsLocalPc?: boolean;
    };

    const bridge = getNativeBridge();
    const address = data.address || '';
    let disconnectedOk = Boolean(data.sourceDisconnected);
    let sourceNote = data.sourceMessage || '';

    if (data.phase === 'disconnect_on_source') {
      if (address && bridge?.disconnectBluetoothDevice) {
        const disc = parseNativeBtResult(bridge.disconnectBluetoothDevice(address));
        disconnectedOk = disc.ok;
        sourceNote = disc.message;
        if (!disc.ok) bridge.openBluetoothSettings?.();
      } else {
        disconnectedOk = false;
        sourceNote = 'No se encontró MAC Bluetooth del dispositivo en este equipo.';
        bridge?.openBluetoothSettings?.();
      }
    } else if (data.phase === 'remote_source_queued') {
      disconnectedOk = true;
      sourceNote = `Orden de desconexión enviada a ${fromName}`;
    }

    setStatus(
      `${disconnectedOk ? 'OK' : 'Aviso'}: ${sourceNote || 'Paso 1 finalizado'}. Esperando 2.5 s y conectando en ${toName}...`,
      'info'
    );
    await new Promise((resolve) => setTimeout(resolve, 2500));

    const undoTarget: HandoffUndoTarget = {
      sourceHostId: targetHostId,
      targetHostId: sourceHostId,
      deviceId: data.targetDeviceId || deviceId,
      fromName: toName,
      toName: fromName,
    };

    await runConnectStep({
      store,
      targetHostId,
      targetDeviceId: data.targetDeviceId || '',
      targetIsLocalPc: Boolean(data.targetIsLocalPc),
      address,
      deviceName,
      fromName,
      toName,
      sourceNote,
      attempts: data.targetIsLocalPc ? 2 : 3,
      undoTarget,
      setBanner,
    });

    void store.reportLocalDevices();
    void store.triggerAction('devices', 'refresh');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'No se pudo completar el cambio.', 'warn');
  }
}
