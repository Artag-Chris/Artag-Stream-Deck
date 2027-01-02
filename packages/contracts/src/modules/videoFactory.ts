export type VideoFactoryFormat = 'youtube_long' | 'short_vertical';

export type VideoFactoryPhaseId =
  | 'benchmark'
  | 'titles_hook'
  | 'script_storyboard'
  | 'design_thumbnail'
  | 'asset_audit'
  | 'assembly_audio'
  | 'final_qa';

export const VIDEO_FACTORY_PHASE_ORDER: readonly VideoFactoryPhaseId[] = [
  'benchmark',
  'titles_hook',
  'script_storyboard',
  'design_thumbnail',
  'asset_audit',
  'assembly_audio',
  'final_qa',
];

export const VIDEO_FACTORY_PHASE_THRESHOLDS: Record<VideoFactoryPhaseId, number> = {
  benchmark: 8.5,
  titles_hook: 8.5,
  script_storyboard: 8.5,
  design_thumbnail: 8.5,
  asset_audit: 10,
  assembly_audio: 8.5,
  final_qa: 9.0,
};

export type VoiceProviderId = 'edge_tts' | 'invideo' | 'elevenlabs' | 'manual';

export interface VoiceProfile {
  provider: VoiceProviderId;
  voiceId: string;
  displayName: string;
  language: string;
  rate: string;
  pitch: string;
  styleNote: string;
}

export interface BrandTypographySpec {
  displayFont: string;
  bodyFont: string;
  accentFont?: string;
  forbiddenFonts: string[];
  maxFontsPerVideo: number;
  minSubtitleContrast: number;
  minThumbnailContrast: number;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  textColor: string;
}

export interface ChannelProfile {
  id: string;
  name: string;
  niche: string;
  audience: string;
  language: 'es' | 'en';
  tone: string;
  typography: BrandTypographySpec;
  voice: VoiceProfile;
  targetPacingSec: {
    short: [number, number];
    long: [number, number];
  };
  targetLoudnessLufs: number;
  referenceVideos: string[];
}

export type CriticVerdictType = 'APPROVE' | 'REJECT';

export interface CriticVerdict {
  phase: VideoFactoryPhaseId;
  iteration: number;
  verdict: CriticVerdictType;
  score: number;
  threshold: number;
  criticalFailures: string[];
  actionableFeedback: string[];
  targetRetryPhase: VideoFactoryPhaseId;
  checkedAt: number;
}

export type VideoFactoryPhaseStatus =
  | 'pending'
  | 'running'
  | 'auditing'
  | 'retrying'
  | 'approved'
  | 'needs_human_review';

export interface VideoFactoryPhaseRun {
  phase: VideoFactoryPhaseId;
  status: VideoFactoryPhaseStatus;
  iterations: number;
  lastScore: number;
  history: CriticVerdict[];
  output?: unknown;
}

export type VideoFactoryJobStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'needs_human_review';

export interface VideoFactoryJob {
  id: string;
  channelId: string;
  topic: string;
  format: VideoFactoryFormat;
  maxIterations: number;
  status: VideoFactoryJobStatus;
  currentPhase: VideoFactoryPhaseId;
  phases: VideoFactoryPhaseRun[];
  totalDurationMs?: number;
  totalRetries?: number;
  createdAt: number;
  updatedAt: number;
}

export type MediaAssetKind = 'video' | 'audio' | 'image';

export interface AssetAuditItem {
  path: string;
  kind: MediaAssetKind;
  ok: boolean;
  width?: number;
  height?: number;
  fps?: number;
  isVfr?: boolean;
  durationSec?: number;
  codec?: string;
  integratedLufs?: number;
  truePeakDb?: number;
  blackFramesCount?: number;
  deadAirSegments?: number;
  contactSheetPath?: string;
  issues: string[];
}

export interface AssetAuditReport {
  format: VideoFactoryFormat;
  checkedAt: number;
  allPassed: boolean;
  items: AssetAuditItem[];
  criticalFailures: string[];
  actionableFeedback: string[];
}

export const DEFAULT_FORBIDDEN_FONTS: readonly string[] = [
  'Arial',
  'Calibri',
  'Comic Sans MS',
  'Times New Roman',
  'Papyrus',
  'Impact',
  'Roboto',
];

export const FRIENDLY_DEFAULT_VOICES: readonly VoiceProfile[] = [
  {
    provider: 'edge_tts',
    voiceId: 'es-CO-SalomeNeural',
    displayName: 'Salomé (CO) — Cálida y amigable',
    language: 'es-CO',
    rate: '+3%',
    pitch: '+0Hz',
    styleNote: 'Voz femenina natural, cercana y conversacional; ideal para tutoriales y canales tech.',
  },
  {
    provider: 'edge_tts',
    voiceId: 'es-CO-GonzaloNeural',
    displayName: 'Gonzalo (CO) — Cercano y claro',
    language: 'es-CO',
    rate: '+2%',
    pitch: '+0Hz',
    styleNote: 'Voz masculina relajada y amigable; buen ritmo para narraciones largas y Shorts.',
  },
  {
    provider: 'edge_tts',
    voiceId: 'es-MX-DaliaNeural',
    displayName: 'Dalia (MX) — Expresiva estilo YouTube',
    language: 'es-MX',
    rate: '+4%',
    pitch: '+1Hz',
    styleNote: 'Voz energética y amable, excelente para hooks dinámicos.',
  },
  {
    provider: 'edge_tts',
    voiceId: 'es-ES-ElviraNeural',
    displayName: 'Elvira (ES) — Clara y editorial',
    language: 'es-ES',
    rate: '+0%',
    pitch: '+0Hz',
    styleNote: 'Voz neutra y profesional para guías técnicas o documentales.',
  },
];

export type EditTransitionType =
  | 'cut'
  | 'cross_dissolve'
  | 'zoom_cut'
  | 'whip_pan'
  | 'j_cut'
  | 'fade_black';

export type EditZoomTarget =
  | 'center'
  | 'top_left'
  | 'top_right'
  | 'bottom_left'
  | 'bottom_right'
  | 'top_center';

export interface EditZoomKeyframe {
  atSec: number;
  target: EditZoomTarget;
  scale: number;
  note?: string;
}

export interface EditPlanSegment {
  id: string;
  actNumber: number;
  actTitle: string;
  inSec: number;
  outSec: number;
  speed: number;
  muteSourceAudio: boolean;
  storyNote: string;
  overlayText?: string;
  transitionOut: EditTransitionType;
  zooms?: EditZoomKeyframe[];
}

export interface EditPlan {
  id: string;
  title: string;
  sourcePath: string;
  format: VideoFactoryFormat;
  fps: number;
  width: number;
  height: number;
  sourceDurationSec: number;
  segments: EditPlanSegment[];
  createdAt: number;
  updatedAt: number;
}

export const DEFAULT_CHANNEL_PROFILES: readonly ChannelProfile[] = [
  {
    id: 'artag-test-es',
    name: 'Canal Test ES (Setup & Tech)',
    niche: 'Tecnología, productividad y setup creador',
    audience: 'Creadores y entusiastas tech de habla hispana',
    language: 'es',
    tone: 'Amigable, directo, práctico y con energía natural (cero tono robótico).',
    typography: {
      displayFont: 'Space Grotesk',
      bodyFont: 'Inter',
      accentFont: 'JetBrains Mono',
      forbiddenFonts: [...DEFAULT_FORBIDDEN_FONTS],
      maxFontsPerVideo: 2,
      minSubtitleContrast: 4.5,
      minThumbnailContrast: 7.0,
      primaryColor: '#38bdf8',
      secondaryColor: '#f97316',
      backgroundColor: '#0b1020',
      textColor: '#f8fafc',
    },
    voice: { ...FRIENDLY_DEFAULT_VOICES[0] },
    targetPacingSec: {
      short: [2.5, 5],
      long: [5, 9],
    },
    targetLoudnessLufs: -14,
    referenceVideos: [],
  },
];
