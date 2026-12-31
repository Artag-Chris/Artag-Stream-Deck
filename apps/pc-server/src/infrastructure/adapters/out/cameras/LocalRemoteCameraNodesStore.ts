import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RemoteCameraNode } from '@artag/contracts';
import { writeSecretJsonAtomic } from '../../../utils/secureFile.js';

export interface RemoteCameraNodesStorePort {
  load(): RemoteCameraNode[];
  save(nodes: RemoteCameraNode[]): void;
}

function defaultNodesPath(): string {
  const base = process.env.APPDATA || path.join(os.homedir(), '.artag-stream-deck');
  return path.join(base, 'ArtagStreamDeck', 'remote-camera-nodes.json');
}

export class LocalRemoteCameraNodesStore implements RemoteCameraNodesStorePort {
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = filePath || defaultNodesPath();
  }

  load(): RemoteCameraNode[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!Array.isArray(raw)) return [];
      return raw.filter((item): item is RemoteCameraNode => Boolean(item && typeof item.id === 'string'));
    } catch {
      return [];
    }
  }

  save(nodes: RemoteCameraNode[]): void {
    try {
      writeSecretJsonAtomic(this.filePath, nodes);
    } catch {
      // ignore disk write error
    }
  }
}
