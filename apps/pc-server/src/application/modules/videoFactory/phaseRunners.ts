import type {
  AssetAuditReport,
  MediaAssetKind,
  VideoFactoryPhaseId,
} from '@artag/contracts';
import type { MediaAssetAuditor } from '../../../infrastructure/adapters/out/media/MediaAssetAuditor.js';
import type { PhaseRunner } from './QualityGateEngine.js';
import { auditTypography } from './typographyGuard.js';

export interface TitleCandidate {
  title: string;
  angle: string;
  score: number;
}

export interface BenchmarkDeliverable {
  references: string[];
  targetCutIntervalSec: [number, number];
  hookWindowSec: number;
  editingRules: string[];
}

export interface TitlesDeliverable {
  candidates: TitleCandidate[];
  top3: TitleCandidate[];
  selectedTitle: string;
  hook: string;
  thumbnailText: string;
}

export interface ScriptScene {
  index: number;
  startSec: number;
  durationSec: number;
  source: 'A-Cam' | 'B-Cam' | 'Pantalla PC' | 'B-Roll IA' | 'Motion Graphic';
  narration: string;
  sfxCue: string;
}

export interface ThumbnailVariant {
  id: 'A' | 'B' | 'C';
  concept: 'contraste' | 'curiosidad' | 'resultado';
  text: string;
  prompt: string;
}

export interface VariationStyle {
  transitionStyle: string;
  subtitlePreset: string;
  hookAngle: string;
  colorMood: string;
}

export interface StoryAct {
  number: number;
  name: string;
  purpose: 'hook_conflict' | 'context_escalation' | 'climax' | 'payoff';
  sceneIndices: number[];
}

export interface StoryArc {
  conflict: string;
  stakes: string;
  curiosityQuestion: string;
  acts: StoryAct[];
}

export interface ScriptDeliverable {
  storyArc: StoryArc;
  scenes: ScriptScene[];
  totalDurationSec: number;
}

export interface DesignDeliverable {
  usedFonts: string[];
  displayFont: string;
  bodyFont: string;
  primaryColor: string;
  secondaryColor: string;
  thumbnailPrompt: string;
  thumbnailVariants: ThumbnailVariant[];
  variationStyle: VariationStyle;
  subtitleStyle: string;
  contrastChecked: boolean;
}

export interface PhaseRunnerDependencies {
  auditor: MediaAssetAuditor;
  getJobAssets?: (jobId: string) => Array<{ path: string; kind: MediaAssetKind }>;
}

const CLICKBAIT_WORDS = /\b(impactante|no vas a creer|increible secreto|100% real)\b/i;
const FILLER_INTRO_PATTERN = /\b(hola[\s,]+bienvenidos|en el video de hoy|sin m[aá]s pre[aá]mbulos|antes de empezar dale like)\b/i;

const TRANSITION_POOL = ['whip-pan sutil', 'zoom-cut rítmico', 'j-cut limpio', 'match-cut rápido'] as const;
const SUBTITLE_POOL = ['karaoke highlight', 'pill translúcida + pop', 'display grande 2 líneas', 'barra acento inferior'] as const;
const HOOK_POOL = ['resultado primero', 'error común', 'comparativa antes/después', 'dato sorprendente'] as const;
const COLOR_MOOD_POOL = ['alto contraste teal/naranja', 'dark estudio neón sutil', 'limpio editorial frío', 'cálido cinematográfico'] as const;

export function pickVariationStyle(seed: string): VariationStyle {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return {
    transitionStyle: TRANSITION_POOL[hash % TRANSITION_POOL.length],
    subtitlePreset: SUBTITLE_POOL[(hash >>> 3) % SUBTITLE_POOL.length],
    hookAngle: HOOK_POOL[(hash >>> 6) % HOOK_POOL.length],
    colorMood: COLOR_MOOD_POOL[(hash >>> 9) % COLOR_MOOD_POOL.length],
  };
}

function scoreTitleCandidate(title: string, thumbnailText: string): number {
  let score = 7.2;
  const len = title.trim().length;
  if (len >= 28 && len <= 60) score += 1.0;
  else if (len > 65) score -= 0.8;

  if (/\d/.test(title)) score += 0.4;
  if (/(cómo|por qué|guía|setup|error|antes|sin)/i.test(title)) score += 0.5;
  if (CLICKBAIT_WORDS.test(title)) score -= 1.2;

  const tLower = title.toLowerCase();
  const thumbLower = thumbnailText.trim().toLowerCase();
  if (thumbLower && tLower.includes(thumbLower)) {
    score -= 0.9; // Penaliza repetir literalmente el título en la miniatura
  }
  return Math.max(0, Math.min(10, Math.round(score * 10) / 10));
}

export function createDefaultPhaseRunners(
  deps: PhaseRunnerDependencies
): Record<VideoFactoryPhaseId, PhaseRunner> {
  return {
    benchmark: {
      async produce(ctx): Promise<BenchmarkDeliverable> {
        const isShort = ctx.job.format === 'short_vertical';
        const refs =
          ctx.channel.referenceVideos.length > 0
            ? ctx.channel.referenceVideos
            : [`referencia-nicho:${ctx.channel.niche}`];
        return {
          references: refs,
          targetCutIntervalSec: isShort
            ? ctx.channel.targetPacingSec.short
            : ctx.channel.targetPacingSec.long,
          hookWindowSec: isShort ? 3 : 12,
          editingRules: [
            `Cambio visual cada ${isShort ? '2.5–5' : '5–9'} segundos.`,
            'Subtítulos dinámicos de alto contraste con tipografía de marca.',
            'SFX sutiles en cada transición clave y ducking de música bajo voz.',
          ],
        };
      },
      async critique(ctx) {
        const data = ctx.output as BenchmarkDeliverable;
        const ok =
          data.references.length >= 1 &&
          data.editingRules.length >= 3 &&
          data.targetCutIntervalSec[1] > data.targetCutIntervalSec[0];
        return {
          verdict: ok ? 'APPROVE' : 'REJECT',
          score: ok ? 8.8 : 6.0,
          criticalFailures: ok ? [] : ['Falta referencia o reglas cuantificables de edición.'],
          actionableFeedback: ok
            ? []
            : ['Agrega al menos 1 video de referencia y define el intervalo de cortes objetivo.'],
          targetRetryPhase: 'benchmark',
        };
      },
    },

    titles_hook: {
      async produce(ctx): Promise<TitlesDeliverable> {
        const topic = ctx.job.topic.trim();
        const thumbnailText = ctx.iteration > 1 ? 'RESULTADO REAL' : 'NO HAGAS ESTO';
        const rawTitles = [
          { title: `Cómo dominar ${topic} en 5 pasos simples`, angle: 'utilidad' },
          { title: `${topic}: el error #1 que arruina tu resultado`, angle: 'curiosidad' },
          { title: `Probé ${topic} durante 7 días: qué cambió`, angle: 'prueba' },
          { title: `Guía rápida de ${topic} sin complicarte`, angle: 'claridad' },
          { title: `Por qué casi todos configuran mal ${topic}`, angle: 'contraste' },
        ];
        const candidates = rawTitles
          .map((item) => ({
            ...item,
            score: scoreTitleCandidate(item.title, thumbnailText),
          }))
          .sort((a, b) => b.score - a.score);
        const top3 = candidates.slice(0, 3);
        const hook = `En menos de ${
          ctx.job.format === 'short_vertical' ? '40 segundos' : '1 minuto'
        } te muestro exactamente qué funciona en ${topic} sin relleno.`;
        return {
          candidates,
          top3,
          selectedTitle: top3[0].title,
          hook,
          thumbnailText,
        };
      },
      async critique(ctx) {
        const data = ctx.output as TitlesDeliverable;
        const criticalFailures: string[] = [];
        const actionableFeedback: string[] = [];
        const avgTop3 =
          data.top3.reduce((acc, c) => acc + c.score, 0) / Math.max(1, data.top3.length);

        if (data.top3.length < 3) {
          criticalFailures.push('Deben entregarse mínimo 3 títulos finalistas.');
          actionableFeedback.push('Genera al menos 5 variantes y puntúa el Top 3.');
        }
        if (data.selectedTitle.length > 62) {
          criticalFailures.push('Título seleccionado demasiado largo (> 62 caracteres).');
          actionableFeedback.push('Acorta el título principal para evitar truncado en móvil.');
        }
        if (data.selectedTitle.toLowerCase().includes(data.thumbnailText.toLowerCase())) {
          criticalFailures.push('El texto de miniatura repite el título.');
          actionableFeedback.push('Usa 2–3 palabras complementarias que no estén en el título.');
        }
        if (FILLER_INTRO_PATTERN.test(data.hook)) {
          criticalFailures.push('El hook usa una intro genérica de relleno.');
          actionableFeedback.push(
            'Elimina "hola bienvenidos / en el video de hoy" y abre directo con resultado o tensión.'
          );
        }

        const score = Math.round(avgTop3 * 10) / 10;
        const ok = criticalFailures.length === 0 && score >= 8.5;
        return {
          verdict: ok ? 'APPROVE' : 'REJECT',
          score,
          criticalFailures,
          actionableFeedback,
          targetRetryPhase: 'titles_hook',
        };
      },
    },

    script_storyboard: {
      async produce(ctx): Promise<ScriptDeliverable> {
        const isShort = ctx.job.format === 'short_vertical';
        const titles = ctx.approvedOutputs.titles_hook as TitlesDeliverable | undefined;
        const hook = titles?.hook ?? `Arranquemos directo con ${ctx.job.topic}.`;
        const maxCut = isShort
          ? ctx.channel.targetPacingSec.short[1]
          : ctx.channel.targetPacingSec.long[1];
        const step = Math.max(3, Math.min(maxCut, isShort ? 4 : 7));

        const template: Array<{ source: ScriptScene['source']; narration: string; sfxCue: string }> = isShort
          ? [
              { source: 'A-Cam', narration: hook, sfxCue: 'whoosh-short' },
              { source: 'Pantalla PC', narration: 'Mira el antes y por qué falla.', sfxCue: 'pop-soft' },
              { source: 'B-Roll IA', narration: 'Aplicamos el ajuste clave.', sfxCue: 'riser-light' },
              { source: 'Motion Graphic', narration: 'Este es el resultado final.', sfxCue: 'hit-clean' },
              { source: 'A-Cam', narration: 'Guárdalo para probarlo después.', sfxCue: 'click-ui' },
            ]
          : [
              { source: 'A-Cam', narration: hook, sfxCue: 'whoosh-soft' },
              { source: 'Pantalla PC', narration: 'Contexto rápido y punto de partida.', sfxCue: 'pop-soft' },
              { source: 'B-Roll IA', narration: 'El error común que todos cometen.', sfxCue: 'swoosh' },
              { source: 'Pantalla PC', narration: 'Paso 1: configuración correcta.', sfxCue: 'click-ui' },
              { source: 'B-Cam', narration: 'Comparativa real de calidad.', sfxCue: 'riser-light' },
              { source: 'Motion Graphic', narration: 'Resumen y siguiente paso.', sfxCue: 'hit-clean' },
            ];

        let cursor = 0;
        const scenes = template.map((item, idx) => {
          const s: ScriptScene = {
            index: idx + 1,
            startSec: cursor,
            durationSec: step,
            source: item.source,
            narration: item.narration,
            sfxCue: item.sfxCue,
          };
          cursor += step;
          return s;
        });

        const storyArc: StoryArc = {
          conflict: `Resolver el reto principal de ${ctx.job.topic} sin perder calidad.`,
          stakes: 'Si se hace mal se pierde retención o tiempo de producción.',
          curiosityQuestion: `¿Realmente se nota la diferencia al aplicar este ajuste en ${ctx.job.topic}?`,
          acts: [
            { number: 1, name: 'Gancho y Conflicto', purpose: 'hook_conflict', sceneIndices: [1] },
            { number: 2, name: 'Contexto y Escalada', purpose: 'context_escalation', sceneIndices: [2, 3] },
            { number: 3, name: 'Clímax', purpose: 'climax', sceneIndices: [4] },
            {
              number: 4,
              name: 'Payoff y Cierre',
              purpose: 'payoff',
              sceneIndices: scenes.slice(4).map((s) => s.index),
            },
          ],
        };

        return { storyArc, scenes, totalDurationSec: cursor };
      },
      async critique(ctx) {
        const data = ctx.output as ScriptDeliverable;
        const isShort = ctx.job.format === 'short_vertical';
        const maxAllowed = isShort
          ? ctx.channel.targetPacingSec.short[1]
          : ctx.channel.targetPacingSec.long[1];
        const slowScenes = data.scenes.filter((s) => s.durationSec > maxAllowed);
        const criticalFailures: string[] = [];
        const actionableFeedback: string[] = [];
        if (slowScenes.length > 0) {
          criticalFailures.push(`${slowScenes.length} escena(s) exceden el ritmo máximo de ${maxAllowed}s.`);
          actionableFeedback.push(`Divide las escenas largas para mantener cortes <= ${maxAllowed}s.`);
        }
        if (!data.storyArc?.conflict?.trim() || !data.storyArc.acts || data.storyArc.acts.length < 3) {
          criticalFailures.push('Falta estructura narrativa por actos o conflicto claro (ACT_STRUCTURE_REQUIRED).');
          actionableFeedback.push('Define conflicto, stakes y al menos 3–4 actos antes de editar.');
        }
        const ok = criticalFailures.length === 0 && data.scenes.length >= 4;
        return {
          verdict: ok ? 'APPROVE' : 'REJECT',
          score: ok ? 9.0 : 6.5,
          criticalFailures,
          actionableFeedback,
          targetRetryPhase: 'script_storyboard',
        };
      },
    },

    design_thumbnail: {
      async produce(ctx): Promise<DesignDeliverable> {
        const titles = ctx.approvedOutputs.titles_hook as TitlesDeliverable | undefined;
        const { typography } = ctx.channel;
        const variationStyle = pickVariationStyle(`${ctx.channel.id}:${ctx.job.topic}:${ctx.job.format}`);
        const baseText = titles?.thumbnailText ?? 'GUÍA PRO';
        const thumbnailVariants: ThumbnailVariant[] = [
          {
            id: 'A',
            concept: 'contraste',
            text: baseText,
            prompt: `Miniatura YouTube A (Contraste directo) para "${ctx.job.topic}". Texto: "${baseText}". Tipografía ${typography.displayFont} ExtraBold, paleta ${typography.primaryColor}/${typography.secondaryColor} sobre ${typography.backgroundColor}, look ${variationStyle.colorMood}.`,
          },
          {
            id: 'B',
            concept: 'curiosidad',
            text: 'EL SECRETO',
            prompt: `Miniatura YouTube B (Curiosidad visual) para "${ctx.job.topic}". Texto corto: "EL SECRETO" con flecha/detalle focal limpio. Tipografía ${typography.displayFont} ExtraBold, contraste >= ${typography.minThumbnailContrast}:1, cero elementos saturados.`,
          },
          {
            id: 'C',
            concept: 'resultado',
            text: 'ANTES → HOY',
            prompt: `Miniatura YouTube C (Antes y Después) para "${ctx.job.topic}". Split limpio izquierda/derecha, texto "ANTES → HOY" en ${typography.displayFont} ExtraBold legible a 168px en móvil.`,
          },
        ];
        return {
          usedFonts: [typography.displayFont, typography.bodyFont],
          displayFont: typography.displayFont,
          bodyFont: typography.bodyFont,
          primaryColor: typography.primaryColor,
          secondaryColor: typography.secondaryColor,
          thumbnailPrompt: thumbnailVariants[0].prompt,
          thumbnailVariants,
          variationStyle,
          subtitleStyle: `${typography.bodyFont} Bold (${variationStyle.subtitlePreset}), sombra suave, contraste >= ${typography.minSubtitleContrast}:1`,
          contrastChecked: true,
        };
      },
      async critique(ctx) {
        const data = ctx.output as DesignDeliverable;
        const audit = auditTypography(ctx.channel.typography, data.usedFonts);
        const criticalFailures = [...audit.criticalFailures];
        const actionableFeedback = [...audit.actionableFeedback];
        if (!data.thumbnailVariants || data.thumbnailVariants.length < 3) {
          criticalFailures.push('Faltan variantes A/B/C de miniatura.');
          actionableFeedback.push('Genera 3 conceptos distintos (contraste, curiosidad, resultado).');
        }
        const ok = criticalFailures.length === 0;
        return {
          verdict: ok ? 'APPROVE' : 'REJECT',
          score: ok ? 9.1 : 6.2,
          criticalFailures,
          actionableFeedback,
          targetRetryPhase: 'design_thumbnail',
        };
      },
    },

    asset_audit: {
      async produce(ctx): Promise<AssetAuditReport> {
        const assets = deps.getJobAssets ? deps.getJobAssets(ctx.job.id) : [];
        if (assets.length === 0) {
          return {
            format: ctx.job.format,
            checkedAt: Date.now(),
            allPassed: true,
            items: [],
            criticalFailures: [],
            actionableFeedback: [],
          };
        }
        return deps.auditor.auditAssets(assets, {
          format: ctx.job.format,
          targetLoudnessLufs: ctx.channel.targetLoudnessLufs,
        });
      },
      async critique(ctx) {
        const report = ctx.output as AssetAuditReport;
        return {
          verdict: report.allPassed ? 'APPROVE' : 'REJECT',
          score: report.allPassed ? 10 : 5.0,
          criticalFailures: report.criticalFailures,
          actionableFeedback: report.actionableFeedback,
          targetRetryPhase: 'asset_audit',
        };
      },
    },

    assembly_audio: {
      async produce(ctx) {
        const script = ctx.approvedOutputs.script_storyboard as ScriptDeliverable | undefined;
        const design = ctx.approvedOutputs.design_thumbnail as
          | DesignDeliverable
          | undefined;
        return {
          channelId: ctx.channel.id,
          voiceId: ctx.channel.voice.voiceId,
          voiceProvider: ctx.channel.voice.provider,
          targetLoudnessLufs: ctx.channel.targetLoudnessLufs,
          subtitleFont: design?.bodyFont ?? ctx.channel.typography.bodyFont,
          sceneCount: script?.scenes.length ?? 0,
          actCount: script?.storyArc?.acts.length ?? 0,
          durationSec: script?.totalDurationSec ?? 0,
          maxAudioTempo: 1.0,
          muteSpeedRampSourceAudio: true,
          status: 'timeline_ready',
        };
      },
      async critique(ctx) {
        const data = ctx.output as {
          sceneCount: number;
          targetLoudnessLufs: number;
          maxAudioTempo?: number;
          muteSpeedRampSourceAudio?: boolean;
        };
        const criticalFailures: string[] = [];
        const actionableFeedback: string[] = [];
        if (data.sceneCount < 4) {
          criticalFailures.push('Faltan escenas para el montaje.');
          actionableFeedback.push('Completa el guion antes de ensamblar.');
        }
        if (data.targetLoudnessLufs < -16 || data.targetLoudnessLufs > -12) {
          criticalFailures.push('Loudness objetivo fuera del estándar (-14 ± 2 LUFS).');
          actionableFeedback.push('Ajusta el loudness objetivo a -14 LUFS.');
        }
        if ((data.maxAudioTempo ?? 1.0) > 1.25) {
          criticalFailures.push('Audio acelerado detectado (NO_SPED_UP_AUDIO).');
          actionableFeedback.push(
            'Silencia el audio original de los clips en cámara rápida y usa ambiente/música a velocidad 1.0x.'
          );
        }
        const ok = criticalFailures.length === 0;
        return {
          verdict: ok ? 'APPROVE' : 'REJECT',
          score: ok ? 9.1 : 6.0,
          criticalFailures,
          actionableFeedback,
          targetRetryPhase: 'assembly_audio',
        };
      },
    },

    final_qa: {
      async produce(ctx) {
        const benchmark = ctx.approvedOutputs.benchmark as BenchmarkDeliverable | undefined;
        const titles = ctx.approvedOutputs.titles_hook as TitlesDeliverable | undefined;
        const design = ctx.approvedOutputs.design_thumbnail as DesignDeliverable | undefined;
        return {
          selectedTitle: titles?.selectedTitle ?? ctx.job.topic,
          thumbnailPrompt: design?.thumbnailPrompt ?? '',
          benchmarkCount: benchmark?.references.length ?? 0,
          exportReady: true,
        };
      },
      async critique(ctx) {
        const data = ctx.output as { exportReady: boolean; benchmarkCount: number };
        const ok = data.exportReady && data.benchmarkCount >= 1;
        return {
          verdict: ok ? 'APPROVE' : 'REJECT',
          score: ok ? 9.2 : 6.9,
          criticalFailures: ok ? [] : ['El paquete final no está completo frente al benchmark.'],
          actionableFeedback: ok ? [] : ['Revisa las fases anteriores y vuelve a generar el export kit.'],
          targetRetryPhase: ok ? 'final_qa' : 'assembly_audio',
        };
      },
    },
  };
}
