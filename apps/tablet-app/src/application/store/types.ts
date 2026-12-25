import type {
  AgentPendingRequest,
  ModuleDescriptor,
  SystemTelemetry,
} from '@artag/contracts';
import type { ConnectionStatus } from '../../domain/DeckClientPort';

export type ConnectionMode = 'local' | 'remote';

export interface ServerProfile {
  id: string;
  name: string;
  address: string;
  remoteAddress?: string;
  macAddress?: string;
  mode?: ConnectionMode;
  token?: string;
}

export interface WolRelayConfig {
  url: string;
  token: string;
}

export interface WolNeighbor {
  ip: string;
  mac: string;
  state: string;
}

export interface ArtagNativeBridge {
  notifyTaskDone?: (title: string, body: string) => void;
  syncBackgroundService?: (wsUrl: string, token: string, enabled: boolean) => void;
  syncRelayBackgroundService?: (relayUrl: string, relayToken: string, enabled: boolean) => void;
  requestNotificationPermission?: () => void;
  requestBluetoothPermission?: () => void;
  getLocalDevicesReport?: () => string;
  disconnectBluetoothDevice?: (address: string) => string;
  connectBluetoothDevice?: (address: string) => string;
  openBluetoothSettings?: () => string;
  openAndroidApp?: (packageName: string) => boolean;
  sendLocalWol?: (mac: string) => boolean;
  shareText?: (title: string, text: string) => boolean;
  openExternalUrl?: (url: string) => boolean;
  consumeSharedIntent?: () => string;
  getPendingSharedFile?: () => string;
  readPendingSharedFileChunk?: (offset: number, length: number) => string;
  clearPendingSharedFile?: () => void;
}

export interface QueuedPrompt {
  clientMsgId: string;
  prompt: string;
  createdAt: number;
  attempts: number;
  harnessId?: string;
  conversationId?: string;
}

export interface ActiveAlert {
  id: string;
  conversationId: string;
  title: string;
  detail?: string;
  finishedAt: number;
  harnessId?: string;
  harnessName?: string;
}

export interface AppState {
  profiles: ServerProfile[];
  activeProfileId: string;
  serverHost: string;
  connectionStatus: ConnectionStatus;
  activeView: 'home' | string;
  modules: ModuleDescriptor[];
  moduleOrder: string[];
  reorderMode: boolean;
  moduleStates: Record<string, unknown>;
  telemetry: SystemTelemetry | null;
  toast: { message: string; isError: boolean; id: number } | null;
  settingsOpen: boolean;
  soundAlertsEnabled: boolean;
  activeAlert: ActiveAlert | null;
  activePendingPrompt: AgentPendingRequest | null;
  promptOutbox: QueuedPrompt[];
  wolRelay: WolRelayConfig;
  authNeeded: boolean;
}

export type Listener = (state: AppState) => void;
