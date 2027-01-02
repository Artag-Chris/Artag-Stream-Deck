import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AssetAuditItem,
  AssetAuditReport,
  MediaAssetKind,
  VideoFactoryFormat,
} from '@artag/contracts';

const execFileAsync = promisify(execFile);

export interface RawMediaProbe {
  path: string;
  kind: MediaAssetKind;
  width?: number;
  height?: number;
  rFrameRate?: string;
  avgFrameRate?: string;
  durationSec?: number;
  codec?: string;
  integratedLufs?: number;
  truePeakDb?: number;
  blackFramesCount?: number;
  deadAirSegments?: number;
}

export interface SilenceSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
}

/**
 * Parsea la salida de `ffmpeg -af silencedetect` para detectar aire muerto.
 */
export function parseSilenceSegments(stderr: string, minDurationSec = 1.2): SilenceSegment[] {
  const segments: SilenceSegment[] = [];
  const startRegex = /silence_start:\s*(\d+(?:\.\d+)?)/g;
  const endRegex = /silence_end:\s*(\d+(?:\.\d+)?)\s*\|\s*silence_duration:\s*(\d+(?:\.\d+)?)/g;

  const starts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = startRegex.exec(stderr)) !== null) {
    starts.push(Number(m[1]));
  }
  let idx = 0;
  while ((m = endRegex.exec(stderr)) !== null) {
    const endSec = Number(m[1]);
    const durationSec = Number(m[2]);
    const startSec = starts[idx] ?? Math.max(0, endSec - durationSec);
    idx += 1;
    if (Number.isFinite(durationSec) && durationSec >= minDurationSec) {
      segments.push({
        startSec: Math.round(startSec * 100) / 100,
        endSec: Math.round(endSec * 100) / 100,
        durationSec: Math.round(durationSec * 100) / 100,
      });
    }
  }
  return segments;
}

export interface MediaAuditTargets {
  format: VideoFactoryFormat;
  targetLoudnessLufs?: number;
}

function parseRate(rate?: string): number | undefined {
  if (!rate) return undefined;
  const parts = rate.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const val = Number(rate);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : undefined;
}

/**
 * Evaluador puro de metadatos técnicos para assets de video/audio/imagen.
 * Separa las reglas de calidad de la invocación a ffprobe/ffmpeg para testear al 100%.
 */
export function evaluateMediaProbe(
  probe: RawMediaProbe,
  targets: MediaAuditTargets
): AssetAuditItem {
  const issues: string[] = [];
  const targetLufs = targets.targetLoudnessLufs ?? -14;

  const isShort = targets.format === 'short_vertical';
  const expectedWidth = isShort ? 1080 : 1920;
  const expectedHeight = isShort ? 1920 : 1080;

  let fps: number | undefined;
  let isVfr: boolean | undefined;

  if (probe.kind === 'video' || probe.kind === 'image') {
    if (!probe.width || !probe.height) {
      issues.push('No se pudo detectar la resolución del asset.');
    } else {
      const tooSmall =
        Math.min(probe.width, probe.height) < Math.min(expectedWidth, expectedHeight) ||
        Math.max(probe.width, probe.height) < Math.max(expectedWidth, expectedHeight);
      if (tooSmall) {
        issues.push(
          `Resolución baja (${probe.width}x${probe.height}); mínimo esperado ${expectedWidth}x${expectedHeight}.`
        );
      }

      if (probe.kind === 'video') {
        const isVertical = probe.height > probe.width;
        if (isShort && !isVertical) {
          issues.push(`Orientación incorrecta para Short vertical (${probe.width}x${probe.height}).`);
        }
        if (!isShort && isVertical) {
          issues.push(`Orientación vertical en video largo horizontal (${probe.width}x${probe.height}).`);
        }
      }
    }
  }

  if (probe.kind === 'video') {
    const rFps = parseRate(probe.rFrameRate);
    const avgFps = parseRate(probe.avgFrameRate);
    fps = avgFps ?? rFps;
    if (rFps && avgFps) {
      isVfr = Math.abs(rFps - avgFps) > 1.5;
      if (isVfr) {
        issues.push(
          `FPS variable detectado (r=${rFps}, avg=${avgFps}); transcodifica a FPS constante (30 o 60).`
        );
      }
    }
    if (fps && fps < 23.5) {
      issues.push(`FPS muy bajo (${fps}); mínimo recomendado 24/30 fps.`);
    }
    if ((probe.blackFramesCount ?? 0) > 0) {
      issues.push(`Se detectaron ${probe.blackFramesCount} segmento(s) en negro.`);
    }
  }

  if (probe.kind === 'audio' || probe.integratedLufs !== undefined) {
    if (probe.integratedLufs !== undefined) {
      if (Math.abs(probe.integratedLufs - targetLufs) > 2.0) {
        issues.push(
          `Loudness fuera de rango (${probe.integratedLufs.toFixed(1)} LUFS; objetivo ${targetLufs} ± 2 LUFS).`
        );
      }
    }
    if (probe.truePeakDb !== undefined && probe.truePeakDb > -1.0) {
      issues.push(
        `Clipping/pico excesivo (${probe.truePeakDb.toFixed(1)} dBTP > -1.0 dBTP).`
      );
    }
    if ((probe.deadAirSegments ?? 0) > 0) {
      issues.push(
        `Se detectaron ${probe.deadAirSegments} silencio(s) largo(s) (aire muerto >= 1.2s).`
      );
    }
  }

  return {
    path: probe.path,
    kind: probe.kind,
    ok: issues.length === 0,
    width: probe.width,
    height: probe.height,
    fps,
    isVfr,
    durationSec: probe.durationSec,
    codec: probe.codec,
    integratedLufs: probe.integratedLufs,
    truePeakDb: probe.truePeakDb,
    blackFramesCount: probe.blackFramesCount,
    deadAirSegments: probe.deadAirSegments,
    issues,
  };
}

export class MediaAssetAuditor {
  constructor(
    private readonly ffprobeBin = 'ffprobe',
    private readonly ffmpegBin = 'ffmpeg'
  ) {}

  async probeFile(filePath: string, kind: MediaAssetKind): Promise<RawMediaProbe> {
    const args = [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      filePath,
    ];

    const { stdout } = await execFileAsync(this.ffprobeBin, args, { timeout: 15000 });
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        avg_frame_rate?: string;
        duration?: string;
      }>;
      format?: { duration?: string };
    };

    const streams = parsed.streams ?? [];
    const primary =
      kind === 'audio'
        ? streams.find((s) => s.codec_type === 'audio')
        : streams.find((s) => s.codec_type === 'video') ?? streams[0];

    const durationRaw = primary?.duration ?? parsed.format?.duration;
    const probe: RawMediaProbe = {
      path: filePath,
      kind,
      width: primary?.width,
      height: primary?.height,
      rFrameRate: primary?.r_frame_rate,
      avgFrameRate: primary?.avg_frame_rate,
      durationSec: durationRaw ? Number(durationRaw) : undefined,
      codec: primary?.codec_name,
    };

    const hasAudio = streams.some((s) => s.codec_type === 'audio');
    if (hasAudio && (kind === 'audio' || kind === 'video')) {
      const loudness = await this.measureLoudness(filePath);
      probe.integratedLufs = loudness.integratedLufs;
      probe.truePeakDb = loudness.truePeakDb;
      const silences = await this.detectSilences(filePath);
      probe.deadAirSegments = silences.length;
    }

    return probe;
  }

  async detectSilences(
    filePath: string,
    noiseDb = -35,
    minDurationSec = 1.2
  ): Promise<SilenceSegment[]> {
    try {
      const { stderr } = await execFileAsync(
        this.ffmpegBin,
        [
          '-i',
          filePath,
          '-af',
          `silencedetect=noise=${noiseDb}dB:d=${minDurationSec}`,
          '-f',
          'null',
          '-',
        ],
        { timeout: 30000 }
      );
      return parseSilenceSegments(stderr, minDurationSec);
    } catch {
      return [];
    }
  }

  /**
   * Genera una hoja de contacto (grilla de frames) para que un agente crítico con visión
   * audite composición, tipografía y posibles artefactos en una sola imagen.
   */
  async extractContactSheet(
    videoPath: string,
    outputImagePath: string,
    options?: { cols?: number; rows?: number; intervalSec?: number; tileWidth?: number }
  ): Promise<boolean> {
    const cols = Math.max(1, options?.cols ?? 3);
    const rows = Math.max(1, options?.rows ?? 2);
    const intervalSec = Math.max(1, options?.intervalSec ?? 3);
    const tileWidth = Math.max(160, options?.tileWidth ?? 480);
    try {
      await execFileAsync(
        this.ffmpegBin,
        [
          '-y',
          '-i',
          videoPath,
          '-vf',
          `fps=1/${intervalSec},scale=${tileWidth}:-1,tile=${cols}x${rows}`,
          '-frames:v',
          '1',
          outputImagePath,
        ],
        { timeout: 30000 }
      );
      return true;
    } catch {
      return false;
    }
  }

  private async measureLoudness(
    filePath: string
  ): Promise<{ integratedLufs?: number; truePeakDb?: number }> {
    try {
      const { stderr } = await execFileAsync(
        this.ffmpegBin,
        ['-i', filePath, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
        { timeout: 30000 }
      );
      const lufsMatch = stderr.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
      const peakMatch = stderr.match(/Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/);
      return {
        integratedLufs: lufsMatch ? Number(lufsMatch[1]) : undefined,
        truePeakDb: peakMatch ? Number(peakMatch[1]) : undefined,
      };
    } catch {
      return {};
    }
  }

  async auditAssets(
    assets: Array<{ path: string; kind: MediaAssetKind }>,
    targets: MediaAuditTargets
  ): Promise<AssetAuditReport> {
    const items: AssetAuditItem[] = [];
    const criticalFailures: string[] = [];
    const actionableFeedback: string[] = [];

    for (const asset of assets) {
      try {
        const probe = await this.probeFile(asset.path, asset.kind);
        const item = evaluateMediaProbe(probe, targets);
        items.push(item);
        if (!item.ok) {
          criticalFailures.push(`${asset.path}: ${item.issues.join(' ')}`);
          actionableFeedback.push(`Corrige o reemplaza el asset "${asset.path}".`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error leyendo archivo con ffprobe';
        items.push({ path: asset.path, kind: asset.kind, ok: false, issues: [msg] });
        criticalFailures.push(`${asset.path}: ${msg}`);
        actionableFeedback.push(`Verifica que "${asset.path}" exista y sea un archivo válido.`);
      }
    }

    return {
      format: targets.format,
      checkedAt: Date.now(),
      allPassed: criticalFailures.length === 0,
      items,
      criticalFailures,
      actionableFeedback,
    };
  }
}
