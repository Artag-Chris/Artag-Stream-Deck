import {
  VIDEO_FACTORY_PHASE_ORDER,
  VIDEO_FACTORY_PHASE_THRESHOLDS,
  type ChannelProfile,
  type CriticVerdict,
  type VideoFactoryFormat,
  type VideoFactoryJob,
  type VideoFactoryPhaseId,
  type VideoFactoryPhaseRun,
} from '@artag/contracts';

export interface PhaseExecutionContext {
  job: VideoFactoryJob;
  channel: ChannelProfile;
  phase: VideoFactoryPhaseId;
  iteration: number;
  previousOutput?: unknown;
  feedbackToAddress: string[];
  approvedOutputs: Partial<Record<VideoFactoryPhaseId, unknown>>;
}

export interface PhaseRunner {
  produce(ctx: PhaseExecutionContext): Promise<unknown>;
  critique(ctx: PhaseExecutionContext & { output: unknown }): Promise<Omit<CriticVerdict, 'phase' | 'iteration' | 'threshold' | 'checkedAt'>>;
}

export interface VideoFactoryJobStore {
  save(job: VideoFactoryJob): Promise<void> | void;
}

export type VideoFactoryEventListener = (job: VideoFactoryJob) => void;

export interface CreateJobInput {
  id: string;
  channel: ChannelProfile;
  topic: string;
  format: VideoFactoryFormat;
  maxIterations?: number;
}

/**
 * Motor único de la Fábrica de Videos con Quality Gates multi-agente.
 * Escala a N canales: cada corrida recibe su ChannelProfile y nunca duplica lógica.
 */
export class QualityGateEngine {
  private readonly runners = new Map<VideoFactoryPhaseId, PhaseRunner>();
  private readonly listeners = new Set<VideoFactoryEventListener>();

  constructor(private readonly store?: VideoFactoryJobStore) {}

  registerPhase(phase: VideoFactoryPhaseId, runner: PhaseRunner): void {
    this.runners.set(phase, runner);
  }

  subscribe(listener: VideoFactoryEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  createJob(input: CreateJobInput): VideoFactoryJob {
    const now = Date.now();
    const phases: VideoFactoryPhaseRun[] = VIDEO_FACTORY_PHASE_ORDER.map((phase) => ({
      phase,
      status: 'pending',
      iterations: 0,
      lastScore: 0,
      history: [],
    }));
    return {
      id: input.id,
      channelId: input.channel.id,
      topic: input.topic.trim(),
      format: input.format,
      maxIterations: Math.max(1, input.maxIterations ?? 3),
      status: 'idle',
      currentPhase: VIDEO_FACTORY_PHASE_ORDER[0],
      phases,
      createdAt: now,
      updatedAt: now,
    };
  }

  private async emit(job: VideoFactoryJob): Promise<void> {
    job.updatedAt = Date.now();
    job.totalDurationMs = Math.max(0, job.updatedAt - job.createdAt);
    job.totalRetries = job.phases.reduce(
      (acc, p) => acc + Math.max(0, p.iterations - 1),
      0
    );
    if (this.store) {
      await this.store.save(job);
    }
    const snapshot: VideoFactoryJob = JSON.parse(JSON.stringify(job));
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  async runJob(
    job: VideoFactoryJob,
    channel: ChannelProfile,
    startPhase?: VideoFactoryPhaseId
  ): Promise<VideoFactoryJob> {
    job.status = 'running';
    const approvedOutputs: Partial<Record<VideoFactoryPhaseId, unknown>> = {};
    for (const p of job.phases) {
      if (p.status === 'approved' && p.output !== undefined) {
        approvedOutputs[p.phase] = p.output;
      }
    }

    let phaseIndex = startPhase
      ? VIDEO_FACTORY_PHASE_ORDER.indexOf(startPhase)
      : VIDEO_FACTORY_PHASE_ORDER.findIndex((id) => {
          const run = job.phases.find((p) => p.phase === id);
          return !run || run.status !== 'approved';
        });

    if (phaseIndex < 0) phaseIndex = 0;

    while (phaseIndex < VIDEO_FACTORY_PHASE_ORDER.length) {
      const phaseId = VIDEO_FACTORY_PHASE_ORDER[phaseIndex];
      const runner = this.runners.get(phaseId);
      const run = job.phases.find((p) => p.phase === phaseId)!;
      job.currentPhase = phaseId;

      if (!runner) {
        job.status = 'needs_human_review';
        run.status = 'needs_human_review';
        await this.emit(job);
        return job;
      }

      const threshold = VIDEO_FACTORY_PHASE_THRESHOLDS[phaseId];
      const lastVerdict = run.history[run.history.length - 1];
      let feedbackToAddress = lastVerdict ? [...lastVerdict.actionableFeedback] : [];

      let approved = false;
      let redirectedTo: VideoFactoryPhaseId | null = null;

      while (run.iterations < job.maxIterations) {
        run.iterations += 1;
        run.status = run.iterations > 1 ? 'retrying' : 'running';
        await this.emit(job);

        const output = await runner.produce({
          job,
          channel,
          phase: phaseId,
          iteration: run.iterations,
          previousOutput: run.output,
          feedbackToAddress,
          approvedOutputs,
        });
        run.output = output;
        run.status = 'auditing';
        await this.emit(job);

        const rawVerdict = await runner.critique({
          job,
          channel,
          phase: phaseId,
          iteration: run.iterations,
          previousOutput: run.output,
          feedbackToAddress,
          approvedOutputs,
          output,
        });

        const meetsThreshold =
          rawVerdict.verdict === 'APPROVE' &&
          rawVerdict.score >= threshold &&
          rawVerdict.criticalFailures.length === 0;

        const verdict: CriticVerdict = {
          phase: phaseId,
          iteration: run.iterations,
          verdict: meetsThreshold ? 'APPROVE' : 'REJECT',
          score: Math.round(rawVerdict.score * 100) / 100,
          threshold,
          criticalFailures: [...rawVerdict.criticalFailures],
          actionableFeedback: [...rawVerdict.actionableFeedback],
          targetRetryPhase: rawVerdict.targetRetryPhase || phaseId,
          checkedAt: Date.now(),
        };

        run.lastScore = verdict.score;
        run.history.push(verdict);

        if (meetsThreshold) {
          run.status = 'approved';
          approvedOutputs[phaseId] = output;
          approved = true;
          await this.emit(job);
          break;
        }

        feedbackToAddress = [
          ...verdict.criticalFailures,
          ...verdict.actionableFeedback,
        ];

        // Si el crítico indica regresar a una fase anterior (ej. QA final → Fase 3/4/5)
        if (verdict.targetRetryPhase !== phaseId) {
          const targetIdx = VIDEO_FACTORY_PHASE_ORDER.indexOf(verdict.targetRetryPhase);
          if (targetIdx >= 0 && targetIdx < phaseIndex) {
            const targetRun = job.phases.find((p) => p.phase === verdict.targetRetryPhase)!;
            if (targetRun.iterations < job.maxIterations) {
              targetRun.status = 'retrying';
              targetRun.history.push({
                ...verdict,
                phase: verdict.targetRetryPhase,
                iteration: targetRun.iterations,
              });
              redirectedTo = verdict.targetRetryPhase;
              await this.emit(job);
              break;
            }
          }
        }

        await this.emit(job);
      }

      if (redirectedTo) {
        phaseIndex = VIDEO_FACTORY_PHASE_ORDER.indexOf(redirectedTo);
        continue;
      }

      if (!approved) {
        run.status = 'needs_human_review';
        job.status = 'needs_human_review';
        await this.emit(job);
        return job;
      }

      phaseIndex += 1;
    }

    job.status = 'completed';
    await this.emit(job);
    return job;
  }
}
