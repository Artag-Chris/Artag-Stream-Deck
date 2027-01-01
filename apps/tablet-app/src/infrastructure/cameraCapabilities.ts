import { getNativeBridge } from '../application/AppStore';

export type CameraResPreset = '480p' | '720p' | '1080p' | '4k';

const ORDER: CameraResPreset[] = ['480p', '720p', '1080p', '4k'];

interface NativeCameraInfo {
  id: string;
  facing: 'environment' | 'user' | 'external' | 'unknown';
  hasFlash?: boolean;
  maxVideoWidth?: number;
  maxVideoHeight?: number;
}

interface NativeCapsPayload {
  ok?: boolean;
  cameras?: NativeCameraInfo[];
}

function presetFromMaxDims(w: number, h: number): CameraResPreset {
  const longEdge = Math.max(w, h);
  const shortEdge = Math.min(w, h);
  if (longEdge >= 3800 && shortEdge >= 2100) return '4k';
  if (longEdge >= 1900 && shortEdge >= 1060) return '1080p';
  if (longEdge >= 1200 && shortEdge >= 700) return '720p';
  return '480p';
}

export function getMaxResolutionForFacing(facing: 'environment' | 'user'): CameraResPreset | null {
  try {
    const native = getNativeBridge() as { getNativeCameraCapabilities?: () => string } | undefined;
    if (!native?.getNativeCameraCapabilities) return null;
    const raw = native.getNativeCameraCapabilities();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NativeCapsPayload;
    if (!parsed.ok || !Array.isArray(parsed.cameras)) return null;
    const match = parsed.cameras.find((c) => c.facing === facing);
    if (!match || !match.maxVideoWidth || !match.maxVideoHeight) return null;
    return presetFromMaxDims(match.maxVideoWidth, match.maxVideoHeight);
  } catch {
    return null;
  }
}

export function clampResolutionToLens(
  requested: CameraResPreset,
  facing: 'environment' | 'user'
): { resolution: CameraResPreset; clampedFrom: CameraResPreset | null } {
  const maxRes = getMaxResolutionForFacing(facing);
  if (!maxRes) return { resolution: requested, clampedFrom: null };
  if (ORDER.indexOf(requested) > ORDER.indexOf(maxRes)) {
    return { resolution: maxRes, clampedFrom: requested };
  }
  return { resolution: requested, clampedFrom: null };
}
