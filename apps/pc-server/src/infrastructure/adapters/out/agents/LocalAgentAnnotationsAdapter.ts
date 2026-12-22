import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AgentHarnessId } from '@artag/contracts';
import type {
  AgentAnnotation,
  AgentAnnotationsPort,
} from '../../../../domain/ports/out/AgentAnnotationsPort.js';

interface AnnotationsFile {
  version?: number;
  items?: Record<string, AgentAnnotation>;
}

export interface LocalAgentAnnotationsOptions {
  baseDir?: string;
}

export class LocalAgentAnnotationsAdapter implements AgentAnnotationsPort {
  private readonly filePath: string;
  private cache: Record<string, AgentAnnotation> | null = null;

  constructor(options: LocalAgentAnnotationsOptions = {}) {
    const baseDir =
      options.baseDir ||
      (process.env.APPDATA
        ? path.join(process.env.APPDATA, 'ArtagStreamDeck')
        : path.join(os.homedir(), '.config', 'artag-stream-deck'));
    this.filePath = path.join(baseDir, 'harness-annotations.json');
  }

  private load(): Record<string, AgentAnnotation> {
    if (this.cache) return this.cache;
    try {
      if (!fs.existsSync(this.filePath)) {
        this.cache = {};
        return this.cache;
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as AnnotationsFile;
      const items: Record<string, AgentAnnotation> = {};
      if (parsed?.items && typeof parsed.items === 'object') {
        for (const [key, value] of Object.entries(parsed.items)) {
          if (!value || typeof value !== 'object') continue;
          const clean: AgentAnnotation = {};
          if (typeof value.pinned === 'boolean') clean.pinned = value.pinned;
          if (typeof value.starred === 'boolean') clean.starred = value.starred;
          if (typeof value.archived === 'boolean') clean.archived = value.archived;
          items[key] = clean;
        }
      }
      this.cache = items;
      return items;
    } catch {
      this.cache = {};
      return this.cache;
    }
  }

  private persist(items: Record<string, AgentAnnotation>): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // no bloquear la UI por un fallo de escritura de anotaciones
    }
  }

  private key(harnessId: AgentHarnessId, conversationId: string): string {
    return `${harnessId}:${conversationId}`;
  }

  get(harnessId: AgentHarnessId, conversationId: string): AgentAnnotation | undefined {
    const item = this.load()[this.key(harnessId, conversationId)];
    return item ? { ...item } : undefined;
  }

  set(
    harnessId: AgentHarnessId,
    conversationId: string,
    patch: AgentAnnotation
  ): AgentAnnotation {
    const items = this.load();
    const key = this.key(harnessId, conversationId);
    const next: AgentAnnotation = { ...(items[key] || {}) };
    if (typeof patch.pinned === 'boolean') next.pinned = patch.pinned;
    if (typeof patch.starred === 'boolean') next.starred = patch.starred;
    if (typeof patch.archived === 'boolean') next.archived = patch.archived;
    if (next.pinned === undefined && next.starred === undefined && next.archived === undefined) {
      delete items[key];
    } else {
      items[key] = next;
    }
    this.persist(items);
    return { ...next };
  }
}
