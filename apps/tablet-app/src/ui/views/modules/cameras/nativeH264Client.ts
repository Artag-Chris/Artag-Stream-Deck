import { getNativeBridge, type AppStore } from '../../../../application/AppStore';

export interface NativeObsCamApi {
  requestCameraPermission?: () => void;
  startNativeH264Stream?: (
    pushUrl: string,
    facing: string,
    width: number,
    height: number,
    fps: number,
    bitrateBps: number
  ) => string;
  stopNativeH264Stream?: () => void;
  setNativeCameraTorch?: (enabled: boolean) => void;
}

export function getNativeObsCamApi(): NativeObsCamApi | undefined {
  return getNativeBridge() as NativeObsCamApi | undefined;
}

export function startNativeH264(
  store: AppStore,
  params: {
    camId: string;
    deviceName: string;
    resPreset: '480p' | '720p' | '1080p' | '4k';
    width: number;
    height: number;
    facing: 'environment' | 'user';
    fps: number;
    quality: number;
    torch: boolean;
  }
): boolean {
  const native = getNativeObsCamApi();
  if (!native?.startNativeH264Stream) return false;
  const ep = store.getActiveHttpEndpoint();
  if (!ep) {
    store.showToast('Conecta primero el dispositivo al PC Server', true);
    return false;
  }

  native.requestCameraPermission?.();
  const pushUrl = new URL(`${ep.baseUrl}/api/obs-cam/${encodeURIComponent(params.camId)}/h264/push`);
  if (ep.token) pushUrl.searchParams.set('token', ep.token);
  pushUrl.searchParams.set('device', params.deviceName || store.getActiveProfile()?.name || 'Cámara Android');
  pushUrl.searchParams.set('w', String(params.width));
  pushUrl.searchParams.set('h', String(params.height));
  pushUrl.searchParams.set('fps', String(params.fps));

  const bitrateBase =
    params.resPreset === '4k'
      ? 16_000_000
      : params.resPreset === '1080p'
        ? 8_000_000
        : params.resPreset === '720p'
          ? 4_000_000
          : 2_000_000;
  const bitrateBps = Math.round(bitrateBase * Math.max(0.5, params.quality / 0.7));

  const raw = native.startNativeH264Stream(
    pushUrl.toString(),
    params.facing,
    params.width,
    params.height,
    params.fps,
    bitrateBps
  );
  try {
    const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
    if (!parsed.ok) {
      store.showToast(`H.264 nativo error: ${parsed.error || 'no disponible'}`, true);
      return false;
    }
    native.setNativeCameraTorch?.(params.torch);
    store.showToast(`H.264 nativo activo (${params.resPreset} @ ${params.fps} fps)`);
    return true;
  } catch {
    return true;
  }
}

export function stopNativeH264(): void {
  const native = getNativeObsCamApi();
  try {
    native?.setNativeCameraTorch?.(false);
    native?.stopNativeH264Stream?.();
  } catch {
    // ignore
  }
}
