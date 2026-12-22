import type { FileEntry, FileRootEntry, ShareState } from '@artag/contracts';
import { getNativeBridge, type AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('es-CO', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export class ShareViewController {
  private root: HTMLElement | null = null;
  private store: AppStore | null = null;
  private selectedTargetId = 'all';
  private lastDevicesSig = '';
  private lastInboxSig = '';
  private lastClipSig = '';
  private pickerCurrentPath = '';
  private pickerParentPath = '';

  mount(container: HTMLElement, store: AppStore): void {
    this.store = store;
    this.lastDevicesSig = '';
    this.lastInboxSig = '';
    this.lastClipSig = '';

    const root = document.createElement('div');
    root.className = 'share-view';
    root.innerHTML = `
      <div class="obs-topbar">
        <button type="button" class="obs-back-btn" id="shareBackBtn" aria-label="Volver">
          ${ICONS.back}
          <span>Inicio</span>
        </button>

        <div class="obs-title-wrap">
          <div class="obs-badge share-badge">${ICONS.share}</div>
          <div class="obs-title-text">
            <h1 class="obs-title">Share Hub</h1>
            <p class="obs-subtitle" id="shareStatusSub">Conectando...</p>
          </div>
        </div>

        <div class="obs-head-actions">
          <button type="button" class="obs-icon-btn" id="shareDownloadsBtn" title="Abrir Descargas ArtagShare" aria-label="Descargas">${ICONS.folder}</button>
          <button type="button" class="obs-icon-btn" id="shareRefreshBtn" title="Actualizar" aria-label="Actualizar">${ICONS.refresh}</button>
        </div>
      </div>

      <div class="obs-alert" id="shareAlert" style="display:none;"></div>

      <section class="share-card" id="sharePairCard" style="display:none;">
        <div class="obs-card-head">
          <h2>Vincular este PC al Share Hub</h2>
          <span class="obs-pill">Tailscale</span>
        </div>
        <p class="share-help">Genera un código de 6 dígitos en la VM 104 y pégalo aquí para enlazar este PC.</p>
        <div class="share-pair-grid">
          <input type="text" class="share-input" id="shareHubUrlInput" value="http://100.83.150.114:3032" placeholder="URL Hub (http://100.83.150.114:3032)" />
          <input type="text" class="share-input" id="sharePairCodeInput" inputmode="numeric" maxlength="6" placeholder="Código 6 dígitos" />
          <button type="button" class="share-send-btn" id="sharePairBtn">🔑 Vincular</button>
        </div>
      </section>

      <div class="share-layout" id="shareMainLayout">
        <div class="share-col">
          <section class="share-card">
            <div class="obs-card-head">
              <h2>Enviar archivo (máx 10 GB)</h2>
              <span class="obs-pill">RustFS S3</span>
            </div>
            <div class="share-targets" id="shareTargetsRow"></div>
            <div class="share-pick-grid">
              <button type="button" class="share-pick-btn primary" id="sharePickDeviceBtn">
                <span class="share-pick-icon">📱</span>
                <span class="share-pick-label">Desde este dispositivo</span>
                <span class="share-pick-sub">Galería, Descargas o Archivos</span>
              </button>
              <button type="button" class="share-pick-btn" id="sharePickPcBtn">
                <span class="share-pick-icon">🖥️</span>
                <span class="share-pick-label">Explorar PC</span>
                <span class="share-pick-sub">Árbol de carpetas del PC</span>
              </button>
            </div>
            <input type="file" id="shareDeviceFileInput" style="display:none;" />
            <div class="share-progress-wrap" id="shareProgressWrap" style="display:none;">
              <div class="share-progress-top">
                <span id="shareProgressLabel">Subiendo...</span>
                <span id="shareProgressPct">0%</span>
              </div>
              <div class="share-progress-bar"><div class="share-progress-fill" id="shareProgressFill"></div></div>
            </div>
            <details class="share-manual-fold">
              <summary>Pegar ruta manual del PC</summary>
              <div class="share-manual-row">
                <input type="text" class="share-input" id="shareFilePathInput" placeholder="C:\\Users\\...\\archivo.zip" />
                <button type="button" class="share-mini-btn primary" id="shareSendFileBtn">Subir</button>
              </div>
            </details>
          </section>

          <section class="share-card">
            <div class="obs-card-head">
              <h2>Enviar texto o enlace</h2>
              <span class="obs-pill" id="shareStoragePill">TTL 4d</span>
            </div>
            <input type="text" class="share-input" id="shareTitleInput" placeholder="Título opcional (ej: Link repo, nota)" />
            <textarea class="share-textarea" id="shareTextInput" rows="2" placeholder="Pega un enlace o escribe un mensaje..."></textarea>
            <button type="button" class="share-send-btn" id="shareSendBtn">${ICONS.send}<span>Enviar</span></button>
          </section>

          <section class="share-card">
            <div class="obs-card-head">
              <h2>Equipos en la Tailnet</h2>
              <span class="obs-pill" id="shareDevicesCountPill">0</span>
            </div>
            <div class="share-devices-list" id="shareDevicesList"></div>
          </section>

          <section class="share-card" id="shareStorageCard">
            <div class="obs-card-head">
              <h2>Almacenamiento Hub (RustFS)</h2>
              <span class="obs-pill" id="shareStorageQuotaPill">0 / 120 GB</span>
            </div>
            <div class="share-progress-bar">
              <div class="share-progress-fill" id="shareStorageBarFill" style="width:0%"></div>
            </div>
            <div class="share-storage-meta" id="shareStorageMeta">
              TTL automático: 4 días • Máx por archivo: 10 GB
            </div>
          </section>
        </div>

        <div class="share-col">
          <section class="share-card share-inbox-card">
            <div class="obs-card-head">
              <h2>Bandeja recibida</h2>
              <span class="obs-pill" id="shareInboxCountPill">0</span>
            </div>
            <div class="share-inbox-list" id="shareInboxList"></div>
          </section>

          <section class="share-card">
            <div class="obs-card-head">
              <h2>Portapapeles sincronizado</h2>
              <button type="button" class="share-sync-toggle" id="shareClipToggleBtn">OFF</button>
            </div>
            <p class="share-help">Comparte automáticamente lo que copies entre PCs con sync activo (pausa antes de copiar contraseñas).</p>
            <div class="share-clip-actions">
              <button type="button" class="share-mini-btn primary" id="sharePushPcClipBtn">🖥️ Enviar portapapeles PC</button>
              <button type="button" class="share-mini-btn" id="sharePushDeviceClipBtn">📱 Enviar de aquí</button>
            </div>
            <div class="share-clip-list" id="shareClipList"></div>
          </section>
        </div>
      </div>

      <div class="share-picker-backdrop" id="sharePcPickerModal" style="display:none;">
        <div class="share-picker-modal">
          <div class="obs-card-head">
            <h2>Explorar archivos del PC</h2>
            <button type="button" class="share-mini-btn" id="sharePcPickerCloseBtn">Cerrar</button>
          </div>
          <div class="share-picker-nav">
            <button type="button" class="share-mini-btn" id="sharePcRootsBtn">🏠 Discos</button>
            <button type="button" class="share-mini-btn" id="sharePcUpBtn" disabled>⬅ Subir</button>
            <span class="share-picker-path" id="sharePcPathLabel">Selecciona una unidad</span>
          </div>
          <div class="share-picker-list" id="sharePcPickerList"></div>
        </div>
      </div>
    `;

    container.innerHTML = '';
    container.appendChild(root);
    this.root = root;

    root.querySelector('#shareBackBtn')?.addEventListener('click', () => {
      this.store?.goHome();
    });
    root.querySelector('#shareRefreshBtn')?.addEventListener('click', () => {
      void this.store?.triggerAction('share', 'refresh');
    });
    root.querySelector('#shareDownloadsBtn')?.addEventListener('click', () => {
      void this.store?.triggerAction('share', 'open_downloads');
    });
    root.querySelector('#shareClipToggleBtn')?.addEventListener('click', () => {
      const next = !this.store?.getShareState().clipboardSyncEnabled;
      void this.store?.triggerAction('share', 'set_clipboard_sync', { enabled: next });
    });
    root.querySelector('#sharePushPcClipBtn')?.addEventListener('click', () => {
      void this.store?.triggerAction('share', 'push_clipboard');
    });
    root.querySelector('#sharePushDeviceClipBtn')?.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          void this.store?.triggerAction('share', 'push_clipboard', { content: text });
        }
      } catch {
        // fallback if WebView denies clipboard read
      }
    });
    root.querySelector('#sharePairBtn')?.addEventListener('click', () => {
      const hubUrl = (root.querySelector('#shareHubUrlInput') as HTMLInputElement).value.trim();
      const code = (root.querySelector('#sharePairCodeInput') as HTMLInputElement).value.trim();
      void this.store?.triggerAction('share', 'pair', { hubUrl, code });
    });

    // Native device file picker
    const fileInput = root.querySelector<HTMLInputElement>('#shareDeviceFileInput')!;
    root.querySelector('#sharePickDeviceBtn')?.addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      this.uploadDeviceFile(file);
    });

    // PC directory tree picker modal
    const modal = root.querySelector<HTMLElement>('#sharePcPickerModal')!;
    root.querySelector('#sharePickPcBtn')?.addEventListener('click', () => {
      modal.style.display = 'flex';
      void this.loadPcRoots();
    });
    root.querySelector('#sharePcPickerCloseBtn')?.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.style.display = 'none';
    });
    root.querySelector('#sharePcRootsBtn')?.addEventListener('click', () => {
      void this.loadPcRoots();
    });
    root.querySelector('#sharePcUpBtn')?.addEventListener('click', () => {
      if (this.pickerParentPath) {
        void this.loadPcDir(this.pickerParentPath);
      } else {
        void this.loadPcRoots();
      }
    });

    // Manual PC path fallback
    root.querySelector('#shareSendFileBtn')?.addEventListener('click', () => {
      const pathEl = root.querySelector('#shareFilePathInput') as HTMLInputElement;
      const filePath = pathEl.value.trim();
      if (!filePath) return;
      const targetDeviceIds = this.selectedTargetId === 'all' ? [] : [this.selectedTargetId];
      void this.store
        ?.triggerAction('share', 'send_file', { filePath, targetDeviceIds })
        .then((res) => {
          if (res?.ok) pathEl.value = '';
        });
    });

    // Send text / link
    root.querySelector('#shareSendBtn')?.addEventListener('click', () => {
      const titleEl = root.querySelector('#shareTitleInput') as HTMLInputElement;
      const textEl = root.querySelector('#shareTextInput') as HTMLTextAreaElement;
      const textContent = textEl.value.trim();
      if (!textContent) return;
      const targetDeviceIds = this.selectedTargetId === 'all' ? [] : [this.selectedTargetId];
      void this.store
        ?.triggerAction('share', 'send_text', {
          targetDeviceIds,
          title: titleEl.value.trim() || undefined,
          textContent,
        })
        .then((res) => {
          if (res?.ok) {
            titleEl.value = '';
            textEl.value = '';
          }
        });
    });

    this.update(store);
  }

  uploadExternalFile(file: File): void {
    this.uploadDeviceFile(file);
  }

  private uploadDeviceFile(file: File): void {
    const ep = this.store?.getActiveHttpEndpoint();
    if (!ep?.baseUrl || !this.root) return;

    const wrap = this.root.querySelector<HTMLElement>('#shareProgressWrap')!;
    const label = this.root.querySelector<HTMLElement>('#shareProgressLabel')!;
    const pctEl = this.root.querySelector<HTMLElement>('#shareProgressPct')!;
    const fill = this.root.querySelector<HTMLElement>('#shareProgressFill')!;

    wrap.style.display = 'flex';
    label.textContent = `Subiendo ${file.name}...`;
    pctEl.textContent = '0%';
    fill.style.width = '0%';

    const url =
      `${ep.baseUrl}/api/share/upload?name=${encodeURIComponent(file.name)}` +
      `&target=${encodeURIComponent(this.selectedTargetId)}`;

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    if (ep.token) xhr.setRequestHeader('Authorization', `Bearer ${ep.token}`);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
        pctEl.textContent = `${pct}%`;
        fill.style.width = `${pct}%`;
      }
    };

    xhr.onload = () => {
      let msg = '';
      let ok = false;
      try {
        const data = JSON.parse(xhr.responseText || '{}') as { ok?: boolean; message?: string; error?: string };
        ok = Boolean(data.ok) && xhr.status >= 200 && xhr.status < 300;
        msg = data.message || data.error || '';
      } catch {
        ok = xhr.status >= 200 && xhr.status < 300;
      }
      if (ok) {
        pctEl.textContent = '100%';
        fill.style.width = '100%';
        label.textContent = msg || `Enviado: ${file.name}`;
        void this.store?.triggerAction('share', 'refresh');
        setTimeout(() => {
          wrap.style.display = 'none';
        }, 2500);
      } else {
        label.textContent = `Error: ${msg || `HTTP ${xhr.status}`}`;
        pctEl.textContent = '!';
      }
    };

    xhr.onerror = () => {
      label.textContent = 'Error de conexión al subir el archivo';
      pctEl.textContent = '!';
    };

    xhr.send(file);
  }

  private async loadPcRoots(): Promise<void> {
    if (!this.root || !this.store) return;
    this.pickerCurrentPath = '';
    this.pickerParentPath = '';
    const pathLabel = this.root.querySelector('#sharePcPathLabel')!;
    const upBtn = this.root.querySelector<HTMLButtonElement>('#sharePcUpBtn')!;
    const list = this.root.querySelector('#sharePcPickerList')!;
    pathLabel.textContent = 'Unidades y carpetas';
    upBtn.disabled = true;
    list.innerHTML = `<div class="obs-empty">Cargando...</div>`;

    const res = await this.store.triggerAction('system', 'fs_roots', undefined, true);
    const data = res?.data as { roots?: FileRootEntry[] } | undefined;
    const roots = data?.roots || [];
    if (!roots.length) {
      list.innerHTML = `<div class="obs-empty">No se pudieron leer las unidades del PC.</div>`;
      return;
    }
    list.innerHTML = roots
      .map(
        (r) => `
        <button type="button" class="share-picker-row" data-dir="${escapeHtml(r.path)}">
          <span class="share-picker-ico">${r.kind === 'drive' ? '💾' : '📁'}</span>
          <span class="share-picker-name">${escapeHtml(r.label)}</span>
          <span class="share-picker-meta">${escapeHtml(r.path)}</span>
        </button>`,
      )
      .join('');
    list.querySelectorAll<HTMLButtonElement>('[data-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.dir || '';
        if (p) void this.loadPcDir(p);
      });
    });
  }

  private async loadPcDir(dirPath: string): Promise<void> {
    if (!this.root || !this.store) return;
    const pathLabel = this.root.querySelector('#sharePcPathLabel')!;
    const upBtn = this.root.querySelector<HTMLButtonElement>('#sharePcUpBtn')!;
    const list = this.root.querySelector('#sharePcPickerList')!;
    pathLabel.textContent = dirPath;
    list.innerHTML = `<div class="obs-empty">Leyendo carpeta...</div>`;

    const res = await this.store.triggerAction('system', 'fs_list', { path: dirPath }, true);
    const data = res?.data as { path?: string; parent?: string | null; entries?: FileEntry[] } | undefined;
    if (!res?.ok || !data?.entries) {
      list.innerHTML = `<div class="obs-empty">${escapeHtml(res?.error || 'No se pudo abrir la carpeta')}</div>`;
      return;
    }
    this.pickerCurrentPath = data.path || dirPath;
    this.pickerParentPath = data.parent || '';
    upBtn.disabled = false;

    const sorted = [...data.entries].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    if (!sorted.length) {
      list.innerHTML = `<div class="obs-empty">Carpeta vacía.</div>`;
      return;
    }

    list.innerHTML = sorted
      .map(
        (e) => `
        <button type="button" class="share-picker-row ${e.isDir ? 'dir' : 'file'}" data-entry-path="${escapeHtml(e.path)}" data-is-dir="${e.isDir ? '1' : '0'}">
          <span class="share-picker-ico">${e.isDir ? '📁' : '📄'}</span>
          <span class="share-picker-name">${escapeHtml(e.name)}</span>
          <span class="share-picker-meta">${e.isDir ? 'Carpeta' : formatBytes(e.size)}</span>
        </button>`,
      )
      .join('');

    const modal = this.root.querySelector<HTMLElement>('#sharePcPickerModal')!;
    list.querySelectorAll<HTMLButtonElement>('[data-entry-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entryPath = btn.dataset.entryPath || '';
        const isDir = btn.dataset.isDir === '1';
        if (isDir) {
          void this.loadPcDir(entryPath);
        } else {
          modal.style.display = 'none';
          const targetDeviceIds = this.selectedTargetId === 'all' ? [] : [this.selectedTargetId];
          void this.store?.triggerAction('share', 'send_file', {
            filePath: entryPath,
            targetDeviceIds,
          });
        }
      });
    });
  }

  update(store: AppStore): void {
    this.store = store;
    if (!this.root) return;
    const sh: ShareState = store.getShareState();

    const sub = this.root.querySelector('#shareStatusSub');
    if (sub) {
      if (sh.hubConnected) {
        const online = sh.devices.filter((d) => d.online).length;
        sub.textContent = `Hub activo • ${online}/${sh.devices.length} online`;
      } else if (sh.selfDeviceId) {
        sub.textContent = 'Reconectando al Hub...';
      } else {
        sub.textContent = 'Pendiente de vincular';
      }
    }

    const pairCard = this.root.querySelector<HTMLElement>('#sharePairCard');
    if (pairCard) {
      pairCard.style.display = sh.selfDeviceId ? 'none' : 'flex';
    }

    const alertEl = this.root.querySelector<HTMLElement>('#shareAlert');
    if (alertEl) {
      if (sh.lastError) {
        alertEl.textContent = sh.lastError;
        alertEl.style.display = 'block';
      } else {
        alertEl.style.display = 'none';
      }
    }

    const storagePill = this.root.querySelector('#shareStoragePill');
    const storageQuotaPill = this.root.querySelector('#shareStorageQuotaPill');
    const storageBarFill = this.root.querySelector<HTMLElement>('#shareStorageBarFill');
    const storageMeta = this.root.querySelector('#shareStorageMeta');
    const storageCard = this.root.querySelector<HTMLElement>('#shareStorageCard');
    if (sh.storage) {
      const usedGb = sh.storage.usedBytes / 1024 ** 3;
      const quotaGb = Math.max(1, sh.storage.quotaBytes / 1024 ** 3);
      const pct = Math.min(100, Math.round((usedGb / quotaGb) * 100));
      const label = `${usedGb.toFixed(2)} / ${Math.round(quotaGb)} GB`;
      if (storagePill) storagePill.textContent = `${usedGb.toFixed(2)}/${Math.round(quotaGb)} GB • ${sh.storage.ttlDays}d`;
      if (storageQuotaPill) storageQuotaPill.textContent = `${label} (${pct}%)`;
      if (storageBarFill) {
        storageBarFill.style.width = `${pct}%`;
        storageBarFill.style.background = sh.storage.poolWarning
          ? 'linear-gradient(90deg, #f59e0b, #ef4444)'
          : 'linear-gradient(90deg, #38bdf8, #0ea5e9)';
      }
      if (storageMeta) {
        const warn = sh.storage.poolWarning ? ' • ⚠️ Alerta: disco > 85%' : '';
        storageMeta.textContent = `${sh.storage.objectCount} archivos • TTL ${sh.storage.ttlDays} días • Máx ${(sh.storage.maxFileBytes / 1024 ** 3).toFixed(0)} GB${warn}`;
      }
      if (storageCard) storageCard.classList.toggle('warn', Boolean(sh.storage.poolWarning));
    }

    const devicesPill = this.root.querySelector('#shareDevicesCountPill');
    if (devicesPill) devicesPill.textContent = String(sh.devices.length);
    const inboxPill = this.root.querySelector('#shareInboxCountPill');
    if (inboxPill) inboxPill.textContent = String(sh.inbox.length);

    const devicesSig = `${this.selectedTargetId}|${sh.selfDeviceId}|${sh.devices
      .map((d) => `${d.id}:${d.name}:${d.online}:${d.hubConnected}`)
      .join('|')}`;
    if (devicesSig !== this.lastDevicesSig) {
      this.lastDevicesSig = devicesSig;

      const targetsRow = this.root.querySelector('#shareTargetsRow');
      if (targetsRow) {
        const pills = [
          `<button type="button" class="share-target-pill ${this.selectedTargetId === 'all' ? 'active' : ''}" data-target="all">🌐 Todos</button>`,
          ...sh.devices
            .filter((d) => d.id !== sh.selfDeviceId)
            .map(
              (d) =>
                `<button type="button" class="share-target-pill ${this.selectedTargetId === d.id ? 'active' : ''}" data-target="${escapeHtml(d.id)}">${d.online ? '🟢' : '⚪'} ${escapeHtml(d.name)}</button>`,
            ),
        ];
        targetsRow.innerHTML = pills.join('');
        targetsRow.querySelectorAll<HTMLButtonElement>('[data-target]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.selectedTargetId = btn.dataset.target || 'all';
            this.lastDevicesSig = '';
            this.update(store);
          });
        });
      }

      const devList = this.root.querySelector('#shareDevicesList');
      if (devList) {
        if (!sh.devices.length) {
          devList.innerHTML = `<div class="obs-empty">Aún no hay equipos vinculados al Share Hub.</div>`;
        } else {
          devList.innerHTML = sh.devices
            .map(
              (d) => `
              <div class="share-device-row">
                <span class="share-dot ${d.online ? 'online' : ''}"></span>
                <div class="share-device-meta">
                  <strong>${escapeHtml(d.name)}${d.id === sh.selfDeviceId ? ' (este PC)' : ''}</strong>
                  <span>${escapeHtml(d.tailscaleIp)} • ${escapeHtml(d.os)}</span>
                </div>
                <span class="share-device-state">${d.hubConnected ? 'Hub OK' : d.online ? 'Tailnet' : 'Offline'}</span>
              </div>`,
            )
            .join('');
        }
      }
    }

    const inboxSig = sh.inbox.map((i) => `${i.id}:${i.title ?? ''}:${i.textContent ?? ''}:${i.fileName ?? ''}`).join('|');
    if (inboxSig !== this.lastInboxSig) {
      this.lastInboxSig = inboxSig;
      const inboxList = this.root.querySelector('#shareInboxList');
      if (inboxList) {
        if (!sh.inbox.length) {
          inboxList.innerHTML = `<div class="obs-empty">Tu bandeja está vacía.</div>`;
        } else {
          const deviceNames = new Map(sh.devices.map((d) => [d.id, d.name]));
          inboxList.innerHTML = sh.inbox
            .map((item) => {
              const from = deviceNames.get(item.senderDeviceId) || 'Equipo';
              const text = item.textContent || item.fileName || '';
              const isFile = item.kind === 'file';
              const isLink = !isFile && (item.kind === 'link' || /^https?:\/\//i.test(text));
              return `
                <div class="share-item-card">
                  <div class="share-item-top">
                    <span class="share-item-kind">${isFile ? `📦 Archivo • ${formatBytes(item.fileSize)}` : isLink ? '🔗 Enlace' : '📝 Texto'} • ${escapeHtml(from)}</span>
                    <span class="share-item-time">${formatTime(item.createdAt)}</span>
                  </div>
                  ${item.title ? `<strong class="share-item-title">${escapeHtml(item.title)}</strong>` : ''}
                  <div class="share-item-body">${escapeHtml(isFile ? (item.fileName || text) : text)}</div>
                  <div class="share-item-actions">
                    ${
                      isFile
                        ? `<button type="button" class="share-mini-btn primary" data-download-here="${escapeHtml(item.id)}">📱 Guardar aquí</button>
                           <button type="button" class="share-mini-btn" data-download="${escapeHtml(item.id)}">🖥️ Al PC</button>`
                        : `<button type="button" class="share-mini-btn" data-copy="${escapeHtml(text)}">📋 Copiar PC</button>`
                    }
                    ${isLink ? `<button type="button" class="share-mini-btn primary" data-open="${escapeHtml(text)}">↗ Abrir</button>` : ''}
                    <button type="button" class="share-mini-btn danger" data-del="${escapeHtml(item.id)}">✕</button>
                  </div>
                </div>
              `;
            })
            .join('');

          inboxList.querySelectorAll<HTMLButtonElement>('[data-download-here]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const itemId = btn.dataset.downloadHere || '';
              const res = await this.store?.triggerAction('share', 'get_download_url', { itemId }, true);
              const data = res?.data as { downloadUrl?: string; fileName?: string } | undefined;
              const url = data?.downloadUrl;
              if (!url) return;
              const native = getNativeBridge();
              if (native?.openExternalUrl) {
                native.openExternalUrl(url);
              } else {
                const a = document.createElement('a');
                a.href = url;
                a.download = data?.fileName || 'archivo';
                a.target = '_blank';
                a.rel = 'noopener';
                document.body.appendChild(a);
                a.click();
                a.remove();
              }
            });
          });

          inboxList.querySelectorAll<HTMLButtonElement>('[data-download]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const itemId = btn.dataset.download || '';
              void this.store?.triggerAction('share', 'download_file', { itemId });
            });
          });
          inboxList.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const text = btn.dataset.copy || '';
              void this.store?.triggerAction('share', 'copy_item', { text });
              if (navigator.clipboard) void navigator.clipboard.writeText(text).catch(() => {});
            });
          });
          inboxList.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const url = btn.dataset.open || '';
              void this.store?.triggerAction('share', 'open_item', { url });
            });
          });
          inboxList.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const itemId = btn.dataset.del || '';
              void this.store?.triggerAction('share', 'delete_item', { itemId });
            });
          });
        }
      }
    }

    // Clipboard sync toggle + last 20 history
    const toggleBtn = this.root.querySelector<HTMLButtonElement>('#shareClipToggleBtn');
    if (toggleBtn) {
      const on = Boolean(sh.clipboardSyncEnabled);
      toggleBtn.textContent = on ? '● Sync ON' : 'Sync OFF';
      toggleBtn.classList.toggle('active', on);
    }

    const clipSig = (sh.clipboardHistory || []).map((c) => `${c.id}:${c.preview}`).join('|');
    if (clipSig !== this.lastClipSig) {
      this.lastClipSig = clipSig;
      const clipList = this.root.querySelector('#shareClipList');
      if (clipList) {
        const history = sh.clipboardHistory || [];
        if (!history.length) {
          clipList.innerHTML = `<div class="obs-empty">Aún no hay entradas en el historial del portapapeles.</div>`;
        } else {
          clipList.innerHTML = history
            .map(
              (c) => `
              <div class="share-clip-row">
                <div class="share-clip-meta">
                  <span class="share-item-kind">${escapeHtml(c.deviceName)} • ${formatTime(c.createdAt)}</span>
                  <div class="share-clip-preview">${escapeHtml(c.preview)}</div>
                </div>
                <button type="button" class="share-mini-btn" data-clip-copy="${escapeHtml(c.content)}">Copiar</button>
              </div>`,
            )
            .join('');
          clipList.querySelectorAll<HTMLButtonElement>('[data-clip-copy]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const text = btn.dataset.clipCopy || '';
              void this.store?.triggerAction('share', 'copy_item', { text });
              if (navigator.clipboard) void navigator.clipboard.writeText(text).catch(() => {});
            });
          });
        }
      }
    }
  }
}
