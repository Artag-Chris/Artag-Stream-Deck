import type { ShareItem, ShareItemKind, ShareState } from '@artag/contracts';

export type ShareStateListener = (state: ShareState) => void;

export interface ShareHubPort {
  getSnapshot(): ShareState;
  subscribe(listener: ShareStateListener): () => void;
  start(): void;
  refresh(): Promise<ShareState>;
  pair(hubUrl: string, code: string, name?: string): Promise<{ ok: boolean; error?: string }>;
  createPairCode(): Promise<{ code: string; expiresAt: string; hubUrl: string }>;
  sendText(input: {
    targetDeviceIds?: string[];
    kind?: ShareItemKind;
    title?: string;
    textContent: string;
  }): Promise<ShareItem>;
  sendLocalFile(input: {
    filePath: string;
    targetDeviceIds?: string[];
    title?: string;
  }): Promise<ShareItem>;
  downloadFile(itemId: string): Promise<{ savedPath: string; fileName: string; fileSize: number }>;
  getFileDownloadUrl(itemId: string): Promise<{ downloadUrl: string; fileName: string; fileSize: number }>;
  openDownloadsFolder(): Promise<void>;
  ackItem(itemId: string, status: 'delivered' | 'read'): Promise<void>;
  deleteItem(itemId: string): Promise<boolean>;
  listFiles(): Promise<ShareItem[]>;
  deleteHubFile(itemId: string): Promise<boolean>;
  copyToClipboard(text: string): Promise<void>;
  setClipboardSync(enabled: boolean): Promise<void>;
  pushClipboard(content?: string): Promise<boolean>;
  openUrl(url: string): Promise<void>;
  dispose(): void;
}
