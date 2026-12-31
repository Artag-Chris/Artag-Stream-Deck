import type { RemoteCameraNode } from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import {
  getLocalCameraNodeId,
  getLocalCameraNodeName,
  isLocalCameraNodeEnabled,
  setLocalCameraNodeEnabled,
  setLocalCameraNodeName,
} from '../../../../infrastructure/cameraNodeIdentity';

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export class RemoteCamerasPanel {
  private lastSig = '';

  render(container: HTMLElement | null, store: AppStore, nodes: RemoteCameraNode[]): void {
    if (!container) return;
    if (container.querySelector('input:focus, select:focus')) return;

    const myId = getLocalCameraNodeId();
    const myName = getLocalCameraNodeName();
    const myEnabled = isLocalCameraNodeEnabled();

    const sig = JSON.stringify([myId, myName, myEnabled, nodes]);
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const ep = store.getActiveHttpEndpoint();
    const baseUrl = ep?.baseUrl || 'http://127.0.0.1:3030';

    container.innerHTML = `
      <div class="rcam-panel">
        <div class="rcam-head">
          <div>
            <h3>Cámaras Remotas (OBS)</h3>
            <span class="rcam-sub">Registra cualquier Android y enciéndelo o configúralo por separado.</span>
          </div>
          <span class="rcam-count">${nodes.length} nodo${nodes.length === 1 ? '' : 's'}</span>
        </div>

        <div class="rcam-local-box">
          <label class="rcam-toggle">
            <input type="checkbox" id="rcamLocalEnable" ${myEnabled ? 'checked' : ''} />
            <span>Usar <strong>este dispositivo</strong> como cámara remota</span>
          </label>
          <div class="rcam-local-row">
            <input type="text" id="rcamLocalName" value="${escapeAttr(myName)}" placeholder="Nombre (ej: Redmi Note 8T Reloj)" />
            <button type="button" class="chip-btn" id="rcamSaveLocalName">Guardar nombre</button>
          </div>
        </div>

        <div class="rcam-list">
          ${
            nodes.length === 0
              ? `<div class="rcam-empty">No hay cámaras remotas registradas aún. En cada celular/tablet que quieras usar como cámara, activa la casilla de arriba.</div>`
              : nodes
                  .map((n) => {
                    const isSelf = n.id === myId;
                    const obsViewUrl = `http://127.0.0.1:3030/api/obs-cam/${encodeURIComponent(n.id)}/view`;
                    const obsMjpegUrl = `http://127.0.0.1:3030/api/obs-cam/${encodeURIComponent(n.id)}/stream.mjpg`;
                    const obsH264Url = `http://127.0.0.1:3030/api/obs-cam/${encodeURIComponent(n.id)}/stream.h264`;
                    const isH264 = n.engine === 'h264';
                    const statusText = n.enabled
                      ? n.online
                        ? 'Encendida'
                        : 'Esperando conexión'
                      : n.online
                        ? 'Lista (apagada)'
                        : 'Offline';
                    return `
                      <div class="rcam-card ${n.enabled ? 'active' : ''}" data-node-id="${escapeAttr(n.id)}">
                        <div class="rcam-card-top">
                          <div>
                            <strong>${escapeAttr(n.name)}${isSelf ? ' <small>(este)</small>' : ''}</strong>
                            <div class="rcam-meta">
                              <span class="rcam-dot ${n.online ? 'online' : ''}"></span>
                              <span>${statusText}</span>
                              ${n.temperatureC !== null ? `<span>• ${n.temperatureC}°C</span>` : ''}
                              ${n.batteryPercent !== null ? `<span>• ${n.batteryPercent}%</span>` : ''}
                            </div>
                          </div>
                          <div class="rcam-card-btns">
                            <button type="button" class="modal-btn ${n.enabled ? '' : 'primary'}" data-rcam-toggle="${escapeAttr(n.id)}">
                              ${n.enabled ? '⏹ Apagar' : '● Encender'}
                            </button>
                            <button type="button" class="chip-btn" data-rcam-delete="${escapeAttr(n.id)}" title="Quitar nodo">✕</button>
                          </div>
                        </div>

                        ${n.warning ? `<div class="rcam-warn">⚠️ ${escapeAttr(n.warning)}</div>` : ''}

                        <div class="rcam-controls">
                          <select data-rcam-engine="${escapeAttr(n.id)}" title="Motor de video">
                            <option value="jpeg" ${!isH264 ? 'selected' : ''}>WebView MJPEG</option>
                            <option value="h264" ${isH264 ? 'selected' : ''}>H.264 Nativo (HW)</option>
                          </select>
                          <select data-rcam-res="${escapeAttr(n.id)}" title="Resolución">
                            <option value="480p" ${n.resolution === '480p' ? 'selected' : ''}>480p (rápida)</option>
                            <option value="720p" ${n.resolution === '720p' ? 'selected' : ''}>720p</option>
                            <option value="1080p" ${n.resolution === '1080p' ? 'selected' : ''}>1080p</option>
                            <option value="4k" ${n.resolution === '4k' ? 'selected' : ''}>4K</option>
                          </select>
                          <select data-rcam-facing="${escapeAttr(n.id)}" title="Lente">
                            <option value="environment" ${n.facing === 'environment' ? 'selected' : ''}>Trasera</option>
                            <option value="user" ${n.facing === 'user' ? 'selected' : ''}>Frontal</option>
                          </select>
                          <select data-rcam-fps="${escapeAttr(n.id)}" title="FPS">
                            <option value="20" ${n.fps === 20 ? 'selected' : ''}>20 fps</option>
                            <option value="24" ${n.fps === 24 ? 'selected' : ''}>24 fps</option>
                            <option value="30" ${n.fps === 30 ? 'selected' : ''}>30 fps</option>
                          </select>
                          ${isH264 && n.facing === 'environment' ? `<button type="button" class="chip-btn ${n.torch ? 'active' : ''}" data-rcam-torch="${escapeAttr(n.id)}">${n.torch ? '🔦 Luz ON' : '🔦 Luz'}</button>` : ''}
                          <label class="rcam-q">
                            <span>Q ${n.quality}%</span>
                            <input type="range" min="40" max="90" step="2" value="${n.quality}" data-rcam-quality="${escapeAttr(n.id)}" />
                          </label>
                        </div>

                        <div class="rcam-url">
                          ${isH264 ? `OBS H.264: <code>${escapeAttr(obsH264Url)}</code>` : `OBS Browser: <code>${escapeAttr(obsViewUrl)}</code>`}
                        </div>
                        <div class="rcam-card-btns" style="flex-wrap:wrap;">
                          ${isH264 ? `<button type="button" class="chip-btn" data-rcam-copy="${escapeAttr(obsH264Url)}">Copiar H.264 OBS</button>` : `<button type="button" class="chip-btn" data-rcam-copy="${escapeAttr(obsViewUrl)}">Copiar Browser OBS</button><button type="button" class="chip-btn" data-rcam-copy="${escapeAttr(obsMjpegUrl)}">Copiar MJPEG</button>`}
                          <button type="button" class="chip-btn" data-rcam-copy="http://127.0.0.1:3030/api/obs-cam">Panel PC</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </div>
    `;

    container.querySelector('#rcamLocalEnable')?.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      setLocalCameraNodeEnabled(checked);
      window.dispatchEvent(new CustomEvent('artag-camera-node-changed'));
      if (checked) {
        void store.triggerAction('cameras', 'register_remote_node', {
          id: getLocalCameraNodeId(),
          name: getLocalCameraNodeName(),
        });
        store.showToast('Este dispositivo ahora aparece como cámara remota');
      } else {
        store.showToast('Cámara remota desactivada en este dispositivo');
      }
      this.lastSig = '';
    });

    container.querySelector('#rcamSaveLocalName')?.addEventListener('click', () => {
      const input = container.querySelector<HTMLInputElement>('#rcamLocalName');
      const nextName = input?.value?.trim() || '';
      if (!nextName) return;
      setLocalCameraNodeName(nextName);
      if (isLocalCameraNodeEnabled()) {
        void store.triggerAction('cameras', 'rename_remote_node', {
          id: getLocalCameraNodeId(),
          name: nextName,
        });
      }
      store.showToast(`Nombre guardado: ${nextName}`);
      this.lastSig = '';
    });

    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const sendNodePatch = (id: string, patch: Record<string, unknown>) => {
      const cur = nodeById.get(id);
      if (!cur) return;
      void store.triggerAction('cameras', 'set_remote_node', {
        id,
        enabled: cur.enabled,
        resolution: cur.resolution,
        facing: cur.facing,
        fps: cur.fps,
        quality: cur.quality,
        engine: cur.engine || 'jpeg',
        torch: Boolean(cur.torch),
        ...patch,
      });
    };

    container.querySelectorAll<HTMLButtonElement>('[data-rcam-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.rcamToggle!;
        const cur = nodeById.get(id);
        if (!cur) return;
        sendNodePatch(id, { enabled: !cur.enabled });
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-rcam-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.rcamDelete!;
        void store.triggerAction('cameras', 'delete_remote_node', { id });
      });
    });

    container.querySelectorAll<HTMLSelectElement>('[data-rcam-engine]').forEach((sel) => {
      sel.addEventListener('change', () => sendNodePatch(sel.dataset.rcamEngine!, { engine: sel.value }));
    });
    container.querySelectorAll<HTMLButtonElement>('[data-rcam-torch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.rcamTorch!;
        const cur = nodeById.get(id);
        if (!cur) return;
        sendNodePatch(id, { torch: !cur.torch });
      });
    });
    container.querySelectorAll<HTMLSelectElement>('[data-rcam-res]').forEach((sel) => {
      sel.addEventListener('change', () => sendNodePatch(sel.dataset.rcamRes!, { resolution: sel.value }));
    });
    container.querySelectorAll<HTMLSelectElement>('[data-rcam-facing]').forEach((sel) => {
      sel.addEventListener('change', () => sendNodePatch(sel.dataset.rcamFacing!, { facing: sel.value }));
    });
    container.querySelectorAll<HTMLSelectElement>('[data-rcam-fps]').forEach((sel) => {
      sel.addEventListener('change', () => sendNodePatch(sel.dataset.rcamFps!, { fps: Number(sel.value) }));
    });
    container.querySelectorAll<HTMLInputElement>('[data-rcam-quality]').forEach((inp) => {
      inp.addEventListener('change', () => sendNodePatch(inp.dataset.rcamQuality!, { quality: Number(inp.value) }));
    });
    container.querySelectorAll<HTMLButtonElement>('[data-rcam-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const text = btn.dataset.rcamCopy || '';
        if (!text) return;
        navigator.clipboard
          ?.writeText(text)
          .then(() => store.showToast(`Copiada: ${text}`))
          .catch(() => store.showToast(text));
      });
    });
  }
}
