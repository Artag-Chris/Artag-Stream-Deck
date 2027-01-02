import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { FRIENDLY_DEFAULT_VOICES, type VoiceProfile } from '@artag/contracts';
import type {
  VoicePort,
  VoiceSynthesisRequest,
  VoiceSynthesisResult,
} from '../../../../domain/ports/out/VoicePort.js';

const execFileAsync = promisify(execFile);

export class EdgeTtsVoiceAdapter implements VoicePort {
  readonly providerId = 'edge_tts' as const;

  constructor(private readonly pythonBin = 'python') {}

  listRecommendedVoices(): VoiceProfile[] {
    return FRIENDLY_DEFAULT_VOICES.map((v) => ({ ...v }));
  }

  async isAvailable(): Promise<boolean> {
    try {
      await execFileAsync(this.pythonBin, ['-m', 'edge_tts', '--version'], {
        timeout: 8000,
      });
      return true;
    } catch {
      return false;
    }
  }

  async synthesize(request: VoiceSynthesisRequest): Promise<VoiceSynthesisResult> {
    const cleanText = request.text.trim();
    if (!cleanText) {
      return {
        ok: false,
        provider: this.providerId,
        voiceId: request.voice.voiceId,
        error: 'El texto para la locución está vacío.',
      };
    }

    const available = await this.isAvailable();
    if (!available) {
      return {
        ok: false,
        provider: this.providerId,
        voiceId: request.voice.voiceId,
        error: 'edge-tts no está instalado. Ejecuta: pip install edge-tts',
      };
    }

    await mkdir(path.dirname(request.outputPath), { recursive: true });

    const args = [
      '-m',
      'edge_tts',
      '--voice',
      request.voice.voiceId,
      '--rate',
      request.voice.rate || '+0%',
      '--pitch',
      request.voice.pitch || '+0Hz',
      '--text',
      cleanText,
      '--write-media',
      request.outputPath,
    ];

    try {
      await execFileAsync(this.pythonBin, args, { timeout: 60000 });
      return {
        ok: true,
        outputPath: request.outputPath,
        provider: this.providerId,
        voiceId: request.voice.voiceId,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.providerId,
        voiceId: request.voice.voiceId,
        error: err instanceof Error ? err.message : 'No se pudo generar la voz con edge-tts',
      };
    }
  }
}
