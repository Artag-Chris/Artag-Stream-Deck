import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHANNEL_PROFILES,
  FRIENDLY_DEFAULT_VOICES,
  VIDEO_FACTORY_PHASE_ORDER,
  type ChannelProfile,
} from '@artag/contracts';
import { QualityGateEngine } from '../src/application/modules/videoFactory/QualityGateEngine.js';
import {
  auditTypography,
  wcagContrastRatio,
} from '../src/application/modules/videoFactory/typographyGuard.js';
import {
  evaluateMediaProbe,
  parseSilenceSegments,
} from '../src/infrastructure/adapters/out/media/MediaAssetAuditor.js';

describe('VideoFactory QualityGateEngine & Guards', () => {
  it('approves a full 7-phase run and retries a rejected phase with critic feedback', async () => {
    const engine = new QualityGateEngine();
    const channel = DEFAULT_CHANNEL_PROFILES[0];
    const seenFeedback: string[][] = [];

    for (const phase of VIDEO_FACTORY_PHASE_ORDER) {
      engine.registerPhase(phase, {
        async produce(ctx) {
          if (phase === 'design_thumbnail') {
            seenFeedback.push([...ctx.feedbackToAddress]);
            return ctx.iteration === 1
              ? { fonts: ['Roboto'] }
              : { fonts: [channel.typography.displayFont, channel.typography.bodyFont] };
          }
          return { ok: true, phase, channelId: ctx.channel.id };
        },
        async critique(ctx) {
          if (phase === 'design_thumbnail') {
            const data = ctx.output as { fonts: string[] };
            const audit = auditTypography(ctx.channel.typography, data.fonts);
            return {
              verdict: audit.ok ? 'APPROVE' : 'REJECT',
              score: audit.ok ? 9.1 : 6.2,
              criticalFailures: audit.criticalFailures,
              actionableFeedback: audit.actionableFeedback,
              targetRetryPhase: phase,
            };
          }
          return {
            verdict: 'APPROVE',
            score: phase === 'asset_audit' ? 10 : 9.2,
            criticalFailures: [],
            actionableFeedback: [],
            targetRetryPhase: phase,
          };
        },
      });
    }

    const job = engine.createJob({
      id: 'job-1',
      channel,
      topic: 'Setup minimalista con DaVinci Resolve',
      format: 'short_vertical',
    });

    const result = await engine.runJob(job, channel);
    assert.equal(result.status, 'completed');

    const designRun = result.phases.find((p) => p.phase === 'design_thumbnail')!;
    assert.equal(designRun.iterations, 2);
    assert.equal(designRun.status, 'approved');
    assert.equal(designRun.history[0].verdict, 'REJECT');
    assert.ok(seenFeedback[1].some((msg) => msg.includes('Roboto')));
  });

  it('escalates to needs_human_review after maxIterations failures', async () => {
    const engine = new QualityGateEngine();
    const channel = DEFAULT_CHANNEL_PROFILES[0];

    for (const phase of VIDEO_FACTORY_PHASE_ORDER) {
      engine.registerPhase(phase, {
        async produce() {
          return { draft: true };
        },
        async critique() {
          if (phase === 'titles_hook') {
            return {
              verdict: 'REJECT',
              score: 6.5,
              criticalFailures: ['Títulos genéricos'],
              actionableFeedback: ['Agrega curiosidad y cifra concreta'],
              targetRetryPhase: 'titles_hook',
            };
          }
          return {
            verdict: 'APPROVE',
            score: 9.5,
            criticalFailures: [],
            actionableFeedback: [],
            targetRetryPhase: phase,
          };
        },
      });
    }

    const job = engine.createJob({
      id: 'job-2',
      channel,
      topic: 'Prueba de escalado',
      format: 'youtube_long',
      maxIterations: 3,
    });

    const result = await engine.runJob(job, channel);
    assert.equal(result.status, 'needs_human_review');
    assert.equal(result.currentPhase, 'titles_hook');
    const titlesRun = result.phases.find((p) => p.phase === 'titles_hook')!;
    assert.equal(titlesRun.iterations, 3);
    assert.equal(titlesRun.status, 'needs_human_review');
  });

  it('supports multiple distinct ChannelProfiles on the exact same engine', async () => {
    const engine = new QualityGateEngine();
    const channelB: ChannelProfile = {
      ...DEFAULT_CHANNEL_PROFILES[0],
      id: 'canal-storytelling-es',
      name: 'Canal Historias ES',
      voice: { ...FRIENDLY_DEFAULT_VOICES[1] },
    };

    const usedVoices: string[] = [];
    for (const phase of VIDEO_FACTORY_PHASE_ORDER) {
      engine.registerPhase(phase, {
        async produce(ctx) {
          if (phase === 'assembly_audio') usedVoices.push(ctx.channel.voice.voiceId);
          return { voice: ctx.channel.voice.voiceId };
        },
        async critique() {
          return {
            verdict: 'APPROVE',
            score: phase === 'asset_audit' ? 10 : 9.2,
            criticalFailures: [],
            actionableFeedback: [],
            targetRetryPhase: phase,
          };
        },
      });
    }

    await engine.runJob(
      engine.createJob({
        id: 'job-a',
        channel: DEFAULT_CHANNEL_PROFILES[0],
        topic: 'Tech tip',
        format: 'short_vertical',
      }),
      DEFAULT_CHANNEL_PROFILES[0]
    );
    await engine.runJob(
      engine.createJob({
        id: 'job-b',
        channel: channelB,
        topic: 'Historia corta',
        format: 'short_vertical',
      }),
      channelB
    );

    assert.deepEqual(usedVoices, ['es-CO-SalomeNeural', 'es-CO-GonzaloNeural']);
  });

  it('blocks forbidden fonts, too many families, and low WCAG contrast', () => {
    const spec = DEFAULT_CHANNEL_PROFILES[0].typography;
    const bad = auditTypography(spec, ['Arial', 'Inter', 'Space Grotesk'], {
      subtitleTextHex: '#334155',
      subtitleBgHex: '#0f172a',
      thumbnailTextHex: '#94a3b8',
      thumbnailBgHex: '#475569',
    });
    assert.equal(bad.ok, false);
    assert.ok(bad.criticalFailures.length >= 3);

    const good = auditTypography(spec, ['Space Grotesk', 'Inter']);
    assert.equal(good.ok, true);
    assert.ok(wcagContrastRatio('#f8fafc', '#0b1020') >= 15);
  });

  it('validates media probes for orientation, resolution, VFR, loudness and clipping', () => {
    const badShort = evaluateMediaProbe(
      {
        path: 'clip-malo.mp4',
        kind: 'video',
        width: 1280,
        height: 720,
        rFrameRate: '30/1',
        avgFrameRate: '24/1',
        integratedLufs: -21,
        truePeakDb: -0.2,
        blackFramesCount: 1,
      },
      { format: 'short_vertical', targetLoudnessLufs: -14 }
    );
    assert.equal(badShort.ok, false);
    assert.equal(badShort.isVfr, true);
    assert.ok(badShort.issues.length >= 5);

    const goodShort = evaluateMediaProbe(
      {
        path: 'short-ok.mp4',
        kind: 'video',
        width: 1080,
        height: 1920,
        rFrameRate: '30/1',
        avgFrameRate: '30/1',
        integratedLufs: -14.2,
        truePeakDb: -1.4,
        blackFramesCount: 0,
        deadAirSegments: 0,
      },
      { format: 'short_vertical', targetLoudnessLufs: -14 }
    );
    assert.equal(goodShort.ok, true);
  });

  it('parses ffmpeg silencedetect segments and flags dead air', () => {
    const sampleStderr = [
      '[silencedetect @ 0x1] silence_start: 2.5',
      '[silencedetect @ 0x1] silence_end: 4.1 | silence_duration: 1.6',
      '[silencedetect @ 0x1] silence_start: 10.0',
      '[silencedetect @ 0x1] silence_end: 10.5 | silence_duration: 0.5',
    ].join('\n');
    const segs = parseSilenceSegments(sampleStderr, 1.2);
    assert.equal(segs.length, 1);
    assert.equal(segs[0].durationSec, 1.6);

    const badAudio = evaluateMediaProbe(
      {
        path: 'voz.mp3',
        kind: 'audio',
        integratedLufs: -14.0,
        truePeakDb: -1.5,
        deadAirSegments: segs.length,
      },
      { format: 'short_vertical' }
    );
    assert.equal(badAudio.ok, false);
    assert.ok(badAudio.issues.some((i) => i.includes('aire muerto')));
  });
});
