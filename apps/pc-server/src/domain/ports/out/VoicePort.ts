import type { VoiceProfile, VoiceProviderId } from '@artag/contracts';

export interface VoiceSynthesisRequest {
  text: string;
  outputPath: string;
  voice: VoiceProfile;
}

export interface VoiceSynthesisResult {
  ok: boolean;
  outputPath?: string;
  provider: VoiceProviderId;
  voiceId: string;
  error?: string;
}

/**
 * Puerto desacoplado para síntesis de voz IA.
 * Permite cambiar de edge-tts (gratis, pruebas) a InVideo, ElevenLabs u otro proveedor
 * solo modificando el VoiceProfile del ChannelProfile.
 */
export interface VoicePort {
  readonly providerId: VoiceProviderId;
  isAvailable(): Promise<boolean>;
  listRecommendedVoices(): VoiceProfile[];
  synthesize(request: VoiceSynthesisRequest): Promise<VoiceSynthesisResult>;
}
