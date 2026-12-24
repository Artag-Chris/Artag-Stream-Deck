import {
  INITIAL_SHARE_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type ShareItemKind,
  type ShareState,
} from '@artag/contracts';
import type {
  DeckModulePort,
  StateChangeCallback,
} from '../../../domain/ports/out/DeckModulePort.js';
import type { ShareHubPort } from '../../../domain/ports/out/ShareHubPort.js';

export class ShareModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'share',
    name: 'Share Hub',
    subtitle: 'Compartir texto y enlaces en Tailscale',
    icon: 'share',
    accentColor: '#0ea5e9',
    category: 'system',
    capabilities: [
      'devices',
      'inbox',
      'send_text',
      'send_link',
      'send_file',
      'download_file',
      'clipboard_sync',
      'pair',
    ],
    available: true,
  };

  private state: ShareState = { ...INITIAL_SHARE_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly unsubscribe: () => void;

  constructor(private readonly hub: ShareHubPort) {
    this.state = hub.getSnapshot();
    this.unsubscribe = hub.subscribe((next) => {
      this.state = next;
      this.emit();
    });
    this.hub.start();
  }

  async onOpen(): Promise<ActionResult> {
    this.state = await this.hub.refresh();
    this.emit();
    return {
      ok: true,
      message: this.state.hubConnected
        ? 'Conectado a Share Hub'
        : 'Vincula este PC con el Share Hub',
    };
  }

  async executeAction(
    action: string,
    payload?: Record<string, unknown>,
  ): Promise<ActionResult> {
    try {
      switch (action) {
        case 'refresh': {
          this.state = await this.hub.refresh();
          this.emit();
          return { ok: true };
        }
        case 'pair': {
          const hubUrl = String(payload?.hubUrl ?? 'http://100.83.150.114:3032').trim();
          const code = String(payload?.code ?? '').trim();
          const name = payload?.name ? String(payload.name).trim() : undefined;
          const res = await this.hub.pair(hubUrl, code, name);
          if (!res.ok) return { ok: false, error: res.error || 'No se pudo vincular' };
          return { ok: true, message: 'PC vinculado al Share Hub' };
        }
        case 'create_pair_code': {
          const created = await this.hub.createPairCode();
          return { ok: true, message: `Código generado: ${created.code}`, data: created };
        }
        case 'send_text': {
          const textContent = String(payload?.textContent ?? '').trim();
          if (!textContent) return { ok: false, error: 'Escribe un texto o enlace' };
          const title = payload?.title ? String(payload.title).trim() : undefined;
          const targetDeviceIds = Array.isArray(payload?.targetDeviceIds)
            ? payload.targetDeviceIds.map(String)
            : [];
          const kind: ShareItemKind | undefined =
            payload?.kind === 'link' ? 'link' : payload?.kind === 'text' ? 'text' : undefined;
          const item = await this.hub.sendText({ targetDeviceIds, kind, title, textContent });
          return { ok: true, message: item.kind === 'link' ? 'Enlace enviado' : 'Texto enviado', data: item };
        }
        case 'send_file': {
          const filePath = String(payload?.filePath ?? '').trim();
          if (!filePath) return { ok: false, error: 'Indica la ruta del archivo en el PC' };
          const title = payload?.title ? String(payload.title).trim() : undefined;
          const targetDeviceIds = Array.isArray(payload?.targetDeviceIds)
            ? payload.targetDeviceIds.map(String)
            : [];
          const item = await this.hub.sendLocalFile({ filePath, targetDeviceIds, title });
          return { ok: true, message: `Archivo enviado: ${item.fileName}`, data: item };
        }
        case 'download_file': {
          const itemId = String(payload?.itemId ?? '').trim();
          if (!itemId) return { ok: false, error: 'Falta itemId' };
          const res = await this.hub.downloadFile(itemId);
          return { ok: true, message: `Guardado en Descargas\\ArtagShare\\${res.fileName}`, data: res };
        }
        case 'get_download_url': {
          const itemId = String(payload?.itemId ?? '').trim();
          if (!itemId) return { ok: false, error: 'Falta itemId' };
          const res = await this.hub.getFileDownloadUrl(itemId);
          return { ok: true, data: res };
        }
        case 'open_downloads': {
          await this.hub.openDownloadsFolder();
          return { ok: true, message: 'Carpeta Descargas\\ArtagShare abierta' };
        }
        case 'ack_item': {
          const itemId = String(payload?.itemId ?? '').trim();
          if (!itemId) return { ok: false, error: 'Falta itemId' };
          const status = payload?.status === 'read' ? 'read' : 'delivered';
          await this.hub.ackItem(itemId, status);
          return { ok: true };
        }
        case 'delete_item': {
          const itemId = String(payload?.itemId ?? '').trim();
          if (!itemId) return { ok: false, error: 'Falta itemId' };
          const ok = await this.hub.deleteItem(itemId);
          return ok ? { ok: true, message: 'Eliminado' } : { ok: false, error: 'No se encontró' };
        }
        case 'list_files': {
          const items = await this.hub.listFiles();
          return { ok: true, data: { items } };
        }
        case 'delete_file': {
          const itemId = String(payload?.itemId ?? '').trim();
          if (!itemId) return { ok: false, error: 'Falta itemId' };
          const ok = await this.hub.deleteHubFile(itemId);
          return ok ? { ok: true, message: 'Archivo borrado del Hub' } : { ok: false, error: 'No se encontró el archivo' };
        }
        case 'copy_item': {
          const text = String(payload?.text ?? '');
          if (!text) return { ok: false, error: 'Texto vacío' };
          await this.hub.copyToClipboard(text);
          return { ok: true, message: 'Copiado al portapapeles del PC' };
        }
        case 'set_clipboard_sync': {
          const enabled = Boolean(payload?.enabled);
          await this.hub.setClipboardSync(enabled);
          return {
            ok: true,
            message: enabled ? 'Sincronización de portapapeles activada' : 'Sincronización en pausa',
          };
        }
        case 'push_clipboard': {
          const content = payload?.content !== undefined ? String(payload.content) : undefined;
          const ok = await this.hub.pushClipboard(content);
          return ok
            ? { ok: true, message: 'Portapapeles enviado al Hub' }
            : { ok: false, error: 'Portapapeles vacío o ya sincronizado' };
        }
        case 'open_item': {
          const url = String(payload?.url ?? '').trim();
          if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Solo se abren enlaces http/https' };
          await this.hub.openUrl(url);
          return { ok: true, message: 'Enlace abierto en PC' };
        }
        default:
          return { ok: false, error: `Acción desconocida en Share: ${action}` };
      }
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  getState(): ShareState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.unsubscribe();
    this.hub.dispose();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
