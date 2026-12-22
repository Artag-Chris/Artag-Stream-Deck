import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import {
  INITIAL_OBS_STATE,
  type ObsAudioInput,
  type ObsScene,
  type ObsState,
  type ObsStats,
  type ObsTransition,
} from '@artag/contracts';
import type { ObsPort, ObsStateListener } from '../../../../domain/ports/out/ObsPort.js';

const execFileAsync = promisify(execFile);

interface ObsConnectionConfig {
  host: string;
  port: number;
  password: string;
  wsEnabled: boolean;
  source: 'artag' | 'obs' | 'default';
}

interface PendingRequest {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const AUDIO_INPUT_KINDS = new Set([
  'wasapi_input_capture',
  'wasapi_output_capture',
  'wasapi_process_output_capture',
  'pulse_input_capture',
  'pulse_output_capture',
  'coreaudio_input_capture',
  'coreaudio_output_capture',
  'ffmpeg_source',
  'vlc_source',
  'browser_source',
  'dshow_input',
]);

export class ObsWebSocketAdapter implements ObsPort {
  private readonly exePath: string | null;
  private readonly listeners = new Set<ObsStateListener>();
  private state: ObsState;
  private ws: WebSocket | null = null;
  private identified = false;
  private disposed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectDelayMs = 2000;
  private requestCounter = 0;
  private readonly pending = new Map<string, PendingRequest>();

  constructor(explicitExePath?: string) {
    this.exePath = findObsExecutable(explicitExePath);
    const cfg = this.loadConfig();
    this.state = {
      ...INITIAL_OBS_STATE,
      installed: Boolean(this.exePath),
      wsEnabled: cfg.wsEnabled,
    };
  }

  isInstalled(): boolean {
    return Boolean(this.exePath);
  }

  getSnapshot(): ObsState {
    return this.state;
  }

  subscribe(listener: ObsStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.disposed) return;
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        void this.pollStatus();
      }, 2500);
    }
    this.scheduleConnect(100);
  }

  async refresh(): Promise<ObsState> {
    const running = await this.isObsRunning();
    const cfg = this.loadConfig();
    this.patch({ running, wsEnabled: cfg.wsEnabled });

    if (this.identified) {
      await this.fetchFullState();
    } else if (running && cfg.wsEnabled && !this.ws) {
      this.scheduleConnect(50);
    } else if (!cfg.wsEnabled) {
      this.patch({
        connected: false,
        lastError:
          'WebSocket desactivado en OBS. Actívalo en OBS → Herramientas → Ajustes de servidor WebSocket.',
      });
    }
    return this.state;
  }

  async launchObs(): Promise<void> {
    if (!this.exePath) {
      throw new Error('OBS Studio no está instalado en este PC');
    }
    const running = await this.isObsRunning();
    if (!running) {
      const cwd = path.dirname(this.exePath);
      const child = spawn(this.exePath, [], {
        cwd,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      this.patch({ running: true, lastError: null });
    }
    this.reconnectDelayMs = 1500;
    this.scheduleConnect(2500);
  }

  async setCurrentScene(sceneName: string): Promise<void> {
    await this.request('SetCurrentProgramScene', { sceneName });
    this.patch({ currentScene: sceneName });
  }

  async toggleStream(): Promise<boolean> {
    const res = await this.request('ToggleStream');
    const active = Boolean(res.outputActive);
    this.patch({ streaming: active });
    return active;
  }

  async toggleRecord(): Promise<boolean> {
    const res = await this.request('ToggleRecord');
    const active = Boolean(res.outputActive);
    this.patch({ recording: active, recordPaused: active ? this.state.recordPaused : false });
    return active;
  }

  async togglePauseRecord(): Promise<boolean> {
    const res = await this.request('ToggleRecordPause');
    const paused = Boolean(res.outputPaused ?? !this.state.recordPaused);
    this.patch({ recordPaused: paused });
    return paused;
  }

  async toggleVirtualCam(): Promise<boolean> {
    const res = await this.request('ToggleVirtualCam');
    const active = Boolean(res.outputActive);
    this.patch({ virtualCamActive: active });
    return active;
  }

  async setTransition(transitionName: string): Promise<void> {
    await this.request('SetCurrentSceneTransition', { transitionName });
    this.patch({ currentTransition: transitionName });
  }

  async setTransitionDuration(durationMs: number): Promise<void> {
    await this.request('SetCurrentSceneTransitionDuration', {
      transitionDuration: Math.round(durationMs),
    });
    this.patch({ transitionDurationMs: Math.round(durationMs) });
  }

  async setInputMute(inputName: string, muted: boolean): Promise<void> {
    await this.request('SetInputMute', { inputName, inputMuted: muted });
    this.patch({
      audioInputs: this.state.audioInputs.map((i) =>
        i.name === inputName ? { ...i, muted } : i,
      ),
    });
  }

  async setInputVolume(inputName: string, volumeMul: number): Promise<void> {
    const clamped = Math.max(0, Math.min(1, volumeMul));
    await this.request('SetInputVolume', { inputName, inputVolumeMul: clamped });
    this.patch({
      audioInputs: this.state.audioInputs.map((i) =>
        i.name === inputName ? { ...i, volumeMul: clamped } : i,
      ),
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.reconnectTimer = null;
    this.pollTimer = null;
    this.rejectAllPending(new Error('Adaptador OBS cerrado'));
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }
    this.identified = false;
  }

  private scheduleConnect(delayMs: number): void {
    if (this.disposed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectOnce();
    }, delayMs);
  }

  private async connectOnce(): Promise<void> {
    if (this.disposed || this.ws) return;
    const cfg = this.loadConfig();
    if (!cfg.wsEnabled) {
      this.patch({
        wsEnabled: false,
        connected: false,
        lastError:
          'WebSocket desactivado en OBS. Actívalo en OBS → Herramientas → Ajustes de servidor WebSocket.',
      });
      this.scheduleConnect(8000);
      return;
    }

    this.patch({ wsEnabled: true });
    const url = `ws://${cfg.host}:${cfg.port}`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleBackoff();
      return;
    }
    this.ws = socket;

    socket.on('message', (raw) => {
      void this.handleMessage(String(raw), cfg);
    });

    socket.on('error', () => {
      // Handled by close
    });

    socket.on('close', () => {
      this.ws = null;
      const wasIdentified = this.identified;
      this.identified = false;
      this.rejectAllPending(new Error('Conexión con OBS cerrada'));
      if (wasIdentified) {
        this.patch({
          connected: false,
          streaming: false,
          recording: false,
          recordPaused: false,
          virtualCamActive: false,
          stats: null,
          lastError: 'OBS se desconectó — reintentando automáticamente...',
        });
      }
      this.scheduleBackoff();
    });
  }

  private scheduleBackoff(): void {
    if (this.disposed) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(15000, Math.round(this.reconnectDelayMs * 1.6));
    this.scheduleConnect(delay);
  }

  private async handleMessage(raw: string, cfg: ObsConnectionConfig): Promise<void> {
    let msg: { op: number; d?: Record<string, unknown> };
    try {
      msg = JSON.parse(raw) as { op: number; d?: Record<string, unknown> };
    } catch {
      return;
    }

    if (msg.op === 0 /* Hello */) {
      const auth = msg.d?.authentication as { challenge?: string; salt?: string } | undefined;
      const identifyData: Record<string, unknown> = {
        rpcVersion: 1,
        eventSubscriptions: 0b1111111111, // General, Config, Scenes, Inputs, Transitions, Filters, Outputs, SceneItems, MediaInputs
      };
      if (auth?.challenge && auth?.salt) {
        if (!cfg.password) {
          this.patch({
            connected: false,
            lastError: 'OBS pide contraseña WebSocket. Configúrala en %APPDATA%\\ArtagStreamDeck\\obs.json',
          });
          this.ws?.close();
          return;
        }
        const secret = crypto
          .createHash('sha256')
          .update(cfg.password + auth.salt)
          .digest('base64');
        identifyData.authentication = crypto
          .createHash('sha256')
          .update(secret + auth.challenge)
          .digest('base64');
      }
      this.ws?.send(JSON.stringify({ op: 1, d: identifyData }));
      return;
    }

    if (msg.op === 2 /* Identified */) {
      this.identified = true;
      this.reconnectDelayMs = 2000;
      this.patch({ connected: true, running: true, lastError: null });
      await this.fetchFullState();
      return;
    }

    if (msg.op === 5 /* Event */) {
      this.handleEvent(
        String(msg.d?.eventType ?? ''),
        (msg.d?.eventData as Record<string, unknown>) ?? {},
      );
      return;
    }

    if (msg.op === 7 /* RequestResponse */) {
      const requestId = String(msg.d?.requestId ?? '');
      const pending = this.pending.get(requestId);
      if (!pending) return;
      this.pending.delete(requestId);
      clearTimeout(pending.timer);
      const status = msg.d?.requestStatus as { result?: boolean; comment?: string; code?: number } | undefined;
      if (status?.result) {
        pending.resolve((msg.d?.responseData as Record<string, unknown>) ?? {});
      } else {
        pending.reject(new Error(status?.comment || `OBS error ${status?.code ?? ''}`));
      }
    }
  }

  private handleEvent(eventType: string, data: Record<string, unknown>): void {
    switch (eventType) {
      case 'CurrentProgramSceneChanged':
        this.patch({ currentScene: String(data.sceneName ?? '') || null });
        break;
      case 'SceneListChanged':
      case 'InputCreated':
      case 'InputRemoved':
      case 'InputNameChanged':
        void this.fetchFullState();
        break;
      case 'StreamStateChanged':
        this.patch({ streaming: Boolean(data.outputActive) });
        break;
      case 'RecordStateChanged':
        this.patch({
          recording: Boolean(data.outputActive),
          recordPaused: String(data.outputState ?? '').includes('PAUSED'),
        });
        break;
      case 'VirtualcamStateChanged':
        this.patch({ virtualCamActive: Boolean(data.outputActive) });
        break;
      case 'CurrentSceneTransitionChanged':
        this.patch({ currentTransition: String(data.transitionName ?? '') || null });
        break;
      case 'CurrentSceneTransitionDurationChanged':
        this.patch({ transitionDurationMs: Number(data.transitionDuration ?? 300) });
        break;
      case 'InputMuteStateChanged': {
        const name = String(data.inputName ?? '');
        const muted = Boolean(data.inputMuted);
        this.patch({
          audioInputs: this.state.audioInputs.map((i) =>
            i.name === name ? { ...i, muted } : i,
          ),
        });
        break;
      }
      case 'InputVolumeChanged': {
        const name = String(data.inputName ?? '');
        const mul = Number(data.inputVolumeMul ?? 1);
        const db = Number(data.inputVolumeDb ?? 0);
        this.patch({
          audioInputs: this.state.audioInputs.map((i) =>
            i.name === name ? { ...i, volumeMul: mul, volumeDb: db } : i,
          ),
        });
        break;
      }
    }
  }

  private request(
    requestType: string,
    requestData?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!this.ws || !this.identified) {
      return Promise.reject(new Error('OBS Studio no está conectado'));
    }
    const requestId = `req_${++this.requestCounter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Timeout esperando respuesta de OBS (${requestType})`));
      }, 4500);
      this.pending.set(requestId, { resolve, reject, timer });
      this.ws!.send(
        JSON.stringify({
          op: 6,
          d: { requestType, requestId, requestData },
        }),
      );
    });
  }

  private async fetchFullState(): Promise<void> {
    if (!this.identified) return;
    try {
      const [ver, sceneList, streamStatus, recordStatus, vcamStatus, transitions, inputs, stats] =
        await Promise.all([
          this.request('GetVersion').catch(() => null),
          this.request('GetSceneList').catch(() => null),
          this.request('GetStreamStatus').catch(() => null),
          this.request('GetRecordStatus').catch(() => null),
          this.request('GetVirtualCamStatus').catch(() => null),
          this.request('GetSceneTransitionList').catch(() => null),
          this.request('GetInputList').catch(() => null),
          this.request('GetStats').catch(() => null),
        ]);

      const scenes: ObsScene[] = Array.isArray(sceneList?.scenes)
        ? (sceneList!.scenes as Array<{ sceneName?: string; sceneIndex?: number }>)
            .map((s, idx) => ({
              name: String(s.sceneName ?? ''),
              index: typeof s.sceneIndex === 'number' ? s.sceneIndex : idx,
            }))
            .filter((s) => s.name)
            .reverse()
        : this.state.scenes;

      const transitionsList: ObsTransition[] = Array.isArray(transitions?.transitions)
        ? (
            transitions!.transitions as Array<{
              transitionName?: string;
              transitionConfigurable?: boolean;
            }>
          ).map((t) => ({
            name: String(t.transitionName ?? ''),
            configurable: Boolean(t.transitionConfigurable),
          }))
        : this.state.transitions;

      const audioInputs: ObsAudioInput[] = [];
      if (Array.isArray(inputs?.inputs)) {
        const candidates = (
          inputs!.inputs as Array<{ inputName?: string; inputKind?: string }>
        ).filter((i) => i.inputName && i.inputKind && AUDIO_INPUT_KINDS.has(i.inputKind));

        const details = await Promise.all(
          candidates.slice(0, 12).map(async (c) => {
            const name = String(c.inputName);
            const [muteRes, volRes] = await Promise.all([
              this.request('GetInputMute', { inputName: name }).catch(() => null),
              this.request('GetInputVolume', { inputName: name }).catch(() => null),
            ]);
            if (!muteRes && !volRes) return null;
            return {
              name,
              kind: String(c.inputKind),
              muted: Boolean(muteRes?.inputMuted),
              volumeMul: Number(volRes?.inputVolumeMul ?? 1),
              volumeDb: Number(volRes?.inputVolumeDb ?? 0),
            } satisfies ObsAudioInput;
          }),
        );
        for (const item of details) {
          if (item) audioInputs.push(item);
        }
      }

      const currentTransitionDuration = transitions?.currentSceneTransitionDuration;
      this.patch({
        obsVersion: ver?.obsVersion ? String(ver.obsVersion) : this.state.obsVersion,
        currentScene: sceneList?.currentProgramSceneName
          ? String(sceneList.currentProgramSceneName)
          : this.state.currentScene,
        scenes,
        streaming: streamStatus ? Boolean(streamStatus.outputActive) : this.state.streaming,
        streamTimecode: streamStatus?.outputTimecode
          ? formatTimecode(String(streamStatus.outputTimecode))
          : this.state.streamTimecode,
        recording: recordStatus ? Boolean(recordStatus.outputActive) : this.state.recording,
        recordPaused: recordStatus ? Boolean(recordStatus.outputPaused) : this.state.recordPaused,
        recordTimecode: recordStatus?.outputTimecode
          ? formatTimecode(String(recordStatus.outputTimecode))
          : this.state.recordTimecode,
        virtualCamActive: vcamStatus ? Boolean(vcamStatus.outputActive) : this.state.virtualCamActive,
        currentTransition: transitions?.currentSceneTransitionName
          ? String(transitions.currentSceneTransitionName)
          : this.state.currentTransition,
        transitionDurationMs:
          typeof currentTransitionDuration === 'number'
            ? currentTransitionDuration
            : this.state.transitionDurationMs,
        transitions: transitionsList,
        audioInputs,
        stats: stats ? mapStats(stats) : this.state.stats,
      });
    } catch {
      // Transient polling errors ignored
    }
  }

  private async pollStatus(): Promise<void> {
    if (this.disposed) return;
    if (!this.identified) {
      const running = await this.isObsRunning();
      const cfg = this.loadConfig();
      if (running !== this.state.running || cfg.wsEnabled !== this.state.wsEnabled) {
        this.patch({ running, wsEnabled: cfg.wsEnabled });
      }
      return;
    }
    try {
      const [streamStatus, recordStatus, stats] = await Promise.all([
        this.request('GetStreamStatus').catch(() => null),
        this.request('GetRecordStatus').catch(() => null),
        this.request('GetStats').catch(() => null),
      ]);
      this.patch({
        streaming: streamStatus ? Boolean(streamStatus.outputActive) : this.state.streaming,
        streamTimecode: streamStatus?.outputTimecode
          ? formatTimecode(String(streamStatus.outputTimecode))
          : this.state.streamTimecode,
        recording: recordStatus ? Boolean(recordStatus.outputActive) : this.state.recording,
        recordPaused: recordStatus ? Boolean(recordStatus.outputPaused) : this.state.recordPaused,
        recordTimecode: recordStatus?.outputTimecode
          ? formatTimecode(String(recordStatus.outputTimecode))
          : this.state.recordTimecode,
        stats: stats ? mapStats(stats) : this.state.stats,
      });
    } catch {
      // ignore
    }
  }

  private async isObsRunning(): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    try {
      const { stdout } = await execFileAsync(
        'tasklist',
        ['/FI', 'IMAGENAME eq obs64.exe', '/NH'],
        { timeout: 3000 },
      );
      return stdout.toLowerCase().includes('obs64.exe');
    } catch {
      return false;
    }
  }

  private loadConfig(): ObsConnectionConfig {
    const appData = process.env.APPDATA || '';
    const artagPath = appData ? path.join(appData, 'ArtagStreamDeck', 'obs.json') : '';
    if (artagPath && fs.existsSync(artagPath)) {
      try {
        const j = JSON.parse(fs.readFileSync(artagPath, 'utf8')) as {
          host?: string;
          port?: number;
          password?: string;
          enabled?: boolean;
        };
        return {
          host: j.host || '127.0.0.1',
          port: Number(j.port || 4455),
          password: String(j.password ?? ''),
          wsEnabled: j.enabled !== false,
          source: 'artag',
        };
      } catch {
        // fall through
      }
    }

    const obsCfgPath = appData
      ? path.join(appData, 'obs-studio', 'plugin_config', 'obs-websocket', 'config.json')
      : '';
    if (obsCfgPath && fs.existsSync(obsCfgPath)) {
      try {
        const j = JSON.parse(fs.readFileSync(obsCfgPath, 'utf8')) as {
          server_enabled?: boolean;
          server_port?: number;
          server_password?: string;
        };
        return {
          host: '127.0.0.1',
          port: Number(j.server_port || 4455),
          password: String(j.server_password ?? ''),
          wsEnabled: Boolean(j.server_enabled),
          source: 'obs',
        };
      } catch {
        // fall through
      }
    }

    return {
      host: '127.0.0.1',
      port: 4455,
      password: '',
      wsEnabled: false,
      source: 'default',
    };
  }

  private patch(partial: Partial<ObsState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}

function findObsExecutable(explicit?: string): string | null {
  const candidates = [
    explicit,
    process.env.ARTAG_OBS_EXE,
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'obs-studio', 'bin', '64bit', 'obs64.exe') : undefined,
    process.env['ProgramFiles(x86)']
      ? path.join(process.env['ProgramFiles(x86)'], 'obs-studio', 'bin', '64bit', 'obs64.exe')
      : undefined,
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

function formatTimecode(tc: string): string {
  // OBS returns "00:01:23.456" -> "00:01:23"
  return tc.split('.')[0] || '00:00:00';
}

function mapStats(raw: Record<string, unknown>): ObsStats {
  return {
    activeFps: Number(Number(raw.activeFps ?? 0).toFixed(1)),
    cpuUsage: Number(Number(raw.cpuUsage ?? 0).toFixed(1)),
    memoryUsageMb: Number(Number(raw.memoryUsage ?? 0).toFixed(0)),
    availableDiskSpaceMb: Number(Number(raw.availableDiskSpace ?? 0).toFixed(0)),
    renderSkippedFrames: Number(raw.renderSkippedFrames ?? 0),
    outputSkippedFrames: Number(raw.outputSkippedFrames ?? 0),
  };
}
